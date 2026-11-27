# Fase 3: almacenamiento local y sincronización

Implementación del 4 de noviembre de 2026. Responsable original del plan: Santi Gavino.

## Cierre de la demo web · 26 de noviembre de 2026

Se confirmó la migración en el Supabase de la demo. Desde Chrome se crearon y editaron un cliente, un producto y un proveedor sin acceso al servidor. Se cerró y reabrió la pestaña en el mismo origen y se recuperó la conexión. La cola quedó vacía y se comprobó en Supabase que cada catálogo conservó un registro con sus valores finales. Clientes muestra los últimos 10 por fecha de alta y la búsqueda por nombre o CUIL recorre todo el catálogo.

Los resultados de pedidos y el recorrido para la presentación están en [Pedidos y ganancias](PEDIDOS_ALTA.md).

## Alcance implementado

- Clientes, productos y proveedores usan repositorios locales sobre SQLite. Las pantallas y servicios conservan sus contratos.
- Lectura, búsquedas, altas, ediciones, archivado y restauración de productos funcionan con los datos del dispositivo, sin esperar a Supabase.
- Cada cambio guarda el registro y la cola juntos en una transacción SQLite. La cola y sus errores sobreviven al cierre de la app.
- UUID de registro generado en el dispositivo y UUID estable por operación. Las ediciones sucesivas de un mismo registro pendiente se combinan. Una edición durante un envío conserva una operación nueva, que la respuesta anterior no puede confirmar por accidente.
- Sincronización al iniciar, recuperar conexión, volver al primer plano y después de cambios locales. Mientras la app está activa se comprueba nuevamente cada 15 segundos. Los errores temporales conservan la cola y usan espera creciente hasta 60 segundos; errores de datos/permisos quedan marcados para revisión y reintento manual.
- Se envían cambios antes de descargar los tres catálogos. La descarga se pagina y solo se incorpora si las tres consultas se completan. No borra ni reemplaza registros con cambios locales pendientes o posteriores al inicio de la descarga.
- Barra de estado, detalle de cola con motivos de error e intentos, botón para reintentar y distintivos por registro en listas y detalles. Las vistas abiertas se actualizan cuando cambia SQLite.
- Los seis formularios vuelven al guardar localmente y muestran errores también en web. Archivado, restauración y advertencia de pérdida tienen confirmación compatible con web e iOS.

La app sigue siendo para una sola usuaria y no crea sesiones ni identidades. Una primera apertura sin internet puede crear datos locales; para disponer de los registros que ya existan en Supabase hay que completar una primera descarga. Reinstalar la app o borrar el almacenamiento del navegador elimina los datos locales que no se hayan enviado.

## Instalación y migración

Las dependencias se incorporaron con Expo CLI para el SDK 57 que ya usa el proyecto: `expo-sqlite`, `expo-network` y `expo-crypto`. El plan mencionaba documentación del SDK 54; no se cambió el SDK del proyecto.

1. En Supabase, abrir **SQL Editor → New query**.
2. Ejecutar una sola vez **`supabase/migrations/20261104000000_offline_sync.sql`**. Requiere las dos migraciones anteriores. No vuelve a crear ni vacía las tablas de negocio.
3. Reiniciar Expo para que tome los módulos y la configuración de Metro:

```powershell
npm install
npm start -- --clear
```

Si la app usa una compilación nativa propia, reconstruirla para incluir los nuevos módulos. En Expo Go debe usarse una versión compatible con el SDK del proyecto.

La migración añade `demo_sync_operations` y la RPC `apply_demo_change`. El cambio de negocio y su recibo se guardan en la misma transacción PostgreSQL. Si una respuesta se pierde después del commit, el cliente repite el mismo identificador y el servidor reconoce que ya lo aplicó. Reutilizar el identificador con otro contenido se rechaza. La RPC solo acepta las tres entidades y sus campos permitidos; los pedidos/pagos conservan sus interfaces actuales.

Si aún no se aplicó la migración, se puede guardar localmente, pero los envíos se muestran fallidos con una indicación de actualizar el servidor. Después de aplicarla, usar **Ver cambios → Sincronizar y reintentar**.

## Decisiones y límites

