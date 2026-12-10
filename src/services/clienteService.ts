import { clienteRepository, IClienteRepository } from '../repositories';
import { Cliente, ClienteInsert, ClienteUpdate } from '../types/database.types';

export interface ClienteValidationErrors {
  nombre?: string;
  cuil?: string;
  mail?: string;
  telefono?: string;
}

export class ClienteService {
  private repo: IClienteRepository;

  constructor(repo: IClienteRepository = clienteRepository) {
    this.repo = repo;
  }

  validate(data: Partial<ClienteInsert | ClienteUpdate>): {
    isValid: boolean;
    errors: ClienteValidationErrors;
  } {
    const errors: ClienteValidationErrors = {};

    if (data.nombre !== undefined) {
      if (!data.nombre || !data.nombre.trim()) {
        errors.nombre = 'El nombre es obligatorio.';
      } else if (data.nombre.trim().length < 2) {
        errors.nombre = 'El nombre debe tener al menos 2 caracteres.';
      }
    }

    if (data.cuil) {
      const cleanCuil = data.cuil.trim().replace(/[-\s]/g, '');
      if (cleanCuil.length > 0 && !/^\d{11}$/.test(cleanCuil)) {
        errors.cuil = 'El CUIL debe contener 11 dígitos numéricos (ej. 20-12345678-9).';
      }
    }

    if (data.mail) {
      const cleanMail = data.mail.trim();
      if (cleanMail.length > 0 && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanMail)) {
        errors.mail = 'El formato del correo electrónico no es válido.';
      }
    }

    if (data.telefono) {
      const cleanTel = data.telefono.trim();
      if (cleanTel.length > 0 && !/^[0-9+\s\-()]{6,20}$/.test(cleanTel)) {
        errors.telefono = 'El formato del teléfono no es válido.';
      }
    }

    return {
      isValid: Object.keys(errors).length === 0,
      errors,
    };
  }

  async getAll(): Promise<Cliente[]> {
    return this.repo.getAll();
  }

  async getById(id: string): Promise<Cliente | null> {
    if (!id) throw new Error('ID de cliente no proporcionado.');
    return this.repo.getById(id);
  }

  async search(query: string): Promise<Cliente[]> {
    return this.repo.search(query);
  }

  async create(data: ClienteInsert): Promise<Cliente> {
    const { isValid, errors } = this.validate(data);
    if (!isValid) {
      throw new Error(Object.values(errors)[0]);
    }

    let cuilFormateado = data.cuil?.trim() || null;
    if (cuilFormateado) {
      const clean = cuilFormateado.replace(/[-\s]/g, '');
      if (clean.length === 11) {
        cuilFormateado = `${clean.slice(0, 2)}-${clean.slice(2, 10)}-${clean.slice(10)}`;
      }
    }

    const nombreTrim = data.nombre.trim();
    const existentes = await this.repo.getAll();
    const duplicadoNombre = existentes.find(
      c => c.nombre.trim().toLocaleLowerCase('es-AR') === nombreTrim.toLocaleLowerCase('es-AR')
    );
    if (duplicadoNombre) {
      throw new Error(`Ya existe un cliente con el nombre "${nombreTrim}".`);
    }
    if (cuilFormateado) {
      const duplicadoCuil = existentes.find(c => c.cuil === cuilFormateado);
      if (duplicadoCuil) {
        throw new Error(`Ya existe un cliente con el CUIL "${cuilFormateado}".`);
      }
    }

    return this.repo.create({
      ...data,
      nombre: nombreTrim,
      cuil: cuilFormateado,
      mail: data.mail?.trim() || null,
      telefono: data.telefono?.trim() || null,
      direccion: data.direccion?.trim() || null,
      notas: data.notas?.trim() || null,
      tipo: data.tipo || 'Regular',
      saldo_centavos: 0,
    });
  }

  async update(id: string, data: ClienteUpdate): Promise<Cliente> {
    if (!id) throw new Error('ID de cliente requerido para actualizar.');

    const { isValid, errors } = this.validate(data);
    if (!isValid) {
      throw new Error(Object.values(errors)[0]);
    }

    let cuilFormateado = data.cuil !== undefined ? data.cuil?.trim() || null : undefined;
    if (cuilFormateado) {
      const clean = cuilFormateado.replace(/[-\s]/g, '');
      if (clean.length === 11) {
        cuilFormateado = `${clean.slice(0, 2)}-${clean.slice(2, 10)}-${clean.slice(10)}`;
      }
    }

    const nombreTrim = data.nombre !== undefined ? data.nombre.trim() : undefined;
    if (nombreTrim || cuilFormateado) {
      const existentes = await this.repo.getAll();
      if (nombreTrim) {
        const duplicadoNombre = existentes.find(
          c => c.id !== id && c.nombre.trim().toLocaleLowerCase('es-AR') === nombreTrim.toLocaleLowerCase('es-AR')
        );
        if (duplicadoNombre) {
          throw new Error(`Ya existe otro cliente con el nombre "${nombreTrim}".`);
        }
      }
      if (cuilFormateado) {
        const duplicadoCuil = existentes.find(c => c.id !== id && c.cuil === cuilFormateado);
        if (duplicadoCuil) {
          throw new Error(`Ya existe otro cliente con el CUIL "${cuilFormateado}".`);
        }
      }
    }

    return this.repo.update(id, {
      ...data,
      nombre: nombreTrim,
      cuil: cuilFormateado,
      mail: data.mail !== undefined ? data.mail?.trim() || null : undefined,
      telefono: data.telefono !== undefined ? data.telefono?.trim() || null : undefined,
      direccion: data.direccion !== undefined ? data.direccion?.trim() || null : undefined,
      notas: data.notas !== undefined ? data.notas?.trim() || null : undefined,
    });
  }
}
