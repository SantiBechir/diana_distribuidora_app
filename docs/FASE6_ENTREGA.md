# Fase 6 · Boletas, informes y demo web

Responsable del plan — Santi Gavino. Demo para una persona en Chrome.

## Plan ejecutado

1. Generar la boleta PDF desde el detalle del pedido, usando las líneas y los precios guardados en SQLite.
2. Incorporar informes de ganancia bruta por período, pedidos con saldo pendiente y deuda por proveedor.
3. Ensayar el recorrido con pedidos, cobros, crédito y pagos a proveedores. Desconectar la app, reabrirla, recuperar la conexión y verificar el estado en Supabase.
4. Medir la consulta de precios, la carga de una línea y la descarga de la boleta. Comprobar la lectura del PDF y la paginación de pedidos largos.

## Preparar la demo

1. Instalar las dependencias con `npm ci`. Conservar `.env` con la URL y la clave pública del Supabase de la demo. Una base nueva usa las migraciones del repositorio en orden, seguidas de `supabase/seed.sql`.
2. Ejecutar `npm run web`, abrir Chrome en la URL local de Expo y esperar **Sincronizado**. Mantener Expo abierto y usar la misma URL si se cierra la pestaña.
3. En **Informes**, revisar la ganancia bruta del mes y cambiar el rango. El período usa la fecha comercial en Buenos Aires e incluye ambos extremos. Se cuentan pedidos vigentes por fecha de pedido, independientemente de cuándo se cobren.
4. En **Pedidos impagos**, abrir un pedido con saldo para ver su detalle. La lista incluye pagos parciales y muestra el importe que queda tras descontar cobros y crédito. En **Deuda por proveedor**, abrir una cuenta para ver el saldo inicial, la mercadería y los pagos.
5. Desde el detalle de un pedido vigente, elegir **Descargar boleta PDF**. La boleta muestra cliente, fecha, productos, cantidades, precios de venta, subtotales y total. Si el navegador permite compartir archivos, también aparece **Compartir boleta**. En Chrome de escritorio se puede descargar el archivo y adjuntarlo.
6. Para demostrar la sincronización, cortar internet con Expo local activo. Crear un pedido, cobrarlo con excedente y crear otro que consuma ese crédito. Descargar su boleta, cerrar la pestaña, reabrir la misma URL y volver a conectar. La cola debe vaciarse y el pedido debe recibir su numeración definitiva.

El [recorrido de pagos y crédito](FASE5_ENTREGA.md) detalla los montos y la corrección del cobro. Los PDF de pedidos pendientes de sincronizar llevan su UUID para que se puedan identificar antes de recibir el número del servidor.

## Verificación del 26 de noviembre de 2026

- Pasaron TypeScript, 17 pruebas automatizadas, 61 comprobaciones de PostgreSQL y la exportación web de Expo.
- El ensayo en Chrome dejó datos con el prefijo `Demo F6 261127020910`. Se crearon dos pedidos y se registraron el cobro, su corrección y un pago a proveedor con Supabase inaccesible. Tras cerrar, reabrir y reconectar, el reintento del cobro conservó un solo registro. La venta pendiente quedó en $4.000 y la cuenta del proveedor en $6.000.
- Con la conexión de Chrome desactivada se abrieron los tres informes y se descargó la boleta del pedido #7 por $5.000. La prueba de compartir verificó la entrega del PDF a una implementación simulada de Web Share. Se revisó el PDF descargado y se renderizó otro de 42 líneas para comprobar el total, los acentos y los saltos de página.
- Tiempos observados en Chrome en esta máquina. Consulta de precio sugerido, 63–88 ms. Agregar una línea, 40–44 ms. Apertura de ganancia, 95 ms. Descarga de boleta, 53 ms. Las acciones frecuentes quedaron por debajo de 1 s y la descarga por debajo de 5 s.
