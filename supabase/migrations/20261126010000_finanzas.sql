-- Fase 5. Aplicar después de pedidos_offline. Una excepción revierte la migración completa.
BEGIN;
ALTER TABLE public.clientes ADD COLUMN saldo_inicial_centavos bigint;
ALTER TABLE public.proveedores ADD COLUMN saldo_inicial_centavos bigint;
ALTER TABLE public.pedidos ADD COLUMN credito_original_centavos bigint NOT NULL DEFAULT 0 CHECK (credito_original_centavos >= 0);
ALTER TABLE public.pagos_clientes ADD COLUMN cobro_id uuid;

CREATE TABLE public.movimientos (
  id uuid PRIMARY KEY, nombre text NOT NULL, datos jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX movimientos_version ON public.movimientos ((datos->>'grupo'), ((datos->>'version')::int));
CREATE VIEW public.pagos_vigentes WITH (security_invoker=true) AS
SELECT DISTINCT ON (datos->>'grupo') id,datos,created_at FROM public.movimientos
ORDER BY datos->>'grupo',(datos->>'version')::int DESC;

-- El historial de cada grupo es su cabecera de cobro versionada.
CREATE TABLE public.credito_movimientos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  operacion_id uuid NOT NULL, cliente_id uuid NOT NULL REFERENCES public.clientes,
  pedido_id uuid REFERENCES public.pedidos, tipo text NOT NULL CHECK(tipo IN ('generacion','aplicacion','reversion')),
  importe bigint NOT NULL, UNIQUE(operacion_id,tipo,pedido_id)
);
CREATE UNIQUE INDEX credito_generado_operacion ON public.credito_movimientos(operacion_id) WHERE tipo='generacion';

-- Distinguir saldo de apertura de un saldo consolidado en la demo anterior.
DO $$
DECLARE r record; apertura bigint; recibo jsonb;
  ajustes jsonb := COALESCE(NULLIF(current_setting('diana.aperturas',true),''),'{}')::jsonb;
BEGIN
  FOR r IN
    SELECT 'clientes' AS entidad,c.id,c.saldo_centavos AS saldo,
      EXISTS(SELECT 1 FROM public.pedidos p WHERE p.cliente_id=c.id AND p.estado<>'Cancelado') AS actividad,
      EXISTS(SELECT 1 FROM public.pedidos p WHERE p.cliente_id=c.id AND p.notas='Primer pedido de prueba demo'
        AND p.total_centavos=2400000 AND EXISTS(SELECT 1 FROM public.pagos_clientes pc WHERE pc.pedido_id=p.id AND pc.monto_centavos=1000000)) AND c.saldo_centavos=1400000 AS semilla
      FROM public.clientes c
    UNION ALL SELECT 'proveedores',v.id,v.saldo_centavos,
      EXISTS(SELECT 1 FROM public.pedido_lineas l JOIN public.pedidos p ON p.id=l.pedido_id WHERE l.proveedor_id=v.id AND p.estado<>'Cancelado')
        OR EXISTS(SELECT 1 FROM public.pagos_proveedores pp WHERE pp.proveedor_id=v.id),
      EXISTS(SELECT 1 FROM public.pedido_lineas l JOIN public.pedidos p ON p.id=l.pedido_id WHERE l.proveedor_id=v.id
        AND p.notas='Primer pedido de prueba demo' AND l.subtotal_costo_centavos=1700000) AND v.saldo_centavos=1700000
      FROM public.proveedores v
  LOOP
    SELECT payload INTO recibo FROM public.demo_sync_operations WHERE entity=r.entidad AND record_id=r.id AND action='create'
      ORDER BY applied_at LIMIT 1;
    IF ajustes ? r.id::text THEN apertura := (ajustes->>r.id::text)::bigint;
    ELSIF r.semilla THEN apertura := 0;
    ELSIF NOT r.actividad OR r.saldo=0 OR r.saldo=(recibo->>'saldo_centavos')::bigint THEN apertura := r.saldo;
    ELSE RAISE EXCEPTION 'Conciliar saldo inicial de % % (saldo guardado % centavos). Ver docs/FASE5_ENTREGA.md.',r.entidad,r.id,r.saldo;
    END IF;
    EXECUTE format('UPDATE public.%I SET saldo_inicial_centavos=$1 WHERE id=$2',r.entidad) USING apertura,r.id;
  END LOOP;
  IF EXISTS(SELECT 1 FROM public.pagos_clientes pc JOIN public.pedidos p ON p.id=pc.pedido_id
    GROUP BY p.id HAVING sum(pc.monto_centavos)>p.total_centavos OR p.estado='Cancelado') THEN
    RAISE EXCEPTION 'Conciliar cobros históricos superiores al pedido o sobre pedidos cancelados antes de migrar';
  END IF;
