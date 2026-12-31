// Contrato de $.state de panel-opencode: lo que la extensión lee de opencode y el panel dibuja.

/** Cuentas de una hora o un día y un modelo: [entrada sin caché, salida con razonamiento, caché leída, caché escrita]. */
export type CuentasOpencode = [number, number, number, number]

/** Clave (ms, inicio de una hora o de un día, como texto) → «modelo|esfuerzo» → cuentas; mismo formato que `Registro` de qcc-panel/hooks/consumo.ts. */
export type RegistroOpencode = Record<string, Record<string, CuentasOpencode>>

/** Una sesión de opencode, tal como la muestra el panel. */
export type AgenteOpencode = {
  /** Id de la sesión de opencode. */
  id: string
  /** Título de la sesión; `''` si no tiene. */
  titulo: string
  /** Modelo ya con su nombre («DeepSeek 4.1»). */
  modelo: string
  /** Esfuerzo; `''` si no lo tiene. */
  esfuerzo: string
  /** Hora (ms) de inicio. */
  desde: number
  /** Hora (ms) de fin; falta mientras corre. */
  fin?: number
  /** `corriendo`, `listo` o `fallo`. */
  estado: 'corriendo' | 'listo' | 'fallo'
  /** Tokens de salida con razonamiento. */
  salida: number
  /** Entrada + salida + caché leída + caché escrita. */
  total: number
}

/** Lo que la extensión lee de la base de opencode. */
export type DatosOpencode = {
  /** Todo lo que corrió en opencode en las horas que cubre registro, por hora. */
  registro: RegistroOpencode
  /** Horas que cubre registro (15 días). */
  horas?: number
  /** Todo el historial de opencode por día local (clave: inicio del día en ms); Mes, Año y Todo del panel lo usan; falta si el historial aún no se pudo leer. */
  porDia?: RegistroOpencode
  /** Solo lo vinculado a la sesión de Claude abierta (y sus hijas). */
  sesion: RegistroOpencode
  /** Las sesiones de opencode de esa sesión de Claude, la más vieja primero. */
  agentes: AgenteOpencode[]
}

declare module 'claude-code' {
  interface PluginState {
    'panel-opencode': {
      /** La última lectura buena de la base de opencode; un fallo conserva esa lectura hasta 5 min y después la deja en `null`. Es `null` si aún no se leyó, si un fallo ocurre sin lectura buena previa en la sesión, o si ya vencieron los 5 min desde la última buena (sin base, sin node:sqlite, otra estructura o salida inválida). */
      datos: DatosOpencode | null
      /** Por qué falló la última lectura; `null` si salió bien o aún no se leyó. Puede venir con `datos` presentes cuando un fallo conserva la última lectura buena, con el motivo seguido de `; se muestra la última lectura`, o cuando no se pudo leer el archivo de vínculos, en una lectura buena y sin sufijo; falta con una extensión sin este dato. */
      aviso?: string | null
    }
  }
}
