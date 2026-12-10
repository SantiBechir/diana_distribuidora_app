-- Fase 3: recibos de sincronización para reintentar sin aplicar dos veces una operación.
-- Requiere la migración single_user_and_atomic_pedidos. No modifica datos existentes.
BEGIN;

CREATE TABLE public.demo_sync_operations (
  operation_id uuid PRIMARY KEY,
  entity text NOT NULL CHECK (entity IN ('clientes', 'productos', 'proveedores')),
  record_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('create', 'update', 'delete')),
  payload jsonb NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.demo_sync_operations ENABLE ROW LEVEL SECURITY;
CREATE POLICY demo_sync_operations_read ON public.demo_sync_operations FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY demo_sync_operations_insert ON public.demo_sync_operations FOR INSERT TO anon, authenticated WITH CHECK (true);
GRANT SELECT, INSERT ON public.demo_sync_operations TO anon, authenticated;

CREATE FUNCTION public.apply_demo_change(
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
    WHEN 'proveedores' THEN allowed := ARRAY['nombre','direccion','telefono','saldo_centavos'];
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
    -- La misma entidad pudo enviarse antes de combinar una edición local con su alta pendiente.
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
  -- Un error de permisos, datos o relaciones revierte también el recibo.
END $$;

REVOKE ALL ON FUNCTION public.apply_demo_change(uuid,text,uuid,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.apply_demo_change(uuid,text,uuid,text,jsonb) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
