/** Una ventana de límite de uso: `five_hour`, `seven_day` u otra que informe la API. */
export type Ventana = { kind: string; percentUsed: number; resetsAt?: string }

/** La última medición de la sesión: ventana de contexto y límites de uso. */
export type Medida = {
  /** Tokens de entrada de la última respuesta; ausente antes de la primera. */
  tokens?: number
  /** Tamaño de la ventana de contexto del modelo, en tokens. */
  ventana: number
  /** `tokens` sobre `ventana`, 0 a 100; ausente antes de la primera respuesta. */
  porcentaje?: number
  limites: Ventana[]
}

/** El esfuerzo con que salió la última petición del hilo principal. */
export type Esfuerzo = {
  nivel: string
  modelo: string
  /** `turno`: leído de una petición real; `ajustes`: deducido de settings.json. */
  origen: 'turno' | 'ajustes'
}

/** Una categoría del contexto, como la lista `/context`. */
export type Parte = {
  /** Nombre ya traducido para mostrar. */
  nombre: string
  tokens: number
  /** `tokens` sobre la ventana medida, 0 a 100 con un decimal. */
  porcentaje: number
  /** Color del tema con que `/context` la dibuja. */
  color: string
  /** `usado` ocupa la ventana; `libre` es lo que queda; `reserva` es el colchón de la auto-compactación. */
  tipo: 'usado' | 'libre' | 'reserva'
}

/** Un archivo, servidor MCP, skill o agente que pesa en el contexto. */
export type Pesado = { nombre: string; tokens: number }

/** El contexto por categoría. */
export type Desglose = {
  partes: Parte[]
  /** La ventana contra la que se mide (puede ser la de compactación, menor que la del modelo). */
  ventana: number
  pesados: Pesado[]
  /** `true`: contado con la API de conteo (botón «Precisar»); `false`: estimado en local. */
  exacto: boolean
}

/** Los tokens de una familia de modelo con un esfuerzo, en la semana. */
export type FilaSemana = {
  /** Familia y versión: «Opus 5.5», «Sonnet 3.5», «Fable 5.1»; solo la familia sin versión, o el id tal cual si no se reconoce. */
  modelo: string
  /** `low`, `medium`, `high`, `xhigh`, `max`; `—` para un modelo sin esfuerzo. */
  esfuerzo: string
  /** Quién respondió: el hilo principal o un subagente. Las filas del registro vienen separadas por origen; al dibujar, «Esta sesión» y «Esta semana» las unen (origen 'principal'). */
  origen: 'principal' | 'subagente'
  /** Entrada + salida + caché leída + caché escrita. */
  total: number
  salida: number
  /** Tokens de subagente dentro de `total`; solo lo pone `unirOrigenes`, que se aplica al dibujar «Esta sesión» y «Esta semana». */
  sub?: number
}

/** Los tokens de un día local. */
export type DiaSemana = {
  /** Comienzo del día local (ms), a las 00:00 de la zona horaria de la máquina. */
  inicio: number
  /** Entrada + salida + caché leída + caché escrita de ese día (como `FilaSemana.total`); 0 si no hubo uso. */
  total: number
}

/** Tokens de todas las sesiones (hilo principal y subagentes) desde `desde`. */
export type Semana = {
  /** Inicio de la ventana (ms): la del límite semanal, o 7 días atrás sin él. */
  desde: number
  filas: FilaSemana[]
  total: number
  salida: number
  /** La hora más vieja guardada (ms); si es posterior a `desde`, la semana está incompleta. */
  registroDesde: number | null
  /**
   * Total por día local, de más viejo a más nuevo, sin huecos (los días sin uso valen 0) y
   * con tope de 7 días (los más recientes). Vacía si no hay uso.
   */
  dias: DiaSemana[]
}

/** La actividad de una fila de «Esta sesión»: peticiones al modelo en curso y si espera una herramienta. */
export type ActividadFila = {
  /** Peticiones de esta fila que salieron y aún no vuelven (nunca negativo). */
  enVuelo: number
  /** Su última respuesta pidió una herramienta: la fila espera a que se ejecute y siga el turno. */
  pendiente: boolean
  /** Hora (ms) del último cambio de esta fila; sirve para caducar la espera. */
  desde: number
}

/** La actividad por id de fila (`Opus 5.5|high|principal`, igual al de las filas de `Semana`). */
export type Actividad = Record<string, ActividadFila>

/** Las pestañas del panel: «Inicio», «Semana» y «Agentes». «Carpeta» es un botón, no una pestaña. «Agentes» solo aparece si hay algún agente anotado. */
export type Pestana = 'inicio' | 'semana' | 'agentes'