- SQLite guarda filas JSON canónicas y una cola persistente. Los importes continúan en centavos; los campos de conveniencia en pesos se calculan al leer, sin enviarlos a la base.
- Todas las operaciones sobre la conexión pasan por un serializador. Esto evita que una lectura o escritura ajena termine dentro de una transacción asíncrona en web.
- Una edición envía solo los campos modificados. Editar el nombre no reemplaza un saldo más reciente del servidor. Si dos dispositivos modifican el mismo campo sin conexión, prevalece el último cambio que se sincroniza; no hay resolución interactiva de conflictos entre dispositivos.
- Los errores definitivos no eliminan el cambio ni revierten silenciosamente la información local. Se muestran y pueden reintentarse o corregirse editando el registro. No se incluye un botón para descartar cambios pendientes.
- Los registros eliminados del servidor desaparecen de la copia local si no tienen cambios pendientes. Si hay una edición pendiente de un registro eliminado, el servidor la rechaza y la cola informa el conflicto.
- La fase 4 extendió la cola a los pedidos completos. Antes de enviar cada pedido se sincronizan sus referencias. Los pagos corresponden a la fase 5.
- Para esta fase, los detalles de cliente/proveedor cargan primero su información local y consultan pedidos/pagos por separado. Una consulta remota fallida no bloquea la edición del módulo local.
- No hay ejecución de sincronización con la app cerrada. Los cambios se reanudan al abrirla o volver al primer plano.

## Web

`metro.config.js` añade el recurso `.wasm` y los encabezados requeridos por `SharedArrayBuffer`. Reiniciar Metro es necesario después de añadir este archivo. Un servidor de una exportación estática debe enviar:

```text
Cross-Origin-Embedder-Policy: credentialless
Cross-Origin-Opener-Policy: same-origin
```

En web SQLite persiste por origen del navegador mediante OPFS. Mantener la misma URL/puerto para reutilizar la misma copia. La versión web debe poder cargar primero su HTML/JavaScript: esta entrega no la convierte en una PWA instalable. En iOS el bundle de la app está instalado y SQLite guarda su archivo local. La conexión cambia por eventos del dispositivo; si hay red pero Supabase no responde, se informa un error de servidor y se conserva la cola.

## Verificaciones ejecutadas

```powershell
npm run typecheck
npm test
# Preparación aislada para verificar PostgreSQL; no es dependencia de la app:
npm install --prefix .tmp/db-verification @electric-sql/pglite@0.5.14 --no-save --no-package-lock --ignore-scripts
npm run test:db
```

`npm test` usa SQLite real mediante `node:sqlite` (Node 24) y el núcleo de producción. Ocho casos comprueban:

1. Crear/editar los tres módulos, buscar por CUIL, archivar, cerrar la base, reabrir el mismo archivo y sincronizar conservando UUID y datos.
2. Revertir registro y cola juntos ante un fallo de escritura.
3. Cortar la respuesta después del commit remoto, reiniciar y repetir la misma operación sin duplicar.
4. Editar mientras un envío está en curso, sin perder ni confirmar antes de tiempo la nueva edición.
5. Proteger datos pendientes y posteriores al comienzo de una descarga, y reflejar eliminaciones remotas de datos limpios.
6. Conservar errores definitivos visibles y poder corregir/reintentar.
7. Preservar saldos del servidor al editar otros campos.
8. Eliminar un alta pendiente incluso si su primer envío remoto llegó antes del corte.

`npm run test:db` aplica las tres migraciones a PostgreSQL embebido y ejecuta 29 comprobaciones de recibos, reintentos, validación de campos, rollback, archivado/restauración y relaciones. Solo se omiten las declaraciones de extensiones de la migración histórica, porque PGlite incluye `gen_random_uuid()` en su motor.

También se completó la exportación web de Expo con el worker y WebAssembly de SQLite. En navegador, contra un servidor local aislado con datos ficticios y respuestas HTTP 503, se crearon y editaron clientes, se creó y archivó un producto y se creó un proveedor. Al cerrar y reabrir la pestaña se conservaron los registros y la cola. Al habilitar ese servidor se sincronizó un único registro por entidad con el nombre actualizado y el producto archivado, quedando cero pendientes y cero errores. Esta prueba no escribió en el Supabase del proyecto.

La aceptación para la presentación se realizó en navegador y se documenta al inicio de esta entrega.

## Recorrido de aceptación en dispositivo

1. Con internet, abrir la app y esperar **Sincronizado**. Verificar que aparecen los datos existentes.
2. Activar modo avión. Crear un cliente, un producto y un proveedor; editarlos y archivar/restaurar el producto. Verificar los distintivos pendientes.
3. Cerrar por completo y reabrir la app sin internet. Revisar valores y cola.
4. Recuperar internet. Verificar que la cola se vacía y que cada UUID existe una sola vez en Supabase.
5. Repetir un corte durante un envío y usar el reintento manual. Para un fallo de datos, verificar que la cola conserva el motivo y no informa éxito.

Fuentes de configuración: [SQLite SDK 57](https://docs.expo.dev/versions/v57.0.0/sdk/sqlite/), [Network](https://docs.expo.dev/versions/latest/sdk/network/), [Crypto SDK 57](https://docs.expo.dev/versions/v57.0.0/sdk/crypto/).
