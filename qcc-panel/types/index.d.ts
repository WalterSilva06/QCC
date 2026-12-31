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

/** El periodo abierto en la pestaña Consumo; se guarda en el store con `prefs:periodo`. */
export type Periodo = 'hoy' | 'semana' | 'mes' | 'anio' | 'todo'

/** La unidad de los tramos de un periodo: hora, día, mes o año local. */
export type Unidad = 'hora' | 'dia' | 'mes' | 'anio'

/** Los tokens de una familia de modelo con un esfuerzo, en el periodo abierto. */
export type FilaConsumo = {
  /** Familia y versión: «Opus 5.5», «Sonnet 3.5», «Fable 5.1»; solo la familia sin versión, o el id tal cual si no se reconoce. `juntarOtros` pone «otros» (con esfuerzo «—») en la fila que une las de menos del 0,5 % del periodo abierto o, si se le pasa `tope`, las que sobran de ese número de filas. */
  modelo: string
  /** `low`, `medium`, `high`, `xhigh`, `max`; `—` para un modelo sin esfuerzo. */
  esfuerzo: string
  /** Quién respondió: el hilo principal o un subagente. Las filas del registro vienen separadas por origen; al dibujar, «Esta sesión» y «Consumo» las unen (origen 'principal'). */
  origen: 'principal' | 'subagente'
  /** Entrada + salida + caché leída + caché escrita. */
  total: number
  salida: number
  /** Las cuatro cuentas como las informa la API: [entrada sin caché, salida, caché leída, caché escrita]; `total` es su suma. */
  cuentas: [number, number, number, number]
  /** Tokens de subagente dentro de `total`; lo ponen `unirOrigenes`, al dibujar «Esta sesión» y «Consumo», y la fila «otros» de `juntarOtros`, con la suma de las filas juntadas que lo traen. */
  sub?: number
}

/** Los tokens de un tramo (hora, día, mes o año según `Consumo.unidad`). */
export type Tramo = {
  /** Comienzo del tramo local (ms), en la unidad de `Consumo.unidad`. */
  inicio: number
  /** Entrada + salida + caché leída + caché escrita del tramo (como `FilaConsumo.total`); 0 si no hubo uso. */
  total: number
}

/** Tokens de todas las sesiones (hilo principal y subagentes) del periodo abierto. */
export type Consumo = {
  /** Inicio del periodo (ms). */
  desde: number
  filas: FilaConsumo[]
  total: number
  salida: number
  /** Suma de las cuentas de todas las filas: [entrada sin caché, salida, caché leída, caché escrita]. */
  cuentas: [number, number, number, number]
  /** El dato más viejo guardado (ms); si es posterior a `desde`, el periodo está incompleto. */
  registroDesde: number | null
  /** Unidad de `tramos`. */
  unidad: Unidad
  /**
   * Total por tramo de `unidad`, de más viejo a más nuevo, sin huecos (los tramos sin uso valen 0).
   * Vacía si no hay uso.
   */
  tramos: Tramo[]
  /** El periodo con el que se calculó; solo lo pone el panel al releer. */
  periodo?: Periodo
  /** Total del periodo anterior comparable; `null` si ese periodo no está completo en el registro. */
  anterior?: number | null
  /** Sesiones con respuestas en el periodo; falta si no se cuenta. */
  sesiones?: number
  /** Respuestas del modelo en el periodo; falta si no se cuenta. */
  respuestas?: number
  /** Tokens de otra cuenta de Claude en el periodo, aparte del total; falta si no hay. */
  otraCuenta?: number
  /** Fecha (ms) del dato más viejo de cada origen; falta si no hay opencode. */
  origenDesde?: { claude: number; opencode: number }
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

/** La actividad por id de fila (`Opus 5.5|high|principal`, igual al de las filas de `Consumo`). */
export type Actividad = Record<string, ActividadFila>

/** Las pestañas del panel: «Inicio», «Consumo», «Agentes» y «Flujos». «Agentes» solo aparece si hay algún agente anotado. */
export type Pestana = 'inicio' | 'consumo' | 'agentes' | 'flujos'

/** Una corrida de un flujo de /impl o /auditar anotada en la pestaña «Flujos». */
export type CorridaFlujo = {
  /** Nombre del flujo (`impl-n`, `impl-o`, `impl-d`, `impl`, `auditar-n`, `auditar-o`, `auditar`, `commit`). */
  flujo: string
  /** Hora (ms) de la corrida. */
  t: number
  /** Tokens gastados en la corrida. */
  tokens: number
  /** Duración en minutos. */
  minutos: number
  /** Si terminó aprobada; `null` si no aplica o no consta. */
  aprobado: boolean | null
  /** Commits hechos en la corrida. */
  commits: number
  /** Si la corrida terminó en error. */
  error: boolean
}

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
  /** `corriendo`, `listo` (dio su respuesta final: `turn.step` sin herramientas) o `fallo` (su `Agent` falló o una petición suya falló o se interrumpió). Otra petición suya lo devuelve a `corriendo`. */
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
  /** Terminó su turno esperando esa tarea: el id de fila de su última petición (`idFila`). Su glifo de actividad (● ◐ ○) sigue en espera aunque termine el turno del hilo principal; la siguiente petición del agente la quita (`reanudarAgente`). Falta si no. */
  espera?: string
}

