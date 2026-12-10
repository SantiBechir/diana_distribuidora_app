import { Platform } from 'react-native';
import { File as ExpoFile, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import type { PedidoCompleto } from '../types/database.types';
import { archivoBoleta, bytesBoleta, descargarBoleta } from './boleta';

/**
 * Genera y exporta la boleta PDF de un pedido vigente (RF5):
 * - En Web: descarga el archivo PDF directamente en el navegador.
 * - En iOS y Android: guarda el PDF en caché local y abre la hoja nativa
 *   para guardarlo en Archivos, imprimirlo o compartirlo (ej. WhatsApp).
 */
export async function exportarBoletaPDF(pedido: PedidoCompleto): Promise<void> {
  if (Platform.OS === 'web') {
    descargarBoleta(archivoBoleta(pedido));
    return;
  }

  const { nombre, bytes } = bytesBoleta(pedido);
  const archivo = new ExpoFile(Paths.cache, nombre);
  archivo.create({ intermediates: true, overwrite: true });
  await archivo.write(bytes);

  const disponible = await Sharing.isAvailableAsync();
  if (!disponible) {
    throw new Error('Este dispositivo no permite exportar o compartir archivos PDF.');
  }

  const titulo = pedido.numero_pedido ? `Boleta Pedido #${pedido.numero_pedido}` : 'Boleta del pedido';
  await Sharing.shareAsync(archivo.uri, {
    mimeType: 'application/pdf',
    UTI: 'com.adobe.pdf',
    dialogTitle: titulo,
  });
}
