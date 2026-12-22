import type { On, SessionMeasureInput } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine, Mounted } from 'claude-code/testing'

import { clave, resumir } from '../hooks/consumo'
import type { DatosOpencode, RegistroOpencode } from '../types'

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
 * Con `lecturas.retener` puesto, el próximo pedido de claves espera a esa promesa (una relectura lenta).
 */
function motorStore(on: On, inicial: Record<string, unknown> = {}) {
  const guardados = new Map<string, unknown>(Object.entries(inicial))
  const escrituras: string[] = []
  const lecturas: { claves: number; retener: Promise<void> | null } = { claves: 0, retener: null }
  on('store.get', (_$, e) => ({ value: guardados.get(e.key) }))
  on('store.set', (_$, e) => {
    escrituras.push(e.key)
    guardados.set(e.key, e.value)

    return { value: undefined }
  })
  on('store.delete', (_$, e) => {
    guardados.delete(e.key)

    return { value: undefined }
  })
  on('store.keys', async () => {
    lecturas.claves += 1
    const espera = lecturas.retener
    lecturas.retener = null
    if (espera !== null) await espera

    return { value: [...guardados.keys()] }
  })

  return { guardados, escrituras, lecturas }
}

/**
 * El motor bajo el panel con el reloj fijo en `AHORA`; el estado de la extensión opencode va en `extension.valor`.
 * `sembrado` da a atoms del panel un valor de partida, como los deja un `/reload-plugins` (clave del atom → valor);
 * `estado` sigue lo que el panel escribe después en esas claves. Las demás claves van al motor.
 */
function preparar(on: On, inicial: Record<string, unknown> = {}, valor?: unknown, sembrado: Record<string, unknown> = {}) {
  mock.clock(on, { now: AHORA })
  const extension = { valor }
  const estado = new Map(Object.entries(sembrado).map(([k, value]) => [k, { value, version: 1 }]))
  motorMide(on)
  motorUsa(on)
  const store = motorStore(on, inicial)
  on('session.id', () => ({ value: 's1' }))
  on('state.get', (_$, e, next) => {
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

  return { ...store, extension, estado }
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
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('settings.read', () => ({ value: {} }))
  on('command.register', () => ({ value: undefined }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
}

const iniciar = ($: Engine) => $.session.start({ cwd: CWD })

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

    // 40 filas de cuerpo: 40 - 10 de arriba - 17 fijas = 13, con tope 10; 30: 3; sin scroll, 6.
    for (const [bodyRows, n] of [[40, 10], [30, 3], [null, 6]] as const) {
      for (const columnas of [40, 32]) {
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
            .filter(n => n.type === 'Box' && /^(s-|composicion-)/.test(String(n.key)))
            .map(n => n.text),
        ]
        for (const linea of lineas) expect(linea.length).toBeLessThanOrEqual(columnas)
      }
    }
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

describe('pestaña Consumo con opencode', () => {
  const OPENCODE: RegistroOpencode = { [HORA_ACTUAL]: { 'DeepSeek 4.1|medium': [300_000, 100_000, 0, 0] } }
  const NOTA = 'opencode: sin historial en la extensión, solo Claude'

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

    expect(barraDe(nodos, 'DeepSeek 4.1')).toBe('█'.repeat(14))
    expect(barraDe(nodos, 'Opus 5.5')).toBe('█'.repeat(7) + ' '.repeat(7))
  })

  test('el ancho de la barra de una fila es ancho - 7 - largoEtiqueta - sufijo - 1', async ($, on) => {
    preparar(on, USO, datos({ registro: REGISTRO_DEEPSEEK() }))
    await $.session.measure(MEDIDA)

    for (const columnas of [40, 32]) {
      const ui = await montar($, { columnas })
      await ui.press({ key: 'periodo-hoy' })
      const nodos = await nodosDe(ui)
      await ui.unmount()

      expect(barraDe(nodos, 'DeepSeek 4.1').length).toBe(columnas - 7 - 'DeepSeek 4.1 xhigh'.length - 0 - 1)
    }
  })

  test('una fila de opencode sin agentes corriendo no lleva ■ ni x0', async ($, on) => {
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
      expect(fila.text).not.toContain('x0')
    }
  })

  for (const n of [1, 10]) {
    test(`con ${n} agentes corriendo la fila de opencode termina la etiqueta con « ■ x${n}» y nada pasa del ancho`, async ($, on) => {
      const agentes = Array.from({ length: n }, (_, i) => agenteEnMarcha(i))
      preparar(on, USO, datos({ registro: REGISTRO_DEEPSEEK(), agentes }))
      await $.session.measure(MEDIDA)
      const ui = await montar($)
      await ui.press({ key: 'periodo-hoy' })
      const nodos = await nodosDe(ui)
      await ui.unmount()

      const fila = filaDe(nodos, 'DeepSeek 4.1')
      expect(fila?.text.startsWith(`DeepSeek 4.1 xhigh ■ x${n}`)).toBe(true)
      const sufijo = 4 + String(n).length
      expect(barraDe(nodos, 'DeepSeek 4.1').length).toBe(40 - 7 - 'DeepSeek 4.1 xhigh'.length - sufijo - 1)

      const lineas = [
        ...nodos.filter(x => x.type === 'Text').map(x => x.text),
        ...nodos
          .filter(x => x.type === 'Box' && /^(s-|composicion-)/.test(String(x.key)))
          .map(x => x.text),
      ]
      for (const linea of lineas) expect(linea.length).toBeLessThanOrEqual(40)
    })
  }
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
    expect(await cabecera(ui)).toMatch(/^HOY 118k · sal 0 +▲ 18 % vs ayer$/)
    await ui.unmount()

    guardados.set('uso:s1', { [HORA_ACTUAL]: { [K_HAIKU]: [118_000, 0, 0, 0] } })
    await $.session.measure(MEDIDA)
    const sinAyer = await montar($)
    const titulo = await cabecera(sinAyer)
    expect(titulo).toMatch(/^HOY 118k · sal 0/)
    expect(titulo).not.toContain('vs')
    await sinAyer.unmount()
  })

  /** La cabecera de `key` con el panel recién montado. */
  async function cabeceraDe($: Engine, key: string) {
    const ui = await montar($)
    await ui.press({ key })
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
})

