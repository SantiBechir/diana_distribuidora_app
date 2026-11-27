-- Los UUID identifican pedidos locales antes de que PostgreSQL asigne su número.
BEGIN;
ALTER TABLE public.demo_sync_operations DROP CONSTRAINT demo_sync_operations_entity_check;
ALTER TABLE public.demo_sync_operations ADD CHECK (entity IN ('clientes','productos','proveedores','pedidos'));
-- guardar_pedido inserta las líneas en el orden del formulario.
ALTER TABLE public.pedido_lineas ADD COLUMN orden bigint GENERATED ALWAYS AS IDENTITY;

CREATE VIEW public.pedidos_demo WITH (security_invoker=true) AS
SELECT p.id, to_jsonb(p) || jsonb_build_object(
  'cliente', to_jsonb(c),
  'pedido_lineas', COALESCE((
    SELECT jsonb_agg(to_jsonb(l) || jsonb_build_object('producto', to_jsonb(pr), 'proveedor', to_jsonb(pv)) ORDER BY l.orden)
    FROM public.pedido_lineas l JOIN public.productos pr ON pr.id=l.producto_id
    JOIN public.proveedores pv ON pv.id=l.proveedor_id WHERE l.pedido_id=p.id
  ), '[]'::jsonb),
  'pagos_clientes', COALESCE((SELECT jsonb_agg(to_jsonb(pc) ORDER BY pc.fecha,pc.id)
    FROM public.pagos_clientes pc WHERE pc.pedido_id=p.id), '[]'::jsonb)
) AS detalle
FROM public.pedidos p JOIN public.clientes c ON c.id=p.cliente_id;
GRANT SELECT ON public.pedidos_demo TO anon, authenticated;

CREATE FUNCTION public.apply_pedido_change(p_operation_id uuid, p_record_id uuid, p_action text, p_payload jsonb)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  previous public.demo_sync_operations%ROWTYPE;
  original public.pedidos%ROWTYPE;
  header jsonb;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('create','update') OR
     coalesce(p_payload->>'estado','') NOT IN ('Impago','Cancelado') OR
     jsonb_typeof(p_payload->'lineas') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Cambio de pedido inválido';
  END IF;
  INSERT INTO public.demo_sync_operations(operation_id,entity,record_id,action,payload)
    VALUES (p_operation_id,'pedidos',p_record_id,p_action,p_payload)
    ON CONFLICT(operation_id) DO NOTHING;
  IF NOT FOUND THEN
    SELECT * INTO STRICT previous FROM public.demo_sync_operations WHERE operation_id=p_operation_id;
    IF (previous.entity,previous.record_id,previous.action,previous.payload)
        IS DISTINCT FROM ('pedidos'::text,p_record_id,p_action,p_payload) THEN
      RAISE EXCEPTION 'El identificador de operación ya se usó con otro contenido';
    END IF;
    RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_record_id::text,0));
  SELECT * INTO original FROM public.pedidos WHERE id=p_record_id FOR UPDATE;
  header := jsonb_build_object('id',p_record_id,'cliente_id',p_payload->'cliente_id',
    'fecha',p_payload->'fecha','notas',p_payload->'notas');
  IF original.id IS NULL THEN
    IF p_action <> 'create' THEN RAISE EXCEPTION 'El pedido ya no existe'; END IF;
    PERFORM public.guardar_pedido(header, p_payload->'lineas');
    UPDATE public.pedidos SET created_at=COALESCE((p_payload->>'created_at')::timestamptz,created_at) WHERE id=p_record_id;
  ELSE
    PERFORM public.guardar_pedido(header, p_payload->'lineas', p_record_id);
  END IF;
  IF p_payload->>'estado' = 'Cancelado' THEN PERFORM public.cancelar_pedido(p_record_id); END IF;
END $$;
REVOKE ALL ON FUNCTION public.apply_pedido_change(uuid,uuid,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.apply_pedido_change(uuid,uuid,text,jsonb) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
