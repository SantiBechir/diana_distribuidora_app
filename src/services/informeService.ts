import { localStore } from '../offline/runtime';
import { armarInformes } from '../utils/informes';

export async function cargarInformes() {
  return armarInformes(await localStore.finanzas());
}
