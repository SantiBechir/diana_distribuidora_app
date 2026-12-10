-- Agrega la unidad 'Cajón' a los valores permitidos en productos.
BEGIN;

DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'public.productos'::regclass
             AND contype = 'c'
             AND pg_get_constraintdef(oid) LIKE '%unidad%' LOOP
    EXECUTE format('ALTER TABLE public.productos DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE public.productos
  ADD CONSTRAINT productos_unidad_check
  CHECK (unidad IN ('Kg', 'Bolsa', 'Cajón', 'Unidad'));

NOTIFY pgrst, 'reload schema';
COMMIT;