/** Un subagente visto en la sesión, tal como lo muestra la pestaña «Agentes». */
export type AgenteVisto = {
  /** Su `agentId`, el que trae el resultado de `agent.spawn` y el `agentId` de sus herramientas. */
  id: string
  /** Su `subagent_type` tal cual (`impl-n:qcc-revisor`); vacío si no vino. */
  tipo: string
  /** La `description` con que se lanzó; vacía si no vino. */
  descripcion: string
  /** Hora (ms) en que se lanzó. */
  desde: number
  /** Hora (ms) en que volvió; falta mientras corre. */
  fin?: number
  /** `corriendo`, `listo` (dio su respuesta final: `turn.step` sin herramientas) o `fallo` (su `Agent` falló). */
  estado: 'corriendo' | 'listo' | 'fallo'
  /** Herramientas que llamó (los `tool.call` con su `agentId`). */
  herramientas: number
  /** El `tool_use_id` del `Agent` que lo lanzó, para cerrarlo si su resultado vuelve sin `agentId`. Falta si no vino. */
  llamada?: string
  /** Tokens de salida que lleva gastados. Falta si aún no respondió o si se anotó antes de la recarga. */
  salida?: number
  /** Tokens totales (entrada + salida + caché leída + caché escrita) que lleva gastados. Falta si aún no respondió o si se anotó antes de la recarga. */
  total?: number
  /** Modelo y esfuerzo del último que se le vio (`Sonnet high`). Falta si aún no respondió o si se anotó antes de la recarga. */
  modelo?: string
  /** Lanzó una tarea en segundo plano (`run_in_background`): su próximo turno sin herramientas es una espera, no su respuesta final. Falta si no. */
  fondo?: true
  /** Terminó su turno esperando esa tarea: el id de fila de su última petición (`idFila`). Su ■ sigue en espera aunque termine el turno del hilo principal. Falta si no. */
  espera?: string
}

/** Un archivo editado (`Edit`, `Write` o `NotebookEdit`) en la sesión. */
export type ArchivoTocado = {
  ruta: string
  /** Ediciones anotadas desde que entró en la lista. */
  veces: number
  /** Rol del último agente que lo tocó, o `principal` si fue el hilo principal. */
  agente: string
  /** Hora (ms) de la última edición. */
  t: number
}

/** El caché del prompt del hilo principal: lo acumulado de sus respuestas y cuándo fue la última. */
export type Cache = {
  /** Tokens de entrada leídos del caché, sumados. */
  leidos: number
  /** Tokens de entrada totales (nuevos, leídos y escritos), sumados. */
  entrada: number
  /** Hora (ms) de la última respuesta que trajo entrada; el caché vence 5 minutos después. */
  t: number
}

/** Cuentas de una hora y un modelo: [entrada sin caché, salida con razonamiento, caché leída, caché escrita]. */
export type CuentasOpencode = [number, number, number, number]

/** Hora (ms, inicio de la hora, como texto) → «modelo|esfuerzo» → cuentas; mismo formato que `Registro` de qcc-panel/hooks/semana.ts. */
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
  /** Todo lo que corrió en opencode en los últimos 8 días, por hora. */
  registro: RegistroOpencode
  /** Solo lo vinculado a la sesión de Claude abierta (y sus hijas). */
  sesion: RegistroOpencode
  /** Las sesiones de opencode de esa sesión de Claude, la más vieja primero. */
  agentes: AgenteOpencode[]
}

declare module 'claude-code' {
  interface PluginState {
    /** Lo que deja la extensión opcional panel-opencode; el panel solo lo lee. */
    'panel-opencode': {
      /** La última lectura de la base de opencode; `null` si aún no se leyó o si no se pudo leer (sin base, sin node:sqlite, otra estructura o salida inválida). */
      datos: DatosOpencode | null
    }
    panel: {
      medida: Medida | null
      esfuerzo: Esfuerzo | null
      ahora: number
      /** Paso del pulso de las barras de «Esta sesión»; solo avanza con una petición en curso. */
      fase?: number
      desglose: Desglose | null
      precisando: boolean
      semana: Semana | null
      /** Lo mismo que `semana`, solo con lo anotado por la sesión actual (desde su inicio). */
      sesion: Semana | null
      /** La pestaña abierta; se recuerda en el store con la clave `prefs:pestana`. Si falta, `'inicio'`. */
      pestana?: Pestana
      /** Qué filas de «Esta sesión» tienen una petición en curso o esperan a otra; solo de esta terminal. */
      actividad: Actividad
      /** La carpeta personal, pedida a `node` una vez por sesión: `null` si aún no se pidió, `''` si falló (y no se vuelve a pedir). Si falta, `null`. */
      home?: string | null
      /** El caché del prompt del hilo principal; `null` hasta la primera respuesta o tras un `/clear`. Solo de esta terminal. Si falta (estado de una versión anterior), `null`. */
      cache?: Cache | null
      /** El umbral más alto de contexto ya avisado con un toast (80 o 95); 0 si ninguno, y vuelve a 0 cuando el % baja de 80. Si falta (estado de una versión anterior), 0. */
      avisoContexto?: 0 | 80 | 95
      /** Los subagentes vistos en la sesión (el más viejo primero, con tope de 40); se vacía con `/clear`. Solo de esta terminal. Si falta (estado de una versión anterior), `[]`. */
      agentes?: AgenteVisto[]
      /** Los últimos archivos editados en la sesión (el más viejo primero, con tope de 10); se vacía con `/clear`. Solo de esta terminal. Si falta (estado de una versión anterior), `[]`. */
      archivos?: ArchivoTocado[]
    }
  }
}
