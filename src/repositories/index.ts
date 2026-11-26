// ==============================================================================
// CONTRATO DE REPOSITORIOS (FASE 1: ALE)
// 7 Entidades Oficiales según Diagrama de Diseño
// ==============================================================================

// Interfaces
export * from './interfaces/IClienteRepository';
export * from './interfaces/IProductoRepository';
export * from './interfaces/IProveedorRepository';
export * from './interfaces/IPedidoRepository';
export * from './interfaces/IPagoClienteRepository';
export * from './interfaces/IPagoProveedorRepository';

// Implementaciones Supabase
import { OfflineClienteRepository, OfflineProductoRepository, OfflineProveedorRepository } from './local/OfflineRepositories';
import { localStore } from '../offline/runtime';
import { randomUUID } from 'expo-crypto';
import { SupabasePedidoRepository } from './supabase/SupabasePedidoRepository';
import { SupabasePagoClienteRepository } from './supabase/SupabasePagoClienteRepository';
import { SupabasePagoProveedorRepository } from './supabase/SupabasePagoProveedorRepository';

import { IClienteRepository } from './interfaces/IClienteRepository';
import { IProductoRepository } from './interfaces/IProductoRepository';
import { IProveedorRepository } from './interfaces/IProveedorRepository';
import { IPedidoRepository } from './interfaces/IPedidoRepository';
import { IPagoClienteRepository } from './interfaces/IPagoClienteRepository';
import { IPagoProveedorRepository } from './interfaces/IPagoProveedorRepository';

// Instancias singleton exportadas para la aplicación
export const clienteRepository: IClienteRepository = new OfflineClienteRepository(localStore, randomUUID);
export const productoRepository: IProductoRepository = new OfflineProductoRepository(localStore, randomUUID);
export const proveedorRepository: IProveedorRepository = new OfflineProveedorRepository(localStore, randomUUID);
export const pedidoRepository: IPedidoRepository = new SupabasePedidoRepository();
export const pagoClienteRepository: IPagoClienteRepository = new SupabasePagoClienteRepository();
export const pagoProveedorRepository: IPagoProveedorRepository = new SupabasePagoProveedorRepository();