END $$;
CREATE FUNCTION public.apertura_demo() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.saldo_inicial_centavos := COALESCE(NEW.saldo_inicial_centavos,NEW.saldo_centavos,0); RETURN NEW; END $$;
CREATE TRIGGER apertura_cliente BEFORE INSERT ON public.clientes FOR EACH ROW EXECUTE FUNCTION public.apertura_demo();
CREATE TRIGGER apertura_proveedor BEFORE INSERT ON public.proveedores FOR EACH ROW EXECUTE FUNCTION public.apertura_demo();
ALTER TABLE public.clientes ALTER saldo_inicial_centavos SET NOT NULL;
ALTER TABLE public.proveedores ALTER saldo_inicial_centavos SET NOT NULL;

INSERT INTO public.movimientos(id,nombre,datos,created_at)
SELECT id,'Cobro histórico',jsonb_build_object('grupo',id,'tipo','cobro','version',1,'titular',cliente_id,'monto',monto_centavos,
 'fecha',fecha,'metodo',coalesce(metodo_pago,'Efectivo'),'pedidos',jsonb_build_array(pedido_id),
 'reparto',jsonb_build_object(pedido_id::text,monto_centavos),'reversiones','{}'::jsonb),created_at FROM public.pagos_clientes;
UPDATE public.pagos_clientes SET cobro_id=id;
CREATE UNIQUE INDEX pago_por_cobro_pedido ON public.pagos_clientes(cobro_id,pedido_id);
INSERT INTO public.movimientos(id,nombre,datos,created_at)
SELECT id,'Pago histórico',jsonb_build_object('grupo',id,'tipo','proveedor','version',1,'titular',proveedor_id,'monto',monto_centavos,
 'fecha',fecha,'metodo',coalesce(metodo_pago,'Efectivo'),'pedidos','[]'::jsonb,'reparto','{}'::jsonb,
 'reversiones','{}'::jsonb),created_at FROM public.pagos_proveedores;

CREATE VIEW public.cuentas_pedidos WITH (security_invoker=true) AS
SELECT p.id,p.cliente_id,p.estado,p.total_centavos,p.fecha,p.created_at,
 coalesce((SELECT sum(pc.monto_centavos) FROM public.pagos_clientes pc WHERE pc.pedido_id=p.id),0)::bigint AS efectivo,
 coalesce((SELECT -sum(cm.importe) FROM public.credito_movimientos cm WHERE cm.pedido_id=p.id),0)::bigint AS credito
FROM public.pedidos p;
CREATE VIEW public.cuentas_proveedores WITH (security_invoker=true) AS
SELECT v.id,v.saldo_inicial_centavos +
 coalesce((SELECT sum(l.subtotal_costo_centavos) FROM public.pedido_lineas l JOIN public.pedidos p ON p.id=l.pedido_id
   WHERE l.proveedor_id=v.id AND p.estado<>'Cancelado'),0) -
 coalesce((SELECT sum(pp.monto_centavos) FROM public.pagos_proveedores pp WHERE pp.proveedor_id=v.id),0) AS deuda
FROM public.proveedores v;
CREATE FUNCTION public.credito_disponible(cid uuid) RETURNS bigint LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT greatest(-c.saldo_inicial_centavos,0) + coalesce((SELECT sum(importe) FROM public.credito_movimientos WHERE cliente_id=cid),0)
 FROM public.clientes c WHERE c.id=cid
$$;
CREATE FUNCTION public.actualizar_estados(cid uuid) RETURNS void LANGUAGE sql SET search_path='' AS $$
 UPDATE public.pedidos p SET estado=q.nuevo FROM (
 SELECT id,CASE WHEN efectivo+credito=0 THEN 'Impago' WHEN efectivo+credito>=total_centavos THEN 'Pagado'
   ELSE 'Pagado Parcialmente' END AS nuevo FROM public.cuentas_pedidos WHERE cliente_id=cid AND estado<>'Cancelado'
 ) q WHERE p.id=q.id AND p.estado<>q.nuevo
$$;
SELECT public.actualizar_estados(id) FROM public.clientes;

ALTER TABLE public.movimientos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.credito_movimientos ENABLE ROW LEVEL SECURITY;
CREATE POLICY demo_movimientos ON public.movimientos FOR SELECT TO anon,authenticated USING(true);
CREATE POLICY demo_creditos ON public.credito_movimientos FOR SELECT TO anon,authenticated USING(true);
GRANT SELECT ON public.movimientos,public.credito_movimientos,public.pagos_vigentes,public.cuentas_pedidos,public.cuentas_proveedores TO anon,authenticated;