/** Un archivo editado (`Edit`, `Write` o `NotebookEdit`) en la sesión. */
export type ArchivoTocado = {
  ruta: string
  /** Ediciones anotadas en la sesión. */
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
  /** Hora (ms) de la última respuesta que trajo entrada; el caché vence `ttl` después (5 minutos o 1 hora). */
  t: number
  /** Duración (ms) del caché desde `t`; sin este dato, 5 minutos. */
  ttl?: number
}

/** Cuentas de una hora y un modelo: [entrada sin caché, salida con razonamiento, caché leída, caché escrita]. */
export type CuentasOpencode = [number, number, number, number]

/** Hora (ms, inicio de la hora, como texto) → «modelo|esfuerzo» → cuentas; mismo formato que `Registro` de qcc-panel/hooks/consumo.ts. */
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
  /** Todo lo que corrió en opencode en los últimos 15 días, por hora. */
  registro: RegistroOpencode
  /**
   * Todo el historial de opencode por día local (clave: inicio del día en ms, como texto) y
   * «modelo|variante» → cuentas; falta si la extensión instalada es vieja o si el historial aún
   * no se pudo leer.
   */
  porDia?: RegistroOpencode
  /** Las horas que cubre `registro`; falta si no viene. */
  horas?: number
  /** Solo lo vinculado a la sesión de Claude abierta (y sus hijas). */
  sesion: RegistroOpencode
  /** Las sesiones de opencode de esa sesión de Claude, la más vieja primero. */
  agentes: AgenteOpencode[]
}

declare module 'claude-code' {
  interface PluginState {
    /** Lo que deja la extensión opcional panel-opencode; el panel solo lo lee. */
    'panel-opencode': {
      /** La última lectura buena de la base de opencode; un fallo conserva esa lectura hasta 5 min y después la deja en `null`. Es `null` si aún no se leyó, si un fallo ocurre sin lectura buena previa en la sesión, o si ya vencieron los 5 min desde la última buena (sin base, sin node:sqlite, otra estructura o salida inválida). */
      datos: DatosOpencode | null
      /** Por qué falló la última lectura; `null` si salió bien o aún no se leyó. Puede venir con `datos` presentes cuando un fallo conserva la última lectura buena, con el motivo seguido de `; se muestra la última lectura`, o cuando no se pudo leer el archivo de vínculos, en una lectura buena y sin sufijo; falta con una extensión sin este dato. */
      aviso?: string | null
    }
    panel: {
      medida: Medida | null
      esfuerzo: Esfuerzo | null
      ahora: number
      /** Paso del pulso de las barras de «Esta sesión»; solo avanza con una petición en curso. */
      fase?: number
      desglose: Desglose | null
      precisando: boolean
      /** El consumo del periodo abierto: se relee al cambiar de periodo, con cada respuesta, al abrir Consumo y en cada tick de 30 s con Consumo abierta. Fuera de Consumo, con una lectura del periodo ya hecha, las respuestas y los cambios de límites solo leen lo de la propia sesión; abrir Consumo relee todo. */
      consumo: Consumo | null
      /** Lo mismo que `consumo`, solo con lo anotado por la sesión actual (desde su inicio). */
      sesion: Consumo | null
      /** El periodo abierto en la pestaña Consumo; se recuerda en el store con `prefs:periodo`. Si falta, `'semana'`. */
      periodo?: Periodo
      /** La pestaña abierta; se recuerda en el store con la clave `prefs:pestana`. Un valor guardado `'semana'` se lee como `'consumo'`. Si falta, `'inicio'`. */
      pestana?: Pestana
      /** Qué filas de «Esta sesión» tienen una petición en curso o esperan a otra; solo de esta terminal. */
      actividad: Actividad
      /** La carpeta personal, pedida a `node`: `null` si aún no se pidió o si la última petición falló, y la siguiente petición la reintenta pasados 30 s. Si falta, `null`. */
      home?: string | null
      /** El caché del prompt del hilo principal; `null` hasta la primera respuesta o tras un `/clear` o `/resume`. Solo de esta terminal. Si falta (estado de una versión anterior), `null`. */
      cache?: Cache | null
      /** El umbral más alto de contexto ya avisado con un toast (80 o 95); 0 si ninguno, y vuelve a 0 cuando el % baja de 80. Si falta (estado de una versión anterior), 0. */
      avisoContexto?: 0 | 80 | 95
      /** Los subagentes vistos en la sesión (el más viejo primero, con tope de 40); se vacía con `/clear` o `/resume`. Solo de esta terminal. Si falta (estado de una versión anterior), `[]`. */
      agentes?: AgenteVisto[]
      /** Todos los archivos distintos editados en la sesión (el más viejo primero; el panel muestra los últimos 10); se vacía con `/clear` o `/resume`. Solo de esta terminal. Si falta (estado de una versión anterior), `[]`. */
      archivos?: ArchivoTocado[]
      /** Las corridas de flujos de `/impl` y `/auditar`; `null` si aún no se leyeron y `'error'` si la última lectura falló y no había corridas leídas antes. Si falta (estado de una versión anterior), `null`. */
      flujos?: CorridaFlujo[] | 'error' | null
      /** Por qué falló la última lectura de los registros; null si fue buena. */
      fallaFlujos?: string | null
      /** La última lectura del consumo guardado falló. */
      fallaConsumo?: boolean
    }
  }
}
