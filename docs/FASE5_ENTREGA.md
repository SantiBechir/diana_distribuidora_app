# Fase 5 · Cobros, crédito y pagos a proveedores

Responsable del plan: Ale. Demo web para una persona. Verificación del 26 de noviembre de 2026.

## Mostrar la demo

Ejecutar `npm run web` con el proyecto Supabase configurado en `.env`. Abrir **Inicio → Pagos**. Los datos del recorrido comprobado llevan el prefijo **Demo F5 261127015557**.

1. En **Cobros de clientes**, buscar el cliente por nombre o CUIL. Su cuenta muestra deuda y crédito disponible por separado. Los últimos cinco cobros se ordenan por fecha. Abrir el de $11.000 para consultar el registro inicial de $12.000 y su corrección.
2. Para ensayar un cobro nuevo, elegir uno o más pedidos pendientes. Revisar el reparto por antigüedad, el saldo de cada boleta y el excedente antes de confirmar. Desde el detalle de un pedido, **Cargar cobro** lo deja seleccionado.
3. Un cobro de $12.000 sobre una venta de $10.000 genera $2.000 de crédito. Al crear una venta de $5.000 se aplican esos $2.000 y quedan $3.000 pendientes. Corregir el cobro a $11.000 revierte $1.000 de crédito aplicado y deja $4.000 pendientes en la segunda venta. La vista previa identifica el pedido afectado. El historial conserva ambas versiones.
4. En **Pagos a proveedores**, abrir la cuenta del proveedor del ensayo. Los dos pedidos suman $10.000 de mercadería al costo. Un pago de $4.000 deja $6.000 de deuda. La app rechaza $6.001 y permite corregir el pago anterior considerando el importe ya pagado.
5. Para ensayar la reconexión, mantener el servidor web local activo y la misma URL, cortar el acceso a Supabase, guardar y esperar a que la app vuelva al detalle. Cerrar y reabrir la pestaña, restablecer la conexión y consultar **Ver cambios**. El crédito cubierto, el dinero imputado y el pendiente se consultan en el pedido.

## Persistencia y migración

- La demo tiene aplicada `20261126010000_finanzas.sql`. Una base nueva se prepara aplicando todas las migraciones en orden y luego `supabase/seed.sql`.
- Cada cobro tiene un UUID de grupo. Cada corrección agrega una versión inmutable. Los pagos de clientes vinculan el cobro con cada pedido cubierto. Los movimientos de crédito guardan generación, aplicación y reversión. La fecha del pedido, seguida de su creación e ID, define el orden de reparto.
- La deuda del proveedor se calcula como saldo inicial más costo de sus líneas vigentes menos pagos. La cancelación o modificación de un pedido se rechaza si produciría un adelanto. La deuda y el crédito de clientes se calculan desde sus pedidos, cobros y movimientos.
- La migración conserva los UUID de pagos históricos y reconoce la semilla anterior. Si señala un saldo ambiguo, identificar el saldo **de apertura** a partir de los comprobantes. En la misma sesión SQL, antes de volver a ejecutar la migración, usar `SELECT set_config('diana.aperturas', '{"UUID_DE_LA_CUENTA": IMPORTE_EN_CENTAVOS}', false);` sustituyendo los dos valores. Una excepción revierte la migración completa.
- Al actualizar una instalación con SQLite de la fase 4 hay que conectarla una vez para descargar las cuentas. La actualización conserva los registros y las operaciones pendientes.
- Cada envío financiero mantiene su UUID. El servidor revalida y guarda la operación completa en una transacción. Si cambió el reparto o la deuda disponible, **Ver cambios** conserva el intento y muestra el rechazo. Las operaciones posteriores de las cuentas afectadas esperan mientras se revisa el conflicto.

## Verificación

- `npm run typecheck`, `npm test` y `npm run test:db`. El verificador PostgreSQL utiliza la instalación aislada de PGlite indicada en la entrega de fase 3.
- SQLite y PostgreSQL cubren cobros parciales y agrupados, exceso, corrección con crédito utilizado, límites por proveedor, edición de pagos, conservación de la cola y reintentos. La migración desde la semilla anterior conserva $14.000 de deuda del cliente y $17.000 del proveedor, además del UUID de la seña. También se verificó la semilla en una instalación nueva.
- En Chrome se crearon los dos pedidos, el cobro, la corrección y el pago al proveedor sin acceso al servidor. Se cerró y reabrió la pestaña. Al reconectar se descartó la primera respuesta exitosa del cobro. El reintento mantuvo un único registro de esa versión. Supabase confirmó los dos pedidos, el crédito aplicado de $1.000 y la deuda de $6.000 con el proveedor.
