import { proveedorRepository, IProveedorRepository } from '../repositories';
import { Proveedor, ProveedorInsert, ProveedorUpdate } from '../types/database.types';

export interface ProveedorValidationErrors {
  nombre?: string;
}

export class ProveedorService {
  private repo: IProveedorRepository;

  constructor(repo: IProveedorRepository = proveedorRepository) {
    this.repo = repo;
  }

  validate(data: Partial<ProveedorInsert | ProveedorUpdate>): {
    isValid: boolean;
    errors: ProveedorValidationErrors;
  } {
    const errors: ProveedorValidationErrors = {};

    if (data.nombre !== undefined) {
      if (!data.nombre || !data.nombre.trim()) {
        errors.nombre = 'El nombre del proveedor es obligatorio.';
      } else if (data.nombre.trim().length < 2) {
        errors.nombre = 'El nombre debe tener al menos 2 caracteres.';
      }
    }

    return {
      isValid: Object.keys(errors).length === 0,
      errors,
    };
  }

  async getAll(): Promise<Proveedor[]> {
    return this.repo.getAll();
  }

  async getById(id: string): Promise<Proveedor | null> {
    if (!id) throw new Error('ID de proveedor no proporcionado.');
    return this.repo.getById(id);
  }

  async search(query: string): Promise<Proveedor[]> {
    return this.repo.search(query);
  }

  async create(data: ProveedorInsert): Promise<Proveedor> {
    const { isValid, errors } = this.validate(data);
    if (!isValid) {
      throw new Error(Object.values(errors)[0]);
    }

    const existentes = await this.repo.search(data.nombre.trim());
    const duplicado = existentes.find(
      p => p.nombre.trim().toLowerCase() === data.nombre.trim().toLowerCase()
    );
    if (duplicado) {
      throw new Error(`Ya existe un proveedor con el nombre "${data.nombre.trim()}".`);
    }

    return this.repo.create({
      ...data,
      nombre: data.nombre.trim(),
      direccion: data.direccion?.trim() || null,
      saldo_centavos: 0,
    });
  }

  async update(id: string, data: ProveedorUpdate): Promise<Proveedor> {
    if (!id) throw new Error('ID de proveedor requerido para actualizar.');

    const { isValid, errors } = this.validate(data);
    if (!isValid) {
      throw new Error(Object.values(errors)[0]);
    }

    if (data.nombre) {
      const existentes = await this.repo.search(data.nombre.trim());
      const duplicado = existentes.find(
        p => p.id !== id && p.nombre.trim().toLowerCase() === data.nombre!.trim().toLowerCase()
      );
      if (duplicado) {
        throw new Error(`Ya existe otro proveedor con el nombre "${data.nombre.trim()}".`);
      }
    }

    return this.repo.update(id, {
      ...data,
      nombre: data.nombre ? data.nombre.trim() : undefined,
      direccion: data.direccion !== undefined ? data.direccion?.trim() || null : undefined,
    });
  }
}
