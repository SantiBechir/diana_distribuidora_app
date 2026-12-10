-- Limpieza de esquema según Documentacion_SI.
-- Conserva exactamente las 7 entidades del Diagrama de Diseño
-- (clientes, productos, proveedores, pedidos, pedido_lineas, pagos_clientes, pagos_proveedores)
-- más la tabla técnica demo_sync_operations para idempotencia de sincronización offline (RF7).
-- Aplicar después de 20261126010000_finanzas.sql. No borra datos de negocio existentes.
BEGIN;

-- 1. Eliminar objetos de crédito e historial versionado de pagos
DROP FUNCTION IF EXISTS public.registrar_movimiento(uuid, jsonb);
DROP FUNCTION IF EXISTS public.apply_pedido_change(uuid, uuid, text, jsonb);
DROP FUNCTION IF EXISTS public.apply_pedido_fase4(uuid, uuid, text, jsonb);
DROP FUNCTION IF EXISTS public.actualizar_estados(uuid);
DROP FUNCTION IF EXISTS public.credito_disponible(uuid);
DROP TRIGGER IF EXISTS apertura_cliente ON public.clientes;
DROP TRIGGER IF EXISTS apertura_proveedor ON public.proveedores;
DROP FUNCTION IF EXISTS public.apertura_demo();
DROP VIEW IF EXISTS public.pagos_vigentes, public.cuentas_pedidos, public.cuentas_proveedores, public.pedidos_demo;
DROP TABLE IF EXISTS public.movimientos, public.credito_movimientos;

-- 2. Garantizar cobro_id obligatorio en pagos_clientes para agrupar cobros múltiples (RF4.1)
UPDATE public.pagos_clientes SET cobro_id = id WHERE cobro_id IS NULL;
ALTER TABLE public.pagos_clientes ALTER COLUMN cobro_id SET NOT NULL;

-- 3. Quitar columnas fuera del alcance del Diagrama de Diseño
ALTER TABLE public.clientes DROP COLUMN IF EXISTS saldo_inicial_centavos;
ALTER TABLE public.proveedores DROP COLUMN IF EXISTS saldo_inicial_centavos, DROP COLUMN IF EXISTS telefono;
ALTER TABLE public.pedidos DROP COLUMN IF EXISTS credito_original_centavos, DROP COLUMN IF EXISTS notas;
ALTER TABLE public.pagos_clientes DROP COLUMN IF EXISTS metodo_pago, DROP COLUMN IF EXISTS notas;
ALTER TABLE public.pagos_proveedores DROP COLUMN IF EXISTS metodo_pago, DROP COLUMN IF EXISTS notas;

-- 4. Recrear vista pedidos_demo sobre las columnas vigentes
CREATE VIEW public.pedidos_demo WITH (security_invoker = true) AS
SELECT p.id, to_jsonb(p) || jsonb_build_object(
  'cliente', to_jsonb(c),
  'pedido_lineas', COALESCE((
    SELECT jsonb_agg(to_jsonb(l) || jsonb_build_object('producto', to_jsonb(pr), 'proveedor', to_jsonb(pv)) ORDER BY l.orden)
    FROM public.pedido_lineas l
    JOIN public.productos pr ON pr.id = l.producto_id
    JOIN public.proveedores pv ON pv.id = l.proveedor_id
    WHERE l.pedido_id = p.id
  ), '[]'::jsonb),
  'pagos_clientes', COALESCE((
    SELECT jsonb_agg(to_jsonb(pc) ORDER BY pc.fecha, pc.id)
    FROM public.pagos_clientes pc
    WHERE pc.pedido_id = p.id
  ), '[]'::jsonb)
) AS detalle
FROM public.pedidos p
JOIN public.clientes c ON c.id = p.cliente_id;
GRANT SELECT ON public.pedidos_demo TO anon, authenticated;

