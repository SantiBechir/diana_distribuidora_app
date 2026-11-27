# Fase 4 · Pedidos y ganancias

Responsable del plan: Santi Bechir. Entrega para una sola persona en el navegador.

## Ejecutar la demo

1. Configurar `EXPO_PUBLIC_SUPABASE_URL` y `EXPO_PUBLIC_SUPABASE_ANON_KEY` en `.env`.
2. Para una base nueva, aplicar las migraciones de `supabase/migrations` en orden. En la demo existente ya se verificaron la sincronización de los catálogos y la migración `20261126000000_pedidos_offline.sql`. La migración inicial recrea tablas y corresponde exclusivamente a una base nueva.
3. Ejecutar `npm run web` y abrir la URL local en Chrome. Mantener el mismo origen al reabrir la pestaña para conservar SQLite. El servidor web local debe seguir activo durante la prueba sin internet.

## Recorrido para mostrar

- Desde Inicio → Pedidos, combinar cliente, estado y fechas. El listado incluye ambos días y conserva los filtros al volver del detalle.
- Crear un pedido con dos unidades, costo de $3.000 y venta de $5.000. Desde el detalle, elegir **Editar pedido**, editar la línea, cambiar a tres unidades, aplicar el cambio de línea y guardar el pedido.
- Comprobar $9.000 de costo, $15.000 de venta y $6.000 de ganancia. Desde el detalle se puede cancelar un pedido impago sin cobros. Buscarlo con el filtro **Cancelado** y consultar sus líneas.
- El costo y la venta sugeridos provienen del último pedido vigente del producto, por fecha del pedido y después por fecha de creación. Dentro del pedido cuenta la última línea cargada. Editar o cancelar actualiza la sugerencia. Si se cancela todo el historial, vuelven los precios de catálogo establecidos en el formulario del producto.
- Para probar sin conexión, abrir la app local, desconectar el acceso a Supabase y crear o editar un cliente, un producto, un proveedor y un pedido. Esperar a que Guardar vuelva al detalle antes de cerrar. Reabrir la pestaña, revisar los importes y recuperar la conexión. El número definitivo llega con la descarga del servidor.
- **Ver cambios** muestra la cola, el motivo de un rechazo y el reintento. Si el servidor ya registró un cobro, rechaza la edición o cancelación y conserva el pedido remoto. El dispositivo retiene su cambio fallido para revisión.

## Verificación del 26 de noviembre de 2026

- `npm run typecheck`, `npm test` y `npm run test:db`. El verificador PostgreSQL requiere PGlite en la ubicación indicada en la [entrega de fase 3](FASE3_ENTREGA.md).
- En SQLite se comprobaron los filtros combinados, la conservación de los identificadores al reabrir, la ganancia editada, la precedencia de precios, los pedidos con cobros y la espera por referencias pendientes.
- PostgreSQL aplicó las cuatro migraciones desde cero. Se comprobaron los recibos repetidos, la conservación de las líneas, la reversión completa ante una referencia inválida y el rechazo de cambios después de un cobro.
- En Chrome contra el Supabase de la demo se crearon y editaron los tres catálogos y un pedido con el acceso al servidor interrumpido. Al reabrir la pestaña persistieron las tres unidades y los importes. Se descartó la primera respuesta exitosa del servidor y se reintentó con el mismo identificador. Quedaron un solo pedido numerado, una línea, un recibo de esa operación y la cola vacía. Se confirmó después la cancelación conservando el detalle.
- En un segundo recorrido de Chrome con 12 clientes ficticios se comprobaron los últimos 10 y la búsqueda por CUIL del más antiguo. Un pedido con cobro parcial quedó sin acciones de edición o cancelación. Al cancelar el último pedido impago, el siguiente formulario y el catálogo mostraron el precio del pedido vigente anterior.
- El flujo de cobros, crédito y deuda por proveedor está documentado en la [entrega de fase 5](FASE5_ENTREGA.md).
- Los registros del ensayo en el Supabase de la demo llevan el prefijo `Demo F4 261126223050`. El pedido de prueba quedó cancelado.
