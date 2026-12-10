import { jsPDF } from 'jspdf';
import type { PedidoCompleto } from '../types/database.types';
import { formatCentavos } from './money';

const fechaBoleta = new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', dateStyle: 'short' });
const cantidadBoleta = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2, useGrouping: false });
const verde = '#1B5E20';
const texto = '#1F2937';
const ancho = 210;
const margen = 18;
const fondoTabla = '#EDF5EE';
const finalContenido = 270;
const altoLinea = 4.8;

// Helvetica incorporada admite WinAnsi, incluidos los acentos usados en castellano.
function textoPDF(valor: string) {
  return valor.normalize('NFC').replace(/\s+/g, ' ').trim().replace(/[^\x20-\x7E\xA0-\xFF–—‘’“”€]/gu, '?');
}

export function referenciaBoleta(pedido: PedidoCompleto): string {
  if (pedido.estado === 'Cancelado') throw new Error('El pedido está cancelado.');
  return pedido.numero_pedido ? String(pedido.numero_pedido) : pedido.id;
}

export function nombreArchivoBoleta(pedido: PedidoCompleto): string {
  const referencia = referenciaBoleta(pedido).replace(/[^a-zA-Z0-9_-]/g, '_');
  return `boleta-${referencia}.pdf`;
}

export function bytesBoleta(pedido: PedidoCompleto): { nombre: string; bytes: Uint8Array } {
  const referencia = referenciaBoleta(pedido);
  const nombre = nombreArchivoBoleta(pedido);
  const buffer = generarBoleta(pedido, referencia).output('arraybuffer');
  return { nombre, bytes: new Uint8Array(buffer) };
}

export function archivoBoleta(pedido: PedidoCompleto) {
  const referencia = referenciaBoleta(pedido);
  const nombre = nombreArchivoBoleta(pedido);
  return new File([generarBoleta(pedido, referencia).output('arraybuffer')], nombre, { type: 'application/pdf' });
}

export function generarBoleta(pedido: PedidoCompleto, referencia: string) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  doc.setProperties({ title: `Boleta - ${referencia}`, author: 'Diana Distribuidora' });
  const derecha = ancho - margen;
  const nuevoEncabezado = () => {
    doc.setTextColor(verde).setFont('helvetica', 'bold').setFontSize(13);
    doc.text('DIANA DISTRIBUIDORA', margen, 22);
    doc.setTextColor(texto).setFont('helvetica', 'normal').setFontSize(10);
    doc.text(`Pedido ${pedido.numero_pedido ? '#' : ''}${referencia}`, derecha, 22, { align: 'right' });
    doc.setDrawColor(verde).setLineWidth(0.55).line(margen, 27, derecha, 27);
  };
  const columnas = (y: number) => {
    doc.setFillColor(fondoTabla).rect(margen, y, derecha - margen, 10, 'F');
    doc.setTextColor(verde).setFont('helvetica', 'bold').setFontSize(9);
    doc.text('Producto', margen + 3, y + 6.5);
    doc.text('Cantidad', 116, y + 6.5, { align: 'right' });
    doc.text('Precio unitario', 152, y + 6.5, { align: 'right' });
    doc.text('Subtotal', derecha - 3, y + 6.5, { align: 'right' });
    return y + 10;
  };
  const textoAlineado = (valor: string, x: number, y: number, espacio: number, tamaño = 10) => {
    doc.setFontSize(tamaño);
    const anchoTexto = doc.getTextWidth(valor);
    if (anchoTexto > espacio) doc.setFontSize(tamaño * espacio / anchoTexto);
    doc.text(valor, x, y, { align: 'right' });
    doc.setFontSize(tamaño);
  };
  nuevoEncabezado();
  doc.setFont('helvetica', 'bold').setFontSize(25).text('Boleta del pedido', margen, 43);
  doc.setFont('helvetica', 'normal').setFontSize(11);
  const cliente: string[] = doc.splitTextToSize(`Cliente: ${textoPDF(pedido.cliente.nombre)}`, derecha - margen);
  let y = 53;
  for (const renglon of cliente) {
    if (y >= finalContenido) {
      doc.addPage();
      nuevoEncabezado();
      doc.setFontSize(11);
      y = 37;
    }
    doc.text(renglon, margen, y);
    y += altoLinea;
  }
  if (y + 25 > finalContenido) {
    doc.addPage();
    nuevoEncabezado();
    y = 37;
  } else {
    y += 3;
  }
  doc.text(`Fecha: ${fechaBoleta.format(new Date(pedido.fecha))}`, margen, y);
  y = columnas(y + 7);

  for (const linea of pedido.pedido_lineas) {
    doc.setFont('helvetica', 'normal').setFontSize(10);
    const nombre: string[] = doc.splitTextToSize(textoPDF(linea.producto.nombre), 68);
    // El formulario no impone un máximo de caracteres al nombre.
    for (let inicio = 0; inicio < nombre.length;) {
      if (y + 6 + altoLinea > finalContenido) {
        doc.addPage();
        nuevoEncabezado();
        y = columnas(34);
      }
      doc.setTextColor(texto).setFont('helvetica', 'normal').setFontSize(10);
      const caben = Math.floor((finalContenido - y - 6) / altoLinea);
      const fragmento = nombre.slice(inicio, inicio + caben);
      doc.text(fragmento, margen + 3, y + 6, { lineHeightFactor: 1.36 });
      if (inicio === 0) {
        textoAlineado(`${cantidadBoleta.format(linea.cantidad)} ${textoPDF(linea.producto.unidad)}`, 116, y + 6, 24);
        textoAlineado(formatCentavos(linea.precio_unit_venta_centavos), 152, y + 6, 33);
        textoAlineado(formatCentavos(linea.subtotal_venta_centavos), derecha - 3, y + 6, 34);
      }
      y += 6 + altoLinea * fragmento.length;
      doc.setDrawColor('#DBE4DC').setLineWidth(0.18).line(margen, y, derecha, y);
      inicio += fragmento.length;
    }
  }

  if (y + 24 > finalContenido) {
    doc.addPage();
    nuevoEncabezado();
    y = 32;
  }
  doc.setFillColor(fondoTabla).rect(105, y + 7, derecha - 105, 15, 'F');
  doc.setFont('helvetica', 'bold').setFontSize(12).setTextColor(verde);
  doc.text('Total', 110, y + 16.5);
  textoAlineado(formatCentavos(pedido.total_centavos), derecha - 4, y + 16.5, 58, 12);
  const paginas = doc.getNumberOfPages();
  for (let pagina = 1; pagina <= paginas; pagina++) {
    doc.setPage(pagina).setFont('helvetica', 'normal').setFontSize(9).setTextColor('#59665D');
    doc.text('Comprobante de pedido', margen, 283);
    doc.text(`Página ${pagina} de ${paginas}`, derecha, 283, { align: 'right' });
  }
  return doc;
}

export function descargarBoleta(archivo: File) {
  const url = URL.createObjectURL(archivo);
  const enlace = document.createElement('a');
  enlace.href = url;
  enlace.download = archivo.name;
  document.body.appendChild(enlace);
  enlace.click();
  enlace.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
