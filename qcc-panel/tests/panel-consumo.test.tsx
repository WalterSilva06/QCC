import type { On, SessionMeasureInput } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine, Mounted } from 'claude-code/testing'

import { comando } from '../hooks/flujos'
import { clave, resumir } from '../hooks/consumo'
import type { CorridaFlujo, DatosOpencode, RegistroOpencode } from '../types'

const HORA_MS = 3_600_000
const DIA_MS = 24 * HORA_MS

/** La hora local fija del motor en todos los tests. */
const AHORA = new Date(2026, 5, 17, 14, 30).getTime()

/** El inicio de la hora local de `AHORA`: ahí cae lo que se anota «ahora». */
const HORA_ACTUAL = new Date(2026, 5, 17, 14).getTime()

/** Columnas que se lleva cada tarjeta (borde y hueco): los anchos de abajo son los del interior más el marco. */
const MARCO = 4

const PANE = {
  plugin: 'panel',
  component: 'Pane',
  requestId: 'qcc-panel',
  props: {
    title: 'Uso',
    isFocused: false,
    bodyColumns: 40 + MARCO,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

/** Límites con la ventana semanal alrededor de `AHORA`: la semana empieza 5 días antes. */
const MEDIDA: SessionMeasureInput = {
  context: { tokens: 96_200, window: 200_000, percent: 48 },
  rateLimits: [
    { kind: 'seven_day', percentUsed: 61, resetsAt: new Date(AHORA + 2 * DIA_MS).toISOString() },
    { kind: 'five_hour', percentUsed: 23, resetsAt: new Date(AHORA + 2 * HORA_MS).toISOString() },
  ],
  changed: ['context', 'rateLimits'],
}

const K_OPUS = clave('claude-opus-5-5', 'high')
const K_SONNET = clave('claude-sonnet-5-5', 'low')
const K_HAIKU = clave('claude-haiku-5-5', 'high')

/** 300k de Opus 5.5 high en esta sesión, en la hora actual. */
const USO = { 'uso:s1': { [HORA_ACTUAL]: { [K_OPUS]: [200_000, 100_000, 0, 0] } } }

const CWD = 'D:\\GitHub-Personal\\mods-claude'

/** Lo que el motor hace bajo los plugins al medir: devolver `{ changed }`. */
function motorMide(on: On) {
  on('session.measure', (_$, e) => ({ changed: [...e.changed] }))
}

/** `$.session.usage` sin desglose: la ventana y los límites de `MEDIDA`. */
function motorUsa(on: On) {
  on('session.usage', () => ({ value: { startedAt: 0, context: MEDIDA.context, rateLimits: MEDIDA.rateLimits } }))
}

/**
 * El store de prueba con su contenido a la vista: `guardados` es el mapa, `escrituras` cada clave
 * escrita y `lecturas.claves` cuántas veces se pidió la lista de claves (una por relectura del consumo).
 * `lecturas.get` cuenta las lecturas de una clave y `lecturas.porClave` las de cada una. Con
 * `lecturas.retener` puesto, el próximo pedido de claves espera a esa promesa (una relectura lenta);
 * con `lecturas.retenerPrimera[clave]`, la primera lectura de esa clave espera a su promesa y las
 * siguientes pasan.
 */
function motorStore(
  on: On,
  inicial: Record<string, unknown> = {},
  fallarSet?: (clave: string) => boolean,
  fallarDelete?: (clave: string) => boolean,
  fallarKeys?: () => boolean,
  fallarGet?: (clave: string) => boolean,
) {
  const guardados = new Map<string, unknown>(Object.entries(inicial))
  const escrituras: string[] = []
  const lecturas: {
    get: number
    claves: number
    porClave: Record<string, number>
    retener: Promise<void> | null
    retenerPrimera: Record<string, Promise<void>>
  } = { get: 0, claves: 0, porClave: {}, retener: null, retenerPrimera: {} }
  on('store.get', async (_$, e) => {
    lecturas.get += 1
    lecturas.porClave[e.key] = (lecturas.porClave[e.key] ?? 0) + 1
    const espera = lecturas.retenerPrimera[e.key]
    if (espera !== undefined) {
      delete lecturas.retenerPrimera[e.key]
      await espera
    }
    if (fallarGet?.(e.key)) throw new Error('fallo simulado del store')

    return { value: guardados.get(e.key) }
  })
  on('store.set', (_$, e) => {
    if (fallarSet?.(e.key)) throw new Error('fallo simulado del store')
    escrituras.push(e.key)
    guardados.set(e.key, e.value)

    return { value: undefined }
  })
  on('store.delete', (_$, e) => {
    if (fallarDelete?.(e.key)) throw new Error('fallo simulado del store')
    guardados.delete(e.key)

    return { value: undefined }
  })
  on('store.keys', async () => {
    if (fallarKeys?.()) throw new Error('fallo simulado del store')
    lecturas.claves += 1
    const espera = lecturas.retener
    lecturas.retener = null
    if (espera !== null) await espera

    return { value: [...guardados.keys()] }
  })

  return { guardados, escrituras, lecturas }
}

/**
 * El motor bajo el panel con el reloj fijo en `AHORA`; el estado de la extensión opencode va en `extension.valor`
 * (clave `datos`) y `extension.aviso` (clave `aviso`).
 * `sembrado` da a atoms del panel un valor de partida, como los deja un `/reload-plugins` (clave del atom → valor);
 * `estado` sigue lo que el panel escribe después en esas claves. Las demás claves van al motor.
 */
function preparar(
  on: On,
  inicial: Record<string, unknown> = {},
  valor?: unknown,
  sembrado: Record<string, unknown> = {},
  fallarSet?: (clave: string) => boolean,
  fallarDelete?: (clave: string) => boolean,
  fallarKeys?: () => boolean,
  fallarGet?: (clave: string) => boolean,
) {
  const reloj = mock.clock(on, { now: AHORA })
  const extension: { valor?: unknown; aviso?: unknown } = { valor }
  const estado = new Map(Object.entries(sembrado).map(([k, value]) => [k, { value, version: 1 }]))
  motorMide(on)
  motorUsa(on)
  const store = motorStore(on, inicial, fallarSet, fallarDelete, fallarKeys, fallarGet)
  on('session.id', () => ({ value: 's1' }))
  on('state.get', (_$, e, next) => {
    if (e.plugin === 'panel-opencode' && e.key === 'aviso' && extension.aviso !== undefined) {
      return { value: { value: extension.aviso, version: 1 } }
    }
    if (e.plugin === 'panel-opencode' && extension.valor !== undefined) {
      return { value: { value: extension.valor as DatosOpencode | null, version: 1 } }
    }
    const guardado = e.plugin === 'panel' ? estado.get(e.key) : undefined

    return guardado === undefined ? next(e) : { value: guardado as never }
  })
  if (estado.size > 0) {
    on('state.set', (_$, e, next) => {
      const guardado = e.plugin === 'panel' ? estado.get(e.key) : undefined
      if (guardado === undefined) return next(e)
      const version = guardado.version + 1
      estado.set(e.key, { value: e.value, version })

      return { value: { isSet: true, version } }
    })
  }

  return { ...store, extension, estado, reloj }
}

/** Un consumo con la forma vigente: 4,4M de Opus 5.5 high en un tramo que empieza en `inicio`. */
const consumoGrande = (periodo: string, inicio: number) => ({
  desde: inicio,
  filas: [{ modelo: 'Opus 5.5', esfuerzo: 'high', origen: 'principal', total: 4_400_000, salida: 0, cuentas: [4_400_000, 0, 0, 0] }],
  total: 4_400_000,
  salida: 0,
  cuentas: [4_400_000, 0, 0, 0],
  registroDesde: inicio,
  unidad: 'dia',
  tramos: [{ inicio, total: 4_400_000 }],
  periodo,
})

/** Lo que `session.start` pide al motor; la sesión se abre con `iniciar`, las veces que haga falta. */
function motorSesion(on: On) {
  let aperturas = 0
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('settings.read', () => ({ value: {} }))
  on('command.register', () => ({ value: undefined }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('ui.open', () => {
    aperturas += 1

    return { value: { isPlaced: true } }
  })

  return { aperturas: () => aperturas }
}

const iniciar = async ($: Engine) => {
  const resultado = await $.session.start({ cwd: CWD })
  await esperar()

  return resultado
}

/** El modelo bajo los plugins: responde con uso fijo y el modelo dado. */
function motorResponde(on: On, modelo: string) {
  on('turn.step', async function* (_$, e) {
    return {
      turnId: e.turnId,
      index: e.index,
      answer: 'ok',
      toolUses: [],
      stopReason: 'end_turn',
      usage: {
        input_tokens: 1_000,
        output_tokens: 2_000,
        cache_read_input_tokens: 90_000,
        cache_creation_input_tokens: 7_000,
        model: modelo,
      },
    }
  })
}

/** Deja correr las promesas pendientes del motor de prueba (la petición en curso avanza hasta su compuerta). */
const esperar = () => new Promise<void>(r => setTimeout(r, 25))

async function paso($: Engine, modelo: string, effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max', agentId?: string) {
  const s = $.turn.step({ turnId: 't', index: 0, model: modelo, messageCount: 1, ...(effort ? { effort } : {}), ...(agentId ? { agentId } : {}) })
  for await (const _ of s) {
    // sin chunks
  }
  await esperar()

  return s.result
}

type Nodo = { type: string; key: unknown; text: string; props: Record<string, unknown> }

/**
 * Monta el panel con `columnas` útiles y `bodyRows` en el scroll (`null`: sin scroll) y, salvo
 * `pulsar: false`, pulsa la pestaña Consumo.
 */
async function montar($: Engine, opciones: { columnas?: number; bodyRows?: number | null; pulsar?: boolean } = {}) {
  const { columnas = 40, bodyRows = 30, pulsar = true } = opciones
  const { scroll: _scroll, ...base } = PANE.props
  const props = { ...base, bodyColumns: columnas + MARCO, ...(bodyRows === null ? {} : { scroll: { offset: 0, bodyRows } }) }
  const ui = await $.ui.mount({ ...PANE, props, surface: 'terminal' })
  if (pulsar) await ui.press({ key: 'pestana-consumo' })

  return ui
}

const nodosDe = async (ui: Mounted): Promise<Nodo[]> =>
  (await ui.findAll({})).map(n => ({ type: n.type, key: n.key, text: n.text ?? '', props: n.props }))

/** La primera línea de la cabecera del periodo: título, total, salida y comparación. */
const cabecera = async (ui: Mounted) =>
  (await nodosDe(ui)).find(n => n.type === 'Text' && /^(HOY|SEMANA|MES|AÑO|HISTÓRICO) /.test(n.text))?.text ?? ''

/** El texto de cada fila de la lista por modelo · esfuerzo. */
const filasModelos = (nodos: Nodo[]) => nodos.filter(n => n.type === 'Box' && String(n.key).startsWith('s-')).map(n => n.text)

/** Cada botón de periodo con su `variant` y su `dimColor` (`null` si no lo tiene). */
const estilosPeriodo = async (ui: Mounted) =>
  (await ui.findAll({ type: 'Button' }))
    .filter(b => String(b.key).startsWith('periodo-'))
    .map(b => [b.key, b.props.variant ?? null, b.props.dimColor ?? null])

/** Los estilos esperados con `abierto` en `primary` y los demás tenues. */
const estilosCon = (abierto: string) =>
  ['periodo-hoy', 'periodo-semana', 'periodo-mes', 'periodo-anio', 'periodo-todo'].map(k =>
    k === abierto ? [k, 'primary', null] : [k, null, true],
  )

/** Los nodos desde la tarjeta de Consumo hasta el final del panel. */
function tarjetaConsumo(nodos: Nodo[]): Nodo[] {
  const i = nodos.findIndex(n => n.type === 'Box' && n.key === 'tarjeta-consumo')
  expect(i).toBeGreaterThan(-1)

  return nodos.slice(i)
}

const PERIODOS = [
  { key: 'periodo-hoy', hotkey: 'h', label: 'Hoy', periodo: 'hoy', titulo: 'HOY' },
  { key: 'periodo-mes', hotkey: 'm', label: 'Mes', periodo: 'mes', titulo: 'MES' },
  { key: 'periodo-anio', hotkey: 'y', label: 'Año', periodo: 'anio', titulo: 'AÑO' },
  { key: 'periodo-todo', hotkey: 't', label: 'Todo', periodo: 'todo', titulo: 'HISTÓRICO' },
  { key: 'periodo-semana', hotkey: 's', label: 'Semana', periodo: 'semana', titulo: 'SEMANA' },
] as const

describe('pestaña Consumo', () => {
  test('la pestaña se llama Consumo, tecla c, y pulsarla guarda prefs:pestana = consumo', async ($, on) => {
    const { guardados } = preparar(on, USO)
    await $.session.measure(MEDIDA)
    const ui = await montar($, { pulsar: false })

    const boton = await ui.find({ type: 'Button', key: 'pestana-consumo' })
    expect(boton?.props.label).toBe('Consumo')
    expect(boton?.props.hotkey).toBe('c')
    expect(await ui.find({ type: 'Box', key: 'tarjeta-consumo' })).toBeUndefined()

    await ui.press({ key: 'pestana-consumo' })
    expect(guardados.get('prefs:pestana')).toBe('consumo')
    expect(await ui.find({ type: 'Box', key: 'tarjeta-consumo' })).toBeDefined()
    expect((await ui.find({ type: 'Button', key: 'pestana-consumo' }))?.props.variant).toBe('primary')
    await ui.unmount()
  })

  test('prefs:pestana = semana guardado abre Consumo', async ($, on) => {
    preparar(on, { ...USO, 'prefs:pestana': 'semana' })
    motorSesion(on)
    await iniciar($)
    const ui = await montar($, { pulsar: false })

    expect((await ui.find({ type: 'Button', key: 'pestana-consumo' }))?.props.variant).toBe('primary')
    expect(await ui.find({ type: 'Box', key: 'tarjeta-consumo' })).toBeDefined()
    expect(await cabecera(ui)).toMatch(/^SEMANA /)
    await ui.unmount()
  })

  test('cada botón de periodo cambia la vista y se recuerda en prefs:periodo; el abierto va en primary', async ($, on) => {
    const { guardados } = preparar(on, USO)
    await $.session.measure(MEDIDA)
    const ui = await montar($)

    // Por defecto, Semana.
    expect(await cabecera(ui)).toMatch(/^SEMANA 300k · sal 100k/)
    expect(await estilosPeriodo(ui)).toEqual(estilosCon('periodo-semana'))

    for (const p of PERIODOS) {
      const boton = await ui.find({ type: 'Button', key: p.key })
      expect(boton?.props.hotkey).toBe(p.hotkey)
      expect(boton?.props.label).toBe(p.label)

      await ui.press({ key: p.key })
      expect(await cabecera(ui)).toMatch(new RegExp(`^${p.titulo} 300k · sal 100k`))
      expect(guardados.get('prefs:periodo')).toBe(p.periodo)
      expect(await estilosPeriodo(ui)).toEqual(estilosCon(p.key))
    }
    await ui.unmount()
  })

  test('pulsar el periodo abierto no escribe el store ni relee el consumo', async ($, on) => {
    const { escrituras, lecturas } = preparar(on, USO)
    await $.session.measure(MEDIDA)
    const ui = await montar($)
    await esperar()
    const antes = { escrituras: escrituras.length, claves: lecturas.claves, cabecera: await cabecera(ui) }

    await ui.press({ key: 'periodo-semana' })
    expect({ escrituras: escrituras.length, claves: lecturas.claves, cabecera: await cabecera(ui) }).toEqual(antes)

    // Control: otro periodo sí escribe y relee.
    await ui.press({ key: 'periodo-hoy' })
    expect(escrituras.length).toBeGreaterThan(antes.escrituras)
    expect(lecturas.claves).toBeGreaterThan(antes.claves)
    await ui.unmount()
  })

  test('prefs:periodo guardado abre su periodo; uno inválido o ninguno abre Semana', async ($, on) => {
    const { guardados } = preparar(on, { ...USO, 'prefs:pestana': 'consumo' })
    motorSesion(on)

    for (const [guardado, titulo] of [
      ['mes', 'MES'],
      ['trimestre', 'SEMANA'],
      ['todo', 'HISTÓRICO'],
      [42, 'SEMANA'],
      ['anio', 'AÑO'],
      [undefined, 'SEMANA'],
    ] as const) {
      if (guardado === undefined) guardados.delete('prefs:periodo')
      else guardados.set('prefs:periodo', guardado)
      await iniciar($)
      const ui = await montar($, { pulsar: false })
      expect(await cabecera(ui)).toMatch(new RegExp(`^${titulo} `))
      await ui.unmount()
    }
  })

  test('a 40 columnas los cinco botones de periodo caben en una fila; a 32 se parten', async ($, on) => {
    preparar(on, USO)
    await $.session.measure(MEDIDA)
    const filas = async (columnas: number) => {
      const ui = await montar($, { columnas })
      const nodos = await nodosDe(ui)
      await ui.unmount()

      return {
        claves: nodos.filter(n => n.type === 'Box' && String(n.key).startsWith('periodos-')).map(n => n.key),
        botones: nodos.filter(n => n.type === 'Button' && String(n.key).startsWith('periodo-')).length,
      }
    }

    expect(await filas(40)).toEqual({ claves: ['periodos-0'], botones: 5 })
    const angosta = await filas(32)
    expect(angosta.claves.length).toBeGreaterThan(1)
    expect(angosta.botones).toBe(5)
  })

  test('con 15 modelos la tarjeta tiene solo N filas (el resto en otros) y ninguna línea pasa del ancho', async ($, on) => {
    const modelos = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']
    const esfuerzos = ['low', 'medium', 'high', 'xhigh', 'max'] as const
    // Totales distintos y todos sobre el 0,5 %: solo el tope por cantidad los junta.
    const porClave = Object.fromEntries(
      modelos.flatMap((m, i) => esfuerzos.map((e, j) => [clave(m, e), [100_000 * (i * 5 + j + 1), 0, 0, 0]])),
    )
    preparar(on, { 'uso:s1': { [HORA_ACTUAL]: porClave } })
    await $.session.measure(MEDIDA)

    // 40 filas de cuerpo: 40 - 10 de arriba - 17 fijas - 3 del resumen = 10; la leyenda de colores
    // resta 1 fila a 40 columnas (9 modelos) y 2 a 32, más la línea propia de los títulos (+1, 7 modelos).
    // Con 30 filas o sin scroll se queda en el mínimo de 3.
    for (const [bodyRows, n40, n32] of [[40, 9, 7], [30, 3, 3], [null, 3, 3]] as const) {
      for (const [columnas, n] of [[40, n40], [32, n32]] as const) {
        const ui = await montar($, { columnas, bodyRows })
        const nodos = tarjetaConsumo(await nodosDe(ui))
        await ui.unmount()

        const filas = filasModelos(nodos)
        expect(filas).toHaveLength(n)
        expect(filas[n - 1]).toMatch(/^otros/)
        expect(filas.slice(0, n - 1).some(f => f.startsWith('otros'))).toBe(false)

        const lineas = [
          ...nodos.filter(n => n.type === 'Text').map(n => n.text),
          ...nodos
            .filter(n => n.type === 'Box' && /^(s-|composicion-|colores-)/.test(String(n.key)))
            .map(n => n.text),
        ]
        for (const linea of lineas) expect(linea.length).toBeLessThanOrEqual(columnas)
      }
    }
  })

  test('a interior 40 la fila lleva total, salida y %; a 32 sin salida y sin pasar del ancho', async ($, on) => {
    preparar(on, USO)
    await $.session.measure(MEDIDA)

    const ui40 = await montar($, { columnas: 40 })
    const nodos40 = await nodosDe(ui40)
    await ui40.unmount()
    const fila40 = nodos40.find(n => n.type === 'Box' && String(n.key).startsWith('s-Opus 5.5-high-'))
    expect(fila40?.text).toMatch(/^Opus 5\.5 high█{10}  300k  100k100%$/)
    const titulos = nodos40.filter(n => n.type === 'Text' && [' total', '   sal', '   %'].includes(n.text))
    expect(titulos).toHaveLength(3)
    expect(titulos.every(n => n.props.dimColor === true)).toBe(true)
    // En un Box en fila: sueltos en un fragmento, el panel los apila.
    const filaTitulos = nodos40.find(n => n.type === 'Box' && n.key === 'titulos')
    expect(filaTitulos?.text).toBe(' total   sal   %')
    expect(filaTitulos?.props.flexDirection).not.toBe('column')

    const ui32 = await montar($, { columnas: 32 })
    const nodos32 = await nodosDe(ui32)
    await ui32.unmount()
    const fila32 = nodos32.find(n => n.type === 'Box' && String(n.key).startsWith('s-Opus 5.5-high-'))
    expect(fila32?.text).toMatch(/^Opus 5\.5 high█{8}  300k100%$/)
    expect(fila32?.text).not.toContain('  100k')
    expect(nodos32.some(n => n.type === 'Text' && n.text === ' total')).toBe(true)
    expect(nodos32.some(n => n.type === 'Text' && n.text === '   %')).toBe(true)
    expect(nodos32.some(n => n.type === 'Text' && n.text === '   sal')).toBe(false)

    const lineas = [
      ...nodos32.filter(n => n.type === 'Text').map(n => n.text),
      ...nodos32
        .filter(n => n.type === 'Box' && /^(s-|composicion-|colores-)/.test(String(n.key)))
        .map(n => n.text),
    ]
    for (const linea of lineas) expect(linea.length).toBeLessThanOrEqual(32)
  })

  test('Hoy muestra bajo la cabecera las líneas de resumen del periodo', async ($, on) => {
    preparar(on, USO)
    await $.session.measure(MEDIDA)
    const ui = await montar($)
    await ui.press({ key: 'periodo-hoy' })
    const nodos = await nodosDe(ui)
    await ui.unmount()

    const cabeceraIdx = nodos.findIndex(n => n.type === 'Box' && n.key === 'consumo-cabecera')
    const resumenIdx = nodos.findIndex(n => n.type === 'Box' && n.key === 'consumo-resumen')
    expect(resumenIdx).toBeGreaterThan(cabeceraIdx)
    expect(nodos[resumenIdx]?.props.marginTop).toBe(1)
    const lineas = nodos.filter(n => n.type === 'Text' && ['pico 14h 300k · 300k/h', '1 sesión'].includes(n.text))
    expect(lineas.map(n => n.text)).toEqual(['pico 14h 300k · 300k/h', '1 sesión'])
    for (const linea of lineas) {
      expect(linea.props.dimColor).toBe(true)
      expect(linea.props.wrap).toBe('truncate-end')
    }
    expect(nodos.findIndex(n => n.text === lineas[0]?.text)).toBeGreaterThan(resumenIdx)
  })

  test('sin líneas de resumen no hay caja consumo-resumen', async ($, on) => {
    preparar(on, {})
    await $.session.measure(MEDIDA)
    const ui = await montar($)
    const nodos = await nodosDe(ui)
    await ui.unmount()

    expect(nodos.some(n => n.type === 'Box' && n.key === 'consumo-resumen')).toBe(false)
  })

  test('Hoy con tramos por hora: cada fila de la evolución es un único Text con la línea y su máximo', async ($, on) => {
    preparar(on, USO)
    await $.session.measure(MEDIDA)
    const ui = await montar($)
    await ui.press({ key: 'periodo-hoy' })
    const nodos = await nodosDe(ui)
    await ui.unmount()

    const ini = nodos.findIndex(n => n.type === 'Box' && n.key === 'consumo-evolucion')
    const fin = nodos.findIndex((n, i) => i > ini && n.type === 'Box')
    const evo = nodos.slice(ini + 1, fin)
    expect(evo.every(n => n.type === 'Text')).toBe(true)
    const filasEv = evo.filter(n => n.props.wrap === 'truncate-end')
    expect(filasEv).toHaveLength(4)
    // 24 horas en 28 columnas: izq = 2; la hora actual es el índice 14 (14:30).
    const indiceActual = (HORA_ACTUAL - new Date(2026, 5, 17).getTime()) / HORA_MS
    const colActual = 2 + indiceActual
    expect(colActual).toBe(16)
    const linea = ' '.repeat(colActual) + '█' + ' '.repeat(28 - colActual - 1)
    for (const fila of filasEv) expect(fila.text.indexOf('█')).toBe(colActual)
    expect(filasEv[0]?.text).toBe(`${linea} máx 300k`)
    for (const fila of filasEv.slice(1)) expect(fila.text).toBe(linea)
  })
})

describe('pestaña Consumo: leyenda de colores de la composición', () => {
  const OPENCODE: RegistroOpencode = { [HORA_ACTUAL]: { 'DeepSeek 4.1|medium': [300_000, 100_000, 0, 0] } }
  const datos = (extra: Partial<DatosOpencode> = {}): DatosOpencode => ({ registro: {}, sesion: {}, agentes: [], ...extra })

  /** Los Text hijos de la fila de leyenda `key`, en su orden. */
  const textosDeFila = (nodos: Nodo[], key: string) => {
    const i = nodos.findIndex(n => n.type === 'Box' && n.key === key)
    expect(i).toBeGreaterThan(-1)
    const fin = nodos.findIndex((n, j) => j > i && n.type === 'Box')

    return nodos.slice(i + 1, fin < 0 ? undefined : fin).filter(n => n.type === 'Text')
  }

  test('a 40 columnas la leyenda de tokens cabe en una fila con los cuatro nombres y sus colores', async ($, on) => {
    preparar(on, USO)
    await $.session.measure(MEDIDA)
    const ui = await montar($, { columnas: 40 })
    const nodos = await nodosDe(ui)
    await ui.unmount()

    expect(nodos.some(n => n.type === 'Box' && n.key === 'colores-tokens-0')).toBe(true)
    expect(nodos.some(n => n.type === 'Box' && n.key === 'colores-tokens-1')).toBe(false)
    const fila = textosDeFila(nodos, 'colores-tokens-0')
    const nombres = fila.filter(n => n.text !== '■' && n.text.trim() !== '').map(n => n.text.trim())
    expect(nombres).toEqual(['entrada', 'salida', 'leída', 'escrita'])
    expect(fila.filter(n => n.text === '■').map(n => n.props.color)).toEqual(['claude', 'success', 'subtle', 'warning'])
  })

  test('a 32 columnas la leyenda de tokens se parte en dos filas y ninguna pasa del ancho', async ($, on) => {
    preparar(on, USO)
    await $.session.measure(MEDIDA)
    const ui = await montar($, { columnas: 32 })
    const nodos = await nodosDe(ui)
    await ui.unmount()

    const filas = nodos.filter(n => n.type === 'Box' && /^colores-tokens-\d+$/.test(String(n.key)))
    expect(filas.map(n => n.key)).toEqual(['colores-tokens-0', 'colores-tokens-1'])
    for (const fila of filas) expect(fila.text.length).toBeLessThanOrEqual(32)
  })

  test('colores-origen sale con datos de opencode y no sale sin ellos', async ($, on) => {
    const { extension } = preparar(on, USO, datos({ registro: OPENCODE }))
    await $.session.measure(MEDIDA)
    const con = await montar($, { columnas: 40 })
    const nodosCon = await nodosDe(con)
    await con.unmount()

    expect(nodosCon.find(n => n.type === 'Box' && n.key === 'colores-origen-0')?.text).toBe(
      '■ directo 43%  ■ sub 0%  ■ opencode 57%',
    )
    const fila = textosDeFila(nodosCon, 'colores-origen-0')
    expect(fila.filter(n => n.text === '■').map(n => n.props.color)).toEqual(['claude', 'purple_FOR_SUBAGENTS_ONLY', 'permission'])
    const partes = fila.filter(n => n.text !== '■' && n.text.trim() !== '')
    expect(partes.map(n => n.text.trim())).toEqual(['directo 43%', 'sub 0%', 'opencode 57%'])
    expect(partes.every(n => n.props.dimColor === true)).toBe(true)

    extension.valor = undefined
    const sin = await montar($, { columnas: 40 })
    const nodosSin = await nodosDe(sin)
    await sin.unmount()
    expect(nodosSin.some(n => n.type === 'Box' && /^colores-origen/.test(String(n.key)))).toBe(false)
  })

  test('las barras de origen y de tokens llevan cada una los colores de su leyenda', async ($, on) => {
    preparar(on, USO, datos({ registro: OPENCODE }))
    await $.session.measure(MEDIDA)
    const ui = await montar($, { columnas: 40 })
    const nodos = await nodosDe(ui)
    await ui.unmount()
    const colores = (key: string) => textosDeFila(nodos, key).filter(n => /^[█▒░▓]+$/.test(n.text)).map(n => n.props.color)

    expect(colores('composicion-origen')).toEqual(['claude', 'permission'])
    expect(colores('composicion-tokens')).toEqual(['claude', 'success'])
  })

  test('sin datos no hay leyenda de colores de tokens ni de origen', async ($, on) => {
    preparar(on, {})
    await $.session.measure(MEDIDA)
    const ui = await montar($, { columnas: 40 })
    const nodos = await nodosDe(ui)
    await ui.unmount()

    expect(nodos.some(n => n.type === 'Box' && /^colores-/.test(String(n.key)))).toBe(false)
  })

  test('con 15 modelos y opencode, bodyRows 40 deja 8 filas de modelos a 40 columnas y 5 a 32', async ($, on) => {
    const modelos = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']
    const esfuerzos = ['low', 'medium', 'high', 'xhigh', 'max'] as const
    const porClave = Object.fromEntries(
      modelos.flatMap((m, i) => esfuerzos.map((e, j) => [clave(m, e), [100_000 * (i * 5 + j + 1), 0, 0, 0]])),
    )
    preparar(on, { 'uso:s1': { [HORA_ACTUAL]: porClave } }, datos({ registro: OPENCODE }))
    await $.session.measure(MEDIDA)

    for (const [columnas, n] of [[40, 8], [32, 5]] as const) {
      const ui = await montar($, { columnas, bodyRows: 40 })
      const nodos = tarjetaConsumo(await nodosDe(ui))
      await ui.unmount()

      const filas = filasModelos(nodos)
      expect(filas).toHaveLength(n)
      expect(filas[n - 1]).toMatch(/^otros/)
      expect(filas.slice(0, n - 1).some(f => f.startsWith('otros'))).toBe(false)
    }
  })
})

describe('pestaña Consumo con opencode', () => {
  const OPENCODE: RegistroOpencode = { [HORA_ACTUAL]: { 'DeepSeek 4.1|medium': [300_000, 100_000, 0, 0] } }
  const NOTA = 'opencode sin historial: solo Claude'

  const datos = (extra: Partial<DatosOpencode> = {}): DatosOpencode => ({ registro: {}, sesion: {}, agentes: [], ...extra })

  /** Las filas, la nota y la cabecera de un periodo, con el panel recién montado. */
  async function vistaDe($: Engine, key: string) {
    const ui = await montar($)
    await ui.press({ key })
    const nodos = await nodosDe(ui)
    const titulo = await cabecera(ui)
    await ui.unmount()

    return {
      opencode: filasModelos(nodos).some(f => f.includes('DeepSeek')),
      nota: nodos.find(n => n.type === 'Box' && n.key === 'nota-s')?.text,
      titulo,
    }
  }

  test('sin porDia, Mes, Año y Todo muestran solo Claude con la nota; Hoy y Semana mezclan opencode', async ($, on) => {
    preparar(on, USO, datos({ registro: OPENCODE }))
    await $.session.measure(MEDIDA)

    for (const p of PERIODOS) {
      const vista = await vistaDe($, p.key)
      if (p.periodo === 'hoy' || p.periodo === 'semana') {
        expect(vista).toEqual({ opencode: true, nota: undefined, titulo: expect.stringMatching(new RegExp(`^${p.titulo} 700k · sal 200k`)) })
      } else {
        expect(vista).toEqual({ opencode: false, nota: NOTA, titulo: expect.stringMatching(new RegExp(`^${p.titulo} 300k · sal 100k`)) })
      }
    }
  })

  test('con porDia, Mes, Año y Todo mezclan opencode y no muestran la nota', async ($, on) => {
    const porDia: RegistroOpencode = { [new Date(2026, 5, 17).getTime()]: { 'DeepSeek 4.1|medium': [300_000, 100_000, 0, 0] } }
    preparar(on, USO, datos({ registro: OPENCODE, porDia }))
    await $.session.measure(MEDIDA)

    for (const p of PERIODOS) {
      const vista = await vistaDe($, p.key)
      expect(vista).toEqual({ opencode: true, nota: undefined, titulo: expect.stringMatching(new RegExp(`^${p.titulo} 700k · sal 200k`)) })
    }
  })

  for (const [nombre, inicial] of [
    ['con consumo de Claude', USO],
    ['sin consumo de Claude', {}],
  ] as const) {
    test(`con datos en null y aviso, la nota de opencode sale ${nombre}`, async ($, on) => {
      const AVISO = 'opencode: no se pudo abrir ~/.local/share/opencode/opencode.db; abre opencode una vez para crearla'
      const { extension } = preparar(on, inicial, null)
      extension.aviso = AVISO
      await $.session.measure(MEDIDA)
      const ui = await montar($)
      const nodos = tarjetaConsumo(await nodosDe(ui))
      await ui.unmount()

      const nota = nodos.find(n => n.type === 'Box' && n.key === 'nota-opencode')
      expect(nota?.text).toContain(AVISO)
      const texto = nodos.find(n => n.type === 'Text' && n.text === AVISO)
      expect(texto?.props.dimColor).toBe(true)
      expect(texto?.props.wrap).toBe('wrap')
    })
  }

  test('con datos y aviso de vínculos ilegibles, sale la nota y también las filas de opencode', async ($, on) => {
    const AVISO = 'opencode: no se pudo leer opencode-sesiones.jsonl; faltan sus agentes en esta sesión; revisa los permisos del archivo'
    const { extension } = preparar(on, USO, datos({ registro: OPENCODE }))
    extension.aviso = AVISO
    await $.session.measure(MEDIDA)
    const ui = await montar($)
    const nodos = tarjetaConsumo(await nodosDe(ui))
    await ui.unmount()

    const nota = nodos.find(n => n.type === 'Box' && n.key === 'nota-opencode')
    expect(nota?.text).toContain(AVISO)
    expect(filasModelos(nodos).some(f => f.includes('DeepSeek'))).toBe(true)
  })

  const AVISO_OCULTO = 'opencode: no se pudo leer su base; se reintenta cada minuto'
  for (const [nombre, valor, aviso] of [
    ['sin extensión', undefined, undefined],
    ['aviso que no es string', null, { texto: AVISO_OCULTO }],
  ] as [string, unknown, unknown][]) {
    test(`con ${nombre}, la nota de opencode no sale`, async ($, on) => {
      const { extension } = preparar(on, USO, valor)
      extension.aviso = aviso
      await $.session.measure(MEDIDA)
      const ui = await montar($)
      const nodos = tarjetaConsumo(await nodosDe(ui))
      await ui.unmount()

      expect(nodos.find(n => n.type === 'Box' && n.key === 'nota-opencode')).toBeUndefined()
    })
  }

  test('con aviso visible se descuentan sus filas de modelos y se respeta el mínimo de 3', async ($, on) => {
    const AVISO = 'opencode: necesita Node 22.13 o posterior (en la rama 23, 23.5)'
    const modelos = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']
    const esfuerzos = ['low', 'medium', 'high', 'xhigh', 'max'] as const
    const porClave = Object.fromEntries(
      modelos.flatMap((m, i) => esfuerzos.map((e, j) => [clave(m, e), [100_000 * (i * 5 + j + 1), 0, 0, 0]])),
    )
    const { extension } = preparar(on, { 'uso:s1': { [HORA_ACTUAL]: porClave } }, null)
    await $.session.measure(MEDIDA)
    const filasCon = async (bodyRows: number) => {
      const ui = await montar($, { bodyRows })
      const nodos = tarjetaConsumo(await nodosDe(ui))
      await ui.unmount()

      return filasModelos(nodos)
    }

    extension.aviso = undefined
    const sinAviso = await filasCon(40)
    extension.aviso = AVISO
    const conAviso = await filasCon(40)
    expect(conAviso.length).toBeLessThan(sinAviso.length)
    expect(sinAviso.length - conAviso.length).toBe(1 + Math.ceil(AVISO.length / 40))
    expect(await filasCon(20)).toHaveLength(3)
  })

  test('sin porDia en Todo la nota descuenta sus filas de modelos y usa wrap', async ($, on) => {
    const modelos = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']
    const esfuerzos = ['low', 'medium', 'high', 'xhigh', 'max'] as const
    const porClave = Object.fromEntries(
      modelos.flatMap((m, i) => esfuerzos.map((e, j) => [clave(m, e), [100_000 * (i * 5 + j + 1), 0, 0, 0]])),
    )
    const { extension } = preparar(on, { 'uso:s1': { [HORA_ACTUAL]: porClave } }, datos({ registro: OPENCODE }))
    await $.session.measure(MEDIDA)
    const enTodo = async (porDia?: RegistroOpencode) => {
      extension.valor = datos({ registro: OPENCODE, ...(porDia === undefined ? {} : { porDia }) })
      const ui = await montar($, { bodyRows: 40 })
      await ui.press({ key: 'periodo-todo' })
      const nodos = tarjetaConsumo(await nodosDe(ui))
      await ui.unmount()

      return { filas: filasModelos(nodos), nodos }
    }

    const sinPorDia = await enTodo()
    expect(sinPorDia.nodos.find(n => n.type === 'Box' && n.key === 'nota-s')?.text).toBe(NOTA)
    expect(sinPorDia.nodos.find(n => n.type === 'Text' && n.text === NOTA)?.props.wrap).toBe('wrap')
    const porDia: RegistroOpencode = {
      [new Date(2026, 5, 17).getTime()]: { 'DeepSeek 4.1|medium': [0, 0, 0, 0] },
    }
    const conPorDia = await enTodo(porDia)
    expect(conPorDia.nodos.find(n => n.type === 'Box' && n.key === 'nota-s')).toBeUndefined()
    expect(conPorDia.filas.length - sinPorDia.filas.length).toBe(1 + Math.ceil(NOTA.length / 40))
  })

  const REGISTRO_DEEPSEEK = (): RegistroOpencode => ({
    [HORA_ACTUAL]: { 'DeepSeek 4.1|xhigh': [600_000, 0, 0, 0] },
  })

  const filaDe = (nodos: Nodo[], modelo: string) =>
    nodos.find(n => n.type === 'Box' && String(n.key).startsWith(`s-${modelo}-`))

  /** La barra de la fila de un modelo: sus celdas llenas y las vacías, que son los espacios con fondo. */
  const barraDe = (nodos: Nodo[], modelo: string) => {
    const i = nodos.findIndex(n => n.type === 'Box' && String(n.key).startsWith(`s-${modelo}-`))
    const resto = nodos.slice(i + 1)
    const fin = resto.findIndex(n => /^(s-|consumo-)/.test(String(n.key)))

    return resto
      .slice(0, fin)
      .filter(n => n.type === 'Text' && (/^█+$/.test(n.text) || n.props.backgroundColor === 'userMessageBackground'))
      .map(n => n.text)
      .join('')
  }

  const agenteEnMarcha = (i: number, estado: 'corriendo' | 'listo' = 'corriendo') => ({
    id: `a${i}`,
    titulo: '',
    modelo: 'DeepSeek 4.1',
    esfuerzo: 'xhigh',
    desde: i,
    ...(estado === 'listo' ? { fin: i + 1 } : {}),
    estado,
    salida: 0,
    total: 0,
  })

  test('la barra de una fila es relativa a la fila mayor', async ($, on) => {
    preparar(on, USO, datos({ registro: REGISTRO_DEEPSEEK() }))
    await $.session.measure(MEDIDA)
    const ui = await montar($)
    await ui.press({ key: 'periodo-hoy' })
    const nodos = await nodosDe(ui)
    await ui.unmount()

    expect(barraDe(nodos, 'DeepSeek 4.1')).toBe('█'.repeat(5))
    expect(barraDe(nodos, 'Opus 5.5')).toBe('█'.repeat(3) + ' '.repeat(2))
  })

  test('el ancho de la barra de una fila es ancho - anchoEtiqueta - sufijo - 1 - 6 - salida - 4', async ($, on) => {
    preparar(on, USO, datos({ registro: REGISTRO_DEEPSEEK() }))
    await $.session.measure(MEDIDA)

    for (const columnas of [40, 32]) {
      const ui = await montar($, { columnas })
      await ui.press({ key: 'periodo-hoy' })
      const nodos = await nodosDe(ui)
      await ui.unmount()

      const conSal = columnas >= 40
      const anchoEtiqueta = conSal ? 18 : 17
      expect(barraDe(nodos, 'DeepSeek 4.1').length).toBe(columnas - anchoEtiqueta - 0 - 1 - 6 - (conSal ? 6 : 0) - 4)
    }
  })

  test('una fila de opencode sin agentes corriendo no lleva glifo de actividad ni x0', async ($, on) => {
    preparar(on, USO, datos({ registro: REGISTRO_DEEPSEEK(), agentes: [agenteEnMarcha(0, 'listo')] }))
    await $.session.measure(MEDIDA)
    const ui = await montar($)
    await ui.press({ key: 'periodo-hoy' })
    const nodos = await nodosDe(ui)
    await ui.unmount()

    const filas = nodos.filter(n => n.type === 'Box' && String(n.key).startsWith('s-'))
    expect(filas.length).toBeGreaterThan(0)
    for (const fila of filas) {
      expect(fila.text).not.toContain('■')
      expect(fila.text).not.toContain('●')
      expect(fila.text).not.toContain('◐')
      expect(fila.text).not.toContain('○')
      expect(fila.text).not.toContain('x0')
    }
  })

  for (const n of [1, 10]) {
    test(`con ${n} agentes corriendo la fila de opencode termina la etiqueta con « ● x${n}» y nada pasa del ancho`, async ($, on) => {
      const agentes = Array.from({ length: n }, (_, i) => agenteEnMarcha(i))
      preparar(on, USO, datos({ registro: REGISTRO_DEEPSEEK(), agentes }))
      await $.session.measure(MEDIDA)
      const ui = await montar($)
      await ui.press({ key: 'periodo-hoy' })
      const nodos = await nodosDe(ui)
      await ui.unmount()

      const fila = filaDe(nodos, 'DeepSeek 4.1')
      const sufijo = 4 + String(n).length
      const anchoEtiqueta = 'DeepSeek 4.1 xhigh'.length
      expect(fila?.text.startsWith(`${'DeepSeek 4.1 xhigh'.padEnd(anchoEtiqueta)} ● x${n}`)).toBe(true)
      expect(fila?.text).not.toContain('…')
      expect(barraDe(nodos, 'DeepSeek 4.1').length).toBe(40 - anchoEtiqueta - sufijo - 1 - 6 - 4)
      expect(nodos.some(x => x.type === 'Text' && x.text === '   sal')).toBe(false)

      const lineas = [
        ...nodos.filter(x => x.type === 'Text').map(x => x.text),
        ...nodos
          .filter(x => x.type === 'Box' && /^(s-|composicion-|colores-)/.test(String(x.key)))
          .map(x => x.text),
      ]
      for (const linea of lineas) expect(linea.length).toBeLessThanOrEqual(40)
    })
  }

  test('a 40 columnas una etiqueta de 20 sale entera y sin la columna sal', async ($, on) => {
    preparar(on, {}, datos({ registro: { [HORA_ACTUAL]: { 'DeepSeek V4.1|medium': [300_000, 100_000, 0, 0] } } }))
    await $.session.measure(MEDIDA)
    const ui = await montar($)
    const nodos = await nodosDe(ui)
    await ui.unmount()

    expect(filaDe(nodos, 'DeepSeek V4.1')?.text.startsWith('DeepSeek V4.1 medium')).toBe(true)
    expect(nodos.some(n => n.type === 'Text' && n.text === '   sal')).toBe(false)
  })

  test('a 32 columnas la segunda fila de pestañas, con Agentes, quita una fila de modelos', async ($, on) => {
    const modelos = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']
    const esfuerzos = ['low', 'medium', 'high', 'xhigh', 'max'] as const
    const porClave = Object.fromEntries(
      modelos.flatMap((m, i) => esfuerzos.map((e, j) => [clave(m, e), [100_000 * (i * 5 + j + 1), 0, 0, 0]])),
    )
    const { extension } = preparar(on, { 'uso:s1': { [HORA_ACTUAL]: porClave } }, datos())
    await $.session.measure(MEDIDA)
    const cuantas = async () => {
      const ui = await montar($, { columnas: 32, bodyRows: 40 })
      const filas = filasModelos(await nodosDe(ui))
      await ui.unmount()

      return filas.length
    }

    expect(await cuantas()).toBe(7)
    extension.valor = datos({ agentes: [agenteEnMarcha(0, 'listo')] })
    expect(await cuantas()).toBe(6)
  })

  test('con un agente de opencode DeepSeek xhigh corriendo a 40 columnas salen títulos total y % y no sal', async ($, on) => {
    preparar(on, USO, datos({ registro: REGISTRO_DEEPSEEK(), agentes: [agenteEnMarcha(0)] }))
    await $.session.measure(MEDIDA)
    const ui = await montar($)
    await ui.press({ key: 'periodo-hoy' })
    const nodos = await nodosDe(ui)
    await ui.unmount()

    const textos = nodos.filter(n => n.type === 'Text')
    expect(textos.some(n => n.text === ' total')).toBe(true)
    expect(textos.some(n => n.text === '   %')).toBe(true)
    expect(textos.some(n => n.text === '   sal')).toBe(false)
    const filaTitulos = nodos.findIndex(n => n.type === 'Box' && n.key === 'leyenda-0')
    expect(nodos[filaTitulos]?.text.endsWith(' total   %')).toBe(true)
    // Un hueco flexible antes de los títulos los lleva al borde derecho, sobre sus columnas.
    const titulos = nodos.findIndex(n => n.type === 'Box' && n.key === 'titulos')
    expect(nodos.slice(filaTitulos, titulos).some(n => n.type === 'Box' && n.props.flexGrow === 1)).toBe(true)

    const lineas = [
      ...textos.map(n => n.text),
      ...nodos
        .filter(n => n.type === 'Box' && /^(s-|composicion-|colores-|leyenda-)/.test(String(n.key)))
        .map(n => n.text),
    ]
    for (const linea of lineas) expect(linea.length).toBeLessThanOrEqual(40)
  })
})

describe('pestaña Consumo: archivo mensual', () => {
  test('al abrir sesión archiva por día en archivo:AAAA-MM:<sesión> lo de más de 15 días; repetir no cambia el archivo', async ($, on) => {
    const vieja = new Date(2026, 4, 28, 14).getTime()
    const masVieja = new Date(2026, 4, 27, 9).getTime()
    const { guardados } = preparar(on, {
      'uso:s1': {
        [vieja]: { [K_SONNET]: [100_000, 0, 0, 0] },
        [HORA_ACTUAL]: { [K_HAIKU]: [200_000, 0, 0, 0] },
      },
    })
    motorSesion(on)
    await iniciar($)

    const reciente = { [HORA_ACTUAL]: { [K_HAIKU]: [200_000, 0, 0, 0] } }
    const archivado = { s1: { [new Date(2026, 4, 28).getTime()]: { [K_SONNET]: [100_000, 0, 0, 0] } } }
    expect(guardados.get('archivo:2026-05:s1')).toEqual(archivado)
    expect(guardados.get('uso:s1')).toEqual(reciente)

    await iniciar($)
    expect(guardados.get('archivo:2026-05:s1')).toEqual(archivado)
    expect(guardados.get('uso:s1')).toEqual(reciente)

    // Más horas viejas: se suman al archivo sin perder los días ya archivados.
    guardados.set('uso:s1', { ...reciente, [masVieja]: { [K_SONNET]: [50_000, 0, 0, 0] } })
    await iniciar($)
    expect(guardados.get('archivo:2026-05:s1')).toEqual({
      s1: {
        ...archivado.s1,
        [new Date(2026, 4, 27).getTime()]: { [K_SONNET]: [50_000, 0, 0, 0] },
      },
    })
    expect(guardados.get('uso:s1')).toEqual(reciente)
  })

  test('cada sesión se archiva en su propia clave, la clave del mes sin sesión no se toca y Mes, Año y Todo las suman', async ($, on) => {
    const dia1 = new Date(2026, 5, 1).getTime()
    const sinSesion = {
      s1: { [new Date(2026, 4, 20).getTime()]: { [K_SONNET]: [10_000, 0, 0, 0] } },
      s3: { [new Date(2026, 4, 20).getTime()]: { [K_SONNET]: [20_000, 0, 0, 0] } },
    }
    const { guardados, escrituras } = preparar(on, {
      'archivo:2026-05': sinSesion,
      'archivo:2026-06': { s3: { [dia1]: { [K_SONNET]: [40_000, 0, 0, 0] } } },
      'uso:s1': {
        [new Date(2026, 4, 28, 14).getTime()]: { [K_SONNET]: [100_000, 0, 0, 0] },
        [new Date(2026, 5, 1, 9).getTime()]: { [K_SONNET]: [200_000, 0, 0, 0] },
      },
      'uso:s2': { [new Date(2026, 5, 1, 9).getTime()]: { [K_HAIKU]: [400_000, 0, 0, 0] } },
    })
    motorSesion(on)
    await iniciar($)

    expect(guardados.get('archivo:2026-05')).toEqual(sinSesion)
    expect(escrituras).not.toContain('archivo:2026-05')
    expect(escrituras).not.toContain('archivo:2026-06')
    expect(guardados.get('archivo:2026-06:s1')).toEqual({ s1: { [dia1]: { [K_SONNET]: [200_000, 0, 0, 0] } } })
    expect(guardados.get('archivo:2026-06:s2')).toEqual({ s2: { [dia1]: { [K_HAIKU]: [400_000, 0, 0, 0] } } })

    await $.session.measure(MEDIDA)
    const ui = await montar($)
    await ui.press({ key: 'periodo-mes' })
    expect(await cabecera(ui)).toMatch(/^MES 640k · sal 0/)
    for (const [key, titulo] of [['periodo-anio', 'AÑO'], ['periodo-todo', 'HISTÓRICO']] as const) {
      await ui.press({ key })
      expect(await cabecera(ui)).toMatch(new RegExp(`^${titulo} 770k · sal 0`))
    }
    await ui.unmount()
  })

  test('Mes, Año y Todo suman uso: y el archivo sin contar dos veces un día que uso: aún tiene', async ($, on) => {
    preparar(on, {
      'uso:s1': { [HORA_ACTUAL]: { [K_HAIKU]: [200_000, 0, 0, 0] } },
      'archivo:2026-06': {
        s1: {
          // Hoy sigue en `uso:s1`: este día no cuenta.
          [new Date(2026, 5, 17).getTime()]: { [K_HAIKU]: [999_000, 0, 0, 0] },
          [new Date(2026, 5, 1).getTime()]: { [K_SONNET]: [100_000, 0, 0, 0] },
        },
      },
    })
    await $.session.measure(MEDIDA)
    const ui = await montar($)

    for (const p of PERIODOS.filter(x => x.periodo === 'mes' || x.periodo === 'anio' || x.periodo === 'todo')) {
      await ui.press({ key: p.key })
      expect(await cabecera(ui)).toMatch(new RegExp(`^${p.titulo} 300k · sal 0`))
    }
    await ui.unmount()
  })

  test('Hoy y Semana no leen el archivo: un día enorme archivado no cambia su total', async ($, on) => {
    preparar(on, {
      'uso:s1': { [HORA_ACTUAL]: { [K_HAIKU]: [200_000, 0, 0, 0] } },
      'archivo:2026-06': { otra: { [new Date(2026, 5, 17).getTime()]: { [K_OPUS]: [9_000_000, 0, 0, 0] } } },
    })
    await $.session.measure(MEDIDA)
    const ui = await montar($)

    expect(await cabecera(ui)).toMatch(/^SEMANA 200k · sal 0/)
    await ui.press({ key: 'periodo-hoy' })
    expect(await cabecera(ui)).toMatch(/^HOY 200k · sal 0/)

    // Control: Mes sí lo lee.
    await ui.press({ key: 'periodo-mes' })
    expect(await cabecera(ui)).not.toMatch(/^MES 200k /)
    await ui.unmount()
  })

  test('lo que otra terminal anota mientras se archiva no se pisa al reescribir uso:', async ($, on) => {
    const vieja = new Date(2026, 4, 28, 14).getTime()
    const { guardados } = preparar(
      on,
      {
        'uso:otra': {
          [vieja]: { [K_SONNET]: [100_000, 0, 0, 0] },
          [HORA_ACTUAL]: { [K_HAIKU]: [200_000, 0, 0, 0] },
        },
      },
      undefined,
      {},
      clave => {
        if (clave === 'archivo:2026-05:otra') {
          guardados.set('uso:otra', {
            [vieja]: { [K_SONNET]: [100_000, 0, 0, 0] },
            [HORA_ACTUAL]: { [K_HAIKU]: [205_000, 0, 0, 0] },
          })
        }

        return false
      },
    )
    motorSesion(on)
    await iniciar($)

    expect(guardados.get('uso:otra')).toEqual({ [HORA_ACTUAL]: { [K_HAIKU]: [205_000, 0, 0, 0] } })
    expect(guardados.get('archivo:2026-05:otra')).toEqual({
      otra: { [new Date(2026, 4, 28).getTime()]: { [K_SONNET]: [100_000, 0, 0, 0] } },
    })
  })

  test('lo que otra terminal anota mientras se archiva evita que se borre uso:', async ($, on) => {
    const vieja = new Date(2026, 4, 28, 14).getTime()
    const { guardados } = preparar(
      on,
      { 'uso:otra': { [vieja]: { [K_SONNET]: [100_000, 0, 0, 0] } } },
      undefined,
      {},
      clave => {
        if (clave === 'archivo:2026-05:otra') {
          guardados.set('uso:otra', {
            [vieja]: { [K_SONNET]: [100_000, 0, 0, 0] },
            [HORA_ACTUAL]: { [K_HAIKU]: [5_000, 0, 0, 0] },
          })
        }

        return false
      },
    )
    motorSesion(on)
    await iniciar($)

    expect(guardados.get('uso:otra')).toEqual({ [HORA_ACTUAL]: { [K_HAIKU]: [5_000, 0, 0, 0] } })
    expect(guardados.get('archivo:2026-05:otra')).toEqual({
      otra: { [new Date(2026, 4, 28).getTime()]: { [K_SONNET]: [100_000, 0, 0, 0] } },
    })
  })
})

describe('pestaña Consumo: comparación con el periodo anterior', () => {
  test('con ayer completo Hoy muestra ▲ N % vs ayer; sin datos de ayer no la muestra', async ($, on) => {
    const { guardados } = preparar(on, {
      'uso:s1': {
        [new Date(2026, 5, 15, 10).getTime()]: { [K_HAIKU]: [1_000, 0, 0, 0] },
        [new Date(2026, 5, 16, 10).getTime()]: { [K_HAIKU]: [100_000, 0, 0, 0] },
        // Después de las 14:30 de ayer: no entra en la comparación.
        [new Date(2026, 5, 16, 20).getTime()]: { [K_HAIKU]: [500_000, 0, 0, 0] },
        [HORA_ACTUAL]: { [K_HAIKU]: [118_000, 0, 0, 0] },
      },
    })
    await $.session.measure(MEDIDA)
    const ui = await montar($)
    await ui.press({ key: 'periodo-hoy' })
    await esperar()
    expect(await cabecera(ui)).toMatch(/^HOY 118k · sal 0 +▲ 18 % vs ayer$/)
    await ui.unmount()

    guardados.set('uso:s1', { [HORA_ACTUAL]: { [K_HAIKU]: [118_000, 0, 0, 0] } })
    await $.session.measure(MEDIDA)
    const sinAyer = await montar($)
    await esperar()
    const titulo = await cabecera(sinAyer)
    expect(titulo).toMatch(/^HOY 118k · sal 0/)
    expect(titulo).not.toContain('vs')
    await sinAyer.unmount()
  })

  /** La cabecera de `key` con el panel recién montado. */
  async function cabeceraDe($: Engine, key: string) {
    const ui = await montar($)
    await ui.press({ key })
    await esperar()
    const titulo = await cabecera(ui)
    await ui.unmount()

    return titulo
  }

  const DEEPSEEK = 'DeepSeek 4.1|medium'

  test('Hoy con opencode compara Claude + opencode de hoy contra los de ayer; sin la extensión, solo Claude', async ($, on) => {
    const { extension } = preparar(
      on,
      {
        'uso:s1': {
          [new Date(2026, 5, 15, 10).getTime()]: { [K_HAIKU]: [1_000, 0, 0, 0] },
          [new Date(2026, 5, 16, 10).getTime()]: { [K_HAIKU]: [100_000, 0, 0, 0] },
          [HORA_ACTUAL]: { [K_HAIKU]: [118_000, 0, 0, 0] },
        },
      },
      {
        registro: {
          [new Date(2026, 5, 16, 10).getTime()]: { [DEEPSEEK]: [50_000, 0, 0, 0] },
          [HORA_ACTUAL]: { [DEEPSEEK]: [182_000, 0, 0, 0] },
        },
        sesion: {},
        agentes: [],
      },
    )
    await $.session.measure(MEDIDA)

    // Hoy 118k + 182k = 300k contra ayer 100k + 50k = 150k.
    expect(await cabeceraDe($, 'periodo-hoy')).toMatch(/^HOY 300k · sal 0 +▲ 100 % vs ayer$/)

    // Sin la extensión: 118k contra 100k.
    extension.valor = undefined
    expect(await cabeceraDe($, 'periodo-hoy')).toMatch(/^HOY 118k · sal 0 +▲ 18 % vs ayer$/)
  })

  test('Semana con opencode no compara: el registro por hora no llega a la ventana anterior; sin la extensión, sí', async ($, on) => {
    const { extension } = preparar(
      on,
      {
        // La semana empieza el 12 a las 14:30; la anterior, el 5.
        'uso:s1': {
          [new Date(2026, 5, 4, 10).getTime()]: { [K_HAIKU]: [1_000, 0, 0, 0] },
          [new Date(2026, 5, 8, 10).getTime()]: { [K_HAIKU]: [100_000, 0, 0, 0] },
          [HORA_ACTUAL]: { [K_HAIKU]: [118_000, 0, 0, 0] },
        },
      },
      { registro: { [HORA_ACTUAL]: { [DEEPSEEK]: [182_000, 0, 0, 0] } }, sesion: {}, agentes: [] },
    )
    await $.session.measure(MEDIDA)

    const conOpencode = await cabeceraDe($, 'periodo-semana')
    expect(conOpencode).toMatch(/^SEMANA 300k · sal 0/)
    expect(conOpencode).not.toContain('vs')
    expect(conOpencode).not.toMatch(/[▲▼]/)

    extension.valor = undefined
    expect(await cabeceraDe($, 'periodo-semana')).toMatch(/^SEMANA 118k · sal 0 +▲ 18 % vs ant\.$/)
  })

  test('Mes con porDia compara el total de Claude + opencode de ambos meses; sin la extensión, solo Claude', async ($, on) => {
    const { extension } = preparar(
      on,
      {
        'uso:s1': { [HORA_ACTUAL]: { [K_HAIKU]: [118_000, 0, 0, 0] } },
        // El mes anterior completo desde el día 1, en el archivo de otra sesión.
        'archivo:2026-05': {
          otra: {
            [new Date(2026, 4, 1).getTime()]: { [K_SONNET]: [100_000, 0, 0, 0] },
            [new Date(2026, 4, 10).getTime()]: { [K_SONNET]: [100_000, 0, 0, 0] },
          },
        },
      },
      {
        registro: {},
        porDia: {
          [new Date(2026, 4, 5).getTime()]: { [DEEPSEEK]: [100_000, 0, 0, 0] },
          [new Date(2026, 5, 17).getTime()]: { [DEEPSEEK]: [300_000, 0, 0, 0] },
        },
        sesion: {},
        agentes: [],
      },
    )
    await $.session.measure(MEDIDA)

    // 118k + 300k = 418k contra 200k + 100k = 300k: ▲ 39 %.
    expect(await cabeceraDe($, 'periodo-mes')).toMatch(/^MES 418k · sal 0 +▲ 39 % vs ant\.$/)

    // Sin la extensión: 118k contra 200k, ▼ 41 %.
    extension.valor = undefined
    expect(await cabeceraDe($, 'periodo-mes')).toMatch(/^MES 118k · sal 0 +▼ 41 % vs ant\.$/)
  })

  test('sin horas, la extensión se toma como 8 días y no compara opencode; con horas, sí', async ($, on) => {
    const { extension } = preparar(
      on,
      {
        'uso:s1': {
          [new Date(2026, 5, 4, 10).getTime()]: { [K_HAIKU]: [1_000, 0, 0, 0] },
          [new Date(2026, 5, 8, 10).getTime()]: { [K_HAIKU]: [100_000, 0, 0, 0] },
          [HORA_ACTUAL]: { [K_HAIKU]: [118_000, 0, 0, 0] },
        },
      },
      {
        registro: {
          [new Date(2026, 5, 8, 10).getTime()]: { [DEEPSEEK]: [50_000, 0, 0, 0] },
          [HORA_ACTUAL]: { [DEEPSEEK]: [182_000, 0, 0, 0] },
        },
        sesion: {},
        agentes: [],
      },
    )
    await $.session.measure(MEDIDA)

    const sinHoras = await cabeceraDe($, 'periodo-semana')
    expect(sinHoras).toMatch(/^SEMANA 300k · sal 0/)
    expect(sinHoras).not.toContain('vs')

    extension.valor = { ...(extension.valor as DatosOpencode), horas: 360 }
    await $.session.measure(MEDIDA)
    expect(await cabeceraDe($, 'periodo-semana')).toMatch(/^SEMANA 300k · sal 0 +▲ 100 % vs ant\.$/)
  })

  test('sin horas, una ventana anterior que empieza hace 7,5 días sí se compara', async ($, on) => {
    const X = AHORA + 6.5 * DIA_MS
    const medida = {
      ...MEDIDA,
      rateLimits: MEDIDA.rateLimits.map(l =>
        l.kind === 'seven_day' ? { ...l, resetsAt: new Date(X).toISOString() } : l,
      ),
    }
    preparar(
      on,
      {
        'uso:s1': {
          [new Date(2026, 5, 4, 10).getTime()]: { [K_HAIKU]: [1_000, 0, 0, 0] },
          [new Date(2026, 5, 10, 10).getTime()]: { [K_HAIKU]: [100_000, 0, 0, 0] },
          [HORA_ACTUAL]: { [K_HAIKU]: [118_000, 0, 0, 0] },
        },
      },
      {
        registro: {
          [new Date(2026, 5, 10, 10).getTime()]: { [DEEPSEEK]: [50_000, 0, 0, 0] },
          [HORA_ACTUAL]: { [DEEPSEEK]: [182_000, 0, 0, 0] },
        },
        sesion: {},
        agentes: [],
      },
    )
    await $.session.measure(medida)

    expect(await cabeceraDe($, 'periodo-semana')).toMatch(/^SEMANA 300k · sal 0 +▲ 100 % vs ant\.$/)
  })

  test('sin horas, una ventana anterior que empieza hace 9 días no se compara', async ($, on) => {
    const X = AHORA + 5 * DIA_MS
    const medida = {
      ...MEDIDA,
      rateLimits: MEDIDA.rateLimits.map(l =>
        l.kind === 'seven_day' ? { ...l, resetsAt: new Date(X).toISOString() } : l,
      ),
    }
    preparar(
      on,
      {
        'uso:s1': {
          [new Date(2026, 5, 4, 10).getTime()]: { [K_HAIKU]: [1_000, 0, 0, 0] },
          [new Date(2026, 5, 10, 10).getTime()]: { [K_HAIKU]: [100_000, 0, 0, 0] },
          [HORA_ACTUAL]: { [K_HAIKU]: [118_000, 0, 0, 0] },
        },
      },
      {
        registro: {
          [new Date(2026, 5, 10, 10).getTime()]: { [DEEPSEEK]: [50_000, 0, 0, 0] },
          [HORA_ACTUAL]: { [DEEPSEEK]: [182_000, 0, 0, 0] },
        },
        sesion: {},
        agentes: [],
      },
    )
    await $.session.measure(medida)

    const titulo = await cabeceraDe($, 'periodo-semana')
    expect(titulo).toMatch(/^SEMANA 300k · sal 0/)
    expect(titulo).not.toContain('vs')
  })
})

describe('pestaña Consumo: atoms de otro periodo o de la forma anterior', () => {
  test('un consumo calculado para Semana no se dibuja bajo HOY; la relectura trae el de Hoy', async ($, on) => {
    const { lecturas } = preparar(on, USO, undefined, { periodo: 'hoy', consumo: consumoGrande('semana', new Date(2026, 5, 12).getTime()) })
    let soltar = () => {}
    lecturas.retener = new Promise<void>(r => {
      soltar = r
    })
    const ui = await montar($)

    const nodos = tarjetaConsumo(await nodosDe(ui))
    expect(nodos.some(n => n.text.includes('4,4M'))).toBe(false)
    expect(await cabecera(ui)).toBe('')

    soltar()
    await esperar()
    expect(await cabecera(ui)).toMatch(/^HOY 300k · sal 100k/)
    await ui.unmount()
  })

  test('una relectura de Semana que termina después de pulsar Hoy no deja su total bajo HOY', async ($, on) => {
    const { lecturas } = preparar(on, {
      ...USO,
      'uso:otra': { [new Date(2026, 5, 14, 10).getTime()]: { [K_OPUS]: [4_100_000, 0, 0, 0] } },
    })
    await $.session.measure(MEDIDA)
    const ui = await montar($)
    await esperar()
    expect(await cabecera(ui)).toMatch(/^SEMANA 4,4M /)

    // La próxima relectura (de Semana) queda esperando en la lista de claves.
    let soltar = () => {}
    lecturas.retener = new Promise<void>(r => {
      soltar = r
    })
    const antes = lecturas.claves
    const lenta = $.session.measure(MEDIDA)
    for (let i = 0; i < 100 && lecturas.claves === antes; i++) await new Promise(r => setTimeout(r, 0))
    expect(lecturas.claves).toBe(antes + 1)

    await ui.press({ key: 'periodo-hoy' })
    expect(await cabecera(ui)).toMatch(/^HOY 300k · sal 100k/)

    soltar()
    await lenta
    await esperar()
    const titulo = await cabecera(ui)
    expect(titulo).not.toContain('4,4M')
    expect(titulo).toMatch(/^$|^HOY 300k /)
    await ui.unmount()
  })

  test('una lectura de Mes que termina después de pulsar Hoy no pisa el consumo de Hoy', async ($, on) => {
    const { lecturas } = preparar(on, USO)
    await $.session.measure(MEDIDA)
    const ui = await montar($)
    await esperar()
    expect(await cabecera(ui)).toMatch(/^SEMANA 300k · sal 100k/)

    let soltar = () => {}
    lecturas.retener = new Promise<void>(r => {
      soltar = r
    })
    const antes = lecturas.claves
    const lenta = ui.press({ key: 'periodo-mes' })
    for (let i = 0; i < 100 && lecturas.claves === antes; i++) await new Promise(r => setTimeout(r, 0))
    expect(lecturas.claves).toBe(antes + 1)

    await ui.press({ key: 'periodo-hoy' })
    expect(await cabecera(ui)).toMatch(/^HOY 300k · sal 100k/)

    soltar()
    await lenta
    await esperar()
    expect(await cabecera(ui)).toMatch(/^HOY 300k · sal 100k/)
    const textos = (await nodosDe(ui)).map(n => n.text)
    expect(textos).not.toContain('leyendo consumo…')
    await ui.unmount()
  })

  test('al cambiar de periodo la relectura pendiente dice leyendo consumo… y no sin respuestas anotadas todavía', async ($, on) => {
    const { lecturas } = preparar(on, USO)
    await $.session.measure(MEDIDA)
    const ui = await montar($)
    await esperar()
    expect(await cabecera(ui)).toMatch(/^SEMANA 300k · sal 100k/)

    let soltar = () => {}
    lecturas.retener = new Promise<void>(r => {
      soltar = r
    })
    const antes = lecturas.claves
    const pulsar = ui.press({ key: 'periodo-mes' })
    for (let i = 0; i < 100 && lecturas.claves === antes; i++) await new Promise(r => setTimeout(r, 0))
    expect(lecturas.claves).toBe(antes + 1)

    const textos = (await nodosDe(ui)).map(n => n.text)
    expect(textos).toContain('leyendo consumo…')
    expect(textos).not.toContain('sin respuestas anotadas todavía')

    soltar()
    await pulsar
    expect(await cabecera(ui)).toMatch(/^MES 300k/)
    await ui.unmount()
  })

  test('con consumo solo de un día anterior, Hoy dice sin consumo en este periodo y Todo muestra los datos', async ($, on) => {
    preparar(on, { 'uso:s1': { [HORA_ACTUAL - DIA_MS]: { [K_OPUS]: [200_000, 100_000, 0, 0] } } })
    await $.session.measure(MEDIDA)
    const ui = await montar($)

    await ui.press({ key: 'periodo-hoy' })
    const textosHoy = (await nodosDe(ui)).map(n => n.text)
    expect(textosHoy).toContain('sin consumo en este periodo')
    expect(textosHoy).not.toContain('sin respuestas anotadas todavía')

    await ui.press({ key: 'periodo-todo' })
    const textosTodo = (await nodosDe(ui)).map(n => n.text)
    expect(await cabecera(ui)).toMatch(/^HISTÓRICO 300k/)
    expect(textosTodo).not.toContain('sin consumo en este periodo')
    expect(textosTodo).not.toContain('sin respuestas anotadas todavía')
    await ui.unmount()
  })

  test('con el store vacío, Todo dice sin respuestas anotadas todavía', async ($, on) => {
    preparar(on, {})
    await $.session.measure(MEDIDA)
    const ui = await montar($)

    await ui.press({ key: 'periodo-todo' })
    expect((await nodosDe(ui)).map(n => n.text)).toContain('sin respuestas anotadas todavía')
    await ui.unmount()
  })

  test('sesion y consumo con la forma anterior no rompen Inicio ni Consumo y se dibujan sin datos hasta releer', async ($, on) => {
    const viejo = {
      desde: 0,
      filas: [{ modelo: 'Opus 5.5', esfuerzo: 'high', origen: 'principal', total: 4_400_000, salida: 0 }],
      total: 4_400_000,
      salida: 0,
      registroDesde: null,
      dias: [{ inicio: new Date(2026, 5, 17).getTime(), total: 4_400_000 }],
    }
    // Con `periodo`, solo la forma decide que no se use.
    const { estado, lecturas } = preparar(on, USO, undefined, { periodo: 'semana', sesion: viejo, consumo: { ...viejo, periodo: 'semana' } })

    const ui = await montar($, { pulsar: false })
    expect((await nodosDe(ui)).some(n => n.text.includes('4,4M'))).toBe(false)
    let soltar = () => {}
    lecturas.retener = new Promise<void>(r => {
      soltar = r
    })

    await ui.press({ key: 'pestana-consumo' })
    expect(await ui.find({ type: 'Box', key: 'tarjeta-consumo' })).toBeDefined()
    expect(tarjetaConsumo(await nodosDe(ui)).some(n => n.text.includes('4,4M'))).toBe(false)
    expect(await cabecera(ui)).toBe('')

    soltar()
    await esperar()
    // Actualiza un atom sin sembrar para que el panel se redibuje con lo que dejó la relectura.
    await $.session.measure({ ...MEDIDA, changed: [] })
    await esperar()
    expect(await cabecera(ui)).toMatch(/^SEMANA 300k · sal 100k/)
    expect(estado.get('consumo')?.value).toHaveProperty('tramos')
    expect(estado.get('sesion')?.value).toHaveProperty('cuentas')
    await ui.press({ key: 'pestana-inicio' })
    expect((await nodosDe(ui)).some(n => n.text.includes('300k'))).toBe(true)
    await ui.unmount()
  })

  /** 182k de DeepSeek en opencode, en la hora actual. */
  const DEEPSEEK: DatosOpencode = { registro: { [HORA_ACTUAL]: { 'DeepSeek 4.1|medium': [182_000, 0, 0, 0] } }, sesion: {}, agentes: [] }

  const casos = [
    { nombre: 'un consumo de Semana', sembrado: { periodo: 'hoy', consumo: consumoGrande('semana', new Date(2026, 5, 12).getTime()) } },
    { nombre: 'ningún consumo', sembrado: { periodo: 'hoy' } },
  ]
  for (const caso of casos) {
    test(`con ${caso.nombre} bajo HOY, opencode no llena la cabecera hasta releer`, async ($, on) => {
      const { lecturas } = preparar(on, {}, DEEPSEEK, caso.sembrado)
      let soltar = () => {}
      lecturas.retener = new Promise<void>(r => {
        soltar = r
      })
      const ui = await montar($)
      expect(await cabecera(ui)).toBe('')
      expect(filasModelos(await nodosDe(ui)).some(f => f.includes('DeepSeek'))).toBe(false)

      soltar()
      await esperar()
      expect(await cabecera(ui)).toMatch(/^HOY 182k · sal 0/)
      await ui.unmount()
    })
  }

  test('un consumo de Hoy vigente sin filas de Claude muestra las filas de opencode', async ($, on) => {
    const vigente = { ...resumir([], new Date(2026, 5, 17).getTime(), AHORA), periodo: 'hoy' }
    preparar(on, {}, DEEPSEEK, { periodo: 'hoy', consumo: vigente })
    const ui = await montar($)
    expect(await cabecera(ui)).toMatch(/^HOY 182k · sal 0/)
    expect(filasModelos(await nodosDe(ui)).some(f => f.includes('DeepSeek'))).toBe(true)
    await ui.unmount()
  })
})

describe('pestaña Consumo: relectura en segundo plano', () => {
  test('una respuesta termina con la relectura retenida y al soltarla Consumo muestra el total nuevo', async ($, on) => {
    const { guardados, lecturas } = preparar(on, { 'uso:s1': {}, 'uso:otra': USO['uso:s1'] })
    motorResponde(on, 'claude-opus-5-5')
    await $.session.measure(MEDIDA)
    const ui = await montar($)
    await esperar()
    expect(await cabecera(ui)).toMatch(/^SEMANA 300k · sal 100k/)

    let soltar = () => {}
    lecturas.retenerPrimera['uso:otra'] = new Promise<void>(r => {
      soltar = r
    })
    const antes = lecturas.porClave['uso:otra'] ?? 0
    try {
      await paso($, 'claude-opus-5-5', 'high')
      expect(lecturas.porClave['uso:otra']).toBe(antes + 1)
      expect(guardados.get('uso:s1')).toEqual({ [HORA_ACTUAL]: { [K_OPUS]: [1_000, 2_000, 90_000, 7_000] } })
      expect(await cabecera(ui)).toMatch(/^SEMANA 300k · sal 100k/)
    } finally {
      soltar()
    }
    await esperar()
    expect(await cabecera(ui)).toMatch(/^SEMANA 400k · sal 102k/)
    await ui.unmount()
  })

  test('tres respuestas con la relectura retenida se juntan en como mucho dos lecturas y el total incluye las tres', async ($, on) => {
    const { guardados, lecturas } = preparar(on, { 'uso:otra': USO['uso:s1'] })
    motorResponde(on, 'claude-opus-5-5')
    await $.session.measure(MEDIDA)
    const ui = await montar($)
    await esperar()
    expect(await cabecera(ui)).toMatch(/^SEMANA 300k · sal 100k/)

    let soltar = () => {}
    lecturas.retenerPrimera['uso:otra'] = new Promise<void>(r => {
      soltar = r
    })
    const antes = lecturas.porClave['uso:otra'] ?? 0
    try {
      await paso($, 'claude-opus-5-5', 'high')
      await paso($, 'claude-opus-5-5', 'high')
      await paso($, 'claude-opus-5-5', 'high')
      expect(guardados.get('uso:s1')).toEqual({ [HORA_ACTUAL]: { [K_OPUS]: [3_000, 6_000, 270_000, 21_000] } })
    } finally {
      soltar()
    }
    await esperar()
    expect((lecturas.porClave['uso:otra'] ?? 0) - antes).toBeLessThanOrEqual(2)
    expect(await cabecera(ui)).toMatch(/^SEMANA 600k · sal 106k/)
    await ui.unmount()
  })

  test('una relectura de Semana retenida no pisa el consumo de Hoy elegido después', async ($, on) => {
    const { estado, lecturas } = preparar(
      on,
      { 'uso:s1': {}, 'uso:otra': USO['uso:s1'] },
      undefined,
      { consumo: consumoGrande('semana', new Date(2026, 5, 12).getTime()) },
    )
    motorResponde(on, 'claude-opus-5-5')
    await $.session.measure(MEDIDA)
    const ui = await montar($)
    await esperar()
    expect(await cabecera(ui)).toMatch(/^SEMANA 300k · sal 100k/)

    let soltar = () => {}
    lecturas.retenerPrimera['uso:otra'] = new Promise<void>(r => {
      soltar = r
    })
    const antes = lecturas.porClave['uso:otra'] ?? 0
    try {
      await paso($, 'claude-opus-5-5', 'high')
      expect(lecturas.porClave['uso:otra']).toBe(antes + 1)
      await ui.press({ key: 'periodo-hoy' })
    } finally {
      soltar()
    }
    await esperar()
    expect((estado.get('consumo')?.value as { periodo?: string } | undefined)?.periodo).toBe('hoy')
    await ui.unmount()
  })
})

describe('relectura fuera de Consumo', () => {
  test('en Inicio una respuesta no lee lo de otra sesión y actualiza «Esta sesión»', async ($, on) => {
    const { lecturas } = preparar(on, {
      'uso:s1': {},
      'uso:otra': { [HORA_ACTUAL]: { [K_SONNET]: [40_000, 0, 0, 0] } },
      'meta:otra': { cuenta: 'otra', proyecto: 'P', respuestas: { [String(HORA_ACTUAL)]: 1 }, limites: [] },
    })
    motorSesion(on)
    motorResponde(on, 'claude-opus-5-5')
    await iniciar($)
    const ui = await montar($, { pulsar: false })
    await esperar()
    const antes = {
      usoOtra: lecturas.porClave['uso:otra'] ?? 0,
      metaOtra: lecturas.porClave['meta:otra'] ?? 0,
    }

    await paso($, 'claude-opus-5-5', 'high')
    expect(lecturas.porClave['uso:otra'] ?? 0).toBe(antes.usoOtra)
    expect(lecturas.porClave['meta:otra'] ?? 0).toBe(antes.metaOtra)
    expect((await ui.find({ type: 'Box', key: 'nota-n' }))?.text).toBe('100k · sal 2k · total incluye caché')
    await ui.unmount()
  })

  test('en Inicio session.measure no lee lo de otra sesión y actualiza «Esta sesión»', async ($, on) => {
    const { guardados, lecturas } = preparar(on, {
      'uso:s1': { [HORA_ACTUAL]: { [K_HAIKU]: [10_000, 0, 0, 0] } },
      'uso:otra': { [HORA_ACTUAL]: { [K_SONNET]: [40_000, 0, 0, 0] } },
      'meta:otra': { cuenta: 'otra', proyecto: 'P', respuestas: { [String(HORA_ACTUAL)]: 1 }, limites: [] },
    })
    motorSesion(on)
    await iniciar($)
    const ui = await montar($, { pulsar: false })
    await esperar()
    expect((await ui.find({ type: 'Box', key: 'nota-n' }))?.text).toBe('10k · total incluye caché')
    const antes = {
      usoOtra: lecturas.porClave['uso:otra'] ?? 0,
      metaOtra: lecturas.porClave['meta:otra'] ?? 0,
    }

    guardados.set('uso:s1', { [HORA_ACTUAL]: { [K_OPUS]: [250_000, 50_000, 0, 0] } })
    await $.session.measure(MEDIDA)
    await esperar()
    expect(lecturas.porClave['uso:otra'] ?? 0).toBe(antes.usoOtra)
    expect(lecturas.porClave['meta:otra'] ?? 0).toBe(antes.metaOtra)
    expect((await ui.find({ type: 'Box', key: 'nota-n' }))?.text).toBe('300k · sal 50k · total incluye caché')
    await ui.unmount()
  })

  for (const periodo of ['hoy', 'semana', 'mes', 'anio', 'todo'] as const) {
    test(`con periodo ${periodo} y en Inicio, una respuesta conserva lo de los archivos propios y no lee los ajenos`, async ($, on) => {
      const MAYO = new Date(2026, 4, 10).getTime()
      const ABRIL = new Date(2026, 3, 8).getTime()
      const MARZO = new Date(2026, 2, 5).getTime()
      const { lecturas } = preparar(on, {
        'prefs:periodo': periodo,
        'uso:s1': {},
        'archivo:2026-05:s1': { s1: { [MAYO]: { [K_SONNET]: [70_000, 0, 0, 0] } } },
        'archivo:2026-04': { s1: { [ABRIL]: { [K_HAIKU]: [30_000, 0, 0, 0] } } },
        'archivo:2026-03:otra': { otra: { [MARZO]: { [K_OPUS]: [900_000, 0, 0, 0] } } },
      })
      motorSesion(on)
      motorResponde(on, 'claude-opus-5-5')
      await iniciar($)
      const ui = await montar($, { pulsar: false })
      await esperar()
      expect((await ui.find({ type: 'Box', key: 'nota-n' }))?.text).toBe('100k · total incluye caché')
      const antes = {
        ajeno: lecturas.porClave['archivo:2026-03:otra'] ?? 0,
        propioMayo: lecturas.porClave['archivo:2026-05:s1'] ?? 0,
      }

      await paso($, 'claude-opus-5-5', 'high')
      expect(lecturas.porClave['archivo:2026-03:otra'] ?? 0).toBe(antes.ajeno)
      expect(lecturas.porClave['archivo:2026-05:s1'] ?? 0).toBeGreaterThan(antes.propioMayo)
      expect((await ui.find({ type: 'Box', key: 'nota-n' }))?.text).toBe('200k · sal 2k · total incluye caché')
      if (periodo === 'semana') {
        await ui.press({ key: 'pestana-consumo' })
        await esperar()
        expect(await cabecera(ui)).toMatch(/^SEMANA 100k · sal 2k/)
      }
      await ui.unmount()
    })
  }

  test('si falla una archivo: propia de fuera del periodo, Consumo se escribe y Esta sesión conserva su cifra', async ($, on) => {
    const MAYO = new Date(2026, 4, 10).getTime()
    let falla = false
    preparar(
      on,
      {
        'prefs:periodo': 'semana',
        'uso:s1': {},
        'archivo:2026-05:s1': { s1: { [MAYO]: { [K_SONNET]: [70_000, 0, 0, 0] } } },
      },
      undefined,
      {},
      undefined,
      undefined,
      undefined,
      k => falla && k === 'archivo:2026-05:s1',
    )
    motorSesion(on)
    motorResponde(on, 'claude-opus-5-5')
    await iniciar($)
    const ui = await montar($, { pulsar: false })
    await esperar()
    expect((await ui.find({ type: 'Box', key: 'nota-n' }))?.text).toBe('70k · total incluye caché')

    falla = true
    await paso($, 'claude-opus-5-5', 'high')
    expect((await ui.find({ type: 'Box', key: 'nota-n' }))?.text).toBe('70k · total incluye caché')
    await ui.press({ key: 'pestana-consumo' })
    await esperar()
    expect(await cabecera(ui)).toMatch(/^SEMANA 100k · sal 2k/)
    await ui.unmount()
  })

  test('tras una respuesta en Inicio, abrir Consumo relee lo de otra sesión', async ($, on) => {
    const { guardados } = preparar(on, {
      'uso:s1': USO['uso:s1'],
      'uso:otra': { [HORA_ACTUAL]: { [K_SONNET]: [50_000, 0, 0, 0] } },
    })
    motorSesion(on)
    motorResponde(on, 'claude-opus-5-5')
    await iniciar($)
    const ui = await montar($, { pulsar: false })
    await esperar()
    await paso($, 'claude-opus-5-5', 'high')
    expect((await ui.find({ type: 'Box', key: 'nota-n' }))?.text).toBe('400k · sal 102k · total incluye caché')

    guardados.set('uso:otra', { [HORA_ACTUAL]: { [K_SONNET]: [150_000, 0, 0, 0] } })
    await ui.press({ key: 'pestana-consumo' })
    await esperar()
    expect(await cabecera(ui)).toMatch(/^SEMANA 550k · sal 102k/)
    await ui.unmount()
  })

  test('con Consumo abierta y la lectura retenida, session.measure termina sin esperarla', async ($, on) => {
    const { lecturas } = preparar(on, { 'uso:s1': {}, 'uso:otra': USO['uso:s1'] })
    motorSesion(on)
    await iniciar($)
    const ui = await montar($)
    await esperar()

    let soltar = () => {}
    lecturas.retener = new Promise<void>(r => {
      soltar = r
    })
    const antes = lecturas.claves
    let termino = false
    const medida = $.session.measure(MEDIDA).then(() => {
      termino = true
    })
    for (let i = 0; i < 100 && !termino; i++) await new Promise(r => setTimeout(r, 0))
    try {
      expect(termino).toBe(true)
      expect(lecturas.claves).toBe(antes + 1)
    } finally {
      soltar()
    }
    await medida
    await esperar()
    await ui.unmount()
  })
})

describe('pestaña Consumo: apertura y tick de 30 s', () => {
  test('en Inicio el tick no relee el consumo', async ($, on) => {
    const { lecturas, reloj } = preparar(on, USO)
    motorSesion(on)
    await iniciar($)
    const ui = await montar($, { pulsar: false })
    await esperar()
    const antes = lecturas.claves
    await reloj.advance(30_000)
    await reloj.settle()
    expect(lecturas.claves).toBe(antes)
    await ui.unmount()
  })

  test('al abrir Consumo se relee lo que otra terminal anotó', async ($, on) => {
    const { guardados, lecturas } = preparar(on, USO)
    motorSesion(on)
    await iniciar($)
    const ui = await montar($, { pulsar: false })
    await esperar()
    const antes = lecturas.claves
    guardados.set('uso:otra', { [HORA_ACTUAL]: { [K_SONNET]: [50_000, 20_000, 0, 0] } })
    await ui.press({ key: 'pestana-consumo' })
    await esperar()
    expect(lecturas.claves).toBeGreaterThan(antes)
    expect(await cabecera(ui)).toMatch(/^SEMANA 370k · sal 120k/)
    await ui.unmount()
  })

  test('con Consumo abierta el tick vuelve a leer el consumo', async ($, on) => {
    const { lecturas, reloj } = preparar(on, USO)
    motorSesion(on)
    await iniciar($)
    const ui = await montar($)
    await esperar()
    const antes = lecturas.claves
    await reloj.advance(30_000)
    await reloj.settle()
    await esperar()
    expect(lecturas.claves).toBeGreaterThan(antes)
    await ui.unmount()
  })

  test('con una relectura retenida el tick no lanza otra a la vez', async ($, on) => {
    const { lecturas, reloj } = preparar(on, USO)
    motorSesion(on)
    await iniciar($)
    const ui = await montar($, { pulsar: false })
    await esperar()
    const antes = lecturas.claves
    let soltar = () => {}
    lecturas.retener = new Promise<void>(r => {
      soltar = r
    })
    await ui.press({ key: 'pestana-consumo' })
    await esperar()
    expect(lecturas.claves).toBe(antes + 1)
    try {
      await reloj.advance(30_000)
      await reloj.settle()
      expect(lecturas.claves).toBe(antes + 1)
    } finally {
      soltar()
    }
    await esperar()
    await ui.unmount()
  })

  test('con la primera lectura pendiente dice que está leyendo, no que falló', async ($, on) => {
    const { lecturas } = preparar(on)
    let soltar = () => {}
    lecturas.retener = new Promise<void>(r => {
      soltar = r
    })
    const ui = await montar($)
    const textos = (await nodosDe(ui)).map(n => n.text)
    expect(textos).toContain('leyendo consumo…')
    expect(textos).not.toContain('no se pudo leer el consumo; se reintenta solo')
    soltar()
    await esperar()
    await ui.unmount()
  })

  test('session.start termina y abre el panel con la lectura retenida; al soltarla se ve la semana', async ($, on) => {
    const { lecturas } = preparar(on, { ...USO, 'prefs:pestana': 'consumo' })
    const sesion = motorSesion(on)
    let soltar = () => {}
    lecturas.retener = new Promise<void>(r => {
      soltar = r
    })
    let termino = false
    const arranque = $.session.start({ cwd: CWD }).then(() => {
      termino = true
    })
    for (let i = 0; i < 100 && (!termino || sesion.aperturas() === 0); i++) await new Promise(r => setTimeout(r, 0))
    try {
      expect(termino).toBe(true)
      expect(sesion.aperturas()).toBeGreaterThan(0)
    } finally {
      soltar()
    }
    await arranque
    await esperar()
    const ui = await montar($, { pulsar: false })
    await esperar()
    expect(await cabecera(ui)).toMatch(/^SEMANA 300k/)
    await ui.unmount()
  })

  test('si falla la escritura del archivado, el consumo se lee igual', async ($, on) => {
    const vieja = new Date(2026, 4, 28, 14).getTime()
    const uso = {
      [vieja]: { [K_SONNET]: [100_000, 0, 0, 0] },
      ...USO['uso:s1'],
    }
    let fallos = 0
    const { guardados } = preparar(
      on,
      { 'uso:s1': uso, 'prefs:pestana': 'consumo' },
      undefined,
      {},
      clave => {
        if (!clave.startsWith('archivo:')) return false
        fallos += 1

        return true
      },
    )
    motorSesion(on)
    await iniciar($)
    const ui = await montar($, { pulsar: false })
    await esperar()
    expect(await cabecera(ui)).toMatch(/^SEMANA 300k/)
    expect(fallos).toBeGreaterThan(0)
    expect(guardados.get('uso:s1')).toEqual(uso)
    await ui.unmount()
  })

  test('una sesión con todas sus horas fuera del periodo no se cuenta', async ($, on) => {
    const { estado } = preparar(on, {
      ...USO,
      'uso:s2': { [HORA_ACTUAL - 30 * DIA_MS]: { [K_HAIKU]: [50_000, 0, 0, 0] } },
    }, undefined, { periodo: 'semana', consumo: null, home: 'C:\\Users\\x' })
    await $.session.measure(MEDIDA)
    await esperar()
    expect(estado.get('consumo')?.value).toMatchObject({ total: 300_000, sesiones: 1 })
  })

  test('en Inicio el total de la sesión sale solo en la nota de su tabla', async ($, on) => {
    preparar(on, USO)
    motorSesion(on)
    await iniciar($)
    const ui = await montar($, { pulsar: false })
    await esperar()
    const textos = (await nodosDe(ui)).filter(n => n.type === 'Text' && n.text.includes('300k · sal 100k')).map(n => n.text)
    expect(textos).toEqual(['300k · sal 100k · total incluye caché'])
    await ui.unmount()
  })
})

describe('pestaña Consumo: lectura fallida del store', () => {
  test('si falla sin datos previos, dice que no se pudo leer y no leyendo consumo…', async ($, on) => {
    const { lecturas } = preparar(on, {}, undefined, {}, undefined, undefined, () => true)
    const ui = await montar($)
    await esperar()
    const nodos = await nodosDe(ui)
    const textos = nodos.map(n => n.text)
    expect(textos).toContain('no se pudo leer el consumo; se reintenta solo')
    expect(textos).not.toContain('leyendo consumo…')
    const aviso = nodos.find(n => n.type === 'Text' && n.text === 'no se pudo leer el consumo; se reintenta solo')
    expect(aviso?.props.wrap).toBe('wrap')
    expect(lecturas.claves).toBe(0)
    await ui.unmount()
  })

  test('si falla con datos previos, conserva las cifras y muestra sin actualizar', async ($, on) => {
    const { lecturas } = preparar(
      on,
      USO,
      undefined,
      { periodo: 'semana', consumo: consumoGrande('semana', new Date(2026, 5, 12).getTime()) },
      undefined,
      undefined,
      () => true,
    )
    const ui = await montar($)
    await esperar()
    expect(await cabecera(ui)).toMatch(/^SEMANA 4,4M /)
    const aviso = (await nodosDe(ui)).find(n => n.type === 'Text' && n.text === 'sin actualizar: no se pudo leer el consumo')
    expect(aviso?.props.color).toBe('warning')
    expect(aviso?.props.wrap).toBe('wrap')
    expect(lecturas.claves).toBe(0)
    await ui.unmount()
  })

  test('la lectura siguiente que funciona quita el aviso de sin actualizar', async ($, on) => {
    const fallando = { si: true }
    const { lecturas, reloj } = preparar(
      on,
      USO,
      undefined,
      { periodo: 'semana', consumo: consumoGrande('semana', new Date(2026, 5, 12).getTime()) },
      undefined,
      undefined,
      () => fallando.si,
    )
    motorSesion(on)
    await iniciar($)
    const ui = await montar($)
    await esperar()
    expect((await nodosDe(ui)).some(n => n.text === 'sin actualizar: no se pudo leer el consumo')).toBe(true)

    fallando.si = false
    await reloj.advance(30_000)
    await reloj.settle()
    await esperar()
    const nodos = await nodosDe(ui)
    expect(nodos.some(n => n.text === 'sin actualizar: no se pudo leer el consumo')).toBe(false)
    expect(await cabecera(ui)).toMatch(/^SEMANA 300k /)
    expect(lecturas.claves).toBeGreaterThan(0)
    await ui.unmount()
  })

  test('sin filas en el periodo, el aviso va encima de sin consumo en este periodo', async ($, on) => {
    const vacio = { ...resumir([], new Date(2026, 5, 12).getTime(), AHORA), periodo: 'semana' }
    preparar(on, {}, undefined, { periodo: 'semana', consumo: vacio }, undefined, undefined, () => true)
    const ui = await montar($)
    await esperar()
    const nodos = await nodosDe(ui)
    expect(nodos.find(n => n.key === 'consumo-vacio')?.props.flexDirection).toBe('column')
    const textos = nodos.filter(n => n.type === 'Text').map(n => n.text)
    const i = textos.indexOf('sin actualizar: no se pudo leer el consumo')
    expect(i).toBeGreaterThan(-1)
    expect(textos[i + 1]).toBe('sin consumo en este periodo')
    await ui.unmount()
  })

  test('el aviso de sin actualizar descuenta sus filas de las de modelos', async ($, on) => {
    const modelos = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']
    const esfuerzos = ['low', 'medium', 'high', 'xhigh', 'max'] as const
    const porClave = Object.fromEntries(
      modelos.flatMap((m, i) => esfuerzos.map((e, j) => [clave(m, e), [100_000 * (i * 5 + j + 1), 0, 0, 0]])),
    )
    const fallando = { si: false }
    preparar(on, { 'uso:s1': { [HORA_ACTUAL]: porClave } }, null, {}, undefined, undefined, () => fallando.si)
    const filas = async () => {
      await $.session.measure(MEDIDA)
      const ui = await montar($, { bodyRows: 40 })
      await esperar()
      const nodos = await nodosDe(ui)
      await ui.unmount()

      return filasModelos(nodos).length
    }

    const sinFallo = await filas()
    fallando.si = true
    expect(sinFallo - (await filas())).toBe(1 + Math.ceil('sin actualizar: no se pudo leer el consumo'.length / 40))
  })
})

describe('metadatos por sesión del consumo', () => {
  test('una respuesta anota meta:<sesión> con cuenta y proyecto y suma las de la misma hora', async ($, on) => {
    const { guardados } = preparar(on, {})
    on('env.get', () => ({ value: 'C:\\Users\\x\\.claude-cuenta1' }))
    on('session.root', () => ({ value: 'D:\\GitHub-Personal\\QCC' }))
    motorResponde(on, 'claude-opus-5-5')

    await paso($, 'claude-opus-5-5', 'high')
    expect(guardados.get('meta:s1')).toEqual({
      cuenta: '.claude-cuenta1',
      proyecto: 'QCC',
      respuestas: { [String(HORA_ACTUAL)]: 1 },
      limites: [],
    })

    await paso($, 'claude-opus-5-5', 'high')
    expect(guardados.get('meta:s1')).toEqual({
      cuenta: '.claude-cuenta1',
      proyecto: 'QCC',
      respuestas: { [String(HORA_ACTUAL)]: 2 },
      limites: [],
    })
  })

  test('si falla la escritura del consumo, avisa una vez por racha y la respuesta sigue igual', async ($, on) => {
    const falla = { si: true }
    const { guardados } = preparar(on, USO, undefined, {}, k => falla.si && k === 'uso:s1')
    motorResponde(on, 'claude-opus-5-5')
    const avisos: string[] = []
    on('ui.toast', (_$, e) => {
      avisos.push(e.text)

      return { value: undefined }
    })
    const responde = async () => {
      const s = $.turn.step({ turnId: 't', index: 0, model: 'claude-opus-5-5', messageCount: 1, effort: 'high' })
      const it = s[Symbol.asyncIterator]()
      let t = await it.next()
      while (!t.done) t = await it.next()
      await esperar()

      return t.value
    }

    expect((await responde())?.answer).toBe('ok')
    expect((await responde())?.answer).toBe('ok')
    expect(guardados.get('uso:s1')).toEqual(USO['uso:s1'])
    expect(avisos).toEqual(['No se pudo anotar el consumo de esta respuesta: Consumo mostrará de menos.'])

    falla.si = false
    await responde()
    expect(guardados.get('uso:s1')).not.toEqual(USO['uso:s1'])
    expect(avisos).toHaveLength(1)

    falla.si = true
    await responde()
    expect(avisos).toEqual([
      'No se pudo anotar el consumo de esta respuesta: Consumo mostrará de menos.',
      'No se pudo anotar el consumo de esta respuesta: Consumo mostrará de menos.',
    ])
  })

  test('session.measure anota en meta los límites cuando cambian y no repite los mismos', async ($, on) => {
    const { guardados } = preparar(on, {})
    on('env.get', () => ({ value: 'C:\\Users\\x\\.claude' }))
    on('session.root', () => ({ value: 'D:\\x\\QCC' }))

    await $.session.measure(MEDIDA)
    expect(guardados.get('meta:s1')).toEqual({
      cuenta: '.claude',
      proyecto: 'QCC',
      respuestas: {},
      limites: [[AHORA, 23, 61]],
    })

    await $.session.measure(MEDIDA)
    expect(guardados.get('meta:s1')).toEqual({
      cuenta: '.claude',
      proyecto: 'QCC',
      respuestas: {},
      limites: [[AHORA, 23, 61]],
    })
  })

  test('en Semana la sesión de otra cuenta no suma y va a otra cuenta; sin meta, propia y meta inválida sí suman', async ($, on) => {
    const h = String(HORA_ACTUAL)
    const { guardados } = preparar(on, {
      'uso:s1': { [HORA_ACTUAL]: { [K_HAIKU]: [50_000, 0, 0, 0] } },
      // La sesión propia nunca se excluye aunque su meta diga otra cuenta; los límites coinciden para no reescribirla.
      'meta:s1': { cuenta: '.claude-cuenta1', proyecto: 'P', respuestas: { [h]: 1 }, limites: [[AHORA, 23, 61]] },
      'uso:s2': { [HORA_ACTUAL]: { [K_OPUS]: [2_000_000, 0, 0, 0] } },
      'meta:s2': { cuenta: '.claude-cuenta1', proyecto: 'P', respuestas: { [h]: 5 }, limites: [] },
      'uso:s3': { [HORA_ACTUAL]: { [K_HAIKU]: [100_000, 0, 0, 0] } },
      'uso:s4': { [HORA_ACTUAL]: { [K_SONNET]: [200_000, 0, 0, 0] } },
      'meta:s4': { cuenta: '.claude', proyecto: 'P', respuestas: { [h]: 2 }, limites: [] },
      'uso:s5': { [HORA_ACTUAL]: { [K_HAIKU]: [300_000, 0, 0, 0] } },
      'meta:s5': 'basura',
    })
    on('env.get', () => ({ value: 'C:\\Users\\x\\.claude' }))
    on('session.root', () => ({ value: 'D:\\x\\QCC' }))
    await $.session.measure(MEDIDA)

    const ui = await montar($)
    expect(await cabecera(ui)).toMatch(/^SEMANA 650k · sal 0/)
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    expect(textos).toContain('4 sesiones · 3 respuestas')
    expect(textos).toContain('otra cuenta: 2M (aparte)')
    expect(guardados.get('meta:s1')).toEqual({
      cuenta: '.claude-cuenta1',
      proyecto: 'P',
      respuestas: { [h]: 1 },
      limites: [[AHORA, 23, 61]],
    })
    await ui.unmount()
  })
})

describe('/panel recuperar', () => {
  const CONFIG = 'C:\\Users\\x\\.claude-cuenta1'
  const HOME = 'C:\\Users\\x'
  const RUTA = 'C:\\Users\\x\\.claude-cuenta1\\qcc-recuperar.json'
  const VIEJA = new Date(2026, 4, 20, 10).getTime()
  const DIA_VIEJO = new Date(2026, 4, 20).getTime()

  /**
   * Simula el proceso de recuperación y anota las escrituras de `$.fs.write`, las corridas,
   * los avisos (`avisos`) y el orden de avisos y corridas (`eventos`).
   * Las opciones simulan escritura o proceso rechazados y un entorno sin `CLAUDE_CONFIG_DIR`.
   */
  function motorRecuperar(
    on: On,
    salida: string,
    exitCode = 0,
    alCorrer?: () => void,
    opciones: { escribirRechaza?: boolean; correrRechaza?: boolean; sinConfig?: boolean; stderr?: string } = {},
  ) {
    const corridas: string[][] = []
    const escritos: { path: string; text: string }[] = []
    const avisos: string[] = []
    const eventos: string[] = []
    const estado = { salida, exitCode }
    on('env.get', () => ({ value: opciones.sinConfig ? '' : CONFIG }))
    on('fs.write', (_$, e) => {
      escritos.push({ path: e.path, text: e.text })
      if (opciones.escribirRechaza) throw new Error('fallo simulado de fs.write')

      return { value: undefined }
    })
    on('ui.toast', (_$, e) => {
      avisos.push(e.text)
      eventos.push(`aviso:${e.text}`)

      return { value: undefined }
    })
    on('process.run', (_$, e) => {
      corridas.push([...e.argv])
      eventos.push('process.run')
      alCorrer?.()
      if (opciones.correrRechaza) throw new Error('fallo simulado de process.run')

      return {
        value: {
          exitCode: estado.exitCode,
          stdout: estado.salida,
          stderr: opciones.stderr ?? '',
          isStdoutTruncated: false,
          isStderrTruncated: false,
        },
      }
    })

    return { corridas, escritos, avisos, eventos, estado }
  }

  test('/panel recuperar escribe las conocidas, recupera vieja y reciente, respeta la ya anotada y repetir no duplica', async ($, on) => {
    const { guardados } = preparar(
      on,
      {
        'uso:conocida': { [HORA_ACTUAL]: { [K_HAIKU]: [1_000, 0, 0, 0] } },
        'archivo:2026-04:previa': { previa: { [new Date(2026, 3, 10).getTime()]: { [K_HAIKU]: [2_000, 0, 0, 0] } } },
      },
      undefined,
      { home: HOME },
    )
    const salida = JSON.stringify({
      conocida: { [HORA_ACTUAL]: { [K_HAIKU]: [9_000, 0, 0, 0] } },
      previa: { [HORA_ACTUAL]: { [K_HAIKU]: [9_000, 0, 0, 0] } },
      nueva: {
        [VIEJA]: { [K_HAIKU]: [100_000, 0, 0, 0] },
        [HORA_ACTUAL]: { [K_HAIKU]: [200_000, 0, 0, 0] },
      },
    })
    const { corridas, escritos } = motorRecuperar(on, salida)

    const r = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(r.text).toBe('Recuperada 1 sesión · 300k tokens.')
    expect(escritos).toHaveLength(1)
    expect(escritos[0]?.path).toBe(RUTA)
    expect((JSON.parse(escritos[0]?.text ?? '') as string[]).sort()).toEqual(['conocida', 'previa', 's1'])
    expect(JSON.parse(corridas[0]?.[3] ?? '')).toEqual([`${CONFIG}\\projects`, `${HOME}\\.claude\\projects`])
    expect(corridas[0]?.[4]).toBe(RUTA)
    expect(guardados.get('uso:nueva')).toEqual({ [HORA_ACTUAL]: { [K_HAIKU]: [200_000, 0, 0, 0] } })
    expect(guardados.get('archivo:2026-05:nueva')).toEqual({
      nueva: { [String(DIA_VIEJO)]: { [K_HAIKU]: [100_000, 0, 0, 0] } },
    })
    expect(guardados.get('uso:conocida')).toEqual({ [HORA_ACTUAL]: { [K_HAIKU]: [1_000, 0, 0, 0] } })
    expect(guardados.get('archivo:2026-04:previa')).toEqual({
      previa: { [String(new Date(2026, 3, 10).getTime())]: { [K_HAIKU]: [2_000, 0, 0, 0] } },
    })

    const segunda = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(segunda.text).toBe('No hay consumo por recuperar.')
    expect(guardados.get('uso:nueva')).toEqual({ [HORA_ACTUAL]: { [K_HAIKU]: [200_000, 0, 0, 0] } })
    expect(guardados.get('archivo:2026-05:nueva')).toEqual({
      nueva: { [String(DIA_VIEJO)]: { [K_HAIKU]: [100_000, 0, 0, 0] } },
    })
  })

  test('/panel recuperar devuelve el texto de error si el proceso falla o la salida no sirve; sin nada da vacío', async ($, on) => {
    const { guardados } = preparar(on, {}, undefined, { home: HOME })
    const { escritos, estado } = motorRecuperar(on, '', 1)

    const fallo = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(fallo.text).toBe('No se pudo recuperar el consumo: node falló al leer los transcripts (código 1). Repite /panel recuperar.')
    expect(guardados.size).toBe(0)

    estado.exitCode = 0
    estado.salida = 'no es json'
    const invalida = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(invalida.text).toBe('No se pudo recuperar el consumo: la salida de node no es válida. Repite /panel recuperar.')

    estado.salida = '{}'
    const vacia = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(vacia.text).toBe('No hay consumo por recuperar.')
    expect(escritos).toHaveLength(3)
    expect(escritos.every(e => e.path === RUTA)).toBe(true)
  })

  test('si falla un archivo borra lo escrito de esa sesión, da error y al repetir recupera todo', async ($, on) => {
    let falloPendiente = true
    const { guardados } = preparar(
      on,
      {},
      undefined,
      { home: HOME },
      clave => {
        if (falloPendiente && clave === 'archivo:2026-05:nueva') {
          falloPendiente = false

          return true
        }

        return false
      },
    )
    const VIEJA_ABRIL = new Date(2026, 3, 10, 10).getTime()
    const DIA_ABRIL = new Date(2026, 3, 10).getTime()
    const salida = JSON.stringify({
      nueva: {
        [VIEJA_ABRIL]: { [K_HAIKU]: [100_000, 0, 0, 0] },
        [VIEJA]: { [K_HAIKU]: [50_000, 0, 0, 0] },
        [HORA_ACTUAL]: { [K_HAIKU]: [200_000, 0, 0, 0] },
      },
    })
    motorRecuperar(on, salida)

    const fallo = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(fallo.text).toBe('No se pudo guardar el consumo recuperado. Repite /panel recuperar: no duplica nada.')
    expect(guardados.size).toBe(1)
    expect(guardados.get('recuperando:nueva')).toBe(true)

    const reintento = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(reintento.text).toBe('Recuperada 1 sesión · 350k tokens.')
    expect(guardados.has('recuperando:nueva')).toBe(false)
    expect(guardados.get('archivo:2026-04:nueva')).toEqual({
      nueva: { [String(DIA_ABRIL)]: { [K_HAIKU]: [100_000, 0, 0, 0] } },
    })
    expect(guardados.get('archivo:2026-05:nueva')).toEqual({
      nueva: { [String(DIA_VIEJO)]: { [K_HAIKU]: [50_000, 0, 0, 0] } },
    })
    expect(guardados.get('uso:nueva')).toEqual({ [HORA_ACTUAL]: { [K_HAIKU]: [200_000, 0, 0, 0] } })
  })

  test('si fallan el uso y el borrado del rollback, el reintento recupera lo reciente sin duplicar lo viejo', async ($, on) => {
    let falloUso = true
    let falloBorrado = true
    const { guardados } = preparar(
      on,
      {},
      undefined,
      { home: HOME },
      clave => {
        if (falloUso && clave === 'uso:nueva') {
          falloUso = false

          return true
        }

        return false
      },
      clave => {
        if (falloBorrado && clave === 'archivo:2026-05:nueva') {
          falloBorrado = false

          return true
        }

        return false
      },
    )
    const salida = JSON.stringify({
      nueva: {
        [VIEJA]: { [K_HAIKU]: [100_000, 0, 0, 0] },
        [HORA_ACTUAL]: { [K_HAIKU]: [200_000, 0, 0, 0] },
      },
    })
    motorRecuperar(on, salida)

    const fallo = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(fallo.text).toBe('No se pudo guardar el consumo recuperado. Repite /panel recuperar: no duplica nada.')
    expect(guardados.get('recuperando:nueva')).toBe(true)
    expect(guardados.get('archivo:2026-05:nueva')).toEqual({
      nueva: { [String(DIA_VIEJO)]: { [K_HAIKU]: [100_000, 0, 0, 0] } },
    })
    expect(guardados.has('uso:nueva')).toBe(false)

    const reintento = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(reintento.text).toBe('Recuperada 1 sesión · 300k tokens.')
    expect(guardados.has('recuperando:nueva')).toBe(false)
    expect(guardados.get('archivo:2026-05:nueva')).toEqual({
      nueva: { [String(DIA_VIEJO)]: { [K_HAIKU]: [100_000, 0, 0, 0] } },
    })
    expect(guardados.get('uso:nueva')).toEqual({ [HORA_ACTUAL]: { [K_HAIKU]: [200_000, 0, 0, 0] } })
  })

  test('si falla el uso repone el archivo mensual previo y al repetir suma los dos días', async ($, on) => {
    const DIA_PREVIO = new Date(2026, 4, 12).getTime()
    let falloUso = true
    const { guardados } = preparar(
      on,
      {
        'recuperando:nueva': true,
        'archivo:2026-05:nueva': {
          nueva: { [String(DIA_PREVIO)]: { [K_HAIKU]: [70_000, 0, 0, 0] } },
        },
      },
      undefined,
      { home: HOME },
      clave => {
        if (falloUso && clave === 'uso:nueva') {
          falloUso = false

          return true
        }

        return false
      },
    )
    const salida = JSON.stringify({
      nueva: {
        [VIEJA]: { [K_HAIKU]: [100_000, 0, 0, 0] },
        [HORA_ACTUAL]: { [K_HAIKU]: [200_000, 0, 0, 0] },
      },
    })
    motorRecuperar(on, salida)

    const fallo = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(fallo.text).toBe('No se pudo guardar el consumo recuperado. Repite /panel recuperar: no duplica nada.')
    expect(guardados.get('archivo:2026-05:nueva')).toEqual({
      nueva: { [String(DIA_PREVIO)]: { [K_HAIKU]: [70_000, 0, 0, 0] } },
    })
    expect(guardados.get('recuperando:nueva')).toBe(true)
    expect(guardados.has('uso:nueva')).toBe(false)

    const reintento = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(reintento.text).toBe('Recuperada 1 sesión · 300k tokens.')
    expect(guardados.get('archivo:2026-05:nueva')).toEqual({
      nueva: {
        [String(DIA_PREVIO)]: { [K_HAIKU]: [70_000, 0, 0, 0] },
        [String(DIA_VIEJO)]: { [K_HAIKU]: [100_000, 0, 0, 0] },
      },
    })
    expect(guardados.has('recuperando:nueva')).toBe(false)
  })

  test('con marca y uso: ya anotado suma solo las horas anteriores, informa lo escrito y repetir no duplica', async ($, on) => {
    let falloUso = true
    const { guardados } = preparar(on, {}, undefined, { home: HOME }, clave => {
      const falla = falloUso && clave === 'uso:nueva'
      if (falla) falloUso = false

      return falla
    })
    const HACE_48H = HORA_ACTUAL - 2 * DIA_MS
    const vieja = { [VIEJA]: { [K_HAIKU]: [100_000, 0, 0, 0] } }
    const reciente = { [HACE_48H]: { [K_HAIKU]: [200_000, 0, 0, 0] } }
    const { estado } = motorRecuperar(on, JSON.stringify({ nueva: { ...vieja, ...reciente } }))

    const fallo = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(fallo.text).toBe('No se pudo guardar el consumo recuperado. Repite /panel recuperar: no duplica nada.')
    expect([...guardados.keys()]).toEqual(['recuperando:nueva'])

    // La sesión se reanuda y anota 5k con su esfuerzo; el transcript trae los mismos 5k sin él.
    const reanudada = { [HORA_ACTUAL]: { 'claude-haiku-5-5|high': [5_000, 0, 0, 0] } }
    guardados.set('uso:nueva', reanudada)
    estado.salida = JSON.stringify({
      nueva: { ...vieja, ...reciente, [HORA_ACTUAL]: { [K_HAIKU]: [5_000, 0, 0, 0] } },
    })

    const reintento = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(reintento.text).toBe('Recuperada 1 sesión · 300k tokens.')
    expect(guardados.has('recuperando:nueva')).toBe(false)
    expect(guardados.get('uso:nueva')).toEqual({ ...reciente, ...reanudada })
    expect(guardados.get('archivo:2026-05:nueva')).toEqual({
      nueva: { [String(DIA_VIEJO)]: { [K_HAIKU]: [100_000, 0, 0, 0] } },
    })

    const repetida = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(repetida.text).toBe('No hay consumo por recuperar.')
    expect(guardados.get('uso:nueva')).toEqual({ ...reciente, ...reanudada })
  })

  test('lo que la sesión anota mientras se archiva no se pisa al escribir uso:', async ($, on) => {
    const anotado = { [HORA_ACTUAL]: { [K_HAIKU]: [5_000, 0, 0, 0] } }
    const { guardados } = preparar(on, {}, undefined, { home: HOME }, clave => {
      if (clave === 'archivo:2026-05:nueva') guardados.set('uso:nueva', anotado)

      return false
    })
    const reciente = { [HORA_ACTUAL - DIA_MS]: { [K_HAIKU]: [200_000, 0, 0, 0] } }
    motorRecuperar(
      on,
      JSON.stringify({ nueva: { [VIEJA]: { [K_HAIKU]: [100_000, 0, 0, 0] }, ...reciente, ...anotado } }),
    )

    const r = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(r.text).toBe('Recuperada 1 sesión · 300k tokens.')
    expect(guardados.get('uso:nueva')).toEqual({ ...reciente, ...anotado })
  })

  test('una marca sobrante con uso: completo se borra sin escribir ni contar la sesión', async ($, on) => {
    const uso = { [HORA_ACTUAL]: { [K_HAIKU]: [5_000, 0, 0, 0] } }
    const { guardados } = preparar(on, { 'uso:nueva': uso, 'recuperando:nueva': true }, undefined, { home: HOME })
    motorRecuperar(on, JSON.stringify({ nueva: uso }))

    const r = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(r.text).toBe('No hay consumo por recuperar.')
    expect([...guardados.entries()]).toEqual([['uso:nueva', uso]])
  })

  test('con marca y uso: anterior a la retención, el archivado siguiente no pisa lo recuperado de ese día', async ($, on) => {
    const anotado = { [VIEJA + 3 * HORA_MS]: { [K_HAIKU]: [5_000, 0, 0, 0] } }
    const { guardados, reloj } = preparar(
      on,
      { 'uso:nueva': anotado, 'recuperando:nueva': true },
      undefined,
      { home: HOME },
    )
    motorRecuperar(
      on,
      JSON.stringify({
        nueva: {
          [VIEJA - DIA_MS]: { [K_HAIKU]: [50_000, 0, 0, 0] },
          [VIEJA]: { [K_HAIKU]: [100_000, 0, 0, 0] },
          ...anotado,
        },
      }),
    )
    motorSesion(on)

    const r = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(r.text).toBe('Recuperada 1 sesión · 150k tokens.')
    expect(guardados.has('recuperando:nueva')).toBe(false)

    await iniciar($)
    await reloj.settle()
    expect(guardados.has('uso:nueva')).toBe(false)
    expect(guardados.get('archivo:2026-05:nueva')).toEqual({
      nueva: {
        [String(new Date(2026, 4, 19).getTime())]: { [K_HAIKU]: [50_000, 0, 0, 0] },
        [String(DIA_VIEJO)]: { [K_HAIKU]: [105_000, 0, 0, 0] },
      },
    })
  })

  test('con marca, los días viejos que uso: no tiene van al archivo aunque sean posteriores a su hora más vieja', async ($, on) => {
    const anotado = {
      [VIEJA + 3 * HORA_MS]: { [K_HAIKU]: [5_000, 0, 0, 0] },
      [VIEJA + DIA_MS]: { [K_HAIKU]: [3_000, 0, 0, 0] },
      [HORA_ACTUAL]: { [K_HAIKU]: [7_000, 0, 0, 0] },
    }
    const { guardados, reloj } = preparar(
      on,
      { 'uso:nueva': anotado, 'recuperando:nueva': true },
      undefined,
      { home: HOME },
    )
    motorRecuperar(
      on,
      JSON.stringify({
        nueva: {
          ...anotado,
          [VIEJA]: { [K_HAIKU]: [20_000, 0, 0, 0] },
          [VIEJA + 2 * DIA_MS]: { [K_HAIKU]: [100_000, 0, 0, 0] },
        },
      }),
    )
    motorSesion(on)

    const r = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(r.text).toBe('Recuperada 1 sesión · 120k tokens.')

    await iniciar($)
    await reloj.settle()
    expect(guardados.get('uso:nueva')).toEqual({ [HORA_ACTUAL]: { [K_HAIKU]: [7_000, 0, 0, 0] } })
    expect(guardados.get('archivo:2026-05:nueva')).toEqual({
      nueva: {
        [String(DIA_VIEJO)]: { [K_HAIKU]: [25_000, 0, 0, 0] },
        [String(new Date(2026, 4, 21).getTime())]: { [K_HAIKU]: [3_000, 0, 0, 0] },
        [String(new Date(2026, 4, 22).getTime())]: { [K_HAIKU]: [100_000, 0, 0, 0] },
      },
    })
  })

  test('una sesión sin marca con uso: escrito por otra terminal al entrar en enFila se salta sin escribir ni contar', async ($, on) => {
    const { guardados } = preparar(on, {}, undefined, { home: HOME })
    const yaEscrito = { [HORA_ACTUAL]: { [K_HAIKU]: [999_000, 0, 0, 0] } }
    const salida = JSON.stringify({
      nueva: {
        [VIEJA]: { [K_HAIKU]: [100_000, 0, 0, 0] },
        [HORA_ACTUAL]: { [K_HAIKU]: [200_000, 0, 0, 0] },
      },
    })
    motorRecuperar(on, salida, 0, () => {
      guardados.set('uso:nueva', yaEscrito)
    })

    const r = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(r.text).toBe('No hay consumo por recuperar.')
    expect([...guardados.keys()]).toEqual(['uso:nueva'])
    expect(guardados.get('uso:nueva')).toEqual(yaEscrito)
  })

  for (const n of [20, 200]) {
    test(`los store.get de recuperar no crecen con el cuadrado de las sesiones (${n})`, async ($, on) => {
      const { guardados, lecturas } = preparar(on, {}, undefined, { home: HOME })
      const recuperado: Record<string, unknown> = {}
      for (let i = 0; i < n; i++) {
        recuperado[`s${1000 + i}`] = {
          [VIEJA]: { [K_HAIKU]: [100_000, 0, 0, 0] },
          [HORA_ACTUAL]: { [K_HAIKU]: [200_000, 0, 0, 0] },
        }
      }
      motorRecuperar(on, JSON.stringify(recuperado))

      const r = await $.command.run({ command: 'panel', args: 'recuperar' })
      expect(r.text.startsWith(`Recuperadas ${n} sesiones · `)).toBe(true)
      expect(guardados.size).toBe(2 * n)
      expect(lecturas.claves).toBeLessThanOrEqual(4)
      expect(lecturas.get).toBeLessThan(n * 10)
    })
  }

  test('si falla la segunda sesión, resume la primera, relee Consumo y repetir recupera solo la segunda', async ($, on) => {
    let falloPendiente = true
    const { guardados, estado } = preparar(
      on,
      {},
      undefined,
      { home: HOME, consumo: null },
      clave => {
        if (falloPendiente && clave === 'uso:segunda') {
          falloPendiente = false

          return true
        }

        return false
      },
    )
    const salida = JSON.stringify({
      primera: { [HORA_ACTUAL]: { [K_HAIKU]: [300_000, 0, 0, 0] } },
      segunda: { [HORA_ACTUAL]: { [K_HAIKU]: [500_000, 0, 0, 0] } },
    })
    motorRecuperar(on, salida)

    const parcial = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(parcial.text).toBe('Recuperada 1 sesión · 300k tokens. Falló al guardar otra sesión: repite /panel recuperar para completar; no duplica nada.')
    expect(guardados.get('uso:primera')).toEqual({ [HORA_ACTUAL]: { [K_HAIKU]: [300_000, 0, 0, 0] } })
    expect(guardados.has('uso:segunda')).toBe(false)
    expect((estado.get('consumo')?.value as { total?: number } | undefined)?.total).toBe(300_000)

    const reintento = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(reintento.text).toBe('Recuperada 1 sesión · 500k tokens.')
    expect(guardados.get('uso:primera')).toEqual({ [HORA_ACTUAL]: { [K_HAIKU]: [300_000, 0, 0, 0] } })
    expect(guardados.get('uso:segunda')).toEqual({ [HORA_ACTUAL]: { [K_HAIKU]: [500_000, 0, 0, 0] } })
  })

  test('si una sesión falla siempre, recupera las demás y al repetir completa solo la que faltó', async ($, on) => {
    let falloPendiente = true
    const { guardados, estado } = preparar(
      on,
      {},
      undefined,
      { home: HOME, consumo: null },
      clave => falloPendiente && clave === 'uso:segunda',
    )
    const salida = JSON.stringify({
      primera: { [HORA_ACTUAL]: { [K_HAIKU]: [300_000, 0, 0, 0] } },
      segunda: { [HORA_ACTUAL]: { [K_HAIKU]: [500_000, 0, 0, 0] } },
      tercera: { [HORA_ACTUAL]: { [K_HAIKU]: [100_000, 0, 0, 0] } },
    })
    motorRecuperar(on, salida)

    const parcial = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(parcial.text).toBe('Recuperadas 2 sesiones · 400k tokens. Falló al guardar otra sesión: repite /panel recuperar para completar; no duplica nada.')
    expect(guardados.has('uso:primera')).toBe(true)
    expect(guardados.has('uso:segunda')).toBe(false)
    expect(guardados.has('uso:tercera')).toBe(true)
    expect(guardados.get('recuperando:segunda')).toBe(true)
    expect((estado.get('consumo')?.value as { total?: number } | undefined)?.total).toBe(400_000)
    const primeraAntes = guardados.get('uso:primera')
    const terceraAntes = guardados.get('uso:tercera')

    falloPendiente = false
    const reintento = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(reintento.text).toBe('Recuperada 1 sesión · 500k tokens.')
    expect(guardados.has('recuperando:segunda')).toBe(false)
    expect(guardados.get('uso:primera')).toEqual(primeraAntes)
    expect(guardados.get('uso:tercera')).toEqual(terceraAntes)
  })

  test('si fallan las dos primeras y se guarda la tercera, informa cuántas faltaron en plural', async ($, on) => {
    const { guardados } = preparar(
      on,
      {},
      undefined,
      { home: HOME },
      clave => clave === 'uso:primera' || clave === 'uso:segunda',
    )
    const salida = JSON.stringify({
      primera: { [HORA_ACTUAL]: { [K_HAIKU]: [300_000, 0, 0, 0] } },
      segunda: { [HORA_ACTUAL]: { [K_HAIKU]: [500_000, 0, 0, 0] } },
      tercera: { [HORA_ACTUAL]: { [K_HAIKU]: [100_000, 0, 0, 0] } },
    })
    motorRecuperar(on, salida)

    const parcial = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(parcial.text).toBe('Recuperada 1 sesión · 100k tokens. Falló al guardar otras 2 sesiones: repite /panel recuperar para completar; no duplica nada.')
    expect(guardados.has('uso:primera')).toBe(false)
    expect(guardados.has('uso:segunda')).toBe(false)
    expect(guardados.get('uso:tercera')).toEqual({ [HORA_ACTUAL]: { [K_HAIKU]: [100_000, 0, 0, 0] } })
  })

  test('si fs.write rechaza da la ruta y no corre el proceso', async ($, on) => {
    const { guardados } = preparar(on, {}, undefined, { home: HOME })
    const { corridas } = motorRecuperar(on, '{}', 0, undefined, { escribirRechaza: true })

    const r = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(r.text).toBe(`No se pudo recuperar el consumo: no se pudo escribir ${RUTA}. Revisa los permisos de esa carpeta y repite /panel recuperar.`)
    expect(corridas).toEqual([])
    expect(guardados.size).toBe(0)
  })

  test('avisa al empezar antes de correr el proceso y devuelve el resultado después', async ($, on) => {
    preparar(on, {}, undefined, { home: HOME })
    const salida = JSON.stringify({ nueva: { [HORA_ACTUAL]: { [K_HAIKU]: [200_000, 0, 0, 0] } } })
    const { eventos } = motorRecuperar(on, salida)

    const r = await $.command.run({ command: 'panel', args: 'recuperar' })
    eventos.push(`resultado:${r.text}`)
    expect(eventos).toEqual([
      'aviso:Recuperando el consumo de los transcripts: puede tardar hasta 2 min.',
      'process.run',
      'resultado:Recuperada 1 sesión · 200k tokens.',
    ])
  })

  test('si process.run rechaza dice que node no arrancó o tardó más de 2 min', async ($, on) => {
    preparar(on, {}, undefined, { home: HOME })
    motorRecuperar(on, '', 0, undefined, { correrRechaza: true })

    const r = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(r.text).toBe('No se pudo recuperar el consumo: node no arrancó o tardó más de 2 min. Prueba «node -v» en la terminal y repite /panel recuperar.')
  })

  test('si node sale con error muestra la primera línea de Error de stderr como causa', async ($, on) => {
    const { guardados } = preparar(on, {}, undefined, { home: HOME })
    motorRecuperar(on, '', 1, undefined, { stderr: 'node:internal/fs\nError: EACCES: permission denied\n    at Object.openSync' })

    const r = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(r.text).toBe('No se pudo recuperar el consumo: node falló al leer los transcripts (Error: EACCES: permission denied). Repite /panel recuperar.')
    expect(guardados.size).toBe(0)
  })

  test('si la línea de Error de stderr es larga se recorta a 160 caracteres', async ($, on) => {
    preparar(on, {}, undefined, { home: HOME })
    const larga = `Error: ${'x'.repeat(200)}`
    motorRecuperar(on, '', 1, undefined, { stderr: larga })

    const r = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(r.text).toBe(`No se pudo recuperar el consumo: node falló al leer los transcripts (${larga.slice(0, 160)}). Repite /panel recuperar.`)
  })

  test('sin CLAUDE_CONFIG_DIR ni carpeta personal dice que no encontró la carpeta de Claude y no escribe ni corre', async ($, on) => {
    const { guardados } = preparar(on, {}, undefined, { home: '' })
    const { corridas, escritos, avisos } = motorRecuperar(on, '{}', 0, undefined, { sinConfig: true })

    const r = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(r.text).toBe('No se pudo recuperar el consumo: no se encontró la carpeta de Claude. Define CLAUDE_CONFIG_DIR y abre una sesión nueva.')
    expect(avisos).toEqual([])
    expect(escritos).toEqual([])
    expect(guardados.size).toBe(0)
    expect(corridas).toEqual([])
  })

  test('si el store falla al leer sus claves responde el texto general con la indicación de repetir', async ($, on) => {
    preparar(on, {}, undefined, { home: HOME }, undefined, undefined, () => true)
    motorRecuperar(on, '{}')

    const r = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(r.text).toBe('No se pudo recuperar el consumo de los transcripts. Repite /panel recuperar: no duplica nada.')
  })

  test('sin sesiones nuevas y con ilegibles avisa cuántos transcripts o carpetas no se pudieron leer', async ($, on) => {
    preparar(on, {}, undefined, { home: HOME })
    motorRecuperar(on, '{}', 0, undefined, { stderr: '2' })

    const r = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(r.text).toBe('No hay consumo por recuperar. 2 transcripts o carpetas no se pudieron leer.')
  })

  test('con una sesión recuperada y un ilegible agrega el aviso en singular', async ($, on) => {
    preparar(on, {}, undefined, { home: HOME })
    const salida = JSON.stringify({ nueva: { [HORA_ACTUAL]: { [K_HAIKU]: [300_000, 0, 0, 0] } } })
    motorRecuperar(on, salida, 0, undefined, { stderr: '1' })

    const r = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(r.text).toBe('Recuperada 1 sesión · 300k tokens. 1 transcript o carpeta no se pudo leer.')
  })

  test('un aviso de node en stderr se ignora', async ($, on) => {
    preparar(on, {}, undefined, { home: HOME })
    const salida = JSON.stringify({ nueva: { [HORA_ACTUAL]: { [K_HAIKU]: [300_000, 0, 0, 0] } } })
    motorRecuperar(on, salida, 0, undefined, { stderr: '(node:123) ExperimentalWarning: algo' })

    const r = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(r.text).toBe('Recuperada 1 sesión · 300k tokens.')
  })

  test('si falla al guardar y hubo ilegibles, agrega el aviso al texto del fallo', async ($, on) => {
    preparar(on, {}, undefined, { home: HOME }, clave => clave === 'uso:nueva')
    const salida = JSON.stringify({ nueva: { [HORA_ACTUAL]: { [K_HAIKU]: [300_000, 0, 0, 0] } } })
    motorRecuperar(on, salida, 0, undefined, { stderr: '1' })

    const r = await $.command.run({ command: 'panel', args: 'recuperar' })
    expect(r.text).toBe('No se pudo guardar el consumo recuperado. Repite /panel recuperar: no duplica nada. 1 transcript o carpeta no se pudo leer.')
  })
})

describe('pestaña Flujos', () => {
  const REGISTROS = 'D:\\reg'
  const CORRIDAS: CorridaFlujo[] = [
    { flujo: 'impl-n', t: AHORA - 60_000, tokens: 120_000_000, minutos: 44.6, aprobado: true, commits: 0, error: false },
    { flujo: 'commit', t: AHORA - 30_000, tokens: 0, minutos: 0, aprobado: null, commits: 2, error: false },
  ]

  /** `process.run` de la lectura de registros: anota las corridas y responde `estado.corridas` (o `estado.stdout`) y `estado.stderr` con `estado.exitCode`; con `estado.lanza`, falla al arrancar. */
  function motorFlujos(on: On, corridas: CorridaFlujo[] = CORRIDAS) {
    const procesos: string[][] = []
    const estado: { corridas: CorridaFlujo[]; exitCode: number; stdout?: string; stderr?: string; lanza?: boolean } = { corridas, exitCode: 0 }
    on('env.get', () => ({ value: REGISTROS }))
    on('process.run', (_$, e) => {
      procesos.push([...e.argv])
      if (estado.lanza === true) throw new Error('fallo simulado del proceso')

      return {
        value: {
          exitCode: estado.exitCode,
          stdout: estado.stdout ?? JSON.stringify(estado.corridas),
          stderr: estado.stderr ?? '',
          isStdoutTruncated: false,
          isStderrTruncated: false,
        },
      }
    })

    return { procesos, estado }
  }

  /** Espera a que un nodo de texto tenga `texto`; sin él, devuelve los nodos tal cual. */
  async function conTexto(ui: Mounted, texto: string) {
    for (let i = 0; i < 100; i++) {
      const nodos = await nodosDe(ui)
      if (nodos.some(n => n.type === 'Text' && n.text === texto)) return nodos
      await new Promise(r => setTimeout(r, 0))
    }

    return nodosDe(ui)
  }

  test('al elegir Flujos se lanza el proceso y salen las líneas exactas de dos flujos', async ($, on) => {
    preparar(on, USO, undefined, { home: 'C:\\Users\\x' })
    const { procesos } = motorFlujos(on)
    await $.session.measure(MEDIDA)
    const ui = await montar($, { pulsar: false })
    expect(procesos).toEqual([])

    const boton = await ui.find({ type: 'Button', key: 'pestana-flujos' })
    expect(boton?.props.label).toBe('Flujos')
    expect(boton?.props.hotkey).toBe('f')
    await ui.press({ key: 'pestana-flujos' })
    const nodos = await conTexto(ui, 'impl-n · 1 corrida · 120M')

    expect(procesos).toEqual([comando(REGISTROS)])
    expect(await ui.find({ type: 'Box', key: 'tarjeta-flujos' })).toBeDefined()
    expect(await ui.find({ type: 'Button', key: 'periodo-semana' })).toBeDefined()
    const inicio = nodos.findIndex(n => n.key === 'flujos-lista')
    expect(inicio).toBeGreaterThan(-1)
    const lineas = nodos.slice(inicio).filter(n => n.type === 'Text')
    expect(lineas.map(n => n.text)).toEqual([
      'impl-n · 1 corrida · 120M',
      ' hace 1 min',
      '45 min · 100 % aprobadas',
      'commit · 1 corrida',
      ' ahora',
      '2 commits · 0 con error',
    ])
    expect(lineas[0]?.props.bold).toBe(true)
    expect(lineas.find(n => n.text === '45 min · 100 % aprobadas')?.props.dimColor).toBe(true)
    expect(nodos.find(n => n.type === 'Box' && n.key === 'flujo-commit')?.props.marginTop).toBe(1)
    await ui.unmount()
  })

  test('en un panel angosto la hora se omite si no cabe y nunca recorta la primera línea', async ($, on) => {
    preparar(on, USO, undefined, { home: 'C:\\Users\\x' })
    motorFlujos(on)
    await $.session.measure(MEDIDA)
    const ui = await montar($, { columnas: 32, pulsar: false })
    await ui.press({ key: 'pestana-flujos' })
    const nodos = await conTexto(ui, 'impl-n · 1 corrida · 120M')

    expect(nodos.some(n => n.type === 'Text' && n.text === 'impl-n · 1 corrida · 120M')).toBe(true)
    expect(nodos.some(n => n.type === 'Text' && n.text === ' hace 1 min')).toBe(false)
    expect(nodos.some(n => n.type === 'Text' && n.text === ' ahora')).toBe(true)
    await ui.unmount()
  })

  test('las corridas con error resaltan su fallo y dejan tenue el resto de la segunda línea', async ($, on) => {
    const conError: CorridaFlujo[] = [
      { flujo: 'impl-n', t: AHORA - 60_000, tokens: 0, minutos: 45, aprobado: true, commits: 0, error: true },
      { flujo: 'commit', t: AHORA - 30_000, tokens: 0, minutos: 0, aprobado: null, commits: 1, error: true },
    ]
    preparar(on, USO, undefined, { home: 'C:\\Users\\x' })
    motorFlujos(on, conError)
    await $.session.measure(MEDIDA)
    const ui = await montar($, { pulsar: false })
    await ui.press({ key: 'pestana-flujos' })
    const nodos = await conTexto(ui, '1 detenida')

    const detenida = nodos.find(n => n.type === 'Text' && n.text === '1 detenida')
    expect(detenida?.props.color).toBe('warning')
    const conErrorNodo = nodos.find(n => n.type === 'Text' && n.text === '1 con error')
    expect(conErrorNodo?.props.color).toBe('error')
    expect(nodos.find(n => n.type === 'Text' && n.text === '45 min · 100 % aprobadas · ')?.props.dimColor).toBe(true)
    expect(nodos.find(n => n.type === 'Text' && n.text === '1 commit · ')?.props.dimColor).toBe(true)
    await ui.unmount()
  })

  test('el periodo Hoy excluye una corrida vieja y Todo la vuelve a incluir sin releer el proceso', async ($, on) => {
    const corridas: CorridaFlujo[] = [
      ...CORRIDAS,
      { flujo: 'auditar', t: AHORA - DIA_MS, tokens: 300, minutos: 45, aprobado: null, commits: 0, error: false },
    ]
    preparar(on, USO, undefined, { home: 'C:\\Users\\x' })
    const { procesos } = motorFlujos(on, corridas)
    await $.session.measure(MEDIDA)
    const ui = await montar($, { pulsar: false })
    await ui.press({ key: 'pestana-flujos' })
    await conTexto(ui, 'impl-n · 1 corrida · 120M')
    expect((await nodosDe(ui)).some(n => n.text.startsWith('auditar ·'))).toBe(true)

    await ui.press({ key: 'periodo-hoy' })
    expect((await nodosDe(ui)).some(n => n.text.startsWith('auditar ·'))).toBe(false)
    expect((await nodosDe(ui)).some(n => n.text === 'impl-n · 1 corrida · 120M')).toBe(true)

    await ui.press({ key: 'periodo-todo' })
    expect((await conTexto(ui, 'auditar · 1 corrida · 300')).some(n => n.text.startsWith('auditar · 1 corrida · 300'))).toBe(true)
    expect(procesos).toEqual([comando(REGISTROS)])
    await ui.unmount()
  })

  test('sin corridas la tarjeta dice «sin corridas en este periodo»', async ($, on) => {
    preparar(on, USO, undefined, { home: 'C:\\Users\\x' })
    motorFlujos(on, [])
    await $.session.measure(MEDIDA)
    const ui = await montar($, { pulsar: false })

    await ui.press({ key: 'pestana-flujos' })
    const nodos = await conTexto(ui, 'sin corridas en este periodo')
    expect(nodos.some(n => n.type === 'Text' && n.text === 'sin corridas en este periodo')).toBe(true)
    expect(nodos.some(n => n.key === 'flujos-cabecera')).toBe(false)
    await ui.unmount()
  })

  /** Los dos textos de la cabecera de Flujos. */
  function textosCabeceraFlujos(nodos: Nodo[]): Nodo[] {
    const i = nodos.findIndex(n => n.type === 'Box' && n.key === 'flujos-cabecera')

    return i < 0 ? [] : nodos.slice(i + 1).filter(n => n.type === 'Text').slice(0, 2)
  }

  test('la cabecera de Flujos muestra el total del periodo y desde cuándo cuenta', async ($, on) => {
    preparar(on, USO, undefined, { home: 'C:\\Users\\x' })
    motorFlujos(on)
    await $.session.measure(MEDIDA)
    const ui = await montar($, { pulsar: false })
    await ui.press({ key: 'pestana-flujos' })
    const nodos = await conTexto(ui, 'SEMANA 120M · 2 corridas')

    const [primera, segunda] = textosCabeceraFlujos(nodos)
    expect(primera?.text).toBe('SEMANA 120M · 2 corridas')
    expect(segunda?.text.startsWith('desde ')).toBe(true)
    expect(primera?.props.bold).toBe(true)
    expect(segunda?.props.dimColor).toBe(true)

    await ui.press({ key: 'periodo-hoy' })
    const nodosHoy = await conTexto(ui, 'HOY 120M · 2 corridas')
    expect(textosCabeceraFlujos(nodosHoy)[0]?.text.startsWith('HOY')).toBe(true)

    await ui.press({ key: 'periodo-todo' })
    const nodosTodo = await conTexto(ui, 'HISTÓRICO 120M · 2 corridas')
    expect(textosCabeceraFlujos(nodosTodo)[1]?.text.startsWith('anotado desde ')).toBe(true)
    await ui.unmount()
  })

  const MOTIVO_JSONL = `revisa los .jsonl de ${REGISTROS}`
  const MOTIVO_NODE = 'node no arrancó o tardó más de 20 s; prueba «node -v» en la terminal'
  const MOTIVO_CASA = 'no se encontró la carpeta personal; se reintenta solo, o define FLUJOS_REGISTROS y abre otra sesión'
  const MOTIVO_NODE_5S = 'node no arrancó o tardó más de 5 s; prueba «node -v» en la terminal'
  const FALLOS: [string, { exitCode?: number; stdout?: string; stderr?: string; lanza?: boolean }, string][] = [
    ['un proceso con código de error', { exitCode: 1 }, MOTIVO_JSONL],
    ['un registro que no se puede leer', { exitCode: 1, stderr: 'Error: registro-ilegible impl.jsonl EISDIR\n    at filas' }, `no se pudo leer impl.jsonl (EISDIR); revísalo en ${REGISTROS}`],
    ['una salida que no es JSON', { stdout: 'no es json' }, MOTIVO_JSONL],
    ['un proceso que no arranca', { lanza: true }, MOTIVO_NODE],
  ]
  for (const [nombre, fallo, motivo] of FALLOS) {
    test(`${nombre} deja «no se pudieron leer los registros» y la lectura siguiente lo quita`, async ($, on) => {
      const { reloj } = preparar(on, USO, undefined, { home: 'C:\\Users\\x' })
      const { procesos, estado } = motorFlujos(on)
      Object.assign(estado, fallo)
      motorSesion(on)
      await iniciar($)
      const ui = await montar($, { pulsar: false })

      await ui.press({ key: 'pestana-flujos' })
      const nodos = await conTexto(ui, 'no se pudieron leer los registros')
      expect(nodos.some(n => n.type === 'Text' && n.text === 'no se pudieron leer los registros')).toBe(true)
      const lineaMotivo = nodos.find(n => n.type === 'Text' && n.text === motivo)
      expect(lineaMotivo).toBeDefined()
      expect(lineaMotivo?.props.dimColor).toBe(true)
      expect(lineaMotivo?.props.wrap).toBe('wrap')
      expect(nodos.some(n => n.text === 'sin corridas en este periodo')).toBe(false)
      expect(procesos).toEqual([comando(REGISTROS)])

      Object.assign(estado, { exitCode: 0, stdout: undefined, stderr: undefined, lanza: false })
      await reloj.advance(30_000)
      await reloj.settle()
      const despues = await conTexto(ui, 'impl-n · 1 corrida · 120M')
      expect(despues.some(n => n.text === 'impl-n · 1 corrida · 120M')).toBe(true)
      expect(despues.some(n => n.text === 'no se pudieron leer los registros')).toBe(false)
      expect(despues.some(n => n.text === motivo)).toBe(false)
      await ui.unmount()
    })
  }

  test('sin carpeta personal deja «no se pudieron leer los registros» con su motivo', async ($, on) => {
    preparar(on, USO, undefined, { home: '' })
    on('env.get', () => ({ value: '' }))
    const procesos: string[][] = []
    on('process.run', (_$, e) => {
      procesos.push([...e.argv])
      throw new Error('no debe correr')
    })
    await $.session.measure(MEDIDA)
    const ui = await montar($, { pulsar: false })

    await ui.press({ key: 'pestana-flujos' })
    const nodos = await conTexto(ui, 'no se pudieron leer los registros')
    expect(nodos.some(n => n.type === 'Text' && n.text === 'no se pudieron leer los registros')).toBe(true)
    expect(nodos.some(n => n.type === 'Text' && n.text === MOTIVO_CASA)).toBe(true)
    expect(procesos).toEqual([])
    await ui.unmount()
  })

  test('sin node en el PATH el motivo de Flujos nombra node y se mantiene mientras espera el reintento', async ($, on) => {
    const { reloj } = preparar(on, USO, undefined, { home: null })
    on('env.get', () => ({ value: '' }))
    const procesos: string[][] = []
    on('process.run', (_$, e) => {
      procesos.push([...e.argv])
      throw new Error('node no está en el PATH')
    })
    motorSesion(on)
    await iniciar($)
    const ui = await montar($, { pulsar: false })

    await ui.press({ key: 'pestana-flujos' })
    const nodos = await conTexto(ui, MOTIVO_NODE_5S)
    expect(nodos.some(n => n.type === 'Text' && n.text === MOTIVO_NODE_5S)).toBe(true)
    expect(nodos.some(n => n.text === MOTIVO_CASA)).toBe(false)
    expect(procesos).toEqual([['node', '-p', 'require("os").homedir()']])

    await ui.press({ key: 'pestana-inicio' })
    await ui.press({ key: 'pestana-flujos' })
    const otra = await conTexto(ui, MOTIVO_NODE_5S)
    expect(otra.some(n => n.text === MOTIVO_NODE_5S)).toBe(true)
    expect(procesos).toEqual([['node', '-p', 'require("os").homedir()']])

    await reloj.advance(30_000)
    await reloj.settle()
    const trasTick = await conTexto(ui, MOTIVO_NODE_5S)
    expect(trasTick.some(n => n.text === MOTIVO_NODE_5S)).toBe(true)
    expect(procesos).toEqual([['node', '-p', 'require("os").homedir()'], ['node', '-p', 'require("os").homedir()']])
    await ui.unmount()
  })

  test('si falla la carpeta personal se reintenta pasados 30 s y entonces salen las corridas', async ($, on) => {
    const { estado, reloj } = preparar(on, USO, undefined, { home: null })
    on('env.get', () => ({ value: '' }))
    let pedidas = 0
    on('process.run', (_$, e) => {
      if (e.argv[0] === 'node' && e.argv[1] === '-p') {
        pedidas += 1
        if (pedidas === 1) {
          return { value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
        }

        return { value: { exitCode: 0, stdout: 'C:\\Users\\prueba', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
      }

      return { value: { exitCode: 0, stdout: JSON.stringify(CORRIDAS), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    })
    motorSesion(on)
    await iniciar($)
    const ui = await montar($, { pulsar: false })

    await ui.press({ key: 'pestana-flujos' })
    const nodos = await conTexto(ui, MOTIVO_CASA)
    expect(nodos.some(n => n.type === 'Text' && n.text === MOTIVO_CASA)).toBe(true)
    expect(pedidas).toBe(1)
    expect(estado.get('home')?.value).toBeNull()

    await ui.press({ key: 'pestana-inicio' })
    await ui.press({ key: 'pestana-flujos' })
    const otra = await conTexto(ui, MOTIVO_CASA)
    expect(otra.some(n => n.type === 'Text' && n.text === MOTIVO_CASA)).toBe(true)
    expect(pedidas).toBe(1)

    await reloj.advance(31_000)
    await reloj.settle()
    const despues = await conTexto(ui, 'impl-n · 1 corrida · 120M')
    expect(despues.some(n => n.text === 'impl-n · 1 corrida · 120M')).toBe(true)
    expect(pedidas).toBe(2)
    expect(estado.get('home')?.value).toBe('C:\\Users\\prueba')
    await ui.unmount()
  })

  test('un fallo tras una lectura buena conserva las corridas con «sin actualizar» y la buena quita el aviso', async ($, on) => {
    const { reloj } = preparar(on, USO, undefined, { home: 'C:\\Users\\x' })
    const { estado } = motorFlujos(on)
    motorSesion(on)
    await iniciar($)
    const ui = await montar($, { pulsar: false })

    await ui.press({ key: 'pestana-flujos' })
    const primeras = await conTexto(ui, 'impl-n · 1 corrida · 120M')
    expect(primeras.some(n => n.text === 'impl-n · 1 corrida · 120M')).toBe(true)
    expect(primeras.some(n => n.text.startsWith('sin actualizar:'))).toBe(false)

    estado.exitCode = 1
    await reloj.advance(30_000)
    await reloj.settle()
    const avisoTexto = `sin actualizar: ${MOTIVO_JSONL}`
    const fallidas = await conTexto(ui, avisoTexto)
    expect(fallidas.some(n => n.text === 'impl-n · 1 corrida · 120M')).toBe(true)
    const aviso = fallidas.find(n => n.type === 'Text' && n.text === avisoTexto)
    expect(aviso?.props.color).toBe('warning')
    expect(aviso?.props.wrap).toBe('wrap')
    expect(fallidas.some(n => n.text === 'no se pudieron leer los registros')).toBe(false)

    estado.exitCode = 0
    await reloj.advance(30_000)
    await reloj.settle()
    const despues = await conTexto(ui, 'impl-n · 1 corrida · 120M')
    expect(despues.some(n => n.text === 'impl-n · 1 corrida · 120M')).toBe(true)
    expect(despues.some(n => n.text.startsWith('sin actualizar:'))).toBe(false)
    await ui.unmount()
  })

  test('en Inicio y otras pestañas no se lanza el proceso; en el tick solo con Flujos abierta', async ($, on) => {
    const { reloj } = preparar(on, { ...USO, 'prefs:pestana': 'inicio' }, undefined, { home: 'C:\\Users\\x' })
    const { procesos } = motorFlujos(on)
    motorSesion(on)
    await iniciar($)
    const ui = await montar($, { pulsar: false })
    expect(procesos).toEqual([])

    await ui.press({ key: 'pestana-consumo' })
    await ui.press({ key: 'pestana-inicio' })
    await reloj.advance(30_000)
    await reloj.settle()
    expect(procesos).toEqual([])

    await ui.press({ key: 'pestana-flujos' })
    await conTexto(ui, 'impl-n · 1 corrida · 120M')
    expect(procesos).toEqual([comando(REGISTROS)])

    await reloj.advance(30_000)
    await reloj.settle()
    expect(procesos).toEqual([comando(REGISTROS), comando(REGISTROS)])

    await ui.press({ key: 'pestana-inicio' })
    await reloj.advance(30_000)
    await reloj.settle()
    expect(procesos).toEqual([comando(REGISTROS), comando(REGISTROS)])
    await ui.unmount()
  })

  test('al abrir sesión con Flujos guardada se leen los registros y se abre esa pestaña', async ($, on) => {
    preparar(on, { ...USO, 'prefs:pestana': 'flujos' }, undefined, { home: 'C:\\Users\\x' })
    const { procesos } = motorFlujos(on)
    motorSesion(on)
    await iniciar($)
    const ui = await montar($, { pulsar: false })
    expect((await ui.find({ type: 'Button', key: 'pestana-flujos' }))?.props.variant).toBe('primary')
    await conTexto(ui, 'commit · 1 corrida')
    expect(procesos).toEqual([comando(REGISTROS)])
    await ui.unmount()
  })

  test('con dos o más flujos con tokens, cada uno lleva su barra y su porcentaje; commit no', async ($, on) => {
    const corridas: CorridaFlujo[] = [
      { flujo: 'impl-n', t: AHORA - 60_000, tokens: 90_000_000, minutos: 40, aprobado: true, commits: 0, error: false },
      { flujo: 'auditar-n', t: AHORA - 30_000, tokens: 30_000_000, minutos: 10, aprobado: null, commits: 0, error: false },
      { flujo: 'commit', t: AHORA - 10_000, tokens: 0, minutos: 0, aprobado: null, commits: 2, error: false },
    ]
    preparar(on, USO, undefined, { home: 'C:\\Users\\x' })
    motorFlujos(on, corridas)
    await $.session.measure(MEDIDA)
    const ui = await montar($, { pulsar: false })
    await ui.press({ key: 'pestana-flujos' })
    const nodos = await conTexto(ui, 'auditar-n · 1 corrida · 30M')

    /** Los nodos que siguen a la caja `clave` hasta la siguiente caja: los hijos de la barra de un flujo. */
    const hijosDeBarra = (clave: string): Nodo[] => {
      const i = nodos.findIndex(n => n.type === 'Box' && n.key === clave)
      expect(i).toBeGreaterThan(-1)
      const siguiente = nodos.findIndex((n, j) => j > i && n.type === 'Box')

      return nodos.slice(i + 1, siguiente === -1 ? undefined : siguiente)
    }

    const implHijos = hijosDeBarra('flujo-impl-n-barra')
    const auditarHijos = hijosDeBarra('flujo-auditar-n-barra')
    expect(nodos.some(n => n.key === 'flujo-commit-barra')).toBe(false)

    const pct = (hijos: Nodo[]) => hijos.find(n => n.type === 'Text' && n.props.dimColor === true && n.text.trimEnd().endsWith('%'))
    const implPct = pct(implHijos)
    const auditarPct = pct(auditarHijos)
    expect(implPct?.text).toBe('  75%')
    expect(auditarPct?.text).toBe('  25%')
    expect(implPct?.props.dimColor).toBe(true)
    expect(auditarPct?.props.dimColor).toBe(true)

    const llenoImpl = implHijos.find(n => n.type === 'Text' && n.props.color === 'claude')
    const llenoAuditar = auditarHijos.find(n => n.type === 'Text' && n.props.color === 'claude')
    expect(llenoImpl?.text.length).toBeGreaterThan(0)
    expect(llenoImpl?.text).toMatch(/^█+$/)
    expect(llenoAuditar?.text.length).toBeGreaterThan(0)
    expect(llenoAuditar?.text).toMatch(/^█+$/)
    await ui.unmount()
  })

  test('con un solo flujo con tokens no sale ninguna barra', async ($, on) => {
    preparar(on, USO, undefined, { home: 'C:\\Users\\x' })
    motorFlujos(on)
    await $.session.measure(MEDIDA)
    const ui = await montar($, { pulsar: false })
    await ui.press({ key: 'pestana-flujos' })
    const nodos = await conTexto(ui, 'impl-n · 1 corrida · 120M')

    expect(nodos.some(n => String(n.key).startsWith('flujo-') && String(n.key).endsWith('-barra'))).toBe(false)
    await ui.unmount()
  })
})
