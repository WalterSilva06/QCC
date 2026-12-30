import type { On, SessionContextBreakdown, SessionMeasureInput } from 'claude-code'
import type { Engine, Mounted } from 'claude-code/testing'

export const AHORA = Date.parse('2026-10-09T15:00:00Z')

/** Columnas que se lleva cada tarjeta (borde y hueco): los anchos de abajo son los del interior más el marco. */
export const MARCO = 4

export const PANE = {
  plugin: 'panel',
  component: 'Pane',
  requestId: 'qcc-panel',
  props: {
    title: 'Uso',
    isFocused: false,
    bodyColumns: 32 + MARCO,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

/** El panel con el ancho real del usuario (49 columnas): ahí caben varios glifos de actividad en la fila. */
export const PANE_ANCHO = { ...PANE, props: { ...PANE.props, bodyColumns: 49 + MARCO } } as const

/** El panel con el ancho de diseño (40 columnas dentro de las tarjetas; al abrirse pide 48 para descontar el marco del dock). */
export const PANE_40 = { ...PANE, props: { ...PANE.props, bodyColumns: 40 + MARCO } } as const

/** El fondo de lo vacío de toda barra. */
export const FONDO_VACIO = 'userMessageBackground'

export const MEDIDA: SessionMeasureInput = {
  context: { tokens: 96_200, window: 200_000, percent: 48 },
  rateLimits: [
    { kind: 'seven_day', percentUsed: 61, resetsAt: '2026-10-11T12:00:00Z' },
    { kind: 'five_hour', percentUsed: 23, resetsAt: '2026-10-09T17:10:00Z' },
  ],
  changed: ['context', 'rateLimits'],
}

export const DESGLOSE: SessionContextBreakdown = {
  categories: [
    { name: 'System prompt', tokens: 3_100, color: 'promptBorder', isDeferred: false, kind: 'used' },
    { name: 'System tools', tokens: 14_200, color: 'inactive', isDeferred: false, kind: 'used' },
    { name: 'Memory files', tokens: 21_400, color: 'claude', isDeferred: false, kind: 'used' },
    { name: 'Messages', tokens: 51_400, color: 'permission', isDeferred: false, kind: 'used' },
    { name: 'MCP tools', tokens: 9_000, color: 'warning', isDeferred: true, kind: 'deferred' },
    { name: 'Free space', tokens: 76_900, color: 'subtle', isDeferred: false, kind: 'free' },
    { name: 'Autocompact buffer', tokens: 33_000, color: 'inactive', isDeferred: false, kind: 'buffer' },
  ],
  totalTokens: 90_100,
  maxTokens: 200_000,
  rawMaxTokens: 200_000,
  autocompactSource: 'auto',
  percentage: 45,
  gridRows: [],
  model: 'claude-opus-5-5',
  memoryFiles: [
    { path: 'D:\\GitHub-Personal\\turno-pro\\CLAUDE.md', type: 'Project', tokens: 18_900 },
    { path: 'C:\\Users\\x\\.claude\\memory\\MEMORY.md', type: 'AutoMem', tokens: 1_600 },
  ],
  mcpTools: [
    { name: 'mcp__21st__search', serverName: '21st', tokens: 700, isLoaded: true },
    { name: 'mcp__21st__get_component', serverName: '21st', tokens: 500, isLoaded: true },
    { name: 'mcp__drive__read', serverName: 'drive', tokens: 9_000, isLoaded: false },
  ],
  agents: [{ agentType: 'orchestrator', source: 'userSettings', tokens: 900 }],
  isAutoCompactEnabled: true,
  apiUsage: null,
}

/** Lo que el motor hace bajo los plugins al medir: devolver `{ changed }`. */
export function motorMide(on: On) {
  on('session.measure', (_$, e) => ({ changed: [...e.changed] }))
}

/** `$.session.usage`: con desglose si se pide; `full` se distingue por sus Mensajes. */
export function motorUsa(on: On, pedidos: string[] = []) {
  on('session.usage', (_$, e) => {
    if (e.breakdown !== undefined) pedidos.push(e.breakdown)
    const breakdown =
      e.breakdown === 'full'
        ? {
            ...DESGLOSE,
            categories: DESGLOSE.categories.map(c => (c.name === 'Messages' ? { ...c, tokens: 50_000 } : c)),
          }
        : DESGLOSE

    return {
      value: {
        startedAt: 0,
        context: { ...MEDIDA.context, ...(e.breakdown === undefined ? {} : { breakdown }) },
        rateLimits: MEDIDA.rateLimits,
      },
    }
  })
}

export type Corrida = { argv: string[]; cwd: string | undefined }

/**
 * `session.root`, `process.run` y `ui.toast` bajo el plugin: anotan lo que reciben.
 * `salidas` da la salida por programa (el que no está sale con 0); `estado.root`,
 * `estado.negar` y `estado.negarRoot` se pueden cambiar entre llamadas: `negar` en
 * `true` niega todo y un nombre de programa niega solo ese; `negarRoot` rechaza la raíz.
 */
export function motorCarpeta(on: On, root: string, salidas: Record<string, { exitCode: number; stdout?: string }> = {}) {
  const corridas: Corrida[] = []
  const avisos: string[] = []
  const estado = { root, negar: false as boolean | string, negarRoot: false }
  on('session.root', () => (estado.negarRoot ? { deny: 'sin raíz' } : { value: estado.root }))
  on('process.run', (_$, e) => {
    // La carpeta personal que pide el snapshot de límites no es una corrida de `abrirCarpeta`: se niega sin anotarla.
    if (e.argv[0] === 'node') return { deny: 'sin node en este motor' }
    corridas.push({ argv: [...e.argv], cwd: e.init?.cwd })
    if (estado.negar === true || estado.negar === e.argv[0]) return { deny: `negado: ${e.argv[0]}` }
    const s = salidas[e.argv[0] ?? ''] ?? { exitCode: 0 }

    return {
      value: {
        exitCode: s.exitCode,
        stdout: s.stdout ?? '',
        stderr: '',
        isStdoutTruncated: false,
        isStderrTruncated: false,
      },
    }
  })
  on('ui.toast', (_$, e) => {
    avisos.push(e.text)

    return { value: undefined }
  })

  return { corridas, avisos, estado }
}

/** Windows: la ventana la abre el Explorador que ya corre, no un `explorer.exe` oculto. */
export const WINDOWS = [
  'powershell.exe',
  '-NoProfile',
  '-NonInteractive',
  '-Command',
  '$s = New-Object -ComObject Shell.Application; $p = (Get-Location).ProviderPath; ' +
    '@($s.Windows()) | Where-Object { -not $_.Visible -and $(try { $_.Document.Folder.Self.Path -eq $p } catch { $false }) } | ForEach-Object { $_.Quit() }; ' +
    '$s.Open($p)',
]

/** Deja correr las promesas pendientes del motor de prueba (la petición en curso avanza hasta su compuerta). */
export const esperar = () => new Promise<void>(r => setTimeout(r, 25))

/** El store de prueba con su contenido a la vista: devuelve el mapa para leer lo que el panel guardó. */
export function motorStore(on: On, inicial: Record<string, unknown> = {}) {
  const guardados = new Map<string, unknown>(Object.entries(inicial))
  on('store.get', (_$, e) => ({ value: guardados.get(e.key) }))
  on('store.set', (_$, e) => {
    guardados.set(e.key, e.value)

    return { value: undefined }
  })
  on('store.delete', (_$, e) => {
    guardados.delete(e.key)

    return { value: undefined }
  })
  on('store.keys', () => ({ value: [...guardados.keys()] }))

  return guardados
}

export const USO = { input_tokens: 1_000, output_tokens: 2_000, cache_read_input_tokens: 90_000, cache_creation_input_tokens: 7_000 }

/** El modelo bajo los plugins: responde sin chunks, con el uso dado y los campos extra de `extraUso`. */
export function motorResponde(on: On, modelo: string, extraUso: Record<string, unknown> = {}) {
  on('turn.step', async function* (_$, e) {
    return {
      turnId: e.turnId,
      index: e.index,
      answer: 'ok',
      toolUses: [],
      stopReason: 'end_turn',
      usage: { ...USO, ...extraUso, model: modelo },
    }
  })
}

export async function paso($: Engine, modelo: string, effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max', agentId?: string) {
  const s = $.turn.step({ turnId: 't', index: 0, model: modelo, messageCount: 1, ...(effort ? { effort } : {}), ...(agentId ? { agentId } : {}) })
  for await (const _ of s) {
    // sin chunks
  }
  await esperar()

  return s.result
}

export type Ui = Mounted<'terminal', 'Pane'>

export const textosDe = async (ui: Ui) => (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')

/** El `turn.step` simulado: un subagente sigue pidiendo herramienta hasta que su id entra en `terminan`. */
export function simularPasos(on: On, terminan: Set<string>) {
  on('turn.step', async function* (_$, e) {
    const pide = e.agentId !== undefined && !terminan.has(e.agentId)

    return {
      turnId: e.turnId,
      index: e.index,
      answer: 'ok',
      toolUses: pide ? [{ name: 'Read', input: {} }] : [],
      stopReason: pide ? ('tool_use' as const) : ('end_turn' as const),
      usage: { ...USO, model: e.model },
    }
  })
}

/**
 * El modelo bajo los plugins, con control: cada petición espera la compuerta de quien la hace
 * (`principal` o su `agentId`), y puede pedir una herramienta o fallar.
 */
export function motorControlado(on: On, modelo: string) {
  const compuertas = new Map<string, Promise<void>>()
  const pidenHerramienta = new Set<string>()
  const fallan = new Set<string>()
  on('turn.step', async function* (_$, e) {
    const quien = e.agentId ?? 'principal'
    await compuertas.get(quien)
    if (fallan.has(quien)) throw new Error('modelo caído')
    const pide = pidenHerramienta.has(quien)

    return {
      turnId: e.turnId,
      index: e.index,
      answer: '',
      toolUses: pide ? [{ name: 'Read', input: {} }] : [],
      stopReason: pide ? ('tool_use' as const) : ('end_turn' as const),
      usage: { ...USO, model: modelo },
    }
  })

  /** Cierra la compuerta de `quien`; devuelve cómo abrirla. */
  function detener(quien: string): () => void {
    let abrir: () => void = () => undefined
    compuertas.set(quien, new Promise<void>(r => (abrir = r)))

    return abrir
  }

  return { detener, pidenHerramienta, fallan }
}

export type NodoDeBarra = { type: string; text?: string | undefined; props: Record<string, unknown> }

/** Un tramo de barra: solo `█`, o los espacios con fondo de lo vacío. */
export const esBarraDeFila = (n: NodoDeBarra) => n.type === 'Text' && (/^█+$/.test(n.text ?? '') || n.props.backgroundColor === FONDO_VACIO)

/** El color de un tramo de barra (el fondo, en lo vacío) y su texto. */
export const tramoDeBarra = (n: NodoDeBarra) => [n.props.color ?? n.props.backgroundColor, n.text]

/** Las celdas `[llenas, vacías]` de la barra de cada fila cuya clave empieza con `prefijo`. */
export function celdasDeBarras(nodos: (NodoDeBarra & { key?: unknown })[], prefijo: string): [number, number][] {
  const filas: [number, number][] = []
  for (const n of nodos) {
    if (n.type === 'Box' && String(n.key).startsWith(prefijo)) filas.push([0, 0])
    const fila = filas[filas.length - 1]
    if (fila !== undefined && esBarraDeFila(n)) fila[n.props.backgroundColor === FONDO_VACIO ? 1 : 0] += (n.text ?? '').length
  }

  return filas
}

/**
 * Los `color` de los glifos de actividad seguidos que siguen a la etiqueta de la fila, en orden (el del principal primero).
 * La etiqueta se compara sin el relleno final; principal y subagente del mismo modelo y esfuerzo
 * van unidos en una sola fila de «Esta sesión», así que la etiqueta es única.
 */
export async function coloresDe(ui: Ui, etiqueta: string): Promise<unknown[]> {
  const arbol = await ui.findAll({})
  const i = arbol.findIndex(n => n.type === 'Text' && (n.text ?? '').trimEnd() === etiqueta)
  const colores: unknown[] = []
  let j = i + 1
  while (i !== -1 && arbol[j]?.type === 'Text' && /^ [●◐○]$/.test(arbol[j]?.text ?? '')) colores.push(arbol[j++]?.props.color)

  return colores
}

/** El `color` del primer glifo de actividad de la fila con esa etiqueta (el del principal si la fila lo tiene). */
export async function colorDe(ui: Ui, etiqueta: string): Promise<unknown> {
  return (await coloresDe(ui, etiqueta))[0]
}

/** Los glifos de actividad seguidos que siguen a la etiqueta de la fila, en orden (el del principal primero). */
export async function glifosDe(ui: Ui, etiqueta: string): Promise<string[]> {
  const arbol = await ui.findAll({})
  const i = arbol.findIndex(n => n.type === 'Text' && (n.text ?? '').trimEnd() === etiqueta)
  const glifos: string[] = []
  let j = i + 1
  while (i !== -1 && arbol[j]?.type === 'Text' && /^ [●◐○]$/.test(arbol[j]?.text ?? '')) glifos.push(arbol[j++]?.text ?? '')

  return glifos
}

/** El primer glifo de actividad de la fila con esa etiqueta (el del principal si la fila lo tiene). */
export async function glifoDe(ui: Ui, etiqueta: string): Promise<string | undefined> {
  return (await glifosDe(ui, etiqueta))[0]
}