CREATE FUNCTION public.registrar_movimiento(p_id uuid,p_datos jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 grupo uuid := (p_datos->>'grupo')::uuid; titular uuid := (p_datos->>'titular')::uuid;
 tipo text := p_datos->>'tipo'; monto bigint := (p_datos->>'monto')::bigint; fecha timestamptz := (p_datos->>'fecha')::timestamptz;
 metodo text := trim(p_datos->>'metodo'); version_n integer := (p_datos->>'version')::integer;
 anterior jsonb; recibido jsonb; anterior_exceso bigint; faltante bigint; aplicar bigint; r record;
 reparto jsonb := '{}'; reversas jsonb := '{}'; seleccion uuid[]; disponibles bigint; diferencia bigint;
BEGIN
 -- Una sola demo compartida; pedidos y pagos toman el mismo bloqueo antes de comprobar saldos.
 PERFORM pg_advisory_xact_lock(510526);
 SELECT datos INTO recibido FROM public.movimientos WHERE id=p_id;
 IF FOUND THEN
   IF recibido IS DISTINCT FROM p_datos THEN RAISE EXCEPTION 'UUID de operación reutilizado con otro contenido'; END IF;
   RETURN;
 END IF;
 IF grupo IS NULL OR titular IS NULL OR tipo IS NULL OR tipo NOT IN ('cobro','proveedor') OR
    monto IS NULL OR monto NOT BETWEEN 1 AND 9007199254740991 OR fecha IS NULL OR NOT isfinite(fecha) OR coalesce(metodo,'')='' THEN
   RAISE EXCEPTION 'Importe, fecha, titular o medio de pago inválido';
 END IF;
 SELECT datos INTO anterior FROM public.pagos_vigentes WHERE datos->>'grupo'=grupo::text;
 IF version_n IS DISTINCT FROM coalesce((anterior->>'version')::integer,0)+1 OR
    (anterior IS NOT NULL AND (anterior->>'titular',anterior->>'tipo',anterior->'pedidos') IS DISTINCT FROM
    (titular::text,tipo,p_datos->'pedidos')) THEN RAISE EXCEPTION 'El pago cambió. Revisá la corrección'; END IF;
 IF tipo='proveedor' THEN
   IF (p_datos->'pedidos',p_datos->'reparto',p_datos->'reversiones') IS DISTINCT FROM
      ('[]'::jsonb,'{}'::jsonb,'{}'::jsonb) THEN RAISE EXCEPTION 'Un pago a proveedor solo admite su cuenta'; END IF;
   SELECT deuda+coalesce((anterior->>'monto')::bigint,0) INTO disponibles FROM public.cuentas_proveedores WHERE id=titular;
   IF disponibles IS NULL OR monto>disponibles OR disponibles IS DISTINCT FROM (p_datos->>'base')::bigint THEN
     RAISE EXCEPTION 'La deuda del proveedor cambió o el importe supera el máximo disponible'; END IF;
   INSERT INTO public.pagos_proveedores(id,proveedor_id,monto_centavos,fecha,metodo_pago)
     VALUES(grupo,titular,monto,fecha,metodo) ON CONFLICT(id) DO UPDATE SET monto_centavos=excluded.monto_centavos,
     fecha=excluded.fecha,metodo_pago=excluded.metodo_pago;
 ELSE
   SELECT array_agg(x::uuid) INTO seleccion FROM jsonb_array_elements_text(p_datos->'pedidos') x;
   IF coalesce(cardinality(seleccion),0)=0 OR cardinality(seleccion)<>(SELECT count(*) FROM public.pedidos
      WHERE id=ANY(seleccion) AND cliente_id=titular AND estado<>'Cancelado') THEN RAISE EXCEPTION 'Selección de pedidos inválida'; END IF;
   faltante:=monto;
   FOR r IN SELECT cp.* FROM public.cuentas_pedidos cp WHERE cp.id=ANY(seleccion) ORDER BY cp.fecha,cp.created_at,cp.id LOOP
     disponibles:=r.total_centavos-r.efectivo-r.credito+coalesce((anterior->'reparto'->>r.id::text)::bigint,0);
     aplicar:=least(faltante, greatest(disponibles,0));
     IF aplicar>0 THEN reparto:=reparto||jsonb_build_object(r.id::text,aplicar); END IF;
     faltante:=faltante-aplicar;
   END LOOP;
   IF reparto='{}' AND anterior IS NULL THEN RAISE EXCEPTION 'Elegí al menos un pedido con deuda'; END IF;
   anterior_exceso:=coalesce((anterior->>'monto')::bigint,0)-coalesce((SELECT sum(value::bigint) FROM jsonb_each_text(anterior->'reparto')),0);
   diferencia:=faltante-anterior_exceso;
   faltante:=greatest(-(public.credito_disponible(titular)+diferencia),0);
   FOR r IN SELECT * FROM public.cuentas_pedidos WHERE cliente_id=titular AND credito>0 ORDER BY created_at DESC,id DESC LOOP
     EXIT WHEN faltante=0;
     aplicar:=least(faltante,r.credito); faltante:=faltante-aplicar;
     reversas:=reversas||jsonb_build_object(r.id::text,aplicar);
     INSERT INTO public.credito_movimientos(operacion_id,cliente_id,pedido_id,tipo,importe) VALUES(p_id,titular,r.id,'reversion',aplicar);
   END LOOP;
   IF faltante<>0 OR reparto IS DISTINCT FROM p_datos->'reparto' OR reversas IS DISTINCT FROM p_datos->'reversiones' THEN
     RAISE EXCEPTION 'La distribución del cobro cambió. Revisá los pedidos y el crédito'; END IF;
   IF diferencia<>0 THEN INSERT INTO public.credito_movimientos(operacion_id,cliente_id,tipo,importe) VALUES(p_id,titular,'generacion',diferencia); END IF;
   DELETE FROM public.pagos_clientes WHERE cobro_id=grupo AND NOT (reparto ? pedido_id::text);
   INSERT INTO public.pagos_clientes(id,cobro_id,cliente_id,pedido_id,monto_centavos,fecha,metodo_pago)
     SELECT md5(grupo::text||key)::uuid,grupo,titular,key::uuid,value::bigint,fecha,metodo FROM jsonb_each_text(reparto)
     ON CONFLICT (cobro_id,pedido_id) DO UPDATE SET monto_centavos=excluded.monto_centavos,fecha=excluded.fecha,metodo_pago=excluded.metodo_pago;
   PERFORM public.actualizar_estados(titular);
 END IF;
 INSERT INTO public.movimientos(id,nombre,datos) VALUES(p_id,CASE WHEN tipo='cobro' THEN 'Cobro de cliente' ELSE 'Pago a proveedor' END,p_datos);
END $$;

ALTER FUNCTION public.apply_pedido_change(uuid,uuid,text,jsonb) RENAME TO apply_pedido_fase4;
CREATE FUNCTION public.apply_pedido_change(p_operation_id uuid,p_record_id uuid,p_action text,p_payload jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE nuevo boolean; cid uuid; aplicar bigint; total bigint; proveedores uuid[];
BEGIN
 PERFORM pg_advisory_xact_lock(510526);
 IF EXISTS(SELECT 1 FROM public.demo_sync_operations WHERE operation_id=p_operation_id) THEN
   PERFORM public.apply_pedido_fase4(p_operation_id,p_record_id,p_action,p_payload); RETURN;
 END IF;
 nuevo:=NOT EXISTS(SELECT 1 FROM public.pedidos WHERE id=p_record_id);
 SELECT array_agg(proveedor_id) INTO proveedores FROM public.pedido_lineas WHERE pedido_id=p_record_id;
 PERFORM public.apply_pedido_fase4(p_operation_id,p_record_id,p_action,p_payload);
 SELECT cliente_id,total_centavos INTO cid,total FROM public.pedidos WHERE id=p_record_id;
 IF nuevo AND p_payload->>'estado'<>'Cancelado' THEN
   aplicar:=least(total,public.credito_disponible(cid));
   IF p_payload ? 'credito_original_centavos' AND aplicar<>(p_payload->>'credito_original_centavos')::bigint THEN
     RAISE EXCEPTION 'El crédito disponible cambió. Revisá el pedido'; END IF;
   IF aplicar>0 THEN
     INSERT INTO public.credito_movimientos(operacion_id,cliente_id,pedido_id,tipo,importe)
       VALUES(p_operation_id,cid,p_record_id,'aplicacion',-aplicar);
     UPDATE public.pedidos SET credito_original_centavos=aplicar WHERE id=p_record_id;
     PERFORM public.actualizar_estados(cid);
   END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM public.cuentas_proveedores WHERE deuda<0 AND (id=ANY(proveedores)
     OR id IN(SELECT proveedor_id FROM public.pedido_lineas WHERE pedido_id=p_record_id))) THEN
   RAISE EXCEPTION 'El cambio dejaría al proveedor con pagos superiores a su deuda'; END IF;
END $$;

REVOKE ALL ON FUNCTION public.registrar_movimiento(uuid,jsonb), public.apply_pedido_change(uuid,uuid,text,jsonb),
 public.apply_pedido_fase4(uuid,uuid,text,jsonb) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.apply_pedido_fase4(uuid,uuid,text,jsonb) FROM anon,authenticated;
GRANT EXECUTE ON FUNCTION public.registrar_movimiento(uuid,jsonb),public.apply_pedido_change(uuid,uuid,text,jsonb) TO anon,authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
