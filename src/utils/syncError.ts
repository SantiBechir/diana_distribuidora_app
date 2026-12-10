export interface SyncErrorDisplay {
  titulo: string;
  detalle: string;
  esConexion: boolean;
}

const NETWORK_ERROR_PATTERNS = [
  /failed to fetch/i,
  /network request failed/i,
  /load failed/i,
  /networkerror/i,
  /fetch failed/i,
  /err_network/i,
  /err_internet_disconnected/i,
  /econnrefused/i,
  /enotfound/i,
  /etimedout/i,
  /socket hang up/i,
  /the internet connection appears to be offline/i,
];

const TIMEOUT_ERROR_PATTERNS = [
  /aborterror/i,
  /signal is aborted/i,
  /aborted/i,
  /timeout/i,
  /timed out/i,
];

const SERVER_UNAVAILABLE_PATTERNS = [
  /bad gateway/i,
  /service unavailable/i,
  /gateway timeout/i,
  /internal server error/i,
];

export function esErrorDeConexion(message: string | null | undefined): boolean {
  const texto = (message ?? '').trim();
  if (!texto) return false;
  return (
    NETWORK_ERROR_PATTERNS.some(p => p.test(texto)) ||
    TIMEOUT_ERROR_PATTERNS.some(p => p.test(texto)) ||
    SERVER_UNAVAILABLE_PATTERNS.some(p => p.test(texto))
  );
}

export function formatearErrorSincronizacion(raw: string | null | undefined): SyncErrorDisplay {
  const texto = (raw ?? '').trim();

  if (
    !texto ||
    NETWORK_ERROR_PATTERNS.some(p => p.test(texto)) ||
    texto.startsWith('Sin conexión con el servidor')
  ) {
    return {
      titulo: 'Sin conexión con el servidor',
      detalle: 'Tus datos siguen guardados en el dispositivo y se sincronizarán al recuperar conexión.',
      esConexion: true,
    };
  }

  if (
    TIMEOUT_ERROR_PATTERNS.some(p => p.test(texto)) ||
    texto.startsWith('La conexión tardó demasiado')
  ) {
    return {
      titulo: 'La conexión tardó demasiado',
      detalle: 'No pudimos sincronizar ahora. Tus cambios siguen guardados localmente.',
      esConexion: true,
    };
  }

  if (
    SERVER_UNAVAILABLE_PATTERNS.some(p => p.test(texto)) ||
    texto.startsWith('Servidor temporalmente no disponible')
  ) {
    return {
      titulo: 'Servidor temporalmente no disponible',
      detalle: 'Tus datos siguen guardados en el dispositivo. Podés reintentar en unos segundos.',
      esConexion: true,
    };
  }

  return {
    titulo: 'No se pudo sincronizar',
    detalle: texto,
    esConexion: false,
  };
}

export function mensajeErrorSincronizacion(raw: string | null | undefined): string {
  const info = formatearErrorSincronizacion(raw);
  return info.esConexion ? `${info.titulo}. ${info.detalle}` : info.detalle;
}