describe('pestaña Consumo: atoms de otro periodo o de la forma anterior', () => {
  test('un consumo calculado para Semana no se dibuja bajo HOY; la relectura trae el de Hoy', async ($, on) => {
    preparar(on, USO, undefined, { periodo: 'hoy', consumo: consumoGrande('semana', new Date(2026, 5, 12).getTime()) })
    const ui = await montar($)

    const nodos = tarjetaConsumo(await nodosDe(ui))
    expect(nodos.some(n => n.text.includes('4,4M'))).toBe(false)
    expect(await cabecera(ui)).toBe('')

    await $.session.measure(MEDIDA)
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
    const titulo = await cabecera(ui)
    expect(titulo).not.toContain('4,4M')
    expect(titulo).toMatch(/^$|^HOY 300k /)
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
    const { estado } = preparar(on, USO, undefined, { sesion: viejo, consumo: { ...viejo, periodo: 'semana' } })

    const ui = await montar($, { pulsar: false })
    expect((await nodosDe(ui)).some(n => n.text.includes('4,4M'))).toBe(false)

    await ui.press({ key: 'pestana-consumo' })
    expect(await ui.find({ type: 'Box', key: 'tarjeta-consumo' })).toBeDefined()
    expect(tarjetaConsumo(await nodosDe(ui)).some(n => n.text.includes('4,4M'))).toBe(false)
    expect(await cabecera(ui)).toBe('')

    await $.session.measure(MEDIDA)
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
      preparar(on, {}, DEEPSEEK, caso.sembrado)
      const ui = await montar($)
      expect(await cabecera(ui)).toBe('')
      expect(filasModelos(await nodosDe(ui)).some(f => f.includes('DeepSeek'))).toBe(false)

      await $.session.measure(MEDIDA)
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