-- 5. Ampliar entidades aceptadas en demo_sync_operations
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'public.demo_sync_operations'::regclass
             AND contype = 'c'
             AND pg_get_constraintdef(oid) LIKE '%entity%' LOOP
    EXECUTE format('ALTER TABLE public.demo_sync_operations DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE public.demo_sync_operations
  ADD CONSTRAINT demo_sync_operations_entity_check
  CHECK (entity IN ('clientes', 'productos', 'proveedores', 'pedidos', 'pagos_clientes', 'pagos_proveedores'));

-- 6. Funciones auxiliares de recálculo de estados y saldos sobre las 7 tablas
CREATE FUNCTION public.recalcular_cliente(cid uuid) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  UPDATE public.pedidos p SET estado = q.nuevo FROM (
    SELECT p2.id,
      CASE
        WHEN COALESCE(pag.total, 0) <= 0 THEN 'Impago'
        WHEN COALESCE(pag.total, 0) >= p2.total_centavos THEN 'Pagado'
        ELSE 'Pagado Parcialmente'
      END AS nuevo
    FROM public.pedidos p2
    LEFT JOIN (
      SELECT pedido_id, SUM(monto_centavos)::bigint AS total
      FROM public.pagos_clientes
      GROUP BY pedido_id
    ) pag ON pag.pedido_id = p2.id
    WHERE p2.cliente_id = cid AND p2.estado <> 'Cancelado'
  ) q
  WHERE p.id = q.id AND p.estado <> q.nuevo;

  UPDATE public.clientes c SET saldo_centavos = COALESCE((
    SELECT SUM(GREATEST(0, p.total_centavos - COALESCE(pag.total, 0)))::bigint
    FROM public.pedidos p
    LEFT JOIN (
      SELECT pedido_id, SUM(monto_centavos)::bigint AS total
      FROM public.pagos_clientes
      GROUP BY pedido_id
    ) pag ON pag.pedido_id = p.id
    WHERE p.cliente_id = cid AND p.estado <> 'Cancelado'
  ), 0)
  WHERE c.id = cid;
END $$;

CREATE FUNCTION public.recalcular_proveedor(vid uuid) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  UPDATE public.proveedores v SET saldo_centavos =
    COALESCE((
      SELECT SUM(l.subtotal_costo_centavos)::bigint
      FROM public.pedido_lineas l
      JOIN public.pedidos p ON p.id = l.pedido_id
      WHERE l.proveedor_id = vid AND p.estado <> 'Cancelado'
    ), 0)
    - COALESCE((
      SELECT SUM(pp.monto_centavos)::bigint
      FROM public.pagos_proveedores pp
      WHERE pp.proveedor_id = vid
    ), 0)
  WHERE v.id = vid;
END $$;

-- 7. Actualizar trigger y RPCs de pedidos y catálogos (sin notas ni telefono en proveedores)
CREATE OR REPLACE FUNCTION public.guard_pedido_changes() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.estado = 'Cancelado' AND NEW.estado <> OLD.estado THEN
    RAISE EXCEPTION 'No se puede reabrir un pedido cancelado';
  END IF;
  IF TG_OP = 'DELETE'
     OR (NEW.cliente_id, NEW.fecha, NEW.total_centavos, NEW.total_costo_centavos)
        IS DISTINCT FROM (OLD.cliente_id, OLD.fecha, OLD.total_centavos, OLD.total_costo_centavos)
     OR (NEW.estado = 'Cancelado' AND OLD.estado <> 'Cancelado') THEN
    IF OLD.estado <> 'Impago' OR EXISTS (SELECT 1 FROM public.pagos_clientes WHERE pedido_id = OLD.id) THEN
      RAISE EXCEPTION 'Solo se puede modificar o cancelar un pedido impago sin cobros';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.guardar_pedido(p_pedido jsonb, p_lineas jsonb DEFAULT NULL, p_id uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  pedido_uuid uuid;
  pedido_actual public.pedidos%ROWTYPE;
  linea jsonb;
  cantidad numeric;
  costo bigint;
  venta bigint;
  total_costo bigint := 0;
  total_venta bigint := 0;
BEGIN
  IF p_pedido IS NULL OR jsonb_typeof(p_pedido) <> 'object' THEN
    RAISE EXCEPTION 'Datos de pedido inválidos';
  END IF;
  IF p_pedido ? 'estado' AND p_pedido->>'estado' IS DISTINCT FROM 'Impago' THEN
    RAISE EXCEPTION 'El estado de pago no se modifica al guardar un pedido';
  END IF;
  IF p_id IS NULL THEN
    pedido_uuid := COALESCE((p_pedido->>'id')::uuid, gen_random_uuid());
    IF p_lineas IS NULL THEN RAISE EXCEPTION 'El pedido debe tener al menos una línea'; END IF;
  ELSE
    pedido_uuid := p_id;
    SELECT * INTO pedido_actual FROM public.pedidos WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Pedido inexistente'; END IF;
    IF pedido_actual.estado <> 'Impago' OR EXISTS (SELECT 1 FROM public.pagos_clientes WHERE pedido_id = p_id) THEN
      RAISE EXCEPTION 'Solo se puede modificar un pedido impago sin cobros';
    END IF;
  END IF;

  IF p_lineas IS NOT NULL THEN
    IF jsonb_typeof(p_lineas) <> 'array' THEN RAISE EXCEPTION 'Líneas inválidas'; END IF;
    IF jsonb_array_length(p_lineas) = 0 THEN RAISE EXCEPTION 'El pedido debe tener al menos una línea'; END IF;
    FOR linea IN SELECT value FROM jsonb_array_elements(p_lineas) LOOP
      cantidad := (linea->>'cantidad')::numeric;
      costo := (linea->>'precio_unit_costo_centavos')::bigint;
      venta := (linea->>'precio_unit_venta_centavos')::bigint;
      IF cantidad IS NULL OR cantidad <= 0 OR cantidad <> round(cantidad, 2)
         OR costo IS NULL OR costo < 0 OR venta IS NULL OR venta < 0 THEN
        RAISE EXCEPTION 'Cantidad o precios de línea inválidos';
      END IF;
      total_costo := total_costo + round(cantidad * costo)::bigint;
      total_venta := total_venta + round(cantidad * venta)::bigint;
    END LOOP;
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.pedidos (id, cliente_id, fecha, total_centavos, total_costo_centavos)
    VALUES (pedido_uuid, (p_pedido->>'cliente_id')::uuid,
            COALESCE((p_pedido->>'fecha')::timestamptz, now()),
            total_venta, total_costo);
  ELSE
    UPDATE public.pedidos SET
      cliente_id = CASE WHEN p_pedido ? 'cliente_id' THEN (p_pedido->>'cliente_id')::uuid ELSE cliente_id END,
      fecha = CASE WHEN p_pedido ? 'fecha' THEN (p_pedido->>'fecha')::timestamptz ELSE fecha END,
      total_centavos = CASE WHEN p_lineas IS NULL THEN total_centavos ELSE total_venta END,
      total_costo_centavos = CASE WHEN p_lineas IS NULL THEN total_costo_centavos ELSE total_costo END
    WHERE id = pedido_uuid;
    IF p_lineas IS NOT NULL THEN DELETE FROM public.pedido_lineas WHERE pedido_id = pedido_uuid; END IF;
  END IF;

  IF p_lineas IS NOT NULL THEN
    FOR linea IN SELECT value FROM jsonb_array_elements(p_lineas) LOOP
      INSERT INTO public.pedido_lineas (id, pedido_id, producto_id, proveedor_id, cantidad,
        precio_unit_costo_centavos, precio_unit_venta_centavos, subtotal_costo_centavos, subtotal_venta_centavos)
      VALUES (COALESCE((linea->>'id')::uuid, gen_random_uuid()), pedido_uuid,
        (linea->>'producto_id')::uuid, (linea->>'proveedor_id')::uuid, (linea->>'cantidad')::numeric,
        (linea->>'precio_unit_costo_centavos')::bigint, (linea->>'precio_unit_venta_centavos')::bigint,
        round((linea->>'cantidad')::numeric * (linea->>'precio_unit_costo_centavos')::bigint)::bigint,
        round((linea->>'cantidad')::numeric * (linea->>'precio_unit_venta_centavos')::bigint)::bigint);
    END LOOP;
  END IF;
  RETURN pedido_uuid;
END $$;

CREATE OR REPLACE FUNCTION public.apply_demo_change(
  p_operation_id uuid, p_entity text, p_record_id uuid, p_action text, p_payload jsonb
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  allowed text[];
  columns_sql text;
  values_sql text;
  updates_sql text;
  previous public.demo_sync_operations%ROWTYPE;
  inserted integer;
BEGIN
  CASE p_entity
    WHEN 'clientes' THEN allowed := ARRAY['nombre','cuil','direccion','telefono','mail','tipo','notas','saldo_centavos'];
    WHEN 'productos' THEN allowed := ARRAY['nombre','descripcion','unidad','precio_costo_centavos','precio_venta_centavos','activo'];
    WHEN 'proveedores' THEN allowed := ARRAY['nombre','direccion','saldo_centavos'];
    ELSE RAISE EXCEPTION 'Entidad de sincronización inválida';
  END CASE;
  IF p_operation_id IS NULL OR p_record_id IS NULL OR p_action IS NULL OR p_action NOT IN ('create','update','delete')
     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'Operación de sincronización inválida';
  END IF;
  IF p_action = 'create' THEN allowed := array_append(allowed, 'created_at'); END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key) WHERE NOT (key = ANY(allowed))) THEN
    RAISE EXCEPTION 'La operación contiene campos no permitidos';
  END IF;

  INSERT INTO public.demo_sync_operations(operation_id,entity,record_id,action,payload)
    VALUES (p_operation_id,p_entity,p_record_id,p_action,p_payload)
    ON CONFLICT(operation_id) DO NOTHING;
  GET DIAGNOSTICS inserted = ROW_COUNT;
  IF inserted = 0 THEN
    SELECT * INTO previous FROM public.demo_sync_operations WHERE operation_id = p_operation_id;
    IF (previous.entity,previous.record_id,previous.action,previous.payload)
       IS DISTINCT FROM (p_entity,p_record_id,p_action,p_payload) THEN
      RAISE EXCEPTION 'El identificador de operación ya se usó con otro contenido';
    END IF;
    RETURN;
  END IF;

  IF p_action = 'delete' THEN
    IF p_payload <> '{}'::jsonb THEN RAISE EXCEPTION 'La eliminación no admite campos'; END IF;
    EXECUTE format('DELETE FROM public.%I WHERE id = $1', p_entity) USING p_record_id;
    RETURN;
  END IF;
  IF p_payload = '{}'::jsonb THEN RAISE EXCEPTION 'No hay cambios para guardar'; END IF;
  SELECT string_agg(format('%I', key), ', ' ORDER BY key),
         string_agg(format('r.%I', key), ', ' ORDER BY key),
         string_agg(format('%I = r.%I', key, key), ', ' ORDER BY key)
    INTO columns_sql,values_sql,updates_sql FROM jsonb_object_keys(p_payload) AS k(key);

  IF p_action = 'create' THEN
    SELECT string_agg(format('%I = EXCLUDED.%I', key, key), ', ' ORDER BY key)
      INTO updates_sql FROM jsonb_object_keys(p_payload) AS k(key) WHERE key <> 'created_at';
    IF updates_sql IS NULL THEN RAISE EXCEPTION 'El alta no contiene datos'; END IF;
    EXECUTE format('INSERT INTO public.%1$I (id, %2$s) SELECT $1, %3$s FROM jsonb_populate_record(NULL::public.%1$I, $2) r
      ON CONFLICT(id) DO UPDATE SET %4$s', p_entity, columns_sql, values_sql, updates_sql) USING p_record_id,p_payload;
  ELSE
    EXECUTE format('UPDATE public.%1$I t SET %2$s FROM jsonb_populate_record(NULL::public.%1$I, $2) r WHERE t.id = $1',
      p_entity, updates_sql) USING p_record_id,p_payload;
    GET DIAGNOSTICS inserted = ROW_COUNT;
    IF inserted = 0 THEN RAISE EXCEPTION 'El registro fue eliminado del servidor. No se aplicó el cambio'; END IF;
  END IF;
END $$;

CREATE FUNCTION public.apply_pedido_change(p_operation_id uuid, p_record_id uuid, p_action text, p_payload jsonb)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  previous public.demo_sync_operations%ROWTYPE;
  original public.pedidos%ROWTYPE;
  header jsonb;
  proveedores_afectados uuid[];
  vid uuid;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('create', 'update') OR
     COALESCE(p_payload->>'estado', '') NOT IN ('Impago', 'Cancelado') OR
     jsonb_typeof(p_payload->'lineas') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Cambio de pedido inválido';
  END IF;

  PERFORM pg_advisory_xact_lock(510526);

  INSERT INTO public.demo_sync_operations(operation_id, entity, record_id, action, payload)
    VALUES (p_operation_id, 'pedidos', p_record_id, p_action, p_payload)
    ON CONFLICT(operation_id) DO NOTHING;
  IF NOT FOUND THEN
    SELECT * INTO STRICT previous FROM public.demo_sync_operations WHERE operation_id = p_operation_id;
    IF (previous.entity, previous.record_id, previous.action, previous.payload)
       IS DISTINCT FROM ('pedidos'::text, p_record_id, p_action, p_payload) THEN
      RAISE EXCEPTION 'El identificador de operación ya se usó con otro contenido';
    END IF;
    RETURN;
  END IF;

  SELECT * INTO original FROM public.pedidos WHERE id = p_record_id FOR UPDATE;
  SELECT ARRAY(
    SELECT DISTINCT proveedor_id FROM public.pedido_lineas WHERE pedido_id = p_record_id
  ) INTO proveedores_afectados;

  header := jsonb_build_object('id', p_record_id, 'cliente_id', p_payload->'cliente_id', 'fecha', p_payload->'fecha');
  IF original.id IS NULL THEN
    IF p_action <> 'create' THEN RAISE EXCEPTION 'El pedido ya no existe'; END IF;
    PERFORM public.guardar_pedido(header, p_payload->'lineas');
    UPDATE public.pedidos SET created_at = COALESCE((p_payload->>'created_at')::timestamptz, created_at) WHERE id = p_record_id;
  ELSE
    PERFORM public.guardar_pedido(header, p_payload->'lineas', p_record_id);
  END IF;

  IF p_payload->>'estado' = 'Cancelado' THEN
    PERFORM public.cancelar_pedido(p_record_id);
  END IF;

  PERFORM public.recalcular_cliente((p_payload->>'cliente_id')::uuid);
  IF original.cliente_id IS NOT NULL AND original.cliente_id IS DISTINCT FROM (p_payload->>'cliente_id')::uuid THEN
    PERFORM public.recalcular_cliente(original.cliente_id);
  END IF;

  SELECT ARRAY(
    SELECT DISTINCT x FROM unnest(
      COALESCE(proveedores_afectados, ARRAY[]::uuid[]) ||
      ARRAY(SELECT DISTINCT proveedor_id FROM public.pedido_lineas WHERE pedido_id = p_record_id)
    ) AS x
  ) INTO proveedores_afectados;

  FOREACH vid IN ARRAY COALESCE(proveedores_afectados, ARRAY[]::uuid[]) LOOP
    PERFORM public.recalcular_proveedor(vid);
    IF (SELECT saldo_centavos FROM public.proveedores WHERE id = vid) < 0 THEN
      RAISE EXCEPTION 'El cambio dejaría al proveedor con pagos superiores a su deuda';
    END IF;
  END LOOP;
END $$;

-- 8. RPCs directas de pagos sobre pagos_clientes y pagos_proveedores (sin crédito ni movimientos)
CREATE FUNCTION public.apply_pago_cliente_change(
  p_operation_id uuid, p_cobro_id uuid, p_action text, p_payload jsonb
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  previous public.demo_sync_operations%ROWTYPE;
  cid uuid;
  monto bigint;
  fecha_pago timestamptz;
  creado timestamptz;
  seleccion uuid[];
  faltante bigint;
  disponible bigint;
  aplicar bigint;
  reparto jsonb := '{}'::jsonb;
  r record;
BEGIN
  IF p_operation_id IS NULL OR p_cobro_id IS NULL OR p_action IS NULL OR p_action NOT IN ('create', 'update')
     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'Operación de cobro inválida';
  END IF;

  cid := (p_payload->>'cliente_id')::uuid;
  monto := (p_payload->>'monto_centavos')::bigint;
  fecha_pago := (p_payload->>'fecha')::timestamptz;
  creado := COALESCE((p_payload->>'created_at')::timestamptz, now());
  IF cid IS NULL OR monto IS NULL OR monto NOT BETWEEN 1 AND 9007199254740991
     OR fecha_pago IS NULL OR NOT isfinite(fecha_pago)
     OR jsonb_typeof(p_payload->'pedidos') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Datos de cobro inválidos';
  END IF;

  PERFORM pg_advisory_xact_lock(510526);

  INSERT INTO public.demo_sync_operations(operation_id, entity, record_id, action, payload)
    VALUES (p_operation_id, 'pagos_clientes', p_cobro_id, p_action, p_payload)
    ON CONFLICT(operation_id) DO NOTHING;
  IF NOT FOUND THEN
    SELECT * INTO STRICT previous FROM public.demo_sync_operations WHERE operation_id = p_operation_id;
    IF (previous.entity, previous.record_id, previous.action, previous.payload)
       IS DISTINCT FROM ('pagos_clientes'::text, p_cobro_id, p_action, p_payload) THEN
      RAISE EXCEPTION 'El identificador de operación ya se usó con otro contenido';
    END IF;
    RETURN;
  END IF;

  SELECT array_agg(DISTINCT x::uuid) INTO seleccion FROM jsonb_array_elements_text(p_payload->'pedidos') x;
  IF COALESCE(cardinality(seleccion), 0) = 0
     OR cardinality(seleccion) <> (
       SELECT count(*) FROM public.pedidos
       WHERE id = ANY(seleccion) AND cliente_id = cid AND estado <> 'Cancelado'
     ) THEN
    RAISE EXCEPTION 'Selección de pedidos inválida';
  END IF;

  faltante := monto;
  FOR r IN
    SELECT p.id, p.total_centavos,
      COALESCE((
        SELECT SUM(pc.monto_centavos)::bigint
        FROM public.pagos_clientes pc
        WHERE pc.pedido_id = p.id AND pc.cobro_id <> p_cobro_id
      ), 0) AS otros_pagos
    FROM public.pedidos p
    WHERE p.id = ANY(seleccion)
    ORDER BY p.fecha, p.created_at, p.id
  LOOP
    disponible := GREATEST(0, r.total_centavos - r.otros_pagos);
    aplicar := LEAST(faltante, disponible);
    IF aplicar > 0 THEN
      reparto := reparto || jsonb_build_object(r.id::text, aplicar);
      faltante := faltante - aplicar;
    END IF;
  END LOOP;

  IF reparto = '{}'::jsonb THEN
    RAISE EXCEPTION 'Elegí al menos un pedido con deuda';
  END IF;
  IF faltante > 0 THEN
    RAISE EXCEPTION 'El importe supera el saldo pendiente de los pedidos seleccionados';
  END IF;

  DELETE FROM public.pagos_clientes
  WHERE cobro_id = p_cobro_id AND NOT (reparto ? pedido_id::text);

  INSERT INTO public.pagos_clientes(id, cobro_id, cliente_id, pedido_id, monto_centavos, fecha, created_at)
  SELECT md5(p_cobro_id::text || key)::uuid, p_cobro_id, cid, key::uuid, value::bigint, fecha_pago, creado
  FROM jsonb_each_text(reparto)
  ON CONFLICT (cobro_id, pedido_id) DO UPDATE SET
    monto_centavos = EXCLUDED.monto_centavos,
    fecha = EXCLUDED.fecha;

  PERFORM public.recalcular_cliente(cid);
END $$;

CREATE FUNCTION public.apply_pago_proveedor_change(
  p_operation_id uuid, p_pago_id uuid, p_action text, p_payload jsonb
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  previous public.demo_sync_operations%ROWTYPE;
  vid uuid;
  monto bigint;
  fecha_pago timestamptz;
  creado timestamptz;
  costo_total bigint;
  otros_pagos bigint;
BEGIN
  IF p_operation_id IS NULL OR p_pago_id IS NULL OR p_action IS NULL OR p_action NOT IN ('create', 'update')
     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'Operación de pago a proveedor inválida';
  END IF;

  vid := (p_payload->>'proveedor_id')::uuid;
  monto := (p_payload->>'monto_centavos')::bigint;
  fecha_pago := (p_payload->>'fecha')::timestamptz;
  creado := COALESCE((p_payload->>'created_at')::timestamptz, now());
  IF vid IS NULL OR monto IS NULL OR monto NOT BETWEEN 1 AND 9007199254740991
     OR fecha_pago IS NULL OR NOT isfinite(fecha_pago) THEN
    RAISE EXCEPTION 'Datos de pago a proveedor inválidos';
  END IF;

  PERFORM pg_advisory_xact_lock(510526);

  INSERT INTO public.demo_sync_operations(operation_id, entity, record_id, action, payload)
    VALUES (p_operation_id, 'pagos_proveedores', p_pago_id, p_action, p_payload)
    ON CONFLICT(operation_id) DO NOTHING;
  IF NOT FOUND THEN
    SELECT * INTO STRICT previous FROM public.demo_sync_operations WHERE operation_id = p_operation_id;
    IF (previous.entity, previous.record_id, previous.action, previous.payload)
       IS DISTINCT FROM ('pagos_proveedores'::text, p_pago_id, p_action, p_payload) THEN
      RAISE EXCEPTION 'El identificador de operación ya se usó con otro contenido';
    END IF;
    RETURN;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.proveedores WHERE id = vid) THEN
    RAISE EXCEPTION 'Proveedor inexistente';
  END IF;

  SELECT COALESCE(SUM(l.subtotal_costo_centavos)::bigint, 0) INTO costo_total
  FROM public.pedido_lineas l
  JOIN public.pedidos p ON p.id = l.pedido_id
  WHERE l.proveedor_id = vid AND p.estado <> 'Cancelado';

  SELECT COALESCE(SUM(pp.monto_centavos)::bigint, 0) INTO otros_pagos
  FROM public.pagos_proveedores pp
  WHERE pp.proveedor_id = vid AND pp.id <> p_pago_id;

  IF monto > (costo_total - otros_pagos) THEN
    RAISE EXCEPTION 'El importe supera la deuda disponible del proveedor';
  END IF;

  INSERT INTO public.pagos_proveedores(id, proveedor_id, monto_centavos, fecha, created_at)
  VALUES (p_pago_id, vid, monto, fecha_pago, creado)
  ON CONFLICT (id) DO UPDATE SET
    monto_centavos = EXCLUDED.monto_centavos,
    fecha = EXCLUDED.fecha;

  PERFORM public.recalcular_proveedor(vid);
END $$;

-- 9. Permisos
REVOKE ALL ON FUNCTION public.recalcular_cliente(uuid), public.recalcular_proveedor(uuid),
  public.apply_pedido_change(uuid, uuid, text, jsonb),
  public.apply_pago_cliente_change(uuid, uuid, text, jsonb),
  public.apply_pago_proveedor_change(uuid, uuid, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.recalcular_cliente(uuid), public.recalcular_proveedor(uuid),
  public.apply_pedido_change(uuid, uuid, text, jsonb),
  public.apply_pago_cliente_change(uuid, uuid, text, jsonb),
  public.apply_pago_proveedor_change(uuid, uuid, text, jsonb) TO anon, authenticated;

-- 10. Recalcular saldos y estados sobre los datos existentes
SELECT public.recalcular_cliente(id) FROM public.clientes;
SELECT public.recalcular_proveedor(id) FROM public.proveedores;

NOTIFY pgrst, 'reload schema';
COMMIT;
