// Contratos de repositorios locales (SQLite + SyncEngine)
export * from './interfaces/IClienteRepository';
export * from './interfaces/IProductoRepository';
export * from './interfaces/IProveedorRepository';
export * from './interfaces/IPedidoRepository';

import { OfflineClienteRepository, OfflineProductoRepository, OfflineProveedorRepository } from './local/OfflineRepositories';
import { OfflinePedidoRepository } from './local/OfflinePedidoRepository';
import { localStore } from '../offline/runtime';
import { randomUUID } from 'expo-crypto';

import { IClienteRepository } from './interfaces/IClienteRepository';
import { IProductoRepository } from './interfaces/IProductoRepository';
import { IProveedorRepository } from './interfaces/IProveedorRepository';
import { IPedidoRepository } from './interfaces/IPedidoRepository';

export const clienteRepository: IClienteRepository = new OfflineClienteRepository(localStore, randomUUID);
export const productoRepository: IProductoRepository = new OfflineProductoRepository(localStore, randomUUID);
export const proveedorRepository: IProveedorRepository = new OfflineProveedorRepository(localStore, randomUUID);
export const pedidoRepository: IPedidoRepository = new OfflinePedidoRepository(localStore, randomUUID);
