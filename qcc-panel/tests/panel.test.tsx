import type { On, SessionContextBreakdown, SessionMeasureInput } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine, Mounted } from 'claude-code/testing'

import {
  agentesEnCurso,
  anotarAgente,
  anotarArchivo,
  anotarFondo,
  anotarGasto,
  anotarHerramienta,
  cerrarAgente,
  esperaFondo,
  filasEnEspera,
  nombreModelo,
  pasarAEspera,
  quitarFondo,
  reanudarAgente,
  resumenAgentes,
  rolDeAgente,
  rutaRelativa,
  TOPE_AGENTES,
  TOPE_ARCHIVOS,
} from '../hooks/agentes'
import { anotarCache, decidirAvisoContexto, restante, tasaAciertos, TTL_CACHE_1H_MS, TTL_CACHE_MS } from '../hooks/cache'
import { avisoCarpeta, comandoCarpeta, tipoDeRuta } from '../hooks/carpeta'
import { rutaLimites, snapshotLimites } from '../hooks/limites'
import { aDesglose, barra, barraPartida, conPulso, cuotaUsado, desgloseTramos, duracion, etiquetasAlineadas, falta, lineaContexto, lineaLimite, marcador, ordenLeyenda, pct, pctParte, pestanaValida, relleno, repartir, resumenContexto, tokens, tono, tonoCompactacion, totalConSalida, tramos, unirPorColor, yaReinicio } from '../hooks/formato'
import {
  ESPERA_MAX_MS,
  anotar,
  archivar,
  clave,
  comoArchivo,
  comoRegistro,
  estadoActividad,
  estadoDeFila,
  etiquetaDia,
  familia,
  idDeFila,
  idFila,
  idsDeActividad,
  inicioDeHora,
  inicioSemana,
  iniciarPeticion,
  limpiarPendientes,
  resumir,
  terminarPeticion,
  unirOrigenes,
} from '../hooks/consumo'
import type { Cuentas, Registro } from '../hooks/consumo'
import type { Actividad, AgenteOpencode, AgenteVisto, ArchivoTocado, Cache, Consumo, DatosOpencode, Desglose, FilaConsumo, Parte, RegistroOpencode } from '../types'

const AHORA = Date.parse('2026-10-09T15:00:00Z')

/** Columnas que se lleva cada tarjeta (borde y hueco): los anchos de abajo son los del interior más el marco. */
const MARCO = 4

const PANE = {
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
const PANE_ANCHO = { ...PANE, props: { ...PANE.props, bodyColumns: 49 + MARCO } } as const

/** El panel con el ancho de diseño (40 columnas dentro de las tarjetas; al abrirse pide 48 para descontar el marco del dock). */
const PANE_40 = { ...PANE, props: { ...PANE.props, bodyColumns: 40 + MARCO } } as const

/** El fondo de lo vacío de toda barra. */
const FONDO_VACIO = 'userMessageBackground'

const MEDIDA: SessionMeasureInput = {
  context: { tokens: 96_200, window: 200_000, percent: 48 },
  rateLimits: [
    { kind: 'seven_day', percentUsed: 61, resetsAt: '2026-10-11T12:00:00Z' },
    { kind: 'five_hour', percentUsed: 23, resetsAt: '2026-10-09T17:10:00Z' },
  ],
  changed: ['context', 'rateLimits'],
}

const DESGLOSE: SessionContextBreakdown = {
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
function motorMide(on: On) {
  on('session.measure', (_$, e) => ({ changed: [...e.changed] }))
}

/** `$.session.usage`: con desglose si se pide; `full` se distingue por sus Mensajes. */
function motorUsa(on: On, pedidos: string[] = []) {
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

describe('formato', () => {
  test('barra, tono, tokens y cuenta regresiva', async () => {
    expect(barra(50, 10)).toBe('█████     ')
    expect(barra(130, 4)).toBe('████')
    expect(tono(20)).toBe('success')
    expect(tono(70)).toBe('warning')
    expect(tono(90)).toBe('error')
    expect(tokens(96_200)).toBe('96,2k')
    expect(tokens(200_000)).toBe('200k')
    expect(tokens(999_499)).toBe('999k')
    expect(tokens(999_500)).toBe('1M')
    expect(tokens(1_000_000)).toBe('1M')
    expect(falta(0, 2 * 3_600_000 + 10 * 60_000)).toBe('en 2 h 10 min')
    expect(falta(0, 27 * 3_600_000)).toBe('en 1 d 3 h')
    expect(falta(0, -1)).toBe('ya reinició')
    expect(falta(0, 45 * 60_000)).toBe('en 45 min')
    expect(falta(0, 30_000)).toBe('en menos de 1 min')
    expect(pct(10.74)).toBe('10,7%')
  })

  test('yaReinicio: verdadero con el reinicio cumplido, falso si falta o no es válido', async () => {
    const ahora = 1_000

    expect(yaReinicio(ahora - 1, ahora)).toBe(true)
    expect(yaReinicio(ahora, ahora)).toBe(true)
    expect(yaReinicio(ahora + 1, ahora)).toBe(false)
    expect(yaReinicio(undefined, ahora)).toBe(false)
    expect(yaReinicio(Number.NaN, ahora)).toBe(false)
  })

  test('duracion: segundos, minutos con segundos y horas', async () => {
    expect(duracion(0)).toBe('0 s')
    expect(duracion(-5_000)).toBe('0 s')
    expect(duracion(999)).toBe('0 s')
    expect(duracion(45_000)).toBe('45 s')
    expect(duracion(59_999)).toBe('59 s')
    expect(duracion(60_000)).toBe('1 min')
    expect(duracion(3 * 60_000 + 20_000)).toBe('3 min 20 s')
    expect(duracion(10 * 60_000)).toBe('10 min')
    expect(duracion(59 * 60_000 + 59_000)).toBe('59 min 59 s')
    expect(duracion(3_600_000)).toBe('1 h')
    expect(duracion(3_600_000 + 20 * 60_000 + 40_000)).toBe('1 h 20 min')
    expect(duracion(2 * 3_600_000 + 5 * 60_000)).toBe('2 h 5 min')
    expect(duracion(27 * 3_600_000)).toBe('1 d 3 h')
  })

  test('barraPartida: reparte lo lleno entre principal y subagente sin cambiar la barra', async () => {
    const ancho = 10

    expect(barraPartida(50, 20, ancho)).toEqual({ principal: '███', sub: '██', vacio: '     ' })
    // Sin subagente, todo lo lleno es principal; con sub igual a la parte, todo es subagente.
    expect(barraPartida(50, 0, ancho)).toEqual({ principal: '█████', sub: '', vacio: '     ' })
    expect(barraPartida(50, 50, ancho)).toEqual({ principal: '', sub: '█████', vacio: '     ' })

    for (const parte of [0, 3, 14, 50, 77, 100, 130, -5]) {
      for (const sub of [0, 4, 20, 50, 100, 250, -10]) {
        const b = barraPartida(parte, sub, ancho)

        expect(b.principal.length + b.sub.length + b.vacio.length).toBe(ancho)
        expect(b.sub.length).toBeLessThanOrEqual(ancho - b.vacio.length)
        expect(b.principal + b.sub + b.vacio).toBe(barra(parte, ancho))
      }
    }
  })

  test('unirPorColor: quita los trozos vacíos y une los seguidos del mismo color', async () => {
    expect(
      unirPorColor([
        { texto: '██', color: 'claude' },
        { texto: '', color: 'cian' },
        { texto: '▒▒', color: 'claude' },
        { texto: '█', color: 'sub' },
      ]),
    ).toEqual([
      { texto: '██▒▒', color: 'claude' },
      { texto: '█', color: 'sub' },
    ])
    expect(unirPorColor([{ texto: '', color: 'claude' }])).toEqual([])
  })

  test('conPulso: cada tramo conserva su color y destella un paso de cada tres (un paso son dos fases)', async () => {
    const trozos = [
      { texto: '██', color: 'claude' },
      { texto: '█', color: 'sub' },
    ]

    expect(conPulso(trozos, 0, 'D')).toEqual(trozos)
    expect(conPulso(trozos, 3, 'D')).toEqual(trozos)
    expect(conPulso(trozos, 4, 'D')).toEqual([{ texto: '███', color: 'D' }])
    expect(conPulso(trozos, 5, 'D')).toEqual([{ texto: '███', color: 'D' }])
    expect(conPulso(trozos, 6, 'D')).toEqual(trozos)
  })

  test('desgloseTramos: directo y sub; quita espacios y luego recorta según el ancho', async () => {
    const f = { total: 12_900_000, sub: 3_000_000 }

    expect(desgloseTramos(f, 40)).toBe('directo 9,9M · sub 3M')
    expect(desgloseTramos(f, 20)).toBe('directo 9,9M·sub 3M')
    expect(desgloseTramos(f, 10)).toBe('directo 9…')
    expect(desgloseTramos(f, 0)).toBe('…')
  })

  test('lineaLimite: cabe en 32, 40 y 49 y suelta la cola si no cabe', async () => {
    const ahora = 0
    const reinicio = 130 * 60_000

    for (const ancho of [32, 40, 49]) {
      const l = lineaLimite('five_hour', 42, reinicio, ahora, ancho)

      expect(l.etiqueta).toBe('5h   ')
      expect(l.cifra).toBe(' 42%')
      expect(l.cola).toBe(' 2 h 10 min')
      expect(l.barra.length).toBe(Math.min(12, ancho - 5 - 1 - 4 - l.cola.length))
      expect(l.etiqueta.length + l.barra.length + l.cifra.length + l.cola.length).toBeLessThanOrEqual(ancho)
    }

    const justo = lineaLimite('seven_day', 100, reinicio, ahora, 20)

    expect(justo.etiqueta).toBe('sem  ')
    expect(justo.cifra).toBe('100%')
    expect(justo.cola).toBe('')
    expect(justo.barra.length).toBe(10)
    expect(lineaLimite('spend_limit', 5, undefined, ahora, 32).etiqueta).toBe('gasto')
    expect(lineaLimite('spend_limit', 5, Number.NaN, ahora, 32).cola).toBe('')
    expect(lineaLimite('five_hour', 5, reinicio, ahora, 13).barra.length).toBe(3)
  })

  test('lineaLimite: un límite vencido muestra «—», la barra vacía y la cola «ya reinició»', async () => {
    const ahora = 1_000_000
    const l = lineaLimite('five_hour', 100, ahora - 1, ahora, 32)

    expect(l.etiqueta).toBe('5h   ')
    expect(l.cifra).toBe('   —')
    expect(l.barra).toBe(barra(0, l.barra.length))
    expect(l.cola).toBe(' ya reinició')
    expect(l.etiqueta.length + 1 + l.barra.length + l.cifra.length + l.cola.length).toBeLessThanOrEqual(32)

    const angosto = lineaLimite('five_hour', 100, ahora - 1, ahora, 20)

    expect(angosto.cifra).toBe('   —')
    expect(angosto.etiqueta.length + 1 + angosto.barra.length + angosto.cifra.length + angosto.cola.length).toBeLessThanOrEqual(20)
  })

  test('lineaContexto: medido, sin medir con y sin ventana, y la cola se suelta si la barra no llega a 3', async () => {
    const medido = { tokens: 96_200, ventana: 200_000, porcentaje: 48 }

    for (const ancho of [32, 40]) {
      const l = lineaContexto(medido, ancho)

      expect(l.etiqueta).toBe('ctx  ')
      expect(l.cifra).toBe(' 48%')
      expect(l.cola).toBe(' 96,2k/200k')
      expect(l.medido).toBe(true)
      expect(l.barra.length).toBe(Math.min(12, ancho - 5 - 1 - 4 - l.cola.length))
    }

    expect(lineaContexto(medido, 32).barra).toBe(barra(48, 11))
    expect(lineaContexto(medido, 40).barra).toBe(barra(48, 12))
    // en 20 la cola dejaría la barra en menos de 3: se suelta
    expect(lineaContexto(medido, 20)).toMatchObject({ etiqueta: 'ctx  ', cola: '', cifra: ' 48%', medido: true })
    expect(lineaContexto(medido, 20).barra).toBe(barra(48, 10))
    expect(lineaContexto({ tokens: 0, ventana: 1_000_000, porcentaje: 0 }, 40)).toMatchObject({ cifra: '  0%', cola: ' 0/1M', barra: barra(0, 12) })
    expect(lineaContexto({ tokens: 1_000_000, ventana: 1_000_000, porcentaje: 100 }, 40)).toMatchObject({ cifra: '100%', cola: ' 1M/1M', barra: barra(100, 12) })

    for (const ancho of [20, 32, 40]) {
      const sin = lineaContexto({ ventana: 1_000_000 }, ancho)

      expect(sin).toMatchObject({ etiqueta: 'ctx  ', cifra: '   —', medido: false })
      expect(sin.barra).toBe(barra(0, sin.barra.length))
      expect(sin.barra.length).toBe(Math.min(12, Math.max(3, ancho - 5 - 1 - 4 - sin.cola.length)))
    }

    expect(lineaContexto({ ventana: 1_000_000 }, 40).cola).toBe(' 1M · tras 1.ª respuesta')
    expect(lineaContexto({ ventana: 1_000_000 }, 40).barra.length).toBe(6)
    // en 32 la cola entera no deja 3 celdas: se degrada a la ventana sola, que no se pierde
    expect(lineaContexto({ ventana: 1_000_000 }, 32).cola).toBe(' 1M')
    expect(lineaContexto({ ventana: 1_000_000 }, 32).barra.length).toBe(12)
    expect(lineaContexto({ ventana: 1_000_000 }, 20)).toMatchObject({ cola: ' 1M' })
    // si ni la ventana deja 3 celdas, se suelta
    expect(lineaContexto({ ventana: 1_000_000 }, 15)).toMatchObject({ cola: '' })
    // con porcentaje y sin tokens, la cola cuenta 0 tokens como el render
    expect(lineaContexto({ ventana: 200_000, porcentaje: 48 }, 40)).toMatchObject({ medido: true, cifra: ' 48%', cola: ' 0/200k' })
    expect(lineaContexto(null, 40)).toMatchObject({ etiqueta: 'ctx  ', cifra: '   —', cola: ' tras 1.ª respuesta', medido: false })
    expect(lineaContexto(null, 40).barra.length).toBe(11)
    expect(lineaContexto({ ventana: 0 }, 40).cola).toBe(' tras 1.ª respuesta')
    expect(lineaContexto(null, 20)).toMatchObject({ cola: '', medido: false })
    expect(lineaContexto(null, 13).barra.length).toBe(3)
  })

  test('repartir: voraz, con separación y elementos anchos', async () => {
    expect(repartir([], 10)).toEqual([])
    expect(repartir([4, 4, 4], 10)).toEqual([[0, 1], [2]])
    expect(repartir([4, 4, 4], 10, 1)).toEqual([[0, 1], [2]])
    expect(repartir([4, 4, 2], 12, 1)).toEqual([[0, 1, 2]])
    expect(repartir([3, 20, 3], 10)).toEqual([[0], [1], [2]])
  })

  test('desgloseTramos: sin sub queda vacío, omite tramos en 0 y nunca pasa del ancho', async () => {
    expect(desgloseTramos({ total: 5_000_000 }, 40)).toBe('')
    expect(desgloseTramos({ total: 5_000_000, sub: 0 }, 40)).toBe('')
    expect(desgloseTramos({ total: 100_000, sub: 100_000 }, 40)).toBe('sub 100k')
    expect(desgloseTramos({ total: 1_000_000, sub: 400_000 }, 40)).toBe('directo 600k · sub 400k')
    // Un redondeo que deja el directo en negativo lo deja en 0, y se omite.
    expect(desgloseTramos({ total: 100_000, sub: 110_000 }, 40)).toBe('sub 110k')

    for (const ancho of [32, 40]) {
      for (const f of [
        { total: 12_900_000, sub: 3_000_000 },
        { total: 100_000, sub: 100_000 },
        { total: 999_000_000, sub: 456_700_000 },
      ]) {
        expect(desgloseTramos(f, ancho).length).toBeLessThanOrEqual(ancho)
      }
    }
  })

  test('pestanaValida: inicio, consumo y agentes; semana vale consumo; agentes oculta da inicio y cualquier otro valor da inicio', async () => {
    for (const p of ['inicio', 'consumo', 'agentes'] as const) expect(pestanaValida(p)).toBe(p)
    for (const x of ['flujo', 'historial', 'otra', '', 7, true, null, undefined, {}, ['flujo']]) expect(pestanaValida(x)).toBe('inicio')
    expect(pestanaValida('agentes', { agentes: false })).toBe('inicio')
    expect(pestanaValida('agentes', { agentes: true })).toBe('agentes')
    expect(pestanaValida('agentes', {})).toBe('agentes')
    expect(pestanaValida('consumo', { agentes: false })).toBe('consumo')
    expect(pestanaValida('semana')).toBe('consumo')
    expect(pestanaValida('semana', { agentes: false })).toBe('consumo')
  })

  test('totalConSalida: total y salida juntos; sin salida, solo el total', async () => {
    expect(totalConSalida(14_400_000, 48_000)).toBe('14,4M · sal 48k')
    expect(totalConSalida(500_000, 2_000)).toBe('500k · sal 2k')
    expect(totalConSalida(1_000_000, 950)).toBe('1M · sal 950')
    expect(totalConSalida(950, 120)).toBe('950 · sal 120')
    expect(totalConSalida(96_200, 0)).toBe('96,2k')
    expect(totalConSalida(0, 0)).toBe('0')
  })

  test('desglose: traduce, deja fuera lo diferido, libre y reserva al final', async () => {
    const d = aDesglose(DESGLOSE, false)

    expect(d.partes.map(p => p.nombre)).toEqual([
      'Prompt del sistema',
      'Herramientas',
      'Memoria',
      'Mensajes',
      'Libre',
      'Reserva compactación',
    ])
    expect(pct(d.partes.find(p => p.nombre === 'Memoria')?.porcentaje ?? 0)).toBe('10,7%')
    expect(d.pesados).toEqual([
      { nombre: 'CLAUDE.md', tokens: 18_900 },
      { nombre: 'MEMORY.md', tokens: 1_600 },
      { nombre: 'MCP 21st', tokens: 1_200 },
    ])
  })

  test('desglose: los archivos de memoria con el mismo nombre se distinguen por carpeta', async () => {
    const con = (memoryFiles: SessionContextBreakdown['memoryFiles']) =>
      aDesglose({ ...DESGLOSE, memoryFiles }, false).pesados.map(p => p.nombre).filter(n => n.endsWith('CLAUDE.md'))

    expect(con([
      { path: 'C:\\Users\\x\\.claude\\CLAUDE.md', type: 'User', tokens: 9_000 },
      { path: 'D:\\repos\\turno-pro\\CLAUDE.md', type: 'Project', tokens: 18_900 },
    ])).toEqual(['turno-pro/CLAUDE.md', '.claude/CLAUDE.md'])
    expect(con([
      { path: 'C:\\Users\\x\\.claude\\CLAUDE.md', type: 'User', tokens: 18_900 },
      { path: 'D:\\repos\\turno-pro\\.claude\\CLAUDE.md', type: 'Project', tokens: 9_000 },
    ])).toEqual(['x/.claude/CLAUDE.md', 'turno-pro/.claude/CLAUDE.md'])
    expect(con([
      { path: 'C:/Users/x/.claude/CLAUDE.md', type: 'User', tokens: 9_000 },
      { path: 'D:\\repos\\turno-pro\\CLAUDE.md', type: 'Project', tokens: 18_900 },
    ])).toEqual(['turno-pro/CLAUDE.md', '.claude/CLAUDE.md'])
    expect(con([
      { path: 'C:\\a\\CLAUDE.md', type: 'User', tokens: 18_900 },
      { path: 'C:/a/CLAUDE.md', type: 'Project', tokens: 9_000 },
    ])).toEqual(['C:/a/CLAUDE.md', 'C:/a/CLAUDE.md'])
  })

  test('desglose: Mensajes sale en claude, libre en subtle, reserva en inactive y el resto conserva el color del motor', async () => {
    const color = (nombre: string) => aDesglose(DESGLOSE, false).partes.find(p => p.nombre === nombre)?.color

    expect(color('Mensajes')).toBe('claude')
    expect(color('Libre')).toBe('subtle')
    expect(color('Reserva compactación')).toBe('inactive')
    expect(color('Prompt del sistema')).toBe('promptBorder')
    expect(color('Herramientas')).toBe('inactive')
    expect(color('Memoria')).toBe('claude')
  })

  test('resumenContexto: usados, ventana, punto de compactación y porcentaje sobre ese punto', async () => {
    const parte = (tipo: Parte['tipo'], t: number): Parte => ({ nombre: tipo, tokens: t, porcentaje: 0, color: 'x', tipo })
    const d = (ventana: number, ...partes: Parte[]): Desglose => ({ partes, ventana, pesados: [], exacto: false })

    // Fixture DESGLOSE: usados 3 100 + 14 200 + 21 400 + 51 400 = 90 100; punto 200 000 − 33 000 = 167 000; 53,95 → 54.
    expect(resumenContexto(aDesglose(DESGLOSE, false))).toEqual({ usados: 90_100, ventana: 200_000, punto: 167_000, porcentaje: 54, compacta: true })
    expect(resumenContexto(d(200_000, parte('usado', 50_000), parte('libre', 100_000), parte('reserva', 50_000)))).toEqual({
      usados: 50_000, ventana: 200_000, punto: 150_000, porcentaje: 33, compacta: true,
    })
    // Sin reserva: el punto es la ventana y no compacta.
    expect(resumenContexto(d(200_000, parte('usado', 100_000), parte('libre', 100_000)))).toEqual({
      usados: 100_000, ventana: 200_000, punto: 200_000, porcentaje: 50, compacta: false,
    })
    // Reserva sin tokens: no cuenta como compactación.
    expect(resumenContexto(d(200_000, parte('usado', 100_000), parte('reserva', 0)))).toEqual({
      usados: 100_000, ventana: 200_000, punto: 200_000, porcentaje: 50, compacta: false,
    })
    // Punto en 0 o negativo: porcentaje 0.
    expect(resumenContexto(d(100_000, parte('usado', 10_000), parte('reserva', 100_000)))).toEqual({
      usados: 10_000, ventana: 100_000, punto: 0, porcentaje: 0, compacta: true,
    })
    expect(resumenContexto(d(100_000, parte('usado', 10_000), parte('reserva', 120_000)))).toEqual({
      usados: 10_000, ventana: 100_000, punto: -20_000, porcentaje: 0, compacta: true,
    })
  })

  test('tonoCompactacion: success bajo 70, warning de 70 a 89, error desde 90', async () => {
    expect(tonoCompactacion(0)).toBe('success')
    expect(tonoCompactacion(69)).toBe('success')
    expect(tonoCompactacion(70)).toBe('warning')
    expect(tonoCompactacion(89)).toBe('warning')
    expect(tonoCompactacion(90)).toBe('error')
    expect(tonoCompactacion(120)).toBe('error')
  })

  test('relleno y marcador: usado █/■, libre ─, reserva ░', async () => {
    expect(relleno('usado')).toBe('█')
    expect(relleno('libre')).toBe('─')
    expect(relleno('reserva')).toBe('░')
    expect(marcador('usado')).toBe('■')
    expect(marcador('libre')).toBe('─')
    expect(marcador('reserva')).toBe('░')
  })

  test('pctParte: libre y reserva sin porcentaje, y «<0,1%» para lo usado diminuto', async () => {
    const parte = (tipo: Parte['tipo'], porcentaje: number): Parte => ({ nombre: 'x', tokens: 1, porcentaje, color: 'x', tipo })

    expect(pctParte(parte('usado', 10.7))).toBe('10,7%')
    expect(pctParte(parte('usado', 0.05))).toBe('<0,1%')
    expect(pctParte(parte('usado', 0))).toBe('0,0%')
    expect(pctParte(parte('libre', 38.5))).toBe('')
    expect(pctParte(parte('reserva', 16.5))).toBe('')
  })

  test('ordenLeyenda: lo usado de mayor a menor (empate en el orden del motor), después libre y reserva', async () => {
    const parte = (nombre: string, tipo: Parte['tipo'], tokens: number): Parte => ({ nombre, tokens, porcentaje: 0, color: 'x', tipo })
    const partes = [
      parte('A', 'usado', 10),
      parte('Libre', 'libre', 900),
      parte('B', 'usado', 50),
      parte('C', 'usado', 10),
      parte('Reserva', 'reserva', 30),
    ]

    expect(ordenLeyenda(partes).map(p => p.nombre)).toEqual(['B', 'A', 'C', 'Libre', 'Reserva'])
    expect(partes.map(p => p.nombre)).toEqual(['A', 'Libre', 'B', 'C', 'Reserva'])
    expect(ordenLeyenda([])).toEqual([])
  })

  test('cuotaUsado: parte sobre lo usado, «◀N%»; vacío sin usados', async () => {
    expect(cuotaUsado(51_400, 90_100)).toBe('◀57%')
    expect(cuotaUsado(37_700, 47_500)).toBe('◀79%')
    expect(cuotaUsado(5, 0)).toBe('')
  })

  test('tramos: suman el ancho y ninguna parte usada desaparece', async () => {
    const partes = [
      { nombre: 'a', tokens: 1, porcentaje: 0, color: 'claude', tipo: 'usado' as const },
      { nombre: 'b', tokens: 50_000, porcentaje: 0, color: 'inactive', tipo: 'usado' as const },
      { nombre: 'c', tokens: 150_000, porcentaje: 0, color: 'subtle', tipo: 'libre' as const },
    ]
    const t = tramos(partes, 20)

    expect(t.reduce((s, x) => s + x.celdas, 0)).toBe(20)
    expect(t[0]).toEqual({ celdas: 1, color: 'claude', tipo: 'usado' })
  })

  test('etiquetasAlineadas: familia, versión y esfuerzo en columnas del mismo largo', async () => {
    const fila = (modelo: string, esfuerzo: string) => ({ modelo, esfuerzo })

    expect(etiquetasAlineadas([fila('Sonnet 5.5', 'high'), fila('Haiku 5.5', 'max')], 40)).toEqual([
      'Sonnet 5.5 high',
      'Haiku  5.5 max ',
    ])
    expect(
      etiquetasAlineadas([fila('Opus 5.5', 'high'), fila('Haiku 5.5', 'xhigh'), fila('Sonnet 5.5', 'high')], 40),
    ).toEqual(['Opus   5.5 high ', 'Haiku  5.5 xhigh', 'Sonnet 5.5 high '])
    // Una sola fila no lleva relleno.
    expect(etiquetasAlineadas([fila('Opus 5.5', 'medium')], 16)).toEqual(['Opus 5.5 medium'])
    // Principal y subagente del mismo modelo y esfuerzo: la misma etiqueta.
    expect(etiquetasAlineadas([fila('Haiku 5.5', 'high'), fila('Haiku 5.5', 'high')], 40)).toEqual([
      'Haiku 5.5 high',
      'Haiku 5.5 high',
    ])
    // La columna de versión se omite solo si todas están vacías; si no, la vacía conserva su hueco.
    expect(etiquetasAlineadas([fila('Opus', 'high'), fila('Opus 5.5', 'high')], 40)).toEqual([
      'Opus     high',
      'Opus 5.5 high',
    ])
    expect(etiquetasAlineadas([fila('Opus', 'high'), fila('Haiku', 'max')], 40)).toEqual(['Opus  high', 'Haiku max '])
    expect(etiquetasAlineadas([], 40)).toEqual([])
  })

  test('etiquetasAlineadas: si no caben, se recortan por el final con «…» y salen del mismo largo', async () => {
    const filas = [
      { modelo: 'Sonnet 5.5', esfuerzo: 'high' },
      { modelo: 'Haiku 5.5', esfuerzo: 'max' },
    ]

    // Largo 15: con 14 la segunda cabe sin su relleno (sin «…») y la primera pierde su última letra.
    expect(etiquetasAlineadas(filas, 14)).toEqual(['Sonnet 5.5 hi…', 'Haiku  5.5 max'])
    // Con 12 las dos se recortan; el espacio antes de «…» no se deja.
    expect(etiquetasAlineadas(filas, 12)).toEqual(['Sonnet 5.5… ', 'Haiku  5.5… '])
    expect(etiquetasAlineadas(filas, 3)).toEqual(['So…', 'Ha…'])
    // El mínimo es 1 columna.
    expect(etiquetasAlineadas(filas, 0)).toEqual(['…', '…'])
    expect(etiquetasAlineadas(filas, 12).map(s => s.length)).toEqual([12, 12])
  })

  test('aDesglose ordena usado, libre y reserva aunque lleguen al revés', () => {
    const partes = aDesglose({ ...DESGLOSE, categories: [...DESGLOSE.categories].reverse() }, false).partes.map(p => p.nombre)

    expect(partes.slice(-2)).toEqual(['Libre', 'Reserva compactación'])
  })
})

describe('panel', () => {
  test('acoplado: contexto, 5 horas antes que la semana, y su reinicio', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')

    // Con desglose y medición la fila ctx es solo etiqueta y barra: la cifra y los tokens van en la cabecera.
    expect(textos.indexOf('ctx   ')).toBeGreaterThan(textos.indexOf('sem   '))
    expect(textos).not.toContain(' 48%')
    expect(textos).not.toContain(' 96,2k/200k')
    expect(textos.indexOf('5h    ')).toBeGreaterThanOrEqual(0)
    expect(textos.indexOf('5h    ')).toBeLessThan(textos.indexOf('sem   '))
    expect(textos.some(t => t.includes('2 h 10 min'))).toBe(true)
    expect(textos.some(t => t.includes('1 d 21 h'))).toBe(true)
    await ui.unmount()
  })

  test('sin medición todavía: lo dice, no inventa cifras', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    await $.session.measure({ context: { window: 200_000 }, rateLimits: [], changed: ['context'] })

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')

    // En 32 columnas «tras 1.ª respuesta» no cabe: la cola se degrada a la ventana y no la pierde.
    expect(textos).toContain('ctx   ')
    expect(textos).toContain('   —')
    expect(textos).toContain(' 200k')
    expect(await ui.find({ type: 'Text', text: /límites tras la 1.ª respuesta/ })).toBeDefined()
    await ui.unmount()
  })

  test('sin límites después de responder: solo llegan con un plan de suscripción', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    await $.session.measure({ ...MEDIDA, rateLimits: [] })

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

    expect(await ui.find({ type: 'Text', text: /solo llegan con un plan de suscripción/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /límites tras la 1\.ª respuesta/ })).toBeUndefined()
    await ui.unmount()
  })

  test('con límites presentes no anuncia falta de datos ni espera a la primera respuesta', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

    expect(await ui.find({ type: 'Text', text: /solo llegan con un plan de suscripción/ })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /límites tras la 1\.ª respuesta/ })).toBeUndefined()
    await ui.unmount()
  })

  test('en línea sobre el prompt: una sola fila resumida', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, placement: 'inline' }, surface: 'terminal' })
    const fila = await ui.find({ type: 'Text', text: /ctx 54%/ })

    expect(fila?.text).toContain('5h 23% (en 2 h 10 min)')
    expect(fila?.text).toContain('sem 61%')
    await ui.unmount()
  })

  test('en línea: cada límite colorea su %, el gasto se llama gasto y no spend_limit', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    await $.session.measure({
      ...MEDIDA,
      rateLimits: [
        { kind: 'five_hour', percentUsed: 90, resetsAt: '2026-10-09T17:10:00Z' },
        { kind: 'seven_day', percentUsed: 61, resetsAt: '2026-10-11T12:00:00Z' },
        { kind: 'spend_limit', percentUsed: 5, resetsAt: '2026-10-09T20:00:00Z' },
      ],
    })

    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, placement: 'inline' }, surface: 'terminal' })
    const fila = await ui.find({ type: 'Text', text: /ctx 54%/ })

    expect(fila?.text).toContain('gasto 5%')
    expect(fila?.text).not.toContain('spend_limit')

    const arbol = await ui.findAll({})
    const colorDe = (texto: string) => arbol.find(n => n.type === 'Text' && n.text === texto)?.props.color

    expect(colorDe('90%')).toBe('error')
    expect(colorDe('61%')).toBe('warning')
    expect(colorDe('5%')).toBe('success')
    await ui.unmount()
  })

  test('en línea: un reinicio inválido o vacío no agrega «(en …)» ni «NaN»; uno válido sigue mostrando su cuenta', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    await $.session.measure({
      ...MEDIDA,
      rateLimits: [
        { kind: 'five_hour', percentUsed: 23, resetsAt: 'x' },
        { kind: 'seven_day', percentUsed: 61, resetsAt: '' },
      ],
    })

    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, placement: 'inline' }, surface: 'terminal' })
    const invalida = await ui.find({ type: 'Text', text: /ctx 54%/ })

    expect(invalida?.text).toContain('5h 23%')
    expect(invalida?.text).toContain('sem 61%')
    expect(invalida?.text).not.toContain('(en')
    expect(invalida?.text).not.toContain('NaN')
    await ui.unmount()

    await $.session.measure(MEDIDA)
    const valida = await $.ui.mount({ ...PANE, props: { ...PANE.props, placement: 'inline' }, surface: 'terminal' })
    const fila = await valida.find({ type: 'Text', text: /ctx 54%/ })

    expect(fila?.text).toContain('5h 23% (en 2 h 10 min)')
    await valida.unmount()
  })

  test('cada parte con sus tokens y su %; estimado sin pedir nada a la API', async ($, on) => {
    const pedidos: string[] = []
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on, pedidos)
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')

    expect(pedidos).toEqual(['summary'])
    expect(textos).toContain('Memoria')
    expect(textos).toContain(' 21,4k')
    expect(textos).toContain('  10,7%')
    expect(textos).toContain('Reserva compactación')
    expect(textos).not.toContain('MCP')
    expect(textos.some(t => t.includes('CLAUDE.md'))).toBe(true)
    expect(textos).toContain(' estimado')
    await ui.unmount()
  })

  test('tras /clear suelta el contexto viejo y conserva los límites', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')

    expect(textos).not.toContain(' 96,2k/200k')
    expect(textos).not.toContain('Memoria')
    expect(textos).not.toContain(' 48%')
    expect(textos).toContain('   —')
    expect(textos).toContain(' 200k')
    expect(textos).toContain('5h    ')
    expect(textos).toContain(' 23%')
    await ui.unmount()
  })

  test('/clear recarga los plugins una sola vez, fuera del hook', async ($, on) => {
    const reloj = mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    const recargas: string[] = []
    on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
    on('command.run', { command: 'reload-plugins' }, (_$, e) => {
      recargas.push(e.command)

      return { text: '' }
    })
    await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
    expect(recargas).toEqual([])
    await reloj.advance(1_000)
    await esperar()
    expect(recargas).toEqual(['reload-plugins'])
    await reloj.advance(5_000)
    await esperar()
    expect(recargas).toEqual(['reload-plugins'])
  })

  test('tras /resume vacía agentes, archivos y caché, conserva los límites y relee medida y desglose', async ($, on) => {
    const reloj = mock.clock(on, { now: AHORA })
    const pedidos: string[] = []
    motorMide(on)
    motorUsa(on, pedidos)
    motorStore(on)
    on('session.id', () => ({ value: 's1' }))
    on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
    motorResponde(on, 'claude-opus-5-5')
    on('agent.spawn', () => ({ model: 'claude-haiku-5-5', agentId: 'ag-1' }))
    on('tool.call', () => ({ result: 'listo' }))
    const recargas: string[] = []
    on('command.run', { command: 'reload-plugins' }, (_$, e) => {
      recargas.push(e.command)

      return { text: '' }
    })
    await $.session.measure(MEDIDA)
    const ui = await $.ui.mount({ ...PANE_40, surface: 'terminal' })
    await $.agent.spawn({ tool_use_id: 'tu-1', prompt: 'prueba', description: 'Algo', subagentType: 'impl-o:qcc-trabajador' })
    await $.tool.call({ tool: 'Edit', file_path: 'src/a.ts', agentId: 'ag-1' })
    await paso($, 'claude-opus-5-5', 'medium')

    // El caché se ve en Inicio; el agente y el archivo, en la pestaña Agentes.
    expect((await textosDe(ui)).some(t => t.includes('caché ⏱'))).toBe(true)
    await ui.press({ key: 'pestana-agentes' })
    const agenteYArchivo = async () => {
      const arbol = await ui.findAll({})
      const i = arbol.findIndex(n => n.type === 'Box' && n.key === 'agentes')
      expect(i).toBeGreaterThan(-1)

      return arbol
        .slice(i)
        .filter(n => n.type === 'Text')
        .map(n => n.text ?? '')
    }
    const incluye = (textos: string[], texto: string) => textos.some(t => t.includes(texto))
    const conAgente = await agenteYArchivo()
    expect(incluye(conAgente, 'Algo')).toBe(true)
    expect(incluye(conAgente, 'src/a.ts')).toBe(true)

    const pedidosAntes = pedidos.length
    await $.session.end({ reason: 'resume', sessionId: 's1', resume: { id: 's2' } })
    expect(pedidos.length).toBe(pedidosAntes)

    // Antes de la espera ya no quedan agentes ni archivos y el caché está vacío; los límites siguen.
    const trasCierre = await textosDe(ui)
    expect(await ui.find({ type: 'Button', key: 'pestana-agentes' })).toBeUndefined()
    expect(incluye(trasCierre, 'Algo')).toBe(false)
    expect(incluye(trasCierre, 'src/a.ts')).toBe(false)
    expect(trasCierre).toContain('caché: tras la 1.ª respuesta')
    expect(trasCierre).not.toContain('caché ⏱')
    expect(trasCierre).toContain('   —')
    expect(trasCierre).not.toContain('Memoria')
    expect(trasCierre).toContain(' 23%')
    expect(trasCierre).toContain(' 61%')
    expect(recargas).toEqual([])

    await reloj.advance(1_000)
    await esperar()
    // Solo el desglose pedido tras el cierre: releerTrasLimpiar no pide 'summary'.
    expect(pedidos.slice(pedidosAntes)).toEqual(['summary'])
    const trasReloj = await textosDe(ui)
    expect(trasReloj).toContain('54%')
    expect(trasReloj).toContain('Memoria')
    expect(trasReloj).toContain(' 23%')
    expect(trasReloj).toContain(' 61%')
    expect(recargas).toEqual([])
    await reloj.advance(5_000)
    await esperar()
    expect(recargas).toEqual([])
    await ui.unmount()
  })

  test('otra razón de cierre no recarga los plugins', async ($, on) => {
    const reloj = mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    const recargas: string[] = []
    on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
    on('command.run', { command: 'reload-plugins' }, (_$, e) => {
      recargas.push(e.command)

      return { text: '' }
    })
    for (const reason of ['other', 'resume', 'logout', 'prompt_input_exit'] as const) {
      await $.session.end({ reason, sessionId: 's1', resume: { id: 's1' } })
      await reloj.advance(5_000)
      await esperar()
    }
    expect(recargas).toEqual([])
  })

  test('una recarga rechazada no frena el /clear ni la relectura', async ($, on) => {
    const reloj = mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    const recargas: string[] = []
    on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
    on('command.run', { command: 'reload-plugins' }, async (_$, e) => {
      recargas.push(e.command)
      throw new Error('rechazado')
    })
    await $.session.measure(MEDIDA)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const fin = await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
    expect(fin).toEqual({ sessionId: 's1' })
    const trasCierre = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    expect(trasCierre).not.toContain(' 48%')
    expect(trasCierre).not.toContain('Memoria')
    await reloj.advance(1_000)
    await esperar()
    expect(recargas).toEqual(['reload-plugins'])
    const trasReloj = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    expect(trasReloj).toContain(' 48%')
    expect(trasReloj).toContain(' 96,2k/200k')
    expect(trasReloj).toContain('5h    ')
    await ui.unmount()
  })

  test('una recarga que no termina no retrasa la relectura', async ($, on) => {
    const reloj = mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    const recargas: string[] = []
    let soltar = () => {}
    on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
    on('command.run', { command: 'reload-plugins' }, (_$, e) => {
      recargas.push(e.command)

      return new Promise<{ text: string }>(r => {
        soltar = () => r({ text: '' })
      })
    })
    await $.session.measure(MEDIDA)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
    await reloj.advance(1_000)
    await esperar()
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    expect(recargas).toEqual(['reload-plugins'])
    expect(textos).toContain(' 48%')
    expect(textos).toContain(' 96,2k/200k')
    expect(textos).toContain('5h    ')
    soltar()
    await ui.unmount()
  })

  test('«Precisar» cuenta con la API una vez y lo marca exacto', async ($, on) => {
    const pedidos: string[] = []
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on, pedidos)
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'precisar' })
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')

    expect(pedidos).toEqual(['summary', 'full'])
    expect(textos).toContain('   50k')
    expect(textos).toContain(' exacto')
    await ui.unmount()
  })

  const AVISO = 'No se pudo precisar el contexto: sigue la última medición.'

  test('«Precisar» avisa si `full` falla, vuelve a estar disponible y conserva el desglose estimado', async ($, on) => {
    const avisos: string[] = []
    mock.clock(on, { now: AHORA })
    motorMide(on)
    on('ui.toast', (_$, e) => {
      avisos.push(e.text)

      return { value: undefined }
    })
    on('session.usage', (_$, e) => {
      if (e.breakdown === 'full') throw new Error('sin red')

      return {
        value: {
          startedAt: 0,
          context: { ...MEDIDA.context, breakdown: DESGLOSE },
          rateLimits: MEDIDA.rateLimits,
        },
      }
    })
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'precisar' })
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    const boton = await ui.find({ type: 'Button', key: 'precisar' })

    expect(avisos).toEqual([AVISO])
    expect(boton?.props.label).toBe('Precisar')
    expect(textos).toContain(' estimado')
    await ui.unmount()
  })

  test('«Precisar» avisa una vez si `full` responde sin `breakdown`', async ($, on) => {
    const avisos: string[] = []
    mock.clock(on, { now: AHORA })
    motorMide(on)
    on('ui.toast', (_$, e) => {
      avisos.push(e.text)

      return { value: undefined }
    })
    on('session.usage', (_$, e) => {
      if (e.breakdown === 'full') {
        return {
          value: {
            startedAt: 0,
            context: MEDIDA.context,
            rateLimits: MEDIDA.rateLimits,
          },
        }
      }

      return {
        value: {
          startedAt: 0,
          context: { ...MEDIDA.context, breakdown: DESGLOSE },
          rateLimits: MEDIDA.rateLimits,
        },
      }
    })
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'precisar' })

    expect(avisos).toEqual([AVISO])
    await ui.unmount()
  })

  test('«Precisar» correcto no avisa y marca el contexto exacto', async ($, on) => {
    const avisos: string[] = []
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    on('ui.toast', (_$, e) => {
      avisos.push(e.text)

      return { value: undefined }
    })
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'precisar' })
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')

    expect(avisos).toEqual([])
    expect(textos).toContain(' exacto')
    await ui.unmount()
  })

  test('`summary` que falla al medir no avisa', async ($, on) => {
    const avisos: string[] = []
    mock.clock(on, { now: AHORA })
    motorMide(on)
    on('ui.toast', (_$, e) => {
      avisos.push(e.text)

      return { value: undefined }
    })
    on('session.usage', async () => {
      throw new Error('sin red')
    })
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

    expect(avisos).toEqual([])
    await ui.unmount()
  })
})

type Corrida = { argv: string[]; cwd: string | undefined }

/**
 * `session.root`, `process.run` y `ui.toast` bajo el plugin: anotan lo que reciben.
 * `salidas` da la salida por programa (el que no está sale con 0); `estado.root`,
 * `estado.negar` y `estado.negarRoot` se pueden cambiar entre llamadas: `negar` en
 * `true` niega todo y un nombre de programa niega solo ese; `negarRoot` rechaza la raíz.
 */
function motorCarpeta(on: On, root: string, salidas: Record<string, { exitCode: number; stdout?: string }> = {}) {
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
const WINDOWS = [
  'powershell.exe',
  '-NoProfile',
  '-NonInteractive',
  '-Command',
  '$s = New-Object -ComObject Shell.Application; $p = (Get-Location).ProviderPath; ' +
    '@($s.Windows()) | Where-Object { -not $_.Visible -and $(try { $_.Document.Folder.Self.Path -eq $p } catch { $false }) } | ForEach-Object { $_.Quit() }; ' +
    '$s.Open($p)',
]

describe('carpeta', () => {
  test('carpeta: tipo de ruta y programa por sistema', async () => {
    expect(tipoDeRuta('D:\\GitHub-Personal\\mods-claude')).toBe('windows')
    expect(tipoDeRuta('D:/x')).toBe('windows')
    expect(tipoDeRuta('\\\\srv\\p')).toBe('windows')
    expect(tipoDeRuta('/home/x/p')).toBe('posix')
    for (const mala of ['', 'proyecto', '-x', 'D:proyecto', '/home/x\n']) expect(tipoDeRuta(mala)).toBeNull()
    expect(comandoCarpeta('windows')).toEqual(WINDOWS)
    expect(comandoCarpeta('mac')).toEqual(['open', '.'])
    expect(comandoCarpeta('otro')).toEqual(['xdg-open', '.'])
  })

  test('carpeta: el aviso de fallo deja la ruta y, sin xdg-open, qué instalar', async () => {
    expect(avisoCarpeta('/r', 'xdg-open', 3)).toBe('No se pudo abrir la carpeta (xdg-open terminó con 3). Ábrela a mano: /r')
    expect(avisoCarpeta('/r', 'xdg-open', null)).toBe('No se pudo abrir la carpeta: falta xdg-open (instala xdg-utils). Ábrela a mano: /r')
    expect(avisoCarpeta('/r', 'open', null)).toBe('No se pudo abrir la carpeta. Ábrela a mano: /r')
  })

  test('/panel carpeta abre la raíz en el Explorador', async ($, on) => {
    const root = 'D:\\GitHub-Personal\\mods-claude'
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    const salidas: Record<string, { exitCode: number }> = {}
    const { corridas, avisos } = motorCarpeta(on, root, salidas)

    expect(corridas).toEqual([])
    const abierto = await $.command.run({ command: 'panel', args: 'carpeta' })
    expect(abierto.text).toBe(`Carpeta abierta: ${root}`)
    expect(corridas).toEqual([{ argv: WINDOWS, cwd: root }])
    expect(avisos).toEqual([])

    // PowerShell sí informa el fallo: la salida ≠ 0 avisa.
    salidas['powershell.exe'] = { exitCode: 1 }
    const fallo = await $.command.run({ command: 'panel', args: 'carpeta' })
    expect(fallo.text).toBe(`No se pudo abrir la carpeta (powershell.exe terminó con 1). Ábrela a mano: ${root}`)
    expect(avisos).toEqual([`No se pudo abrir la carpeta (powershell.exe terminó con 1). Ábrela a mano: ${root}`])
  })

  test('/panel carpeta en macOS y Linux: uname decide el programa', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    const root = '/home/x/proyecto'
    const salidas = { uname: { exitCode: 0, stdout: 'Linux\n' } }
    const { corridas, avisos } = motorCarpeta(on, root, salidas)

    const linux = await $.command.run({ command: 'panel', args: 'carpeta' })
    expect(linux.text).toBe(`Carpeta abierta: ${root}`)
    expect(corridas).toEqual([
      { argv: ['uname', '-s'], cwd: undefined },
      { argv: ['xdg-open', '.'], cwd: root },
    ])

    corridas.length = 0
    salidas.uname.stdout = 'Darwin\n'
    const mac = await $.command.run({ command: 'panel', args: 'carpeta' })
    expect(mac.text).toBe(`Carpeta abierta: ${root}`)
    expect(corridas).toEqual([
      { argv: ['uname', '-s'], cwd: undefined },
      { argv: ['open', '.'], cwd: root },
    ])
    expect(avisos).toEqual([])
  })

  test('/panel carpeta: ruta no absoluta, salida ≠ 0 o proceso negado avisan y no rompen', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    const { corridas, avisos, estado } = motorCarpeta(on, 'proyecto', {
      uname: { exitCode: 0, stdout: 'Linux\n' },
      'xdg-open': { exitCode: 3 },
    })

    const malo = await $.command.run({ command: 'panel', args: 'carpeta' })
    expect(malo.text).toBe('No se pudo abrir la carpeta: la ruta de la sesión no es válida.')
    expect(corridas).toEqual([])
    expect(avisos).toEqual(['No se pudo abrir la carpeta: la ruta de la sesión no es válida.'])

    estado.root = '/home/x/proyecto'
    const fallo = await $.command.run({ command: 'panel', args: 'carpeta' })
    expect(fallo.text).toBe('No se pudo abrir la carpeta (xdg-open terminó con 3). Ábrela a mano: /home/x/proyecto')
    expect(corridas.map(c => c.argv)).toEqual([['uname', '-s'], ['xdg-open', '.']])
    expect(avisos).toHaveLength(2)

    estado.negar = true
    const negado = await $.command.run({ command: 'panel', args: 'carpeta' })
    expect(negado.text).toBe('No se pudo abrir la carpeta. Ábrela a mano: /home/x/proyecto')
    expect(avisos).toHaveLength(3)

    estado.negar = 'xdg-open'
    const sinXdg = await $.command.run({ command: 'panel', args: 'carpeta' })
    expect(sinXdg.text).toBe('No se pudo abrir la carpeta: falta xdg-open (instala xdg-utils). Ábrela a mano: /home/x/proyecto')
    expect(avisos[avisos.length - 1]).toBe('No se pudo abrir la carpeta: falta xdg-open (instala xdg-utils). Ábrela a mano: /home/x/proyecto')
    expect(avisos).toHaveLength(4)
  })

  test('/panel carpeta: sin raíz de sesión avisa y no corre nada', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    const { corridas, avisos, estado } = motorCarpeta(on, 'proyecto')
    estado.negarRoot = true

    const r = await $.command.run({ command: 'panel', args: 'carpeta' })
    expect(r.text).toBe('No se pudo abrir la carpeta.')
    expect(avisos).toEqual(['No se pudo abrir la carpeta.'])
    expect(corridas).toEqual([])
  })

  test('/panel con un argumento desconocido no abre el panel y lista las opciones', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    const abiertos: unknown[] = []
    on('ui.open', (_$, e) => {
      abiertos.push(e.id)

      return { value: { isPlaced: true } }
    })
    const { corridas } = motorCarpeta(on, 'D:\\GitHub-Personal\\mods-claude')

    const r = await $.command.run({ command: 'panel', args: 'recupera' })
    expect(r.text).toBe('No conozco «recupera». Usa /panel, /panel inicio, /panel consumo, /panel flujos, /panel agentes, /panel carpeta o /panel recuperar.')
    expect(abiertos).toEqual([])
    expect(corridas).toEqual([])
  })

  test('/panel Carpeta abre la carpeta igual que /panel carpeta', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    const root = 'D:\\GitHub-Personal\\mods-claude'
    const { corridas, avisos } = motorCarpeta(on, root)

    const r = await $.command.run({ command: 'panel', args: ' Carpeta ' })
    expect(r.text).toBe(`Carpeta abierta: ${root}`)
    expect(corridas).toEqual([{ argv: WINDOWS, cwd: root }])
    expect(avisos).toEqual([])
  })

  test('/panel sin argumento abre el panel', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    const abiertos: unknown[] = []
    on('ui.open', (_$, e) => {
      abiertos.push(e.id)

      return { value: { isPlaced: true } }
    })
    motorCarpeta(on, 'D:\\GitHub-Personal\\mods-claude')

    const r = await $.command.run({ command: 'panel', args: '' })
    expect(abiertos).toEqual(['qcc-panel'])
    expect(r.text).toBe('Panel de uso abierto.')
  })

  test('/panel dice que no se pudo abrir si el motor rechaza', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    on('ui.open', () => {
      throw new Error('sin panel')
    })
    motorCarpeta(on, 'D:\\GitHub-Personal\\mods-claude')

    const r = await $.command.run({ command: 'panel', args: '' })
    expect(r).toEqual({ text: 'No se pudo abrir el panel de uso. Vuelve a escribir /panel.' })
  })

  test('/panel RECUPERAR toma la rama de recuperar sin abrir el panel', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    const abiertos: unknown[] = []
    on('ui.open', (_$, e) => {
      abiertos.push(e.id)

      return { value: { isPlaced: true } }
    })
    mock.store(on)
    on('session.id', () => ({ value: 's1' }))
    on('env.get', () => ({ value: 'C:\\Users\\x\\.claude' }))
    on('fs.write', () => ({ value: undefined }))
    const { corridas } = motorCarpeta(on, 'D:\\GitHub-Personal\\mods-claude')

    const r = await $.command.run({ command: 'panel', args: 'RECUPERAR' })
    expect(r.text).toBe('No se pudo recuperar el consumo: node no terminó de leer los transcripts (tope de 2 min). Comprueba que «node» funcione en la terminal y repite /panel recuperar.')
    expect(abiertos).toEqual([])
    expect(corridas).toEqual([])
  })
})

const USO = { input_tokens: 1_000, output_tokens: 2_000, cache_read_input_tokens: 90_000, cache_creation_input_tokens: 7_000 }

/** El modelo bajo los plugins: responde sin chunks, con el uso dado y los campos extra de `extraUso`. */
function motorResponde(on: On, modelo: string, extraUso: Record<string, unknown> = {}) {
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

async function paso($: Engine, modelo: string, effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max', agentId?: string) {
  const s = $.turn.step({ turnId: 't', index: 0, model: modelo, messageCount: 1, ...(effort ? { effort } : {}), ...(agentId ? { agentId } : {}) })
  for await (const _ of s) {
    // sin chunks
  }
  await esperar()

  return s.result
}

describe('consumo', () => {
  test('resumir: por familia y esfuerzo, de mayor a menor, solo dentro de la ventana', async () => {
    const h = inicioDeHora(AHORA)
    let r: Registro = {}
    r = anotar(r, h, clave('claude-opus-5-5', 'medium'), USO)
    r = anotar(r, h, clave('claude-opus-5-5', 'medium'), USO)
    r = anotar(r, h, clave('claude-sonnet-5-5', 'low'), USO)
    r = anotar(r, h - 10 * 86_400_000, clave('claude-sonnet-5-5', 'high'), USO)
    const s = resumir([r, { [String(h)]: { [clave('claude-haiku-5-5', undefined)]: [1, 1, 0, 0] } }], h - 86_400_000)

    expect(s.filas).toEqual([
      { modelo: 'Opus 5.5', esfuerzo: 'medium', origen: 'principal', total: 200_000, salida: 4_000, cuentas: [2_000, 4_000, 180_000, 14_000] },
      { modelo: 'Sonnet 5.5', esfuerzo: 'low', origen: 'principal', total: 100_000, salida: 2_000, cuentas: [1_000, 2_000, 90_000, 7_000] },
      { modelo: 'Haiku 5.5', esfuerzo: '—', origen: 'principal', total: 2, salida: 1, cuentas: [1, 1, 0, 0] },
    ])
    expect(s.total).toBe(300_002)
    expect(s.cuentas).toEqual([3_001, 6_001, 270_000, 21_000])
  })

  test('familia: familia y versión; una fecha de 8 dígitos no es versión menor', async () => {
    expect(familia('claude-opus-5-5')).toBe('Opus 5.5')
    expect(familia('claude-fable-5-1')).toBe('Fable 5.1')
    expect(familia('claude-opus-4-20250514')).toBe('Opus 4')
    expect(familia('claude-opus-4-1-20250805')).toBe('Opus 4.1')
    expect(familia('claude-3-5-sonnet-20241022')).toBe('Sonnet 3.5')
    expect(familia('claude-3-haiku-20240307')).toBe('Haiku 3')
    expect(familia('claude-haiku')).toBe('Haiku')
    expect(familia('claude-opus-20250514')).toBe('Opus')
    expect(familia('gpt-raro')).toBe('gpt-raro')
  })

  test('clave: el hilo principal conserva modelo|esfuerzo; el subagente agrega |sub', async () => {
    expect(clave('claude-opus-5-5', 'high')).toBe('claude-opus-5-5|high')
    expect(clave('claude-opus-5-5', 'high', false)).toBe('claude-opus-5-5|high')
    expect(clave('claude-opus-5-5', 'high', true)).toBe('claude-opus-5-5|high|sub')
    expect(clave('claude-opus-5-5', undefined, true)).toBe('claude-opus-5-5||sub')
  })

  test('resumir: claves viejas de 2 partes son principal; |sub es subagente; esfuerzo vacío es «—»', async () => {
    const h = inicioDeHora(AHORA)
    const r: Registro = {
      [String(h)]: {
        'claude-opus-5-5|high': [10, 0, 0, 0],
        'claude-opus-5-5|high|sub': [5, 0, 0, 0],
        'claude-haiku-5-5|': [3, 0, 0, 0],
        'claude-haiku-5-5||sub': [1, 0, 0, 0],
        'claude-sonnet-4-20250514': [2, 0, 0, 0],
      },
    }
    const s = resumir([r], h - 1)

    expect(s.filas).toEqual([
      { modelo: 'Opus 5.5', esfuerzo: 'high', origen: 'principal', total: 10, salida: 0, cuentas: [10, 0, 0, 0] },
      { modelo: 'Opus 5.5', esfuerzo: 'high', origen: 'subagente', total: 5, salida: 0, cuentas: [5, 0, 0, 0] },
      { modelo: 'Haiku 5.5', esfuerzo: '—', origen: 'principal', total: 3, salida: 0, cuentas: [3, 0, 0, 0] },
      { modelo: 'Sonnet 4', esfuerzo: '—', origen: 'principal', total: 2, salida: 0, cuentas: [2, 0, 0, 0] },
      { modelo: 'Haiku 5.5', esfuerzo: '—', origen: 'subagente', total: 1, salida: 0, cuentas: [1, 0, 0, 0] },
    ])
  })

  test('unirOrigenes: suma principal y subagente por modelo·esfuerzo, reordena y deja origen principal', async () => {
    const h = inicioDeHora(AHORA)
    const r: Registro = {
      [String(h)]: {
        'claude-opus-5-5|high': [10, 2, 0, 0],
        'claude-opus-5-5|high|sub': [5, 1, 0, 0],
        'claude-sonnet-5-5|low': [12, 4, 0, 0],
        'claude-haiku-5-5|': [3, 0, 0, 0],
        'claude-haiku-5-5||sub': [1, 0, 0, 0],
      },
    }
    const s = resumir([r], h - 1, AHORA)
    const u = unirOrigenes(s)

    // Sin unir, Sonnet (16) va por delante del Opus principal (12); unido, Opus (18) va primero.
    expect(s.filas[0]?.modelo).toBe('Sonnet 5.5')
    expect(u.filas).toEqual([
      { modelo: 'Opus 5.5', esfuerzo: 'high', origen: 'principal', total: 18, salida: 3, sub: 6, cuentas: [15, 3, 0, 0] },
      { modelo: 'Sonnet 5.5', esfuerzo: 'low', origen: 'principal', total: 16, salida: 4, sub: 0, cuentas: [12, 4, 0, 0] },
      { modelo: 'Haiku 5.5', esfuerzo: '—', origen: 'principal', total: 4, salida: 0, sub: 1, cuentas: [4, 0, 0, 0] },
    ])
    expect(new Set(u.filas.map(f => `${f.modelo}|${f.esfuerzo}`)).size).toBe(u.filas.length)
    expect(u.filas.every(f => f.origen === 'principal')).toBe(true)
    expect(u.filas.reduce((a, f) => a + f.total, 0)).toBe(u.total)
    expect(u.filas.reduce((a, f) => a + f.salida, 0)).toBe(u.salida)
    expect({ ...u, filas: [] }).toEqual({ ...s, filas: [] })
  })

  test('unirOrigenes: el orden es por total tras unir y no toca el consumo de entrada', async () => {
    const s: Consumo = {
      desde: 0,
      filas: [
        { modelo: 'A', esfuerzo: 'high', origen: 'principal', total: 10, salida: 1, cuentas: [9, 1, 0, 0] },
        { modelo: 'B', esfuerzo: 'high', origen: 'principal', total: 8, salida: 1, cuentas: [7, 1, 0, 0] },
        { modelo: 'B', esfuerzo: 'high', origen: 'subagente', total: 5, salida: 2, cuentas: [3, 2, 0, 0] },
      ],
      total: 23,
      salida: 4,
      cuentas: [19, 4, 0, 0],
      registroDesde: 7,
      unidad: 'dia',
      tramos: [{ inicio: 1, total: 23 }],
    }
    const u = unirOrigenes(s)

    expect(u.filas.map(f => [f.modelo, f.total, f.salida])).toEqual([['B', 13, 3], ['A', 10, 1]])
    expect(u.filas.map(f => f.sub)).toEqual([5, 0])
    expect(s.filas.every(f => f.sub === undefined)).toBe(true)
    expect(s.filas).toHaveLength(3)
    expect(s.filas[1]?.total).toBe(8)
    expect(unirOrigenes({ ...s, filas: [], total: 0, salida: 0 }).filas).toEqual([])
  })

  test('la semana es la ventana del límite semanal; sin él, 7 días atrás', async () => {
    const reinicio = Date.parse('2026-10-11T12:00:00Z')
    expect(inicioSemana(MEDIDA.rateLimits, AHORA)).toBe(reinicio - 7 * 86_400_000)
    expect(inicioSemana([], AHORA)).toBe(AHORA - 7 * 86_400_000)
    expect(inicioSemana([{ kind: 'seven_day', resetsAt: '2026-10-01T00:00:00Z' }], AHORA)).toBe(AHORA - 7 * 86_400_000)
    expect(inicioSemana([{ kind: 'seven_day', resetsAt: 'x' }], AHORA)).toBe(AHORA - 7 * 86_400_000)
  })

  test('comoRegistro y comoArchivo: descartan lo que no tiene forma', async () => {
    const r = comoRegistro({ '1000': { 'a|low': [1, 2, 3, 4], 'b|': 'x' }, nohora: {} })
    expect(r).toEqual({ '1000': { 'a|low': [1, 2, 3, 4] } })
    expect(comoArchivo({ a: { '1000': { 'a|low': [1, 2, 3, 4] } }, b: { '1000': {} }, c: 'x' })).toEqual({
      a: { '1000': { 'a|low': [1, 2, 3, 4] } },
    })
  })

  test('archivar: las horas viejas pasan a días locales y las recientes quedan', () => {
    const h = new Date(2026, 9, 5, 12).getTime()
    const r: Registro = {
      [String(new Date(2026, 9, 4, 9).getTime())]: { 'a|low': [1, 0, 0, 0] },
      [String(h)]: { 'a|low': [2, 0, 0, 0] },
    }
    const { quedan, dias } = archivar(r, new Date(2026, 9, 5).getTime())
    expect(dias).toEqual({ [String(diaLocal(2026, 9, 4))]: { 'a|low': [1, 0, 0, 0] } })
    expect(quedan).toEqual({ [String(h)]: { 'a|low': [2, 0, 0, 0] } })
    expect(archivar(r, 0)).toEqual({ quedan: r, dias: {} })
    expect(archivar({ [String(h - 3_600_000)]: { 'a|low': [1, 0, 0, 0] } }, h).quedan).toBeNull()
  })

  test('cada respuesta suma en el panel, hilo principal y subagentes', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    mock.store(on)
    on('session.id', () => ({ value: 's1' }))
    motorResponde(on, 'claude-opus-5-5')
    await $.session.measure(MEDIDA)

    await paso($, 'claude-opus-5-5', 'medium')
    await paso($, 'claude-opus-5-5', 'medium', 'agente-1')
    await paso($, 'claude-opus-5-5', 'high')

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    // Inicio: solo «Esta sesión», que une principal y subagente en una sola fila (el subagente es el tramo `purple_FOR_SUBAGENTS_ONLY` de su barra).
    const arbol = await ui.findAll({})
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    const todos = arbol.map(n => (n.type === 'Text' ? (n.text ?? '') : ''))
    const ses = todos.indexOf('SESIÓN  ')
    expect(ses).toBeGreaterThan(-1)
    expect(textos.some(t => t.startsWith('SEMANA '))).toBe(false)
    // Las etiquetas de la sesión llevan relleno al largo común: se comparan sin él.
    const deSesion = todos.slice(ses).map(t => t.trimEnd())
    // El sufijo « ○ x0» de la fila unida de medium resta 5 columnas al presupuesto de etiquetas (32 − 14 − 5 = 13): se acorta con «…».
    expect(deSesion.filter(t => t === 'Opus 5.5 med…')).toHaveLength(1)
    expect(deSesion.filter(t => t === 'Opus 5.5 high')).toHaveLength(1)
    expect(deSesion.indexOf('Opus 5.5 med…')).toBeLessThan(deSesion.indexOf('Opus 5.5 high'))
    // medium (200k de 300k, 100k de subagente): principal, sub y vacío; high (100k) sin subagente: lleno y vacío.
    expect(arbol.slice(ses).filter(esBarraDeFila).map(tramoDeBarra)).toEqual([
      ['claude', '█'.repeat(9)],
      ['purple_FOR_SUBAGENTS_ONLY', '█'.repeat(8)],
      [FONDO_VACIO, ' '.repeat(8)],
      ['claude', '█'.repeat(8)],
      [FONDO_VACIO, ' '.repeat(17)],
    ])
    // El desglose solo está en la fila con subagente.
    expect(deSesion.filter(t => /^(directo|sub) /.test(t))).toEqual(['directo 100k · sub 100k'])
    expect(textos).toContain('   100k')
    expect(textos.indexOf('esf   ')).toBe(-1)

    // Pestaña Consumo: cabecera SEMANA sin «SESIÓN».
    await ui.press({ key: 'pestana-consumo' })
    await esperar()
    const textosConsumo = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    expect(textosConsumo).toContain('SEMANA 300k · sal 6k')
    expect(textosConsumo).not.toContain('SESIÓN  ')
    // Las etiquetas también llevan relleno al largo común: se comparan sin él.
    const deConsumoTrim = textosConsumo.map(t => t.trimEnd())
    expect(deConsumoTrim).toContain('Opus 5.5 medium')
    expect(deConsumoTrim).toContain('Opus 5.5 high')
    // Consumo ordena por total: medium (200k) antes que high (100k).
    expect(deConsumoTrim.indexOf('Opus 5.5 medium')).toBeLessThan(deConsumoTrim.indexOf('Opus 5.5 high'))
    await ui.unmount()
  })

  test('esfuerzo: modelo y nivel salen en la cabecera de la sesión (turno)', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    mock.store(on)
    on('session.id', () => ({ value: 's1' }))
    motorResponde(on, 'claude-opus-5-5')
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'high')

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const fila = await ui.find({ type: 'Box', key: 'sesion-cabecera' })
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')

    expect(fila?.text).toBe('SESIÓN  Opus 5.5 · high')
    expect(textos).not.toContain('esf   ')
    expect(textos).not.toContain('Esfuerzo')
    // El modelo no es una línea suelta: vive solo dentro de la cabecera, con su nivel.
    expect(textos).not.toContain('claude-opus-5-5')
    await ui.unmount()
  })

  test('esfuerzo: con origen «ajustes» la cabecera no agrega «según ajustes»', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    mock.store(on)
    on('session.id', () => ({ value: 's1' }))
    on('session.model', () => ({ value: 'claude-opus-5-5' }))
    on('settings.read', () => ({ value: { effortLevel: 'xhigh' } }))
    on('command.register', () => ({ value: undefined }))
    on('session.start', (_$, e) => ({ cwd: e.cwd }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    await $.session.start({ cwd: 'D:\\GitHub-Personal\\mods-claude' })

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const fila = await ui.find({ type: 'Box', key: 'sesion-cabecera' })

    expect(fila?.text).toBe('SESIÓN  Opus 5.5 · xhigh')
    await ui.unmount()
  })

  test('esfuerzo: sin dato la cabecera dice «SESIÓN  —»', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const fila = await ui.find({ type: 'Box', key: 'sesion-cabecera' })

    expect(fila?.text).toBe('SESIÓN  —')
    await ui.unmount()
  })

  test('turn.step con y sin agentId deja dos claves; la sesión separa filas y el consumo las une', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    // Un store propio (igual al de `mock.store`) para poder leer lo que quedó anotado.
    const guardados = new Map<string, unknown>()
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
    on('session.id', () => ({ value: 's1' }))
    motorResponde(on, 'claude-opus-5-5')
    await $.session.measure(MEDIDA)

    await paso($, 'claude-opus-5-5', 'high')
    await paso($, 'claude-opus-5-5', 'high', 'agente-1')

    const guardado = comoRegistro(guardados.get('uso:s1'))
    expect(Object.keys(guardado[String(inicioDeHora(AHORA))] ?? {}).sort()).toEqual([
      'claude-opus-5-5|high',
      'claude-opus-5-5|high|sub',
    ])

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const arbol = await ui.findAll({})
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    const ses = textos.indexOf('SESIÓN  ')
    // Esta sesión: una sola fila unida (200k) con su tramo de subagente en `purple_FOR_SUBAGENTS_ONLY` y su desglose.
    expect(textos.slice(ses).filter(t => t === 'Opus 5.5 high')).toHaveLength(1)
    expect(textos.slice(ses).filter(t => t.startsWith('directo '))).toEqual(['directo 100k · sub 100k'])
    const sesionArbol = arbol.slice(arbol.findIndex(n => n.type === 'Text' && n.text === 'SESIÓN  '))
    expect(sesionArbol.filter(esBarraDeFila).map(tramoDeBarra)).toEqual([
      ['claude', '█'.repeat(12)],
      ['purple_FOR_SUBAGENTS_ONLY', '█'.repeat(13)],
    ])
    // Consumo: una sola fila con la suma (2 × 100k de total) y sin «· sub».
    await ui.press({ key: 'pestana-consumo' })
    await esperar()
    const deConsumo = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    expect(deConsumo.filter(t => t.startsWith('Opus 5.5 high'))).toHaveLength(1)
    const i = deConsumo.findIndex(t => t.startsWith('Opus 5.5 high'))
    const fila = deConsumo.slice(i, deConsumo.indexOf('origen', i))
    expect(fila.some(t => t.includes('· sub'))).toBe(false)
    expect(fila[1]).toMatch(/^█+$/)
    expect(fila.find(t => t.trim().endsWith('200k'))).toBe('200k'.padStart(6))
    await ui.unmount()
  })

  test('si falla la lectura de uso:s1, avisa una vez y conserva lo guardado y la respuesta', async ($, on) => {
    const h = String(inicioDeHora(AHORA))
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    const inicial = { [h]: { [clave('claude-opus-5-5', 'high')]: [100_000, 0, 0, 0] } }
    const guardados = new Map<string, unknown>([['uso:s1', inicial]])
    const escritas: string[] = []
    const falla = { si: true }
    on('store.get', (_$, e) => {
      if (e.key === 'uso:s1' && falla.si) throw new Error('fallo simulado del store')

      return { value: guardados.get(e.key) }
    })
    on('store.set', (_$, e) => {
      escritas.push(e.key)
      guardados.set(e.key, e.value)

      return { value: undefined }
    })
    on('store.delete', (_$, e) => {
      guardados.delete(e.key)

      return { value: undefined }
    })
    on('store.keys', () => ({ value: [...guardados.keys()] }))
    const avisos: string[] = []
    on('ui.toast', (_$, e) => {
      avisos.push(e.text)

      return { value: undefined }
    })
    on('session.id', () => ({ value: 's1' }))
    motorResponde(on, 'claude-opus-5-5')
    await $.session.measure(MEDIDA)

    const s = $.turn.step({ turnId: 't', index: 0, model: 'claude-opus-5-5', messageCount: 1, effort: 'high' })
    const it = s[Symbol.asyncIterator]()
    let t = await it.next()
    while (!t.done) t = await it.next()
    await esperar()
    expect(guardados.get('uso:s1')).toEqual(inicial)
    expect(escritas).not.toContain('uso:s1')
    expect(t.value?.answer).toBe('ok')
    expect(avisos).toEqual(['No se pudo anotar el consumo de esta respuesta: Consumo mostrará de menos.'])
  })

  test('la barra de una fila con subagente lleva su tramo sub en otro color, en la semana y en la sesión unida', async ($, on) => {
    const h = String(inicioDeHora(AHORA))
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    mock.store(on, { 'uso:otra': { [h]: { [clave('claude-sonnet-5-5', 'low')]: [400_000, 0, 0, 0] } } })
    on('session.id', () => ({ value: 's1' }))
    motorResponde(on, 'claude-opus-5-5')
    await $.session.measure(MEDIDA)

    await paso($, 'claude-opus-5-5', 'high')
    await paso($, 'claude-opus-5-5', 'high', 'agente-1')

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    // Sesión: una sola fila unida (200k, 100 % de su sección) con la mitad en subagente: principal y sub, sin vacío.
    const arbolInicio = await ui.findAll({})
    const textosInicio = arbolInicio.map(n => (n.type === 'Text' ? (n.text ?? '') : ''))
    const ses = textosInicio.indexOf('SESIÓN  ')
    const filasSesion = textosInicio.flatMap((t, i) => (t === 'Opus 5.5 high' && i > ses ? [i] : []))
    expect(filasSesion).toHaveLength(1)
    expect(arbolInicio.slice(ses).filter(esBarraDeFila).map(tramoDeBarra)).toEqual([
      ['claude', '█'.repeat(12)],
      ['purple_FOR_SUBAGENTS_ONLY', '█'.repeat(13)],
    ])

    await ui.press({ key: 'pestana-consumo' })
    await esperar()
    const arbol = await ui.findAll({})
    const textos = arbol.map(n => (n.type === 'Text' ? (n.text ?? '') : ''))
    const sem = textos.findIndex(t => t.startsWith('SEMANA '))
    expect(sem).toBeGreaterThan(-1)

    // Consumo: la barra se mide contra la fila mayor (Sonnet, 400k): Opus 200k es 50 % con 100k de subagente (25 %).
    // Consumo ordena por total: Sonnet (400k) va antes que Opus (200k).
    const filaSonnet = textos.findIndex((t, i) => i > sem && t.trimEnd() === 'Sonnet 5.5 low')
    const fila = textos.findIndex((t, i) => i > sem && t.trimEnd() === 'Opus   5.5 high')
    expect(filaSonnet).toBeGreaterThan(sem)
    expect(fila).toBeGreaterThan(filaSonnet)
    // La barra compacta de la fila: tramos hasta el total.
    const tramosDe = (i: number) => {
      const out: typeof arbol = []
      for (let j = i + 1; j < textos.length; j++) {
        const n = arbol[j]
        if (n !== undefined && esBarraDeFila(n)) out.push(n)
        else if ((textos[j] ?? '').trim() !== '') break
      }
      return out
    }
    const tramos = tramosDe(fila)
    const sub = tramos.filter(n => n.props.color === 'purple_FOR_SUBAGENTS_ONLY')

    expect(sub.map(n => n.text)).toEqual(['██'])
    expect(tramos.map(tramoDeBarra)).toEqual([
      ['claude', '█'],
      ['purple_FOR_SUBAGENTS_ONLY', '██'],
      [FONDO_VACIO, '   '],
    ])
    // Principal + sub + vacío = el ancho de la barra (6).
    expect(tramos.reduce((suma, n) => suma + (n.text ?? '').length, 0)).toBe(6)

    // La fila sin subagente conserva su único Text de barra y llena las 6 celdas.
    expect(tramosDe(filaSonnet).map(tramoDeBarra)).toEqual([['claude', '██████']])
    await ui.unmount()
  })

  test('esta sesión cuenta solo su clave; la semana suma todas', async ($, on) => {
    const h = String(inicioDeHora(AHORA))
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    mock.store(on, { 'uso:otra': { [h]: { [clave('claude-sonnet-5-5', 'low')]: [400_000, 0, 0, 0] } } })
    on('session.id', () => ({ value: 's1' }))
    motorResponde(on, 'claude-opus-5-5')
    await $.session.measure(MEDIDA)

    await paso($, 'claude-opus-5-5', 'medium')

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    let textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    const ses = textos.indexOf('SESIÓN  ')

    expect(ses).toBeGreaterThan(-1)
    const deSesion = textos.slice(ses)
    // A 32 columnas el sufijo « ○ x0» deja 13 para la etiqueta: se acorta con «…».
    expect(deSesion).toContain('Opus 5.5 med…')
    expect(deSesion.map(t => t.trimEnd())).not.toContain('Sonnet 5.5 low')

    await ui.press({ key: 'pestana-consumo' })
    await esperar()
    textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    const sem = textos.findIndex(t => t.startsWith('SEMANA '))
    expect(sem).toBeGreaterThan(-1)
    // Consumo alinea sus dos filas: «Opus» se rellena al ancho de «Sonnet» y «low» al de «medium».
    const deConsumo = textos.slice(sem).map(t => t.trimEnd())
    expect(deConsumo).toContain('Opus   5.5 medium')
    expect(deConsumo).toContain('Sonnet 5.5 low')
    await ui.unmount()
  })

  test('sesión y consumo: cada fila lleva su barra y su total en una línea', async ($, on) => {
    const h = String(inicioDeHora(AHORA))
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    mock.store(on, { 'uso:otra': { [h]: { [clave('claude-sonnet-5-5', 'low')]: [400_000, 0, 0, 0] } } })
    on('session.id', () => ({ value: 's1' }))
    motorResponde(on, 'claude-opus-5-5')
    await $.session.measure(MEDIDA)

    await paso($, 'claude-opus-5-5', 'medium')

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    let textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    const ses = textos.indexOf('SESIÓN  ')

    // Sesión: una sola fila, es el 100 % de su sección.
    // A 32 columnas la etiqueta se acorta a 13 para dejar sitio al sufijo « ○ x0».
    const i = textos.indexOf('Opus 5.5 med…', ses)
    expect(i).toBeGreaterThan(ses)
    // Tras la etiqueta van el glifo de actividad y su « xN» (solo en la sesión): por eso son 7 textos y no 5.
    expect(textos.slice(i, i + 7)).toEqual(['Opus 5.5 med…', ' ○', ' x0', '   100k', '     2k', '█'.repeat(25), ' 100,0%'])

    await ui.press({ key: 'pestana-consumo' })
    await esperar()
    textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    const sem = textos.findIndex(t => t.startsWith('SEMANA '))
    expect(sem).toBeGreaterThan(-1)
    expect(textos[sem]).toBe('SEMANA 500k · sal 2k')

    // Consumo: barra contra la fila mayor (Sonnet 400k): Sonnet llena 4 celdas y Opus 100k (25 %) lleva 1.
    // Las etiquetas van rellenadas al largo común («low» al ancho de «medium», «Opus» al de «Sonnet»).
    const j = textos.indexOf('Sonnet 5.5 low   ', sem)
    expect(j).toBeGreaterThan(sem)
    expect(textos.slice(j, j + 4)).toEqual(['Sonnet 5.5 low   ', '████', '  400k', ' 80%'])
    const k = textos.indexOf('Opus   5.5 medium', sem)
    expect(k).toBeGreaterThan(j)
    expect(textos.slice(k, k + 5)).toEqual(['Opus   5.5 medium', '█', '   ', '  100k', ' 20%'])
    await ui.unmount()
  })

  test('Consumo alinea sus etiquetas en columnas, sin glifos de actividad en la lista', async ($, on) => {
    const h = String(inicioDeHora(AHORA))
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    mock.store(on, { 'uso:otra': { [h]: { [clave('claude-haiku-5-5', 'max')]: [300_000, 0, 0, 0] } } })
    on('session.id', () => ({ value: 's1' }))
    motorResponde(on, 'claude-sonnet-5-5')
    await $.session.measure(MEDIDA)

    await paso($, 'claude-sonnet-5-5', 'high')

    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    await ui.press({ key: 'pestana-consumo' })
    await esperar()
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    const sem = textos.findIndex(t => t.startsWith('SEMANA '))
    expect(sem).toBeGreaterThan(-1)

    // Solo la lista de modelos: la leyenda, que va antes, no cuenta como glifo de actividad de la tabla.
    const deConsumo = textos.slice(sem)
    const etiquetas = deConsumo.filter(t => /^(Sonnet|Haiku) +5\.5 /.test(t))
    expect(etiquetas.slice().sort().map(t => t.trimEnd())).toEqual(['Haiku  5.5 max', 'Sonnet 5.5 high'])
    expect(new Set(etiquetas.map(t => t.length)).size).toBe(1)
    const desde = deConsumo.findIndex(t => /^(Sonnet|Haiku) +5\.5 /.test(t))
    const lista = deConsumo.slice(desde, deConsumo.indexOf('origen', desde))
    expect(lista).not.toContain(' ■')
    expect(lista.some(t => t.includes('■'))).toBe(false)
    expect(lista.some(t => / [●◐○]$/.test(t))).toBe(false)
    await ui.unmount()
  })

  test('Consumo vive en su pestaña, siempre desplegado; Inicio no lo dibuja y la pestaña se guarda', async ($, on) => {
    const h = String(inicioDeHora(AHORA))
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    const guardados = new Map<string, unknown>([
      ['uso:otra', { [h]: { [clave('claude-sonnet-5-5', 'low')]: [400_000, 0, 0, 0] } }],
    ])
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
    on('session.id', () => ({ value: 's1' }))
    motorResponde(on, 'claude-opus-5-5')
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'medium')

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    let textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    // Inicio: «Esta sesión» sí, Consumo no.
    expect(textos).toContain('SESIÓN  ')
    expect(textos).toContain('Opus 5.5 med…')
    expect(textos.some(t => t.startsWith('SEMANA '))).toBe(false)
    expect(textos.map(t => t.trimEnd())).not.toContain('Sonnet 5.5 low')
    const boton = await ui.find({ type: 'Button', key: 'pestana-consumo' })
    expect(boton?.props.label).toBe('Consumo')
    expect(boton?.props.hotkey).toBe('c')

    await ui.press({ key: 'pestana-consumo' })
    await esperar()
    textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    const sem = textos.indexOf('SEMANA 500k · sal 2k')
    expect(sem).toBeGreaterThan(-1)
    expect(textos[sem + 1]).toMatch(/^(desde|anotado desde) /)
    // Las etiquetas llevan relleno: se comparan sin él.
    expect(textos.slice(sem).map(t => t.trimEnd())).toContain('Sonnet 5.5 low')
    expect(textos).toContain('origen')
    expect(textos).toContain('tokens')
    expect(textos).not.toContain('SESIÓN  ')
    expect(guardados.get('prefs:pestana')).toBe('consumo')
    // No hay botón de plegar.
    expect(await ui.find({ type: 'Button', key: 's-plegar' })).toBeUndefined()
    await ui.unmount()
  })

  // El kit de pruebas no implementa el `$.ui.scroll` de un plugin (no hay ventana real ni
  // hook que lo reciba): lo que sí se ve es la `key` a la que apunta y el `clock.after` que lo agenda.
  test('al elegir una pestaña se agenda el desplazamiento hasta la fila de pestañas', async ($, on) => {
    const h = String(inicioDeHora(AHORA))
    // Sin `mock.clock`: este test es el dueño de `clock.after` para ver cuánto se espera.
    on('clock.now', () => ({ value: AHORA }))
    motorMide(on)
    motorUsa(on)
    mock.store(on, { 'uso:otra': { [h]: { [clave('claude-sonnet-5-5', 'low')]: [400_000, 0, 0, 0] } } })
    on('session.id', () => ({ value: 's1' }))
    const esperas: number[] = []
    on('clock.after', (_$, e) => {
      esperas.push(e.ms)

      return { value: undefined }
    })
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    // La fila de pestañas lleva la key a la que apunta el desplazamiento.
    expect(await ui.find({ type: 'Box', key: 'pestanas' })).toBeDefined()
    expect(esperas).toEqual([])

    await ui.press({ key: 'pestana-consumo' })
    expect(esperas).toEqual([150])
    expect(await ui.find({ type: 'Box', key: 'pestanas' })).toBeDefined()

    await ui.press({ key: 'pestana-inicio' })
    expect(esperas).toEqual([150, 150])
    await ui.unmount()
  })

  test('si command.register falla en session.start, el consumo y la preferencia se cargan igual', async ($, on) => {
    const h = String(inicioDeHora(AHORA))
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    mock.store(on, {
      'prefs:pestana': 'semana',
      'uso:otra': { [h]: { [clave('claude-sonnet-5-5', 'low')]: [400_000, 0, 0, 0] } },
    })
    on('session.id', () => ({ value: 's1' }))
    on('session.model', () => ({ value: 'claude-opus-5-5' }))
    on('settings.read', () => ({ value: {} }))
    on('command.register', () => {
      throw new Error('registro rechazado')
    })
    on('session.start', (_$, e) => ({ cwd: e.cwd }))
    const abiertos: unknown[] = []
    on('ui.open', (_$, e) => {
      abiertos.push([e.id, e.backgroundColor])

      return { value: { isPlaced: true } }
    })
    await $.session.start({ cwd: 'D:\\GitHub-Personal\\mods-claude' })
    await esperar()

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    const sem = textos.indexOf('SEMANA 400k · sal 0')
    expect(sem).toBeGreaterThan(-1)
    expect(textos[sem + 1]).toMatch(/^(desde|anotado desde) /)
    expect(textos.slice(sem).map(t => t.trimEnd())).toContain('Sonnet 5.5 low')
    // Sin fondo propio: se ve el de la terminal.
    expect(abiertos).toEqual([['qcc-panel', 'transparent']])
    await ui.unmount()
  })

  test('al abrir sesión, la pestaña vuelve como se dejó; la preferencia no cuenta como uso', async ($, on) => {
    const h = String(inicioDeHora(AHORA))
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    mock.store(on, {
      'prefs:pestana': 'consumo',
      'uso:otra': { [h]: { [clave('claude-sonnet-5-5', 'low')]: [400_000, 0, 0, 0] } },
    })
    on('session.id', () => ({ value: 's1' }))
    on('session.model', () => ({ value: 'claude-opus-5-5' }))
    on('settings.read', () => ({ value: {} }))
    on('command.register', () => ({ value: undefined }))
    on('session.start', (_$, e) => ({ cwd: e.cwd }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    await $.session.start({ cwd: 'D:\\GitHub-Personal\\mods-claude' })
    await esperar()

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    const sem = textos.indexOf('SEMANA 400k · sal 0')
    expect(sem).toBeGreaterThan(-1)
    expect(textos[sem + 1]).toMatch(/^(desde|anotado desde) /)
    expect(textos.slice(sem).map(t => t.trimEnd())).toContain('Sonnet 5.5 low')
    expect(textos).not.toContain('ctx   ')
    await ui.unmount()
  })

  test('al abrir sesión, archivarStore archiva las horas viejas en archivo:AAAA-MM:<sesión> y no reescribe un uso reciente', async ($, on) => {
    const h = inicioDeHora(AHORA)
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    const guardados = new Map<string, unknown>([
      ['uso:reciente', { [h]: { [clave('claude-sonnet-5-5', 'low')]: [400_000, 0, 0, 0] } }],
      [
        'uso:mezcla',
        {
          [h - 16 * 86_400_000]: { [clave('claude-sonnet-5-5', 'low')]: [100_000, 0, 0, 0] },
          [h]: { [clave('claude-haiku-5-5', 'high')]: [200_000, 0, 0, 0] },
        },
      ],
    ])
    const escritas: string[] = []
    on('store.get', (_$, e) => ({ value: guardados.get(e.key) }))
    on('store.set', (_$, e) => {
      escritas.push(e.key)
      guardados.set(e.key, e.value)

      return { value: undefined }
    })
    on('store.delete', (_$, e) => {
      guardados.delete(e.key)

      return { value: undefined }
    })
    on('store.keys', () => ({ value: [...guardados.keys()] }))
    on('session.id', () => ({ value: 's1' }))
    on('session.model', () => ({ value: 'claude-opus-5-5' }))
    on('settings.read', () => ({ value: {} }))
    on('command.register', () => ({ value: undefined }))
    on('session.start', (_$, e) => ({ cwd: e.cwd }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    await $.session.start({ cwd: 'D:\\GitHub-Personal\\mods-claude' })
    await esperar()

    const vieja = h - 16 * 86_400_000
    const fecha = new Date(vieja)
    const dia = new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate()).getTime()
    const kArchivo = `archivo:${String(fecha.getFullYear()).padStart(4, '0')}-${String(fecha.getMonth() + 1).padStart(2, '0')}:mezcla`

    expect(escritas).not.toContain('uso:reciente')
    expect(escritas).toContain('uso:mezcla')
    expect(escritas).toContain(kArchivo)
    expect(guardados.get(kArchivo)).toEqual({
      mezcla: { [String(dia)]: { [clave('claude-sonnet-5-5', 'low')]: [100_000, 0, 0, 0] } },
    })
    expect(guardados.get('uso:mezcla')).toEqual({
      [h]: { [clave('claude-haiku-5-5', 'high')]: [200_000, 0, 0, 0] },
    })
  })

  test('la nota de «Esta sesión» suma la salida de todas las filas (modelos, esfuerzos y subagentes)', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    mock.store(on)
    on('session.id', () => ({ value: 's1' }))
    motorResponde(on, 'claude-opus-5-5')
    await $.session.measure(MEDIDA)

    await paso($, 'claude-opus-5-5', 'medium')
    await paso($, 'claude-opus-5-5', 'medium', 'agente-1')
    await paso($, 'claude-opus-5-5', 'high')
    await paso($, 'claude-opus-5-5', 'low', 'agente-2')

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    const ses = textos.indexOf('SESIÓN  ')

    // Cuatro respuestas de 100k con 2k de salida cada una: el total va en la nota de la sesión, no en la cabecera.
    expect(ses).toBeGreaterThan(-1)
    expect((await ui.find({ type: 'Box', key: 'nota-n' }))?.text).toBe('400k · sal 8k · total incluye caché')
    await ui.unmount()
  })

  /** Una semana de otra terminal: 530k en total, 130k de salida (más lo de este turno si lo hay). */
  function motorConsumo(on: On) {
    const h = String(inicioDeHora(AHORA))
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    mock.store(on, {
      'uso:otra': { [h]: { [clave('claude-sonnet-5-5', 'low')]: [400_000, 130_000, 0, 0] } },
    })
    on('session.id', () => ({ value: 's1' }))
  }

  const conColumnas = (columnas: number) => ({ ...PANE, props: { ...PANE.props, bodyColumns: columnas + MARCO } })

  test('Consumo ancha: la salida va en el encabezado y el pie no la repite', async ($, on) => {
    motorConsumo(on)
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...conColumnas(40), surface: 'terminal' })
    await ui.press({ key: 'pestana-consumo' })
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    const sem = textos.findIndex(t => t.startsWith('SEMANA '))

    expect(sem).toBeGreaterThan(-1)
    expect(textos[sem]).toBe('SEMANA 530k · sal 130k')
    expect(textos[sem + 1]).toMatch(/^(desde|anotado desde) /)
    expect(textos.some(t => t.startsWith('sal 130k'))).toBe(false)
    await ui.unmount()
  })

  test('Consumo justo: el encabezado lleva el total y la salida también a 32 columnas', async ($, on) => {
    motorConsumo(on)
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...conColumnas(32), surface: 'terminal' })
    await ui.press({ key: 'pestana-consumo' })
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    const sem = textos.findIndex(t => t.startsWith('SEMANA '))

    expect(sem).toBeGreaterThan(-1)
    expect(textos[sem]).toBe('SEMANA 530k · sal 130k')
    // La segunda línea llevar «desde …» o «anotado desde …» y la salida no se repite.
    expect(textos[sem + 1]).toMatch(/^(desde|anotado desde) /)
    expect(textos.some(t => t.startsWith('sal 130k'))).toBe(false)
    await ui.unmount()
  })

  test('Consumo no depende del ancho: con 33 y 34 columnas también lleva la salida en el encabezado', async ($, on) => {
    motorConsumo(on)
    await $.session.measure(MEDIDA)

    for (const columnas of [33, 34]) {
      const ui = await $.ui.mount({ ...conColumnas(columnas), surface: 'terminal' })
      await ui.press({ key: 'pestana-consumo' })
      const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
      expect(textos.find(t => t.startsWith('SEMANA '))).toBe('SEMANA 530k · sal 130k')
      await ui.unmount()
    }
  })

  test('ninguna fila de encabezado supera el ancho, en Inicio ni en Consumo', async ($, on) => {
    motorConsumo(on)
    motorResponde(on, 'claude-opus-5-5')
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'medium')

    for (const columnas of [28, 32, 33, 34, 40, 80]) {
      const ancho = Math.min(40, columnas)
      const ui = await $.ui.mount({ ...conColumnas(columnas), surface: 'terminal' })

      for (const [titulo, pestana] of [['SESIÓN  ', 'pestana-inicio'], ['SEMANA ', 'pestana-consumo']] as const) {
        await ui.press({ key: pestana })
        await esperar()
        if (titulo === 'SESIÓN  ') {
          // El total no comparte fila con la cabecera (modelo y esfuerzo): va en la nota, que se trunca al ancho.
          const sesion = (await ui.find({ type: 'Box', key: 'sesion-cabecera' }))?.text ?? ''
          expect(sesion).not.toContain(' · sal ')
          expect(sesion.length).toBeLessThanOrEqual(ancho)
          expect((await ui.find({ type: 'Box', key: 'nota-n' }))?.text).toBe('100k · sal 2k · total incluye caché')
          continue
        }
        const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
        const i = textos.findIndex(t => t.startsWith(titulo))
        expect(i).toBeGreaterThan(-1)
        const cabecera = textos[i] ?? ''
        const segunda = textos[i + 1] ?? ''

        expect(cabecera.length).toBeGreaterThan(0)
        expect(cabecera.length).toBeLessThanOrEqual(ancho)
        expect(cabecera).toContain(' · sal ')
        expect(segunda.length).toBeLessThanOrEqual(ancho)
        expect(await ui.find({ type: 'Box', key: 'consumo-cabecera' })).toBeDefined()
      }
      await ui.unmount()
    }
  })

  test('la cabecera SESIÓN recorta el modelo y el esfuerzo si no caben', async ($, on) => {
    motorConsumo(on)
    motorResponde(on, 'claude-sonnet-5-5')
    await $.session.measure(MEDIDA)
    await paso($, 'claude-sonnet-5-5')

    const ui = await $.ui.mount({ ...conColumnas(28), surface: 'terminal' })
    const fila = await ui.find({ type: 'Box', key: 'sesion-cabecera' })
    const textos = await ui.findAll({ type: 'Text' })

    expect(fila?.text).toBe('SESIÓN  Sonnet 5.5 · sin esfuerzo')
    expect(textos.find(t => t.text === 'Sonnet 5.5 · sin esfuerzo')?.props.wrap).toBe('truncate-end')
    await ui.unmount()
  })

  test('Inicio: con desglose la fila ctx es solo etiqueta y barra con tramos a todo el ancho, sin cifra ni cola; el desglose va debajo y solo los grupos se separan', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const fila = await ui.find({ type: 'Box', key: 'contexto-fila' })
    const textos = await ui.findAll({ type: 'Text' })

    // 32 columnas: etiqueta 5, espacio y barra de 26 (32 − 6). Los datos (%, tokens) van solo en la cabecera.
    expect(fila?.text).toMatch(/^ctx {3}[█─░]{26}$/)
    expect(fila?.text?.length).toBeLessThanOrEqual(32)
    expect(textos.some(t => t.text === ' 48%')).toBe(false)
    expect(textos.some(t => t.text === ' 96,2k/200k')).toBe(false)
    // Espacioso: desglose, lo más pesado y «Precisar» van cada uno tras una línea en blanco; la sesión va tras una regla.
    const cajas = await ui.findAll({ type: 'Box' })
    expect(cajas.filter(b => b.props.marginTop === 1).map(b => b.key)).toEqual([
      'desglose',
      'pesados',
      'precisar-fila',
    ])
    // Las partes siguen ahí, con «Precisar».
    expect(textos.some(t => t.text === 'Lo más pesado')).toBe(true)
    expect(await ui.find({ type: 'Button', key: 'precisar' })).toBeDefined()
    await ui.unmount()
  })

  test('Inicio con desglose: la cabecera con % de compactación coloreado va pegada a la barra y la leyenda no muestra % en libre ni reserva', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const cabecera = await ui.find({ type: 'Box', key: 'resumen-ctx' })
    const textos = await ui.findAll({ type: 'Text' })
    const pctCabecera = textos.find(t => t.text === '54%')
    const usados = textos.find(t => t.text === '90,1k')
    const ventana = textos.find(t => t.text === ' / 200k')
    const compacta = textos.find(t => /^╰ compacta a (los )?167k$/.test(t.text ?? ''))
    const dePunto = textos.find(t => t.text === ' de 167k')
    const cuota = textos.filter(t => t.text === '◀57%')
    const faltan = textos.find(t => t.text === 'faltan 76,9k')
    const cajas = await ui.findAll({ type: 'Box' })
    const bloque = cajas.find(b => b.key === 'desglose')
    const libre = cajas.find(b => b.key === 'p-Libre')
    const reserva = cajas.find(b => b.key === 'p-Reserva compactación')
    const sistema = cajas.find(b => b.key === 'p-Prompt del sistema')

    // Dos filas bajo la barra: el % en negrita a la izquierda y «usados / ventana» a la derecha; debajo, el punto de
    // compactación a la izquierda y lo que falta para llegar a él a la derecha, atenuados.
    expect(cabecera?.props.justifyContent).toBe('space-between')
    expect(pctCabecera?.props.color).toBe('success')
    expect(pctCabecera?.props.bold).toBe(true)
    expect(dePunto?.props.dimColor).toBe(true)
    expect(usados?.props.dimColor).toBeFalsy()
    expect(ventana?.props.dimColor).toBe(true)
    expect(compacta?.props.dimColor).toBe(true)
    expect(faltan?.props.dimColor).toBe(true)
    // Pegadas a la barra (sin línea en blanco) y fuera del bloque desglose, que arranca con la leyenda.
    const orden = cajas.map(b => b.key)
    expect(cabecera?.props.marginTop ?? 0).toBe(0)
    expect(orden.indexOf('contexto-fila')).toBeLessThan(orden.indexOf('resumen-ctx'))
    expect(orden.indexOf('resumen-ctx')).toBeLessThan(orden.indexOf('compactacion-ctx'))
    expect(orden.indexOf('compactacion-ctx')).toBeLessThan(orden.indexOf('desglose'))
    expect(bloque?.text).not.toContain('54%')
    // La leyenda va de mayor a menor entre lo usado, con libre y reserva al final; solo la mayor lleva su cuota.
    expect(orden.filter(k => String(k).startsWith('p-'))).toEqual([
      'p-Mensajes',
      'p-Memoria',
      'p-Herramientas',
      'p-Prompt del sistema',
      'p-Libre',
      'p-Reserva compactación',
    ])
    expect(bloque?.text?.startsWith('■ Mensajes')).toBe(true)
    expect(cuota).toHaveLength(1)
    const mensajes = cajas.find(b => b.key === 'p-Mensajes')?.text ?? ''
    expect(mensajes.startsWith('■ Mensajes◀57%')).toBe(true)
    expect(mensajes).toMatch(/51,4k\s+25,7%$/)
    expect(libre?.text).not.toContain('%')
    expect(reserva?.text).not.toContain('%')
    expect(sistema?.text).toContain('%')
    await ui.unmount()
  })

  test('Contexto angosto: la compactación va en columna con los dos textos completos', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    await $.session.measure(MEDIDA)

    const angosto = { ...PANE, props: { ...PANE.props, bodyColumns: 28 + MARCO } }
    const ui = await $.ui.mount({ ...angosto, surface: 'terminal' })
    const caja = await ui.find({ type: 'Box', key: 'compactacion-ctx' })
    const textos = await ui.findAll({ type: 'Text' })

    expect(caja?.props.flexDirection).toBe('column')
    expect(textos.some(t => t.text === '╰ compacta a 167k')).toBe(true)
    expect(textos.some(t => t.text === 'faltan 76,9k')).toBe(true)
    await ui.unmount()
  })

  for (const { mensajes, usados, caso, compacta: textoCompacta } of [
    { mensajes: 128_200, usados: 166_900, caso: 'antes del punto', compacta: '╰ compacta a los 167k' },
    { mensajes: 128_300, usados: 167_000, caso: 'justo el punto', compacta: '╰ compacta a 167k' },
    { mensajes: 130_300, usados: 169_000, caso: 'pasado el punto', compacta: '╰ compacta a 167k' },
  ]) {
    test(`Contexto con ${usados} usados (${caso}): ${mensajes < 128_300 ? 'faltan los tokens' : 'avisa a punto de compactar en rojo'}`, async ($, on) => {
      mock.clock(on, { now: AHORA })
      motorMide(on)
      on('session.usage', () => ({
        value: {
          startedAt: 0,
          context: {
            ...MEDIDA.context,
            breakdown: {
              ...DESGLOSE,
              categories: DESGLOSE.categories.map(c => (c.name === 'Messages' ? { ...c, tokens: mensajes } : c)),
            },
          },
          rateLimits: MEDIDA.rateLimits,
        },
      }))
      await $.session.measure(MEDIDA)

      const ui = await $.ui.mount({ ...PANE_40, surface: 'terminal' })
      const caja = await ui.find({ type: 'Box', key: 'compactacion-ctx' })
      const textos = await ui.findAll({ type: 'Text' })
      const compacta = textos.find(t => /^╰ compacta a (los )?167k$/.test(t.text ?? ''))
      const aviso = textos.find(t => t.text === 'a punto de compactar')
      const faltan = textos.find(t => t.text?.startsWith('faltan '))

      expect(caja?.props.flexDirection).toBe('row')
      expect(compacta?.text).toBe(textoCompacta)
      expect(compacta?.props.dimColor).toBe(true)
      if (mensajes < 128_300) {
        expect(faltan?.props.dimColor).toBe(true)
        expect(faltan?.props.color).toBeUndefined()
        expect(aviso).toBeUndefined()
        await ui.unmount()
      } else {
        expect(aviso?.props.color).toBe('error')
        expect(aviso?.props.dimColor).toBeFalsy()
        expect(faltan).toBeUndefined()
        expect(textos.some(t => t.text === 'faltan 0')).toBe(false)
        await ui.unmount()

        const angosta = await $.ui.mount({ ...PANE, surface: 'terminal' })
        const cajaAngosta = await angosta.find({ type: 'Box', key: 'compactacion-ctx' })
        const textosAngostos = await angosta.findAll({ type: 'Text' })

        expect(cajaAngosta?.props.flexDirection).toBe('column')
        expect(textosAngostos.some(t => t.text === '╰ compacta a 167k')).toBe(true)
        expect(textosAngostos.some(t => t.text === 'a punto de compactar')).toBe(true)
        await angosta.unmount()
      }
    })
  }

  test('Contexto sin reserva: el % es sobre la ventana y no muestra el punto de compactación', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    on('session.usage', () => ({
      value: {
        startedAt: 0,
        context: {
          ...MEDIDA.context,
          breakdown: {
            ...DESGLOSE,
            categories: DESGLOSE.categories.filter(c => c.name !== 'Autocompact buffer'),
          },
        },
        rateLimits: MEDIDA.rateLimits,
      },
    }))
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const textos = await ui.findAll({ type: 'Text' })
    const porcentaje = textos.find(t => t.text === '45%')

    expect(porcentaje?.props.bold).toBe(true)
    expect(porcentaje?.props.color).toBe('success')
    expect(textos.some(t => t.text?.startsWith(' de '))).toBe(false)
    expect(await ui.find({ type: 'Box', key: 'compactacion-ctx' })).toBeUndefined()
    await ui.unmount()
  })

  test('Inicio sin medición ni desglose: la fila ctx dibuja la barra vacía con su fondo, cifra «—» y la cola', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const fila = await ui.find({ type: 'Box', key: 'contexto-fila' })
    const linea = lineaContexto(null, 32)
    const textos = await ui.findAll({ type: 'Text' })
    const cifra = textos.find(t => t.text === linea.cifra)
    const cola = textos.find(t => t.text === linea.cola)

    expect(fila?.text).toBe(`${linea.etiqueta} ${barra(0, linea.barra.length)}${linea.cifra}${linea.cola}`)
    expect(linea.cifra).toBe('   —')
    expect(textos.filter(esBarraDeFila).map(tramoDeBarra)).toEqual([[FONDO_VACIO, ' '.repeat(linea.barra.length)]])
    expect(cifra?.props.dimColor).toBe(true)
    expect(cifra?.props.color).toBeUndefined()
    expect(cola?.props.dimColor).toBe(true)
    await ui.unmount()
  })

  for (const { percent, tramos } of [
    { percent: 0, tramos: [[FONDO_VACIO, ' '.repeat(12)]] },
    { percent: 50, tramos: [['success', '█'.repeat(6)], [FONDO_VACIO, ' '.repeat(6)]] },
    { percent: 100, tramos: [['error', '█'.repeat(12)]] },
  ]) {
    test(`Inicio medido al ${percent} % sin desglose: la barra lleva lo lleno en su tono y lo vacío con su fondo, sin tramos de largo 0`, async ($, on) => {
      const context = { tokens: percent * 2_000, window: 200_000, percent }
      mock.clock(on, { now: AHORA })
      motorMide(on)
      on('session.usage', () => ({ value: { startedAt: 0, context, rateLimits: [] } }))
      await $.session.measure({ context, rateLimits: [], changed: ['context'] })

      const ui = await $.ui.mount({ ...PANE_40, surface: 'terminal' })
      const textos = await ui.findAll({ type: 'Text' })

      expect(textos.filter(esBarraDeFila).map(tramoDeBarra)).toEqual(tramos)
      await ui.unmount()
    })
  }

  test('SESIÓN vacía lleva solo su cabecera, sin aviso y sin margen propio; Consumo vacío dice sin consumo en este periodo', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    mock.store(on)
    on('session.id', () => ({ value: 's1' }))
    await $.session.measure(MEDIDA)

    const ui40 = await $.ui.mount({ ...PANE_40, surface: 'terminal' })
    const sesion40 = await ui40.find({ type: 'Box', key: 'tabla-n' })

    expect(sesion40?.text).toBe('SESIÓN  —')
    await ui40.unmount()

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const sesion = await ui.find({ type: 'Box', key: 'tabla-n' })

    expect(sesion?.props.marginTop).toBe(0)
    expect((await ui.findAll({ type: 'Text' })).map(t => t.text)).not.toContain('sin respuestas anotadas todavía')

    await ui.press({ key: 'pestana-consumo' })
    const vacio = await ui.find({ type: 'Box', key: 'consumo-vacio' })
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')

    expect(vacio?.props.marginTop).toBe(1)
    expect(await ui.find({ type: 'Box', key: 'tabla-s' })).toBeUndefined()
    expect(textos).toContain('SEMANA 0 · sal 0')
    expect(textos).toContain('sin consumo en este periodo')
    await ui.unmount()
  })

  test('sin uso anotado Consumo dice sin consumo en este periodo', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    mock.store(on)
    on('session.id', () => ({ value: 's1' }))
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'pestana-consumo' })
    expect(await ui.find({ type: 'Text', text: /sin consumo en este periodo/ })).toBeDefined()
    await ui.unmount()
  })
})

/** Un registro con una sola clave en cada hora dada. */
function registroEn(horas: readonly number[], cuentas: Cuentas = [1, 2, 3, 4]): Registro {
  return Object.fromEntries(horas.map(h => [String(h), { 'claude-opus-5-5|high': cuentas }]))
}

/** Comienzo del día local `d` (día del mes, puede salirse del mes: se normaliza por calendario). */
function diaLocal(anio: number, mes: number, d: number): number {
  return new Date(anio, mes, d).getTime()
}

describe('tramos', () => {
  test('etiquetaDia: nombre corto en español y número del día local', async () => {
    expect(etiquetaDia(new Date(2026, 9, 10, 12).getTime())).toBe('sáb 10')
    expect(etiquetaDia(new Date(2026, 9, 7, 0).getTime())).toBe('mié 7')
    expect(etiquetaDia(new Date(2026, 9, 11, 23, 59).getTime())).toBe('dom 11')
    expect(etiquetaDia(new Date(2026, 9, 12, 8).getTime())).toBe('lun 12')
    expect(etiquetaDia(new Date(2026, 9, 13, 8).getTime())).toBe('mar 13')
    expect(etiquetaDia(new Date(2026, 9, 8, 8).getTime())).toBe('jue 8')
    expect(etiquetaDia(new Date(2026, 9, 9, 8).getTime())).toBe('vie 9')
  })

  test('agrupa por día local y suma entrada, salida y las dos cachés', async () => {
    const r = registroEn([
      new Date(2026, 9, 5, 9).getTime(),
      new Date(2026, 9, 5, 18).getTime(),
      new Date(2026, 9, 6, 12).getTime(),
    ])
    const s = resumir([r], 0)

    expect(s.tramos).toEqual([
      { inicio: diaLocal(2026, 9, 5), total: 20 },
      { inicio: diaLocal(2026, 9, 6), total: 10 },
    ])
    expect(s.total).toBe(30)
  })

  test('suma las sesiones del mismo día y rellena con 0 los días sin uso', async () => {
    const a = registroEn([new Date(2026, 9, 5, 12).getTime()], [10, 0, 0, 0])
    const b = registroEn([new Date(2026, 9, 5, 15).getTime(), new Date(2026, 9, 8, 12).getTime()], [5, 0, 0, 0])
    const s = resumir([a, b], 0)

    expect(s.tramos).toEqual([
      { inicio: diaLocal(2026, 9, 5), total: 15 },
      { inicio: diaLocal(2026, 9, 6), total: 0 },
      { inicio: diaLocal(2026, 9, 7), total: 0 },
      { inicio: diaLocal(2026, 9, 8), total: 5 },
    ])
  })

  test('con una ventana explícita de 7 días, quedan los 7 tramos pedidos', async () => {
    const horas = Array.from({ length: 10 }, (_, i) => new Date(2026, 9, 1 + i, 12).getTime())
    const hasta = new Date(2026, 9, 10, 12).getTime()
    const s = resumir([registroEn(horas)], 0, hasta, { unidad: 'dia', desde: diaLocal(2026, 9, 4), hasta })

    expect(s.tramos.map(d => d.inicio)).toEqual(Array.from({ length: 7 }, (_, i) => diaLocal(2026, 9, 4 + i)))
    expect(s.unidad).toBe('dia')
  })

  test('con `ahora` la lista llega hasta hoy; sin él, hasta el último día con uso', async () => {
    const r = registroEn([new Date(2026, 9, 6, 12).getTime()], [10, 0, 0, 0])
    const ahora = new Date(2026, 9, 9, 15).getTime()

    const con = resumir([r], 0, ahora)
    expect(con.tramos).toEqual([
      { inicio: diaLocal(2026, 9, 6), total: 10 },
      { inicio: diaLocal(2026, 9, 7), total: 0 },
      { inicio: diaLocal(2026, 9, 8), total: 0 },
      { inicio: diaLocal(2026, 9, 9), total: 0 },
    ])

    expect(resumir([r], 0).tramos).toEqual([{ inicio: diaLocal(2026, 9, 6), total: 10 }])
    // `ahora` en el mismo día del último uso no agrega nada.
    expect(resumir([r], 0, new Date(2026, 9, 6, 23).getTime()).tramos).toHaveLength(1)
  })

  test('con `ahora` y una ventana de 7 días, el uso viejo queda fuera de los tramos', async () => {
    const r = registroEn([new Date(2026, 9, 1, 12).getTime()])
    const ahora = new Date(2026, 9, 10, 12).getTime()
    const s = resumir([r], 0, ahora, { unidad: 'dia', desde: diaLocal(2026, 9, 4), hasta: ahora })

    expect(s.tramos.map(d => d.inicio)).toEqual(Array.from({ length: 7 }, (_, i) => diaLocal(2026, 9, 4 + i)))
    expect(s.tramos.every(d => d.total === 0)).toBe(true)
  })

  test('sin uso, o con todo antes de la ventana, `dias` queda vacío', async () => {
    expect(resumir([], 0).tramos).toEqual([])
    expect(resumir([{}], 0, AHORA).tramos).toEqual([])

    const viejo = registroEn([new Date(2026, 9, 1, 12).getTime()])
    expect(resumir([viejo], new Date(2026, 9, 5).getTime(), AHORA).tramos).toEqual([])
  })

  test('la ventana de la semana sigue igual: una hora que termina antes de `desde` no cuenta', async () => {
    const h = new Date(2026, 9, 5, 12).getTime()
    const r = registroEn([h, h + 3 * 3_600_000], [10, 0, 0, 0])

    expect(resumir([r], h + 3_600_000).tramos).toEqual([{ inicio: diaLocal(2026, 9, 5), total: 10 }])
    expect(resumir([r], h + 3 * 3_600_000 + 3_600_000).tramos).toEqual([])
  })

  test('avanza por calendario: 7 días seguidos son 7 inicios distintos, con cualquier huso, cambio de hora o fin de mes', async () => {
    // Cada arranque posible de 2026 (cruza fines de mes y los cambios de hora de cualquier huso).
    for (let n = 0; n < 365; n++) {
      const horas = Array.from({ length: 7 }, (_, i) => new Date(2026, 0, 1 + n + i, 12).getTime())
      const esperados = Array.from({ length: 7 }, (_, i) => diaLocal(2026, 0, 1 + n + i))
      const s = resumir([registroEn(horas)], 0)

      expect(s.tramos.map(d => d.inicio)).toEqual(esperados)
      expect(new Set(s.tramos.map(d => d.inicio)).size).toBe(7)
      expect(s.tramos.every(d => d.total === 10)).toBe(true)

      // Un solo día con uso al principio y `ahora` 6 días después: rellena los 5 del medio con 0.
      const hueco = resumir([registroEn([horas[0] ?? 0])], 0, horas[6])
      expect(hueco.tramos.map(d => d.inicio)).toEqual(esperados)
      expect(hueco.tramos.map(d => d.total)).toEqual([10, 0, 0, 0, 0, 0, 0])
    }

    // Fin de mes explícito: del 27 de septiembre al 3 de octubre.
    const s = resumir([registroEn([0, 1, 2, 3, 4, 5, 6].map(i => new Date(2026, 8, 27 + i, 12).getTime()))], 0)
    expect(s.tramos.map(d => etiquetaDia(d.inicio).split(' ')[1])).toEqual(['27', '28', '29', '30', '1', '2', '3'])
  })

  test('el panel despliega la evolución del consumo: columnas, eje y máximo del periodo', async ($, on) => {
    const dia5 = new Date(2026, 9, 5, 12).getTime()
    const dia8 = new Date(2026, 9, 8, 12).getTime()
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    mock.store(on, {
      'uso:otra': {
        [String(dia5)]: { [clave('claude-sonnet-5-5', 'low')]: [400_000, 0, 0, 0] },
        [String(dia8)]: { [clave('claude-sonnet-5-5', 'low')]: [100_000, 0, 0, 0] },
      },
    })
    on('session.id', () => ({ value: 's1' }))
    motorResponde(on, 'claude-opus-5-5')
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'medium')

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

    // Inicio: ni la evolución ni su cabecera.
    let textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    expect(await ui.find({ type: 'Box', key: 'consumo-evolucion' })).toBeUndefined()
    expect(textos.some(t => t.startsWith('SEMANA '))).toBe(false)

    await ui.press({ key: 'pestana-consumo' })
    await esperar()
    textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')

    // Solo en Consumo: cabecera con el total (500k de otras terminales + 100k de este turno) y evolución de 4 filas.
    expect(textos).toContain('SEMANA 600k · sal 2k')
    expect(await ui.find({ type: 'Box', key: 'consumo-evolucion' })).toBeDefined()
    const todos = await ui.findAll({})
    const ini = todos.findIndex(n => n.type === 'Box' && n.key === 'consumo-evolucion')
    const fin = todos.findIndex((n, i) => i > ini && n.type === 'Box')
    const evo = todos.slice(ini + 1, fin)
    expect(evo.every(n => n.type === 'Text')).toBe(true)
    const filas = evo.filter(n => n.props.wrap === 'truncate-end')
    expect(filas).toHaveLength(4)
    expect(filas[0]?.text?.endsWith(' máx 400k')).toBe(true)
    expect(filas.some(f => /[▁▂▃▄▅▆▇█]/.test(f.text ?? ''))).toBe(true)
    // Ancho de la evolución: 32 − 12 reservado al máximo; 7 días con grosor 2 dejan marcas en 0, 3 y 6.
    const ahoraLocal = new Date(AHORA)
    const eje = Array.from({ length: 20 }, () => ' ')
    for (const [pos, i] of [[3, 0], [9, 3], [15, 6]] as const) {
      const dia = new Date(ahoraLocal.getFullYear(), ahoraLocal.getMonth(), ahoraLocal.getDate() - 6 + i).getTime()
      const texto = etiquetaDia(dia).split(' ')[0] ?? ''
      for (let k = 0; k < texto.length; k++) eje[pos + k] = texto[k] ?? ' '
    }
    expect(textos).toContain(eje.join(''))

    // Volver a Inicio lo quita.
    await ui.press({ key: 'pestana-inicio' })
    textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    expect(await ui.find({ type: 'Box', key: 'consumo-evolucion' })).toBeUndefined()
    await ui.unmount()
  })

  test('el panel sin uso no dibuja la evolución', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    mock.store(on)
    on('session.id', () => ({ value: 's1' }))
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'pestana-consumo' })
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')

    expect(textos).toContain('SEMANA 0 · sal 0')
    expect(await ui.find({ type: 'Box', key: 'consumo-evolucion' })).toBeUndefined()
    await ui.unmount()
  })
})

describe('actividad (puro)', () => {
  const T0 = 5_000_000
  const A = idFila('claude-opus-5-5', 'high', false)
  const B = idFila('claude-opus-5-5', 'high', true)

  test('inicio → activo', async () => {
    const a = iniciarPeticion({}, A, T0)

    expect(a[A]).toEqual({ enVuelo: 1, pendiente: false, desde: T0 })
    expect(estadoActividad(a, A, T0)).toBe('activo')
    expect(estadoActividad(a, B, T0)).toBe('inactivo')
  })

  test('fin con herramienta pendiente y otra fila en vuelo → espera', async () => {
    let a: Actividad = iniciarPeticion({}, A, T0)
    a = iniciarPeticion(a, B, T0)
    a = terminarPeticion(a, A, T0 + 1_000, true)

    expect(a[A]).toEqual({ enVuelo: 0, pendiente: true, desde: T0 + 1_000 })
    expect(estadoActividad(a, A, T0 + 2_000)).toBe('espera')
    expect(estadoActividad(a, B, T0 + 2_000)).toBe('activo')
  })

  test('estadoDeFila: activo gana a espera, espera gana a inactivo, sin ids inactivo y la espera caduca', async () => {
    // A en vuelo, B esperando una herramienta: activo gana.
    let a: Actividad = iniciarPeticion({}, A, T0)
    a = terminarPeticion(iniciarPeticion(a, B, T0), B, T0 + 1_000, true)
    expect(estadoDeFila(a, [A, B], T0 + 2_000)).toBe('activo')
    expect(estadoDeFila(a, [B, A], T0 + 2_000)).toBe('activo')

    // Sin nada en vuelo, una espera y un inactivo: espera.
    const pendiente = terminarPeticion(a, A, T0 + 1_000, false)
    expect(estadoDeFila(pendiente, [A, B], T0 + 2_000)).toBe('espera')

    // Lista vacía o ids desconocidos: inactivo.
    expect(estadoDeFila(a, [], T0)).toBe('inactivo')
    expect(estadoDeFila(a, ['desconocida'], T0)).toBe('inactivo')

    // Un solo id: el mismo estado que estadoActividad.
    expect(estadoDeFila(a, [A], T0)).toBe(estadoActividad(a, A, T0))

    // La espera caduca a los ESPERA_MAX_MS.
    expect(estadoDeFila(pendiente, [B], T0 + 1_000 + ESPERA_MAX_MS)).toBe('espera')
    expect(estadoDeFila(pendiente, [B], T0 + 1_000 + ESPERA_MAX_MS + 1)).toBe('inactivo')
  })

  test('la misma fila pendiente sin ninguna otra activa → espera', async () => {
    let a: Actividad = iniciarPeticion({}, A, T0)
    a = terminarPeticion(a, A, T0 + 1_000, true)

    expect(estadoActividad(a, A, T0 + 2_000)).toBe('espera')
    // Otra fila conocida pero sin nada en vuelo no cambia nada.
    a = terminarPeticion(iniciarPeticion(a, B, T0 + 3_000), B, T0 + 4_000, false)
    expect(estadoActividad(a, A, T0 + 5_000)).toBe('espera')
    expect(estadoActividad(a, B, T0 + 5_000)).toBe('inactivo')
  })

  test('fin sin herramienta → inactivo, aunque otra fila esté activa', async () => {
    let a: Actividad = iniciarPeticion({}, A, T0)
    a = iniciarPeticion(a, B, T0)
    a = terminarPeticion(a, A, T0 + 1_000, false)

    expect(a[A]?.pendiente).toBe(false)
    expect(estadoActividad(a, A, T0 + 2_000)).toBe('inactivo')
  })

  test('los contadores nunca son negativos: terminar más veces de las que se inició', async () => {
    let a: Actividad = terminarPeticion({}, A, T0, false)
    expect(a[A]?.enVuelo).toBe(0)

    a = iniciarPeticion(a, A, T0)
    a = terminarPeticion(a, A, T0 + 1, false)
    a = terminarPeticion(a, A, T0 + 2, false)
    a = terminarPeticion(a, A, T0 + 3, true)

    expect(a[A]?.enVuelo).toBe(0)
    // La última terminación pidió herramienta: sin otra fila activa ahora también es espera.
    expect(estadoActividad(a, A, T0 + 4)).toBe('espera')
  })

  test('dos peticiones simultáneas de la misma fila: con una que termina sigue activa', async () => {
    let a: Actividad = iniciarPeticion(iniciarPeticion({}, A, T0), A, T0 + 1)
    expect(a[A]?.enVuelo).toBe(2)

    a = terminarPeticion(a, A, T0 + 2, false)
    expect(a[A]?.enVuelo).toBe(1)
    expect(estadoActividad(a, A, T0 + 3)).toBe('activo')

    a = terminarPeticion(a, A, T0 + 4, false)
    expect(estadoActividad(a, A, T0 + 5)).toBe('inactivo')
  })

  test('iniciar una petición borra la espera de su fila', async () => {
    let a: Actividad = iniciarPeticion({}, B, T0)
    a = terminarPeticion(iniciarPeticion(a, A, T0), A, T0 + 1, true)
    expect(a[A]?.pendiente).toBe(true)

    a = iniciarPeticion(a, A, T0 + 2)
    expect(a[A]).toEqual({ enVuelo: 1, pendiente: false, desde: T0 + 2 })
  })

  test('la espera caduca pasados ESPERA_MAX_MS', async () => {
    expect(ESPERA_MAX_MS).toBe(30 * 60_000)
    let a: Actividad = iniciarPeticion({}, B, T0)
    a = terminarPeticion(iniciarPeticion(a, A, T0), A, T0, true)

    expect(estadoActividad(a, A, T0 + ESPERA_MAX_MS)).toBe('espera')
    expect(estadoActividad(a, A, T0 + ESPERA_MAX_MS + 1)).toBe('inactivo')
  })

  test('limpiarPendientes: quita toda espera y no toca lo que sigue en vuelo; no muta', async () => {
    let a: Actividad = iniciarPeticion({}, B, T0)
    a = terminarPeticion(iniciarPeticion(a, A, T0), A, T0 + 1, true)
    const copia = JSON.parse(JSON.stringify(a)) as Actividad
    const limpia = limpiarPendientes(a)

    expect(limpia[A]).toEqual({ enVuelo: 0, pendiente: false, desde: T0 + 1 })
    expect(limpia[B]).toEqual({ enVuelo: 1, pendiente: false, desde: T0 })
    expect(estadoActividad(limpia, A, T0 + 2)).toBe('inactivo')
    expect(a).toEqual(copia)
    expect(limpiarPendientes({})).toEqual({})
  })

  test('las funciones no mutan la actividad que reciben', async () => {
    const a: Actividad = Object.freeze({ [A]: Object.freeze({ enVuelo: 1, pendiente: false, desde: T0 }) })

    expect(iniciarPeticion(a, A, T0 + 1)[A]?.enVuelo).toBe(2)
    expect(terminarPeticion(a, A, T0 + 1, true)[A]?.enVuelo).toBe(0)
    expect(a[A]?.enVuelo).toBe(1)
  })

  test('idFila coincide con el id de las filas de resumir (principal, subagente y sin esfuerzo)', async () => {
    const h = inicioDeHora(AHORA)
    let r: Registro = {}
    r = anotar(r, h, clave('claude-opus-5-5', 'high'), USO)
    r = anotar(r, h, clave('claude-opus-5-5', 'high', true), USO)
    r = anotar(r, h, clave('claude-haiku-5-5', undefined), USO)
    r = anotar(r, h, clave('claude-sonnet-4-20250514', 'xhigh', true), USO)
    const s = resumir([r], h - 1)

    expect(s.filas.map(idDeFila).sort()).toEqual(
      [
        idFila('claude-opus-5-5', 'high', false),
        idFila('claude-opus-5-5', 'high', true),
        idFila('claude-haiku-5-5', undefined, false),
        idFila('claude-sonnet-4-20250514', 'xhigh', true),
      ].sort(),
    )
    expect(idFila('claude-opus-5-5', 'high', false)).toBe('Opus 5.5|high|principal')
    expect(idFila('claude-haiku-5-5', undefined, true)).toBe('Haiku 5.5|—|subagente')
  })

  test('idsDeActividad: una fila sin unir da su id; una unida da principal y/o subagente según lo que tenga', async () => {
    const base = { modelo: 'Opus 5.5', esfuerzo: 'high', origen: 'principal' as const, salida: 0, cuentas: [0, 0, 0, 0] as [number, number, number, number] }
    const sinUnir: FilaConsumo = { ...base, total: 500 }

    expect(idsDeActividad(sinUnir)).toEqual([idDeFila(sinUnir)])
    expect(idsDeActividad({ ...base, origen: 'subagente', total: 500 })).toEqual(['Opus 5.5|high|subagente'])
    expect(idsDeActividad({ ...base, total: 500, sub: 200 })).toEqual(['Opus 5.5|high|principal', 'Opus 5.5|high|subagente'])
    expect(idsDeActividad({ ...base, total: 500, sub: 500 })).toEqual(['Opus 5.5|high|subagente'])
    expect(idsDeActividad({ ...base, total: 500, sub: 0 })).toEqual(['Opus 5.5|high|principal'])
  })
})

type Ui = Mounted<'terminal', 'Pane'>

const textosDe = async (ui: Ui) => (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')

/** El `turn.step` simulado: un subagente sigue pidiendo herramienta hasta que su id entra en `terminan`. */
function simularPasos(on: On, terminan: Set<string>) {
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

/** Deja correr las promesas pendientes del motor de prueba (la petición en curso avanza hasta su compuerta). */
const esperar = () => new Promise<void>(r => setTimeout(r, 25))

/**
 * El modelo bajo los plugins, con control: cada petición espera la compuerta de quien la hace
 * (`principal` o su `agentId`), y puede pedir una herramienta o fallar.
 */
function motorControlado(on: On, modelo: string) {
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

type NodoDeBarra = { type: string; text?: string | undefined; props: Record<string, unknown> }

/** Un tramo de barra: solo `█`, o los espacios con fondo de lo vacío. */
const esBarraDeFila = (n: NodoDeBarra) => n.type === 'Text' && (/^█+$/.test(n.text ?? '') || n.props.backgroundColor === FONDO_VACIO)

/** El color de un tramo de barra (el fondo, en lo vacío) y su texto. */
const tramoDeBarra = (n: NodoDeBarra) => [n.props.color ?? n.props.backgroundColor, n.text]

/** Las celdas `[llenas, vacías]` de la barra de cada fila cuya clave empieza con `prefijo`. */
function celdasDeBarras(nodos: (NodoDeBarra & { key?: unknown })[], prefijo: string): [number, number][] {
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
async function coloresDe(ui: Ui, etiqueta: string): Promise<unknown[]> {
  const arbol = await ui.findAll({})
  const i = arbol.findIndex(n => n.type === 'Text' && (n.text ?? '').trimEnd() === etiqueta)
  const colores: unknown[] = []
  let j = i + 1
  while (i !== -1 && arbol[j]?.type === 'Text' && /^ [●◐○]$/.test(arbol[j]?.text ?? '')) colores.push(arbol[j++]?.props.color)

  return colores
}

/** El `color` del primer glifo de actividad de la fila con esa etiqueta (el del principal si la fila lo tiene). */
async function colorDe(ui: Ui, etiqueta: string): Promise<unknown> {
  return (await coloresDe(ui, etiqueta))[0]
}

/** Los glifos de actividad seguidos que siguen a la etiqueta de la fila, en orden (el del principal primero). */
async function glifosDe(ui: Ui, etiqueta: string): Promise<string[]> {
  const arbol = await ui.findAll({})
  const i = arbol.findIndex(n => n.type === 'Text' && (n.text ?? '').trimEnd() === etiqueta)
  const glifos: string[] = []
  let j = i + 1
  while (i !== -1 && arbol[j]?.type === 'Text' && /^ [●◐○]$/.test(arbol[j]?.text ?? '')) glifos.push(arbol[j++]?.text ?? '')

  return glifos
}

/** El primer glifo de actividad de la fila con esa etiqueta (el del principal si la fila lo tiene). */
async function glifoDe(ui: Ui, etiqueta: string): Promise<string | undefined> {
  return (await glifosDe(ui, etiqueta))[0]
}

describe('leyenda de colores en el panel', () => {
  function preparar(on: On) {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    mock.store(on)
    on('session.id', () => ({ value: 's1' }))
    motorControlado(on, 'claude-opus-5-5')
  }

  /** Los Text desde «SESIÓN» hasta el final (sin él): la cabecera, las filas y la leyenda. */
  async function desdeSesion(ui: Ui): Promise<{ text?: string | undefined; props: Record<string, unknown> }[]> {
    const textos = await ui.findAll({ type: 'Text' })
    const desde = textos.findIndex(t => t.text === 'SESIÓN  ')

    expect(desde).toBeGreaterThanOrEqual(0)

    return textos.slice(desde + 1)
  }

  test('la leyenda explica los 2 colores de las barras, tras las filas de SESIÓN', async ($, on) => {
    preparar(on)
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'high')

    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    const trozo = await desdeSesion(ui)
    const indices = trozo.flatMap((t, i) => (t.text === '■' ? [i] : []))

    expect(indices).toHaveLength(2)
    expect(indices.map(i => trozo[i]?.props.color)).toEqual(['claude', 'purple_FOR_SUBAGENTS_ONLY'])
    expect(indices.map(i => (trozo[i + 1]?.text ?? '').trim())).toEqual(['directo', 'subagentes'])
    expect(indices.map(i => trozo[i + 1]?.props.dimColor)).toEqual([true, true])
    await ui.unmount()
  })

  test('leyenda: directo y subagentes, en una sola fila desde 32 columnas y ninguna de más de 40', async ($, on) => {
    preparar(on)
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'high')

    for (const pane of [PANE, PANE_40, PANE_ANCHO]) {
      const ui = await $.ui.mount({ ...pane, surface: 'terminal' })
      const arbol = await ui.findAll({})
      const leyenda = arbol.findIndex(n => n.type === 'Box' && n.key === 'leyenda')
      // El árbol es plano: cada fila de la leyenda es un Box `leyenda-N` seguido de sus Text hasta el siguiente Box.
      const filas: string[][] = []
      for (const n of arbol.slice(leyenda + 1)) {
        if (n.type === 'Box' && typeof n.key === 'string' && n.key.startsWith('leyenda-')) filas.push([])
        else if (n.type === 'Box') break
        else if (n.type === 'Text') filas[filas.length - 1]?.push(n.text ?? '')
      }

      expect(leyenda).toBeGreaterThanOrEqual(0)
      expect(filas.flat().filter(t => t !== '■' && t.trim() !== '').map(t => t.trim())).toEqual(['directo', 'subagentes'])
      // Las dos entradas miden 23: caben en una fila a 32, y el tope de 40 por fila rige también con 49.
      expect(filas.length).toBe(1)
      for (const fila of filas) expect(fila.join('').length).toBeLessThanOrEqual(Math.min(40, pane.props.bodyColumns))
      await ui.unmount()
    }
  })

  test('sin consumo anotado Inicio no dibuja la leyenda; Consumo vacío dice sin consumo en este periodo', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    mock.store(on)
    on('session.id', () => ({ value: 's1' }))
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const trozo = await desdeSesion(ui)

    expect(trozo.filter(t => t.text === '■')).toHaveLength(0)
    expect((await ui.findAll({ type: 'Box' })).some(n => n.key === 'leyenda')).toBe(false)

    await ui.press({ key: 'pestana-consumo' })

    expect((await ui.findAll({ type: 'Text' })).filter(t => t.text === '■')).toHaveLength(0)
    expect((await ui.findAll({ type: 'Box' })).some(n => n.key === 'leyenda')).toBe(false)
    expect((await ui.findAll({ type: 'Text' })).map(t => t.text)).toContain('sin consumo en este periodo')
    await ui.unmount()
  })

  test('la leyenda de Inicio cierra el grupo de la sesión, con margen propio; en Consumo va pegada', async ($, on) => {
    preparar(on)
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'high')

    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    const inicio = (await ui.findAll({ type: 'Box' })).find(n => n.key === 'leyenda')

    expect(inicio?.props.marginTop).toBe(1)
    await ui.press({ key: 'pestana-consumo' })
    await esperar()
    expect((await ui.findAll({ type: 'Box' })).find(n => n.key === 'leyenda')?.props.marginTop).toBe(0)
    await ui.unmount()
  })

  test('Inicio con filas: la tabla de la sesión va pegada a su cabecera y «total incluye caché» tras una línea en blanco; Consumo no se separa', async ($, on) => {
    preparar(on)
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'high')

    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    const cajas = await ui.findAll({ type: 'Box' })

    expect(cajas.find(n => n.key === 'sesion-tabla')?.props.marginTop ?? 0).toBe(0)
    expect(cajas.find(n => n.key === 'nota-n')?.props.marginTop).toBe(1)
    expect(cajas.find(n => n.key === 'nota-n')?.text).toBe('100k · sal 2k · total incluye caché')
    await ui.press({ key: 'pestana-consumo' })
    await esperar()
    expect((await ui.findAll({ type: 'Box' })).find(n => n.key === 'leyenda')?.props.marginTop).toBe(0)
    expect((await ui.findAll({ type: 'Box' })).find(n => n.key === 'tabla-s')).toBeDefined()
    await ui.unmount()
  })

  test('Inicio vacío: la tabla de la sesión no lleva margen propio', async ($, on) => {
    preparar(on)
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })

    expect((await ui.find({ type: 'Box', key: 'sesion-tabla' }))?.props.marginTop ?? 0).toBe(0)
    expect(await ui.find({ type: 'Box', key: 'nota-n' })).toBeUndefined()
    await ui.unmount()
  })

  test('Inicio: la primera fila de la sesión va pegada y la siguiente, tras una línea en blanco', async ($, on) => {
    preparar(on)
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'medium')
    await paso($, 'claude-opus-5-5', 'high')

    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    const filas = (await ui.findAll({ type: 'Box' })).filter(n => /^n-Opus 5\.5-(medium|high)-principal$/.test(String(n.key)))

    expect(filas.map(f => f.props.marginTop)).toEqual([0, 1])
    await ui.unmount()
  })
})

describe('actividad en el panel', () => {
  function preparar(on: On, modelo = 'claude-opus-5-5') {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    mock.store(on)
    on('session.id', () => ({ value: 's1' }))

    return motorControlado(on, modelo)
  }

  test('una petición en curso pinta el glifo de actividad de su fila en ● success y, al terminar, en ○ subtle', async ($, on) => {
    const motor = preparar(on)
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'high')

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(await colorDe(ui, 'Opus 5.5 high')).toBe('subtle')
    expect(await glifoDe(ui, 'Opus 5.5 high')).toBe(' ○')
    // La cabecera del panel sigue a la fila más activa.
    expect((await ui.find({ type: 'Box', key: 'cabecera-panel' }))?.text).toBe('◆ QCC · panel○ en reposo')

    const abrir = motor.detener('principal')
    const enCurso = paso($, 'claude-opus-5-5', 'high')
    await esperar()
    expect(await colorDe(ui, 'Opus 5.5 high')).toBe('success')
    expect(await glifoDe(ui, 'Opus 5.5 high')).toBe(' ●')
    expect((await ui.find({ type: 'Box', key: 'cabecera-panel' }))?.text).toBe('◆ QCC · panel● trabajando')

    abrir()
    await enCurso
    expect(await colorDe(ui, 'Opus 5.5 high')).toBe('subtle')
    expect(await glifoDe(ui, 'Opus 5.5 high')).toBe(' ○')
    expect((await ui.find({ type: 'Box', key: 'cabecera-panel' }))?.text).toBe('◆ QCC · panel○ en reposo')
    await ui.unmount()
  })

  test('la primera petición, aún sin fila, ya pone la cabecera en curso', async ($, on) => {
    const motor = preparar(on)
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Box', key: 'cabecera-panel' }))?.text).toBe('◆ QCC · panel○ en reposo')

    const abrir = motor.detener('principal')
    const enCurso = paso($, 'claude-opus-5-5', 'high')
    await esperar()
    expect((await ui.find({ type: 'Box', key: 'cabecera-panel' }))?.text).toBe('◆ QCC · panel● trabajando')

    abrir()
    await enCurso
    expect((await ui.find({ type: 'Box', key: 'cabecera-panel' }))?.text).toBe('◆ QCC · panel○ en reposo')

    const abrirLow = motor.detener('principal')
    const enCursoLow = paso($, 'claude-opus-5-5', 'low')
    await esperar()
    expect((await ui.find({ type: 'Box', key: 'cabecera-panel' }))?.text).toBe('◆ QCC · panel● trabajando')

    abrirLow()
    await enCursoLow
    expect((await ui.find({ type: 'Box', key: 'cabecera-panel' }))?.text).toBe('◆ QCC · panel○ en reposo')
    await ui.unmount()
  })

  test('el principal pide herramienta mientras un subagente sigue en curso: el glifo de actividad único va en ● success y luego en ◐ warning', async ($, on) => {
    const motor = preparar(on)
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'high')
    await paso($, 'claude-opus-5-5', 'high', 'agente-1')

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const abrirSub = motor.detener('agente-1')
    const sub = paso($, 'claude-opus-5-5', 'high', 'agente-1')
    await esperar()
    motor.pidenHerramienta.add('principal')
    await paso($, 'claude-opus-5-5', 'high')

    // Una sola fila unida con un solo glifo de actividad: el principal espera pero el subagente va en vuelo, y activo gana.
    expect(await coloresDe(ui, 'Opus 5.5 high')).toEqual(['success'])
    expect(await glifosDe(ui, 'Opus 5.5 high')).toEqual([' ●'])

    // Al terminar el subagente el principal sigue esperando su herramienta (hasta turn.complete o una nueva petición).
    abrirSub()
    await sub
    expect(await coloresDe(ui, 'Opus 5.5 high')).toEqual(['warning'])
    expect(await glifosDe(ui, 'Opus 5.5 high')).toEqual([' ◐'])
    expect((await ui.find({ type: 'Box', key: 'cabecera-panel' }))?.text).toBe('◆ QCC · panel◐ esperando')
    await ui.unmount()
  })

  test('el principal pide herramienta sin ningún subagente: warning; nueva petición success; sin herramienta subtle', async ($, on) => {
    const motor = preparar(on)
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'high')

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    motor.pidenHerramienta.add('principal')
    await paso($, 'claude-opus-5-5', 'high')
    expect(await colorDe(ui, 'Opus 5.5 high')).toBe('warning')

    motor.pidenHerramienta.delete('principal')
    const abrir = motor.detener('principal')
    const siguiente = paso($, 'claude-opus-5-5', 'high')
    await esperar()
    expect(await colorDe(ui, 'Opus 5.5 high')).toBe('success')

    abrir()
    await siguiente
    expect(await colorDe(ui, 'Opus 5.5 high')).toBe('subtle')
    await ui.unmount()
  })

  test('si next lanza, el error llega intacto, la fila queda gris y el panel sigue vivo', async ($, on) => {
    const motor = preparar(on)
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'high')

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const abrir = motor.detener('principal')
    motor.fallan.add('principal')
    const enCurso = paso($, 'claude-opus-5-5', 'high')
    const resultado = enCurso.then(
      () => null,
      (err: unknown) => err,
    )
    await esperar()
    expect(await colorDe(ui, 'Opus 5.5 high')).toBe('success')

    abrir()
    const error = await resultado
    // El kit de pruebas convierte el fallo del motor de abajo en su propio error («no implementation
    // for turn.step»): el hook del panel lo deja pasar tal cual, sin envolverlo ni tragarlo.
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toMatch(/turn\.step/)
    expect((error as Error).message).not.toMatch(/panel/i)
    expect(await colorDe(ui, 'Opus 5.5 high')).toBe('subtle')

    // La fila no quedó con un contador pegado: la petición siguiente vuelve a abrir y cerrar bien.
    motor.fallan.clear()
    const abrir2 = motor.detener('principal')
    const otra = paso($, 'claude-opus-5-5', 'high')
    await esperar()
    expect(await colorDe(ui, 'Opus 5.5 high')).toBe('success')
    abrir2()
    await otra
    expect(await colorDe(ui, 'Opus 5.5 high')).toBe('subtle')
    await ui.unmount()
  })

  test('Consumo no lleva glifo de actividad; «Esta sesión» lleva uno solo con « x0» en su única fila unida', async ($, on) => {
    preparar(on)
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'high')
    await paso($, 'claude-opus-5-5', 'high', 'agente-1')

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    // Inicio: «Esta sesión» con un solo glifo de actividad por fila y su « x0».
    const inicio = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    expect(inicio.filter(t => /^ [●◐○]$/.test(t))).toHaveLength(1)
    expect(inicio.filter(t => t === ' x0')).toHaveLength(1)
    expect(await coloresDe(ui, 'Opus 5.5 high')).toEqual(['subtle'])

    // Pestaña Consumo: los ■ de la leyenda de colores van sin espacio delante, nunca un glifo de actividad de fila.
    await ui.press({ key: 'pestana-consumo' })
    await esperar()
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    const sem = textos.findIndex(t => t.startsWith('SEMANA '))

    expect(sem).toBeGreaterThan(-1)
    expect(textos.slice(sem).map(t => t.trimEnd())).toContain('Opus 5.5 high')
    expect(textos.slice(sem)).not.toContain(' ■')
    expect(textos.slice(sem).some(t => / [●◐○]$/.test(t))).toBe(false)
    expect(textos).not.toContain(' ■')
    expect(textos.some(t => / [●◐○]$/.test(t))).toBe(false)
    await ui.unmount()
  })

  test('session.end limpia la actividad: la fila en curso vuelve a gris', async ($, on) => {
    const motor = preparar(on)
    on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'high')

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const abrir = motor.detener('principal')
    const enCurso = paso($, 'claude-opus-5-5', 'high')
    await esperar()
    expect(await colorDe(ui, 'Opus 5.5 high')).toBe('success')

    await $.session.end({ reason: 'other', sessionId: 's1', resume: { id: 's1' } })
    expect(await colorDe(ui, 'Opus 5.5 high')).toBe('subtle')

    // Cuando la petición vieja termina, no deja el contador negativo ni cambia nada.
    abrir()
    await enCurso
    expect(await colorDe(ui, 'Opus 5.5 high')).toBe('subtle')
    await ui.unmount()
  })
})

/** El store de prueba con su contenido a la vista: devuelve el mapa para leer lo que el panel guardó. */
function motorStore(on: On, inicial: Record<string, unknown> = {}) {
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

describe('pestañas y agentes en el panel', () => {
  /** El motor bajo los plugins: el turno responde tal cual; `Agent` espera su compuerta y puede fallar. */
  function motorHerramientas(on: On) {
    const llamadas: string[] = []
    const compuertas = new Map<string, Promise<void>>()
    const fallan = new Set<string>()
    /** Por `description` de un `Agent`: lo que su resultado trae además de `result` (el `agentId` y la duración). */
    const resultados = new Map<string, { agentId: string; totalDurationMs: number }>()
    /** Por `description` de un `Agent`: el `tool_use_id` de su última llamada, para lanzar el spawn con el mismo id, como hace el motor. */
    const idsDeLlamada = new Map<string, string>()
    on('tool.call', async (_$, e) => {
      llamadas.push(e.tool)
      if (e.tool === 'Agent') {
        // La compuerta y el fallo se piden por tipo de agente o por `description` (para distinguir exploradores en paralelo).
        const tipo = e.subagent_type ?? ''
        const descripcion = String((e as unknown as Record<string, unknown>).description ?? '')
        idsDeLlamada.set(descripcion, e.tool_use_id)
        await (compuertas.get(tipo) ?? compuertas.get(descripcion))
        if (fallan.has(tipo) || fallan.has(descripcion)) throw new Error('explorador caído')

        // Sin entrada para esta `description` el resultado es el de siempre.
        return { result: 'listo', ...resultados.get(descripcion) }
      }

      return { result: 'listo' }
    })
    on('turn.complete', (_$, e) => ({ text: e.answer }))

    /** Por `description` de un lanzamiento: el `agentId` con que responde el motor (sin entrada, responde sin `agentId`). */
    const agentIds = new Map<string, string>()
    /** Las `description` cuyo lanzamiento el motor niega o hace fallar. */
    const negados = new Set<string>()
    const spawnFallan = new Set<string>()
    on('agent.spawn', (_$, e) => {
      if (spawnFallan.has(e.description)) throw new Error('lanzamiento caído')
      if (negados.has(e.description)) return { deny: 'negado por el motor' }
      const agentId = agentIds.get(e.description)

      return { model: 'claude-haiku-5-5', ...(agentId === undefined ? {} : { agentId }) }
    })

    /** Cierra la compuerta del agente `nombre`; devuelve cómo abrirla. */
    function detener(nombre: string): () => void {
      let abrir: () => void = () => undefined
      compuertas.set(nombre, new Promise<void>(r => (abrir = r)))

      return abrir
    }

    return { llamadas, detener, fallan, resultados, idsDeLlamada, agentIds, negados, spawnFallan }
  }

  /** La hora que lee el panel es `reloj.t` (ms): arranca en AHORA y el test la mueve a mano. */
  function preparar(on: On, pedidos: string[] = [], inicial: Record<string, unknown> = {}) {
    const reloj = { t: AHORA }
    // Sin `mock.clock` (fija la hora): el reloj es de este helper; los temporizadores no corren solos.
    on('clock.now', () => ({ value: reloj.t }))
    on('clock.every', () => ({ value: undefined }))
    on('clock.after', () => ({ value: undefined }))
    motorMide(on)
    motorUsa(on, pedidos)
    on('session.id', () => ({ value: 's1' }))
    const guardados = motorStore(on, inicial)

    return { ...motorHerramientas(on), guardados, reloj }
  }

  const agente = ($: Engine, subagent_type: string, description = 'prueba') =>
    $.tool.call({ tool: 'Agent', subagent_type, description, prompt: 'prueba' })
  const respuesta = (answer: string, extra: { reason?: 'answer' | 'aborted'; agentId?: string } = {}) => ({
    reason: extra.reason ?? 'answer',
    answer,
    durationMs: 10,
    isAborted: extra.reason === 'aborted',
    turnId: 't',
    ...(extra.agentId === undefined ? {} : { agentId: extra.agentId }),
  })

  /**
   * Una sesión con Opus 5.5 high: 200k del hilo principal y 100k de un subagente, con el panel montado con el ancho
   * dado, en Inicio.
   */
  async function conSubagente($: Engine, on: On, pane: typeof PANE | typeof PANE_ANCHO) {
    preparar(on)
    const terminan = new Set<string>()
    simularPasos(on, terminan)
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'high')
    await paso($, 'claude-opus-5-5', 'high')
    await paso($, 'claude-opus-5-5', 'high', 'agente-1')

    return await $.ui.mount({ ...pane, surface: 'terminal' })
  }

  /** Los textos del panel con su `dimColor`, para distinguir el desglose de una etiqueta con el mismo texto. */
  const textosAtenuados = async (ui: Ui) =>
    (await ui.findAll({ type: 'Text' })).filter(n => n.props.dimColor === true).map(n => n.text ?? '')

  test('la fila unida de Esta sesión pinta 2 tramos y su desglose', async ($, on) => {
    const ui = await conSubagente($, on, PANE_ANCHO)
    const arbol = await ui.findAll({})
    const textos = arbol.map(n => (n.type === 'Text' ? (n.text ?? '') : ''))
    const ses = textos.indexOf('SESIÓN  ')

    // Opus 300k de 300k (ancho 49 → barra de 33): 22 celdas del hilo principal y 11 del subagente.
    expect(
      arbol
        .slice(ses)
        .filter(esBarraDeFila)
        .map(tramoDeBarra),
    ).toEqual([
      ['claude', '█'.repeat(22)],
      ['purple_FOR_SUBAGENTS_ONLY', '█'.repeat(11)],
    ])
    // El desglose va en su propia línea atenuada, bajo la barra y su %.
    const desglose = arbol.slice(ses).find(n => n.type === 'Text' && n.text === 'directo 200k · sub 100k')
    expect(desglose?.props.dimColor).toBe(true)
    expect(textos.slice(ses).filter(t => t.endsWith('%'))).toHaveLength(1)
    expect(textos.indexOf('directo 200k · sub 100k')).toBeGreaterThan(textos.findIndex((t, i) => i > ses && t.endsWith('%')))
    await ui.unmount()
  })

  test('a 32 columnas el desglose cabe entero; más estrecho se recorta sin pasar del ancho', async ($, on) => {
    const ui = await conSubagente($, on, PANE)
    const textos = await textosDe(ui)
    const desgloses = textos.filter(t => /^directo /.test(t))

    expect(desgloses).toEqual(['directo 200k · sub 100k'])
    expect(await textosAtenuados(ui)).toContain('directo 200k · sub 100k')
    await ui.unmount()

    // 20 columnas: la forma compacta mide 21, así que se recorta con «…».
    const estrecho = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 20 + MARCO }, surface: 'terminal' })
    const recortados = (await textosDe(estrecho)).filter(t => /^directo /.test(t))
    expect(recortados).toEqual(['directo 200k·sub 10…'])
    expect(recortados[0]?.length).toBe(20)
    await estrecho.unmount()
  })

  test('Consumo no lleva desglose', async ($, on) => {
    const ui = await conSubagente($, on, PANE_ANCHO)
    // La sesión sí lo lleva, así que la prueba no pasa por no tener datos.
    const textosSesion = (await ui.findAll({ type: 'Text' })).map(n => n.text ?? '')
    expect(textosSesion.filter(t => /^(directo|sub) /.test(t))).toEqual(['directo 200k · sub 100k'])

    await ui.press({ key: 'pestana-consumo' })
    await esperar()
    const arbol = await ui.findAll({})
    const modelos = arbol.findIndex(n => n.type === 'Box' && n.key === 'consumo-modelos')
    const composicion = arbol.findIndex(n => n.type === 'Box' && n.key === 'consumo-composicion')
    expect(modelos).toBeGreaterThan(-1)
    expect(composicion).toBeGreaterThan(modelos)

    // Consumo sí tiene el subagente en su barra; lo que falta es la línea de desglose.
    const deModelos = arbol.slice(modelos, composicion)
    expect(deModelos.filter(esBarraDeFila).some(n => n.props.color === 'purple_FOR_SUBAGENTS_ONLY')).toBe(true)
    expect(deModelos.filter(n => n.type === 'Text').map(n => n.text ?? '').filter(t => /^(directo|sub) /.test(t))).toEqual([])
    await ui.unmount()
  })

  test('pestañas Inicio/Consumo: teclas i/c y prefs:pestana', async ($, on) => {
    const { guardados } = preparar(on)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    for (const [key, hotkey, label] of [
      ['pestana-inicio', 'i', 'Inicio'],
      ['pestana-consumo', 'c', 'Consumo'],
    ] as const) {
      const boton = await ui.find({ type: 'Button', key })
      expect(boton?.props.hotkey).toBe(hotkey)
      expect(boton?.props.label).toBe(label)
    }
    expect(await ui.find({ type: 'Button', key: 's-plegar' })).toBeUndefined()

    await ui.press({ key: 'pestana-inicio' })
    expect(guardados.get('prefs:pestana')).toBe('inicio')
    expect(await textosDe(ui)).toContain('ctx   ')

    await ui.press({ key: 'pestana-inicio' })
    expect(guardados.get('prefs:pestana')).toBe('inicio')

    await ui.press({ key: 'pestana-consumo' })
    expect(guardados.get('prefs:pestana')).toBe('consumo')
    await ui.unmount()
  })

  test('pestañas: los botones se reparten según el ancho', async ($, on) => {
    preparar(on)
    const filas = async (columnas: number) => {
      const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: columnas }, surface: 'terminal' })
      const arbol = await ui.findAll({})
      const claves = arbol.filter(n => n.type === 'Box' && (n.key ?? '').startsWith('pestanas-')).map(n => n.key)
      const botones = arbol.filter(n => n.type === 'Button').map(n => n.key)
      await ui.unmount()

      return { claves, botones }
    }

    // [ Inicio ] 10 + [ Consumo ] 11 = 21; con [ Flujos ] 11 suma 32.
    expect(await filas(21)).toEqual({ claves: ['pestanas-0', 'pestanas-2'], botones: ['pestana-inicio', 'pestana-consumo', 'pestana-flujos'] })
    expect((await filas(20)).claves).toEqual(['pestanas-0', 'pestanas-1', 'pestanas-2'])
  })

  test('ninguna pestaña tiene el botón «Carpeta» ni su pie', async ($, on) => {
    const m = preparar(on)
    m.agentIds.set('Revisar API', 'ag-1')
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await $.agent.spawn({ tool_use_id: 'tu-1', prompt: 'prueba', description: 'Revisar API', subagentType: 'Explore' })
    expect(await ui.find({ type: 'Button', key: 'pestana-agentes' })).toBeDefined()

    for (const key of ['pestana-inicio', 'pestana-consumo', 'pestana-agentes']) {
      await ui.press({ key })
      const arbol = await ui.findAll({})
      expect(arbol.some(n => n.type === 'Button' && n.key === 'carpeta')).toBe(false)
      expect(arbol.some(n => n.type === 'Box' && n.key === 'pie-carpeta')).toBe(false)
    }
    await ui.unmount()
  })

  test('rediseño C: cabecera, botones en una fila y límites, contexto y sesión en tarjetas con borde', async ($, on) => {
    preparar(on)
    const terminan = new Set<string>()
    simularPasos(on, terminan)
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'high')

    const ui = await $.ui.mount({ ...PANE_40, surface: 'terminal' })
    const arbol = await ui.findAll({})
    const botones = arbol.filter(n => n.type === 'Button')
    // Etiquetas cortas para caber en una fila.
    expect(botones.filter(b => (b.key ?? '').startsWith('pestana-')).map(b => [b.props.label, b.props.hotkey])).toEqual([
      ['Inicio', 'i'],
      ['Consumo', 'c'],
      ['Flujos', 'f'],
    ])
    expect(arbol.filter(n => n.type === 'Box' && (n.key ?? '').startsWith('pestanas-')).map(n => n.key)).toEqual(['pestanas-0'])

    // Orden: cabecera, botones, tarjeta de límites, tarjeta de contexto y tarjeta de sesión. Sin reglas.
    const en = (f: (n: (typeof arbol)[number]) => boolean) => arbol.findIndex(f)
    const tarjeta = (clave: string) => en(n => n.type === 'Box' && n.key === clave)
    const iCabecera = en(n => n.type === 'Box' && n.key === 'cabecera-panel')
    const iBotones = en(n => n.type === 'Button' && n.key === 'pestana-inicio')
    const iLimites = en(n => n.type === 'Text' && /^5h/.test(n.text ?? ''))
    const iCtx = en(n => n.type === 'Text' && n.text === 'ctx   ')
    const iSesion = en(n => n.type === 'Text' && n.text === 'SESIÓN  ')
    const orden = [iCabecera, iBotones, tarjeta('tarjeta-limites'), iLimites, tarjeta('tarjeta-contexto'), iCtx, tarjeta('sesion-bloque'), iSesion]
    expect(orden.every(i => i > -1)).toBe(true)
    expect(orden).toEqual([...orden].sort((a, b) => a - b))
    expect(arbol.some(n => (n.key ?? '').startsWith('regla-'))).toBe(false)
    expect((await ui.find({ type: 'Box', key: 'cabecera-panel' }))?.text).toMatch(/^◆ QCC · panel(● trabajando|◐ esperando|○ en reposo)$/)
    // Cada tarjeta lleva borde redondeado de color y un hueco de 1 a cada lado.
    for (const clave of ['tarjeta-limites', 'tarjeta-contexto', 'sesion-bloque']) {
      const caja = arbol[tarjeta(clave)]
      expect([caja?.props.borderStyle, caja?.props.paddingX]).toEqual(['round', 1])
    }
    expect(arbol[tarjeta('sesion-bloque')]?.props.borderColor).toBe('claude')
    // La pestaña abierta va en el color de acento; las demás, tenues.
    expect(botones.filter(b => (b.key ?? '').startsWith('pestana-')).map(b => [b.props.variant, b.props.dimColor])).toEqual([
      ['primary', undefined],
      [undefined, true],
      [undefined, true],
    ])

    // La cabecera de la sesión reúne modelo y esfuerzo en una fila.
    expect((await ui.find({ type: 'Box', key: 'sesion-cabecera' }))?.text).toBe('SESIÓN  Opus 5.5 · high')
    expect(await ui.find({ type: 'Box', key: 'esfuerzo-fila' })).toBeUndefined()
    // El total de la sesión no va en la fila de la cabecera: va en la nota.
    expect((await ui.find({ type: 'Box', key: 'sesion-cabecera' }))?.text).not.toContain(' · sal ')
    expect((await ui.find({ type: 'Box', key: 'nota-n' }))?.text).toBe('100k · sal 2k · total incluye caché')

    // En las otras pestañas los botones siguen arriba.
    await ui.press({ key: 'pestana-consumo' })
    const consumo = await ui.findAll({})
    const pos = (f: (n: (typeof consumo)[number]) => boolean) => consumo.findIndex(f)
    expect(pos(n => n.type === 'Button' && n.key === 'pestana-inicio')).toBeLessThan(pos(n => n.type === 'Text' && /^5h/.test(n.text ?? '')))

    // A 32 columnas los tres caben en una fila (32).
    await ui.unmount()
    const estrecho = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(
      (await estrecho.findAll({})).filter(n => n.type === 'Box' && (n.key ?? '').startsWith('pestanas-')).map(n => n.key),
    ).toEqual(['pestanas-0'])
    await estrecho.unmount()
  })

  test('pestañas: cada pestaña dibuja solo su contenido', async ($, on) => {
    preparar(on)
    const terminan = new Set<string>()
    simularPasos(on, terminan)
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'high')

    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    /** Qué secciones aparecen en la pestaña abierta. */
    const secciones = async () => {
      const textos = await textosDe(ui)

      return {
        contexto: textos.includes('ctx   '),
        sesion: textos.includes('SESIÓN  '),
        consumo: textos.some(t => t.startsWith('SEMANA ')),
        leyenda: textos.includes('■'),
      }
    }
    const fila = async () => {
      for (const key of ['pestana-inicio', 'pestana-consumo']) {
        expect(await ui.find({ type: 'Button', key })).toBeDefined()
      }
    }

    await fila()
    expect(await secciones()).toEqual({ contexto: true, sesion: true, consumo: false, leyenda: true })

    await ui.press({ key: 'pestana-consumo' })
    await esperar()
    await fila()
    expect(await secciones()).toEqual({ contexto: false, sesion: false, consumo: true, leyenda: true })

    await ui.press({ key: 'pestana-inicio' })
    expect(await secciones()).toEqual({ contexto: true, sesion: true, consumo: false, leyenda: true })
    await ui.unmount()
  })

  test('límites: una línea por límite, bajo las pestañas, en todas las vistas', async ($, on) => {
    preparar(on)
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    const revisar = async () => {
      const arbol = await ui.findAll({})
      const lineas = arbol.flatMap((n, i) => (n.type === 'Box' && typeof n.key === 'string' && n.key.startsWith('limite-') ? [i] : []))
      const botones = arbol.findIndex(n => n.type === 'Button' && n.key === 'pestana-inicio')

      expect(lineas).toHaveLength(2)
      expect(arbol[lineas[0] ?? 0]?.key).toBe('limite-five_hour')
      expect(arbol[lineas[1] ?? 0]?.key).toBe('limite-seven_day')
      expect(botones).toBeGreaterThan(-1)
      expect(botones).toBeLessThan(Math.min(...lineas))
      // Cada línea: etiqueta, mini barra, % (en el tono del %) y lo que falta, todo en una fila.
      const primera = arbol.slice((lineas[0] ?? 0) + 1, lineas[1]).filter(n => n.type === 'Text')
      expect(primera.map(n => n.text)).toEqual(['5h    ', '███', '         ', ' 23%', ' 2 h 10 min'])
      expect(primera[1]?.props.color).toBe(primera[3]?.props.color)
      expect(primera[2]?.props.backgroundColor).toBe(FONDO_VACIO)
      expect(primera[4]?.props.dimColor).toBe(true)
    }

    for (const key of ['pestana-inicio', 'pestana-consumo']) {
      await ui.press({ key })
      await revisar()
    }
    await ui.unmount()
  })

  test('pestañas: prefs:pestana se recuerda y un valor inválido abre Inicio', async ($, on) => {
    const { guardados } = preparar(on)
    on('session.model', () => ({ value: 'claude-opus-5-5' }))
    on('settings.read', () => ({ value: {} }))
    on('command.register', () => ({ value: undefined }))
    on('session.start', (_$, e) => ({ cwd: e.cwd }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    /** Abre sesión con ese valor en `prefs:pestana` (`undefined`: sin nada guardado) y da los textos del panel. */
    const sesion = async (guardada: unknown) => {
      if (guardada === undefined) guardados.delete('prefs:pestana')
      else guardados.set('prefs:pestana', guardada)
      await $.session.start({ cwd: 'D:\\GitHub-Personal\\mods-claude' })
      await esperar()

      const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
      const textos = await textosDe(ui)
      await ui.unmount()

      return textos
    }

    // La pestaña guardada vuelve tal cual y la clave vieja `semana` abre Consumo.
    for (const guardada of ['consumo', 'semana']) {
      const textos = await sesion(guardada)
      expect(textos.some(t => t.startsWith('SEMANA '))).toBe(true)
      expect(textos).not.toContain('ctx   ')
    }

    // Inválido, de otro tipo, las claves viejas o nada: abre Inicio.
    for (const invalido of ['otra', 'flujo', 'historial', 7, true, null, { pestana: 'flujo' }, undefined]) {
      const textos = await sesion(invalido)
      expect(textos).toContain('ctx   ')
      expect(textos.some(t => t.startsWith('SEMANA '))).toBe(false)
    }
  })

  test('la fila de pestañas va antes de la fila ctx en Inicio', async ($, on) => {
    preparar(on)
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const arbol = await ui.findAll({})
    const pestanas = arbol.findIndex(n => n.type === 'Button' && n.key === 'pestana-inicio')
    const contexto = arbol.findIndex(n => n.type === 'Text' && n.text === 'ctx   ')

    expect(pestanas).toBeGreaterThan(-1)
    expect(contexto).toBeGreaterThan(pestanas)
    await ui.unmount()
  })

  test('/panel carpeta abre la carpeta desde otra pestaña sin cambiar de pestaña', async ($, on) => {
    const { guardados } = preparar(on)
    const root = 'D:\\GitHub-Personal\\mods-claude'
    const { corridas, avisos } = motorCarpeta(on, root, {})
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'pestana-consumo' })
    expect(guardados.get('prefs:pestana')).toBe('consumo')

    const abierto = await $.command.run({ command: 'panel', args: 'carpeta' })
    expect(abierto.text).toBe(`Carpeta abierta: ${root}`)
    expect(corridas).toEqual([{ argv: WINDOWS, cwd: root }])
    expect(avisos).toEqual([])
    expect(guardados.get('prefs:pestana')).toBe('consumo')
    expect(await textosDe(ui)).not.toContain('ctx   ')
    expect(await ui.find({ type: 'Button', key: 'pestana-inicio' })).toBeDefined()
    await ui.unmount()
  })

  test('un turn.step de subagente que falla no se traga el error', async ($, on) => {
    const motor = preparar(on)
    const bajo = motorControlado(on, 'claude-sonnet-5-5')
    bajo.fallan.add('ag-R1')
    await $.session.measure(MEDIDA)
    // El hilo principal responde antes (sin agentId) para que la fila de Esta sesión exista.
    await paso($, 'claude-sonnet-5-5', 'high')
    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })

    const abrir = motor.detener('R1')
    const vuelo = agente($, 'revisor', 'R1')
    await esperar()
    const error = await paso($, 'claude-sonnet-5-5', 'high', 'ag-R1').then(
      () => null,
      (err: unknown) => err,
    )

    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toMatch(/turn\.step/)
    expect((error as Error).message).not.toMatch(/panel/i)

    // La actividad bajó: ningún glifo de actividad de la fila queda en curso.
    await ui.press({ key: 'pestana-inicio' })
    const colores = await coloresDe(ui, 'Sonnet 5.5 high')
    expect(colores.length).toBeGreaterThan(0)
    expect(colores).not.toContain('success')
    abrir()
    await vuelo
    await ui.unmount()
  })

  test('tool.call pasa intacto: mismo resultado', async ($, on) => {
    const motor = preparar(on)

    const resultados = [
      await $.tool.call({ tool: 'Bash', command: 'ls' }),
      await agente($, 'explorador'),
      await agente($, 'revisor'),
    ]
    expect(resultados.map(r => r.result)).toEqual(['listo', 'listo', 'listo'])
    expect(motor.llamadas).toEqual(['Bash', 'Agent', 'Agent'])
  })

  /** Una sesión con el panel montado con el ancho dado y cada `turn.step` gastando USO. */
  async function conPanel($: Engine, on: On, pane: typeof PANE | typeof PANE_ANCHO) {
    const motor = preparar(on)
    const terminan = new Set<string>()
    simularPasos(on, terminan)
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...pane, surface: 'terminal' })

    return { motor, ui }
  }

  test('el resultado de Agent vuelve tal cual y su error sigue rechazando', async ($, on) => {
    const { motor, ui } = await conPanel($, on, PANE_ANCHO)

    motor.resultados.set('Explorar A', { agentId: 'agente-A', totalDurationMs: 1_000 })
    expect(await agente($, 'explorador', 'Explorar A')).toEqual({ result: 'listo', agentId: 'agente-A', totalDurationMs: 1_000 })
    expect(await agente($, 'explorador', 'Explorar sin datos')).toEqual({ result: 'listo' })

    motor.resultados.set('Explorar B', { agentId: 'agente-B', totalDurationMs: 2_000 })
    motor.fallan.add('Explorar B')
    const error = await agente($, 'explorador', 'Explorar B').then(
      () => null,
      (err: unknown) => err,
    )

    // El kit convierte el fallo del motor de abajo en su propio error: el hook del panel no lo envuelve ni lo traga.
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).not.toMatch(/panel/i)
    await ui.unmount()
  })

  /** El lanzamiento de un subagente, como lo pide el motor antes de arrancarlo; `llamada` es el `tool_use_id` del `Agent` que lo lanza. */
  const lanzar = ($: Engine, description: string, subagentType = 'explorador', llamada = `tu-${description}`) =>
    $.agent.spawn({ tool_use_id: llamada, prompt: 'prueba', description, subagentType })

  test('agent.spawn deja pasar deny y el error de next', async ($, on) => {
    const { motor, ui } = await conPanel($, on, PANE_ANCHO)
    motor.agentIds.set('Explorar N', 'agente-N')
    motor.negados.add('Explorar N')
    motor.spawnFallan.add('Explorar F')

    // La negativa del motor llega tal cual, sin el hook de por medio.
    expect(await lanzar($, 'Explorar N')).toEqual({ deny: 'negado por el motor' })

    const error = await lanzar($, 'Explorar F').then(
      () => null,
      (err: unknown) => err,
    )
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).not.toMatch(/panel/i)
    await ui.unmount()
  })

  const HAIKU = 'claude-haiku-5-5'
  const FILA_EXPLORADOR = 'Haiku 5.5 high'

  /**
   * Los `color` de los glifos de actividad seguidos que siguen a la etiqueta de la fila (uno solo), su sufijo « xN» y si tras
   * ellos viene la cifra de total. La etiqueta se compara sin el relleno final; principal y subagente
   * van unidos en una fila, así que es única.
   */
  const cuadradosDe = async (ui: Ui, etiqueta: string) => {
    const arbol = await ui.findAll({})
    const i = arbol.findIndex(n => n.type === 'Text' && (n.text ?? '').trimEnd() === etiqueta)
    const colores: unknown[] = []
    let j = i + 1
    while (i !== -1 && arbol[j]?.type === 'Text' && /^ [●◐○]$/.test(arbol[j]?.text ?? '')) colores.push(arbol[j++]?.props.color)
    const x = /^ x\d+$/.test(arbol[j]?.text ?? '') ? arbol[j++]?.text : undefined

    return { colores, x, total: /^ *\d/.test(arbol[j]?.text ?? '') }
  }

  /**
   * Anota como subagentes (agent.spawn con el mismo `tool_use_id` de su llamada retenida y un `agentId`
   * `agente-<descripción>`) los agentes lanzados antes con `agente($, tipo, descripción)`.
   */
  async function anotarLanzados($: Engine, motor: Pick<ReturnType<typeof motorHerramientas>, 'agentIds' | 'idsDeLlamada'>, descripciones: string[], tipo: string) {
    for (const d of descripciones) {
      motor.agentIds.set(d, `agente-${d}`)
      await $.agent.spawn({ tool_use_id: motor.idsDeLlamada.get(d) ?? `tu-${d}`, prompt: 'prueba', description: d, subagentType: tipo })
    }
  }

  /** La respuesta final (sin herramientas) de esos subagentes: ahí se cierran como `listo`. */
  async function finales($: Engine, modelo: ReturnType<typeof motorControlado>, nombres: string[], m = HAIKU) {
    for (const n of nombres) {
      modelo.pidenHerramienta.delete(`agente-${n}`)
      await paso($, m, 'high', `agente-${n}`)
    }
  }

  /**
   * Tres exploradores en vuelo (A, B y C retenidos) y una petición completa del modelo de un subagente,
   * que crea la fila de «Esta sesión».
   */
  async function explorando($: Engine, on: On) {
    // Con `mock.clock` (hora fija): el `clock.every` de `preparar` deja el panel sin responder tras un session.start con llamadas retenidas.
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    on('session.id', () => ({ value: 's1' }))
    motorStore(on)
    const motor = motorHerramientas(on)
    const modelo = motorControlado(on, HAIKU)
    on('session.model', () => ({ value: 'claude-opus-5-5' }))
    on('settings.read', () => ({ value: {} }))
    on('command.register', () => ({ value: undefined }))
    on('session.start', (_$, e) => ({ cwd: e.cwd }))
    on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    const abrir = { A: motor.detener('A'), B: motor.detener('B'), C: motor.detener('C') }
    const vuelos = { A: agente($, 'explorador', 'A'), B: agente($, 'explorador', 'B'), C: agente($, 'explorador', 'C') }
    await esperar()
    // Cada explorador queda anotado y, con su primera respuesta, ya tiene modelo·esfuerzo y cuenta en el « xN».
    await anotarLanzados($, motor, ['A', 'B', 'C'], 'explorador')
    for (const n of ['A', 'B', 'C']) modelo.pidenHerramienta.add(`agente-${n}`)
    await paso($, HAIKU, 'high', 'agente-A')
    await paso($, HAIKU, 'high', 'agente-B')
    await paso($, HAIKU, 'high', 'agente-C')

    return { ui, motor, modelo, abrir, vuelos }
  }

  test('la fila de los exploradores lleva un solo glifo de actividad con « xN» por explorador en curso y baja a x0', async ($, on) => {
    const { ui, modelo, abrir, vuelos } = await explorando($, on)
    await paso($, HAIKU, 'high')

    // Fila unida: un solo glifo de actividad en warning y « x3» (los tres exploradores en curso), antes de las cifras.
    let fila = await cuadradosDe(ui, FILA_EXPLORADOR)
    expect(fila).toEqual({ colores: ['warning'], x: ' x3', total: true })

    // Otra petición del subagente en vuelo: el glifo de actividad único va en verde y la cuenta sigue en x3.
    const abrirPeticion = modelo.detener('agente-A')
    const peticion = paso($, HAIKU, 'high', 'agente-A')
    await esperar()
    fila = await cuadradosDe(ui, FILA_EXPLORADOR)
    expect(fila).toEqual({ colores: ['success'], x: ' x3', total: true })

    abrir.B()
    await vuelos.B
    await finales($, modelo, ['B'])
    expect(await cuadradosDe(ui, FILA_EXPLORADOR)).toMatchObject({ colores: ['success'], x: ' x2' })

    // La cuenta baja a x0 con las respuestas finales: la de C y la petición en vuelo de A.
    abrir.A()
    abrir.C()
    await Promise.all([vuelos.A, vuelos.C])
    modelo.pidenHerramienta.delete('agente-A')
    await finales($, modelo, ['C'])
    expect(await cuadradosDe(ui, FILA_EXPLORADOR)).toMatchObject({ colores: ['success'], x: ' x1' })

    abrirPeticion()
    await peticion
    expect(await cuadradosDe(ui, FILA_EXPLORADOR)).toMatchObject({ colores: ['subtle'], x: ' x0' })
    await ui.unmount()
  })

  test('la fila unida lleva un solo glifo de actividad con el estado del conjunto: activo gana a espera', async ($, on) => {
    const { ui, modelo, abrir, vuelos } = await explorando($, on)
    await paso($, HAIKU, 'high')
    expect(await cuadradosDe(ui, FILA_EXPLORADOR)).toMatchObject({ colores: ['warning'], x: ' x3' })

    // El principal en vuelo: el glifo de actividad único en success.
    const abrirPrincipal = modelo.detener('principal')
    const enCurso = paso($, HAIKU, 'high')
    await esperar()
    expect(await cuadradosDe(ui, FILA_EXPLORADOR)).toMatchObject({ colores: ['success'], x: ' x3' })
    abrirPrincipal()
    await enCurso

    // El principal pide una herramienta (espera) mientras un explorador sigue en vuelo: un glifo de actividad verde, no dos.
    modelo.pidenHerramienta.add('principal')
    await paso($, HAIKU, 'high')
    const abrirSub = modelo.detener('agente-A')
    const sub = paso($, HAIKU, 'high', 'agente-A')
    await esperar()
    expect(await cuadradosDe(ui, FILA_EXPLORADOR)).toMatchObject({ colores: ['success'], x: ' x3' })

    // Al acabar el subagente queda la espera del principal.
    abrirSub()
    await sub
    expect(await cuadradosDe(ui, FILA_EXPLORADOR)).toMatchObject({ colores: ['warning'], x: ' x3' })

    abrir.A()
    abrir.B()
    abrir.C()
    await Promise.all(Object.values(vuelos))
    await ui.unmount()
  })

  test('glifo de actividad: con 3 exploradores y 1 petición en vuelo, uno solo en success en toda la sesión', async ($, on) => {
    const { ui, modelo, abrir, vuelos } = await explorando($, on)
    await paso($, HAIKU, 'high')

    const abrirPeticion = modelo.detener('agente-A')
    const peticion = paso($, HAIKU, 'high', 'agente-A')
    await esperar()

    expect((await ui.findAll({ type: 'Text' })).filter(t => /^ [●◐○]$/.test(t.text ?? '')).map(t => t.props.color)).toEqual(['success'])
    expect(await cuadradosDe(ui, FILA_EXPLORADOR)).toMatchObject({ x: ' x3' })

    abrirPeticion()
    await peticion
    abrir.A()
    abrir.B()
    abrir.C()
    await Promise.all(Object.values(vuelos))
    await ui.unmount()
  })

  const SONNET = 'claude-sonnet-5-5'

  /**
   * El panel montado y el modelo respondiendo con el modelo que se le pide (la fila de un subagente sale del
   * modelo de su petición).
   */
  async function preparandoRevision($: Engine, on: On) {
    const motor = preparar(on)
    const terminan = new Set<string>()
    simularPasos(on, terminan)
    on('session.model', () => ({ value: 'claude-opus-5-5' }))
    on('settings.read', () => ({ value: {} }))
    on('command.register', () => ({ value: undefined }))
    on('session.start', (_$, e) => ({ cwd: e.cwd }))
    on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    await $.session.measure(MEDIDA)

    return { motor, terminan, ui: await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' }) }
  }

  /** Lanza tres revisores retenidos (R1, R2 y R3). */
  async function lanzandoRevisores($: Engine, motor: ReturnType<typeof preparar>) {
    const abrir = { R1: motor.detener('R1'), R2: motor.detener('R2'), R3: motor.detener('R3') }
    const vuelos = { R1: agente($, 'revisor', 'R1'), R2: agente($, 'revisor', 'R2'), R3: agente($, 'revisor', 'R3') }
    await esperar()
    await anotarLanzados($, motor, ['R1', 'R2', 'R3'], 'revisor')

    return { abrir, vuelos }
  }

  /** La primera respuesta de cada revisor: desde ahí tienen modelo·esfuerzo y cuentan en el « xN» de su fila. */
  async function respondenRevisores($: Engine, modelo: string) {
    await paso($, modelo, 'high', 'agente-R1')
    await paso($, modelo, 'high', 'agente-R2')
    await paso($, modelo, 'high', 'agente-R3')
  }

  test('la fila de los revisores lleva « xN» por revisor en curso y vuelve a x0', async ($, on) => {
    const { motor, ui, terminan } = await preparandoRevision($, on)
    const { abrir, vuelos } = await lanzandoRevisores($, motor)

    // Un revisor recién lanzado no cuenta hasta su primera respuesta (sin modelo todavía).
    await paso($, HAIKU, 'high', 'agente-R1')
    expect((await cuadradosDe(ui, FILA_EXPLORADOR)).x).toBe(' x1')
    await paso($, HAIKU, 'high', 'agente-R2')
    await paso($, HAIKU, 'high', 'agente-R3')
    expect(await cuadradosDe(ui, FILA_EXPLORADOR)).toMatchObject({ colores: ['warning'], x: ' x3' })

    abrir.R1()
    await vuelos.R1
    await terminar($, terminan, ['agente-R1'])
    expect((await cuadradosDe(ui, FILA_EXPLORADOR)).x).toBe(' x2')

    abrir.R2()
    abrir.R3()
    await Promise.all([vuelos.R2, vuelos.R3])
    await terminar($, terminan, ['agente-R2', 'agente-R3'])
    expect((await cuadradosDe(ui, FILA_EXPLORADOR)).x).toBe(' x0')
    await ui.unmount()
  })

  test('un revisor que falla también baja la cuenta', async ($, on) => {
    const { motor, ui, terminan } = await preparandoRevision($, on)
    const { abrir, vuelos } = await lanzandoRevisores($, motor)
    await respondenRevisores($, HAIKU)
    expect((await cuadradosDe(ui, FILA_EXPLORADOR)).x).toBe(' x3')

    // El revisor cae: el error llega intacto y su cuenta baja igual.
    motor.fallan.add('R1')
    abrir.R1()
    const error = await vuelos.R1.then(
      () => null,
      (err: unknown) => err,
    )
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).not.toMatch(/panel/)
    expect((await cuadradosDe(ui, FILA_EXPLORADOR)).x).toBe(' x2')

    abrir.R2()
    abrir.R3()
    await Promise.all([vuelos.R2, vuelos.R3])
    await terminar($, terminan, ['agente-R2', 'agente-R3'])
    expect((await cuadradosDe(ui, FILA_EXPLORADOR)).x).toBe(' x0')
    await ui.unmount()
  })

  test('con revisores en curso cada fila cuenta solo los agentes de su modelo·esfuerzo', async ($, on) => {
    const { motor, ui, terminan } = await preparandoRevision($, on)

    // La exploración con Haiku anota su fila.
    const abrirExp = { A: motor.detener('A'), B: motor.detener('B'), C: motor.detener('C') }
    const exploradores = { A: agente($, 'explorador', 'A'), B: agente($, 'explorador', 'B'), C: agente($, 'explorador', 'C') }
    await esperar()
    await anotarLanzados($, motor, ['A', 'B', 'C'], 'explorador')
    await paso($, HAIKU, 'high', 'agente-A')
    await paso($, HAIKU, 'high', 'agente-B')
    await paso($, HAIKU, 'high', 'agente-C')
    expect((await cuadradosDe(ui, FILA_EXPLORADOR)).x).toBe(' x3')

    abrirExp.A()
    abrirExp.B()
    abrirExp.C()
    await Promise.all(Object.values(exploradores))
    await terminar($, terminan, ['agente-A', 'agente-B', 'agente-C'])

    // Tres revisores con otro modelo: su fila cuenta tres y la de Haiku, ya sin exploradores en curso, vuelve a x0.
    const { abrir, vuelos } = await lanzandoRevisores($, motor)
    await respondenRevisores($, SONNET)
    // Con dos modelos las etiquetas salen alineadas en columnas.
    expect((await cuadradosDe(ui, 'Sonnet 5.5 high')).x).toBe(' x3')
    expect((await cuadradosDe(ui, 'Haiku  5.5 high')).x).toBe(' x0')

    abrir.R1()
    abrir.R2()
    abrir.R3()
    await Promise.all(Object.values(vuelos))
    await ui.unmount()
  })

  test('sin tope de cinco: con cinco y con seis exploradores en curso la fila dice x5 y x6', async ($, on) => {
    const { ui, motor, modelo, abrir, vuelos } = await explorando($, on)
    for (const n of ['D', 'E', 'F']) modelo.pidenHerramienta.add(`agente-${n}`)
    const abrirD = motor.detener('D')
    const abrirE = motor.detener('E')
    const extra = [agente($, 'explorador', 'D'), agente($, 'explorador', 'E')]
    await esperar()
    await anotarLanzados($, motor, ['D', 'E'], 'explorador')
    await paso($, HAIKU, 'high', 'agente-D')
    await paso($, HAIKU, 'high', 'agente-E')
    expect((await cuadradosDe(ui, FILA_EXPLORADOR)).x).toBe(' x5')

    const abrirF = motor.detener('F')
    extra.push(agente($, 'explorador', 'F'))
    await esperar()
    await anotarLanzados($, motor, ['F'], 'explorador')
    await paso($, HAIKU, 'high', 'agente-F')
    expect((await cuadradosDe(ui, FILA_EXPLORADOR)).x).toBe(' x6')

    abrirD()
    abrirE()
    abrirF()
    abrir.A()
    abrir.B()
    abrir.C()
    await Promise.all([...Object.values(vuelos), ...extra])
    await ui.unmount()
  })

  test('la cuenta « xN» sobrevive a session.start y a un session.end que no es /clear', async ($, on) => {
    const { ui, abrir, vuelos } = await explorando($, on)
    expect((await cuadradosDe(ui, FILA_EXPLORADOR)).x).toBe(' x3')

    // Un /reload-plugins a mitad de la exploración repite session.start: los agentes anotados siguen.
    await $.session.start({ cwd: 'D:\\GitHub-Personal\\mods-claude' })
    expect((await cuadradosDe(ui, FILA_EXPLORADOR)).x).toBe(' x3')

    // session.end sin /clear no vacía los agentes (la lista es la misma que ve la pestaña «Agentes»).
    await $.session.end({ reason: 'other', sessionId: 's1', resume: { id: 's1' } })
    expect((await cuadradosDe(ui, FILA_EXPLORADOR)).x).toBe(' x3')

    abrir.A()
    abrir.B()
    abrir.C()
    await Promise.all(Object.values(vuelos))
    await ui.unmount()
  })

  test('si el turno del hilo principal termina con exploradores en vuelo, la fila sigue contándolos', async ($, on) => {
    const { ui, abrir, vuelos } = await explorando($, on)
    expect((await cuadradosDe(ui, FILA_EXPLORADOR)).x).toBe(' x3')

    await $.turn.complete(respuesta('listo'))
    expect((await cuadradosDe(ui, FILA_EXPLORADOR)).x).toBe(' x3')

    abrir.A()
    abrir.B()
    abrir.C()
    await Promise.all(Object.values(vuelos))
    await ui.unmount()
  })

  /**
   * Como `explorando`, pero el modelo responde con el que se le pide (la fila principal y la de subagente
   * pueden ser de modelos distintos) y el panel se monta con el ancho dado.
   */
  async function alineando($: Engine, on: On, pane: typeof PANE | typeof PANE_ANCHO) {
    const motor = preparar(on)
    const terminan = new Set<string>()
    simularPasos(on, terminan)
    on('session.model', () => ({ value: 'claude-opus-5-5' }))
    on('settings.read', () => ({ value: {} }))
    on('command.register', () => ({ value: undefined }))
    on('session.start', (_$, e) => ({ cwd: e.cwd }))
    on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...pane, surface: 'terminal' })
    const abrir = { A: motor.detener('A'), B: motor.detener('B'), C: motor.detener('C') }
    const vuelos = { A: agente($, 'explorador', 'A'), B: agente($, 'explorador', 'B'), C: agente($, 'explorador', 'C') }
    await esperar()
    await anotarLanzados($, motor, ['A', 'B', 'C'], 'explorador')
    await paso($, 'claude-haiku-5-5', 'high', 'agente-A')
    await paso($, 'claude-haiku-5-5', 'high', 'agente-B')
    await paso($, 'claude-haiku-5-5', 'high', 'agente-C')
    await paso($, 'claude-sonnet-5-5', 'high')

    return { ui, abrir, vuelos, terminan }
  }

  /** La respuesta final de esos subagentes (los de `preparandoRevision` y `alineando`), con el modelo dado. */
  async function terminar($: Engine, terminan: Set<string>, ids: string[], m = HAIKU) {
    for (const id of ids) {
      terminan.add(id)
      await paso($, m, 'high', id)
    }
  }

  /** Cada fila de «Esta sesión»: su etiqueta, cuántos glifos de actividad lleva, su « xN», si tras ellos viene el total y el color de su barra. */
  const filasDeSesion = async (ui: Ui) => {
    const arbol = await ui.findAll({})
    const ses = arbol.findIndex(n => n.type === 'Text' && n.text === 'SESIÓN  ')
    const dentro = arbol.slice(ses)

    return dentro.flatMap((n, i) => {
      if (n.type !== 'Text' || /^ [●◐○]$/.test(n.text ?? '') || !/^ [●◐○]$/.test(dentro[i + 1]?.text ?? '')) return []

      let j = i + 1
      while (dentro[j]?.type === 'Text' && /^ [●◐○]$/.test(dentro[j]?.text ?? '')) j++
      const cuadrados = j - i - 1
      const x = /^ x\d+$/.test(dentro[j]?.text ?? '') ? dentro[j++]?.text : undefined

      return [
        {
          etiqueta: n.text ?? '',
          cuadrados,
          x,
          total: /^ *\d/.test(dentro[j]?.text ?? ''),
          barra: dentro.slice(j).find(esBarraDeFila)?.props.color,
        },
      ]
    })
  }

  test('Esta sesión alinea las filas y los glifos de actividad empiezan en la misma columna', async ($, on) => {
    const { ui, abrir, vuelos, terminan } = await alineando($, on, PANE_ANCHO)

    // Con 3 exploradores en curso: cada fila lleva un solo glifo de actividad; la de subagente dice x3 y la principal x0, tras etiquetas del mismo largo.
    let filas = await filasDeSesion(ui)
    expect(filas.map(f => f.etiqueta).sort()).toEqual(['Haiku  5.5 high', 'Sonnet 5.5 high'])
    expect(filas.map(f => f.etiqueta.length)).toEqual([15, 15])
    expect(filas.map(f => f.cuadrados)).toEqual([1, 1])
    expect(filas.every(f => f.total)).toBe(true)
    expect(filas.find(f => f.etiqueta === 'Haiku  5.5 high')?.x).toBe(' x3')
    expect(filas.find(f => f.etiqueta === 'Sonnet 5.5 high')?.x).toBe(' x0')

    // Sin exploradores en curso: x0 en cada fila y las mismas etiquetas.
    abrir.A()
    abrir.B()
    abrir.C()
    await Promise.all(Object.values(vuelos))
    await terminar($, terminan, ['agente-A', 'agente-B', 'agente-C'], 'claude-haiku-5-5')
    filas = await filasDeSesion(ui)
    expect(filas.map(f => f.etiqueta).sort()).toEqual(['Haiku  5.5 high', 'Sonnet 5.5 high'])
    expect(filas.map(f => f.etiqueta.length)).toEqual([15, 15])
    expect(filas.map(f => f.x)).toEqual([' x0', ' x0'])
    await ui.unmount()
  })

  test('Esta sesión junta principal y subagentes del mismo modelo·esfuerzo en una fila', async ($, on) => {
    const { ui, abrir, vuelos } = await alineando($, on, PANE_ANCHO)
    await paso($, 'claude-haiku-5-5', 'high')

    const filas = await filasDeSesion(ui)
    const haiku = filas.filter(f => f.etiqueta === 'Haiku  5.5 high')
    // Una sola etiqueta y una sola fila: un solo glifo de actividad con x3 (los tres exploradores en curso).
    expect(filas.filter(f => f.etiqueta.startsWith('Haiku'))).toHaveLength(1)
    expect(haiku).toHaveLength(1)
    expect(haiku[0]?.cuadrados).toBe(1)
    expect(haiku[0]?.x).toBe(' x3')
    // El tramo del hilo principal (`claude`) va antes que el de subagentes.
    expect(haiku[0]?.barra).toBe('claude')
    expect(filas.some(f => f.etiqueta.includes('sub'))).toBe(false)
    expect(filas.find(f => f.etiqueta.startsWith('Sonnet'))?.barra).toBe('claude')

    abrir.A()
    abrir.B()
    abrir.C()
    await Promise.all(Object.values(vuelos))
    await ui.unmount()
  })

  test('con 32 columnas las etiquetas se acortan al presupuesto y las cifras de total siguen apareciendo', async ($, on) => {
    const { ui, abrir, vuelos } = await alineando($, on, PANE)

    // Presupuesto: 32 − 14 de cifras − 5 del sufijo « ● x3» = 13 columnas para la etiqueta.
    const filas = await filasDeSesion(ui)
    expect(filas.map(f => f.etiqueta).sort()).toEqual(['Haiku  5.5 h…', 'Sonnet 5.5 h…'])
    expect(filas.map(f => f.etiqueta.length)).toEqual([13, 13])
    expect(filas.every(f => f.total)).toBe(true)
    const textos = await textosDe(ui)
    expect(textos).toContain('   100k')

    abrir.A()
    abrir.B()
    abrir.C()
    await Promise.all(Object.values(vuelos))
    await ui.unmount()
  })
})

describe('límites', () => {
  /** El motor bajo el panel: `node` responde la carpeta personal; `llamadas.node` cuenta cuántas veces se pidió. */
  function motorLimites(on: On) {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    on('session.id', () => ({ value: 's1' }))
    motorStore(on)
    const llamadas = { node: 0 }
    on('process.run', () => {
      llamadas.node++

      return { value: { exitCode: 0, stdout: 'C:\\Users\\x\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    })

    return { llamadas }
  }

  test('cada medición escribe el snapshot de límites en la carpeta de la cuenta, sin repetirlo si no cambió', async ($, on) => {
    const { llamadas } = motorLimites(on)
    const config = { valor: 'C:\\Users\\x\\.claude-cuenta2' as string | undefined }
    on('env.get', () => ({ value: config.valor }))
    const escritos: { path: string; text: string }[] = []
    on('fs.write', (_$, e) => {
      escritos.push({ path: e.path, text: e.text })

      return { value: undefined }
    })

    await $.session.measure(MEDIDA)
    await esperar()
    expect(escritos).toHaveLength(1)
    expect(escritos[0]?.path).toBe('C:\\Users\\x\\.claude-cuenta2\\qcc-limites.json')
    expect(JSON.parse(escritos[0]?.text ?? '')).toEqual({
      t: new Date(AHORA).toISOString(),
      seven_day: { pct: 61, resetsAt: '2026-10-11T12:00:00Z' },
      five_hour: { pct: 23, resetsAt: '2026-10-09T17:10:00Z' },
    })
    // Los mismos límites en el mismo minuto: no se reescribe.
    await $.session.measure(MEDIDA)
    await esperar()
    expect(escritos).toHaveLength(1)
    // Cambió el % de 5 h: se escribe; sin CLAUDE_CONFIG_DIR va a `<home>/.claude`.
    config.valor = undefined
    await $.session.measure({ ...MEDIDA, rateLimits: [{ kind: 'five_hour', percentUsed: 24, resetsAt: '2026-10-09T17:10:00Z' }] })
    await esperar()
    expect(escritos.map(e => e.path)).toEqual(['C:\\Users\\x\\.claude-cuenta2\\qcc-limites.json', 'C:\\Users\\x\\.claude\\qcc-limites.json'])
    expect(JSON.parse(escritos[1]?.text ?? '')).toEqual({ t: new Date(AHORA).toISOString(), five_hour: { pct: 24, resetsAt: '2026-10-09T17:10:00Z' } })
    expect(llamadas.node).toBe(1)
    // Sin límites (sin suscripción o antes de la 1.ª respuesta) no se escribe nada: /impl anota «s/d».
    await $.session.measure({ ...MEDIDA, rateLimits: [] })
    await esperar()
    expect(escritos).toHaveLength(2)
  })

  test('si la medida no se puede guardar, los límites se escriben igual', async ($, on) => {
    motorLimites(on)
    on('env.get', () => ({ value: 'C:\\Users\\x\\.claude-cuenta3' }))
    const escritos: { path: string; text: string }[] = []
    on('fs.write', (_$, e) => {
      escritos.push({ path: e.path, text: e.text })

      return { value: undefined }
    })
    const fallos = { n: 0 }
    on('state.set', (_$, e, next) => {
      if (e.plugin === 'panel' && e.key === 'medida') {
        fallos.n++
        // Un hook que lanza el motor lo salta; con una versión vieja `update` rechaza.
        return { value: { isSet: false, version: 99 } }
      }

      return next(e)
    })

    const r = await $.session.measure({ ...MEDIDA, rateLimits: [{ kind: 'five_hour', percentUsed: 37, resetsAt: '2026-10-09T17:10:00Z' }] })
    await esperar()
    expect(fallos.n).toBeGreaterThan(0)
    expect(escritos).toHaveLength(1)
    expect(escritos[0]?.path).toBe('C:\\Users\\x\\.claude-cuenta3\\qcc-limites.json')
    expect(JSON.parse(escritos[0]?.text ?? '')).toMatchObject({ five_hour: { pct: 37 } })
    expect(r.changed).toEqual(['context', 'rateLimits'])
  })

  test('snapshotLimites y rutaLimites: el archivo que lee /impl, en la carpeta de la cuenta', () => {
    const t = Date.parse('2026-11-10T12:00:00.000Z')
    expect(snapshotLimites(MEDIDA.rateLimits, t)).toEqual({
      t: '2026-11-10T12:00:00.000Z',
      seven_day: { pct: 61, resetsAt: '2026-10-11T12:00:00Z' },
      five_hour: { pct: 23, resetsAt: '2026-10-09T17:10:00Z' },
    })
    // Cada ventana por separado; el límite de gasto no va; sin ninguna, null (nunca ceros).
    expect(snapshotLimites([{ kind: 'five_hour', percentUsed: 7.5 }, { kind: 'spend_limit', percentUsed: 120 }], t)).toEqual({ t: '2026-11-10T12:00:00.000Z', five_hour: { pct: 7.5, resetsAt: undefined } })
    expect(snapshotLimites([], t)).toBeNull()
    expect(snapshotLimites([{ kind: 'spend_limit', percentUsed: 3 }], t)).toBeNull()
    expect(rutaLimites('C:\\Users\\x', 'C:\\Users\\x\\.claude-cuenta1\\')).toBe('C:\\Users\\x\\.claude-cuenta1\\qcc-limites.json')
    expect(rutaLimites('C:\\Users\\x')).toBe('C:\\Users\\x\\.claude\\qcc-limites.json')
    expect(rutaLimites('/home/x/', '')).toBe('/home/x/.claude/qcc-limites.json')
    expect(rutaLimites('', '/cfg/b')).toBe('/cfg/b/qcc-limites.json')
    expect(rutaLimites('  ')).toBeNull()
  })

  test('límite vencido con otro vigente: la cifra vencida es «—» en subtle, el borde sigue al vigente y el título va en success', async ($, on) => {
    motorLimites(on)
    await $.session.measure({
      ...MEDIDA,
      rateLimits: [
        { kind: 'five_hour', percentUsed: 100, resetsAt: '2026-10-09T14:00:00Z' },
        { kind: 'seven_day', percentUsed: 20, resetsAt: '2026-10-11T12:00:00Z' },
      ],
    })

    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    const arbol = await ui.findAll({})
    const cinco = arbol.findIndex(n => n.type === 'Box' && n.key === 'limite-five_hour')
    const semana = arbol.findIndex(n => n.type === 'Box' && n.key === 'limite-seven_day')
    const filaCinco = arbol.slice(cinco + 1, semana).filter(n => n.type === 'Text')
    const filaSemana = arbol.slice(semana + 1).filter(n => n.type === 'Text')

    expect(filaCinco[0]?.text).toBe('5h    ')
    expect(filaCinco[1]?.text).toBe(barra(0, 12))
    expect(filaCinco[1]?.props.backgroundColor).toBe(FONDO_VACIO)
    expect(filaCinco.find(n => n.text === '   —')?.props.color).toBe('subtle')
    expect(filaCinco.find(n => n.text === ' ya reinició')?.props.dimColor).toBe(true)
    expect(filaCinco.some(n => (n.text ?? '').includes('100%'))).toBe(false)

    expect(filaSemana[0]?.text).toBe('sem   ')
    expect(filaSemana.find(n => n.text === ' 20%')?.props.color).toBe('success')
    expect(filaSemana.some(n => n.text === ' 1 d 21 h')).toBe(true)
    expect(arbol.find(n => n.type === 'Text' && n.text === 'LÍMITES')?.props.color).toBe('success')
    expect(arbol.find(n => n.type === 'Box' && n.key === 'tarjeta-limites')?.props.borderColor).toBe('success')
    await ui.unmount()
  })

  test('todos los límites vencidos: el título y el borde de LÍMITES van en subtle', async ($, on) => {
    motorLimites(on)
    await $.session.measure({
      ...MEDIDA,
      rateLimits: [
        { kind: 'five_hour', percentUsed: 100, resetsAt: '2026-10-09T14:00:00Z' },
        { kind: 'seven_day', percentUsed: 20, resetsAt: '2026-10-09T14:30:00Z' },
      ],
    })

    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    const arbol = await ui.findAll({})

    expect(arbol.find(n => n.type === 'Text' && n.text === 'LÍMITES')?.props.color).toBe('subtle')
    expect(arbol.find(n => n.type === 'Box' && n.key === 'tarjeta-limites')?.props.borderColor).toBe('subtle')
    expect(arbol.filter(n => n.type === 'Text' && n.text === '   —').every(n => n.props.color === 'subtle')).toBe(true)
    await ui.unmount()
  })

  test('en línea: un límite vencido muestra «—» y «(ya reinició)», y el semanal conserva su cuenta', async ($, on) => {
    motorLimites(on)
    await $.session.measure({
      ...MEDIDA,
      rateLimits: [
        { kind: 'five_hour', percentUsed: 100, resetsAt: '2026-10-09T14:00:00Z' },
        { kind: 'seven_day', percentUsed: 20, resetsAt: '2026-10-11T12:00:00Z' },
      ],
    })

    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, placement: 'inline' }, surface: 'terminal' })
    const fila = await ui.find({ type: 'Text', text: /ctx 54%/ })

    expect(fila?.text).toContain('5h — (ya reinició)')
    expect(fila?.text).not.toContain('100%')
    expect(fila?.text).toContain('sem 20% (en 1 d 21 h)')

    const arbol = await ui.findAll({})
    const guion = arbol.find(n => n.type === 'Text' && n.text === '—')

    expect(guion?.props.color).toBe('subtle')
    await ui.unmount()
  })
})

describe('caché del prompt (puro)', () => {
  const T = 1_000_000
  const usoDe = (input: number, leidos: number, escritos: number) => ({
    input_tokens: input,
    output_tokens: 50,
    cache_read_input_tokens: leidos,
    cache_creation_input_tokens: escritos,
  })

  test('anotarCache acumula leídos y entrada, guarda la hora y no muta', () => {
    expect(TTL_CACHE_MS).toBe(300_000)

    const primero = anotarCache(null, usoDe(1_000, 90_000, 7_000), T)
    expect(primero).toEqual({ leidos: 90_000, entrada: 98_000, t: T })

    const copia: Cache = { ...primero! }
    expect(anotarCache(primero, usoDe(500, 1_500, 0), T + 60_000)).toEqual({ leidos: 91_500, entrada: 100_000, t: T + 60_000 })
    expect(primero).toEqual(copia)
  })

  test('anotarCache ignora campos ausentes, NaN o negativos y una respuesta sin entrada deja el caché igual', () => {
    const mal = { input_tokens: 100, output_tokens: 5, cache_read_input_tokens: Number.NaN, cache_creation_input_tokens: -5 }
    expect(anotarCache(null, mal, T)).toEqual({ leidos: 0, entrada: 100, t: T })

    const faltan = { output_tokens: 9 } as unknown as Parameters<typeof anotarCache>[1]
    expect(anotarCache(null, faltan, T)).toBeNull()

    const antes: Cache = { leidos: 10, entrada: 20, t: 5 }
    expect(anotarCache(antes, usoDe(0, -1, Number.NaN), T)).toBe(antes)
  })

  test('restante: ms hasta el vencimiento, 0 si venció y null sin dato', () => {
    const c: Cache = { leidos: 1, entrada: 2, t: 1_000 }
    expect(restante(null, 5_000)).toBeNull()
    expect(restante(undefined, 5_000)).toBeNull()
    expect(restante(c, 1_000)).toBe(300_000)
    expect(restante(c, 181_000)).toBe(120_000)
    expect(restante(c, 301_000)).toBe(0)
    expect(restante(c, 400_000)).toBe(0)
  })

  test('tasaAciertos: 0 a 100 redondeado y null sin entrada', () => {
    expect(tasaAciertos(null)).toBeNull()
    expect(tasaAciertos(undefined)).toBeNull()
    expect(tasaAciertos({ leidos: 0, entrada: 0, t: 1 })).toBeNull()
    expect(tasaAciertos({ leidos: 90_000, entrada: 98_000, t: 1 })).toBe(92)
    expect(tasaAciertos({ leidos: 0, entrada: 100, t: 1 })).toBe(0)
    expect(tasaAciertos({ leidos: 100, entrada: 100, t: 1 })).toBe(100)
    expect(tasaAciertos({ leidos: 1, entrada: 3, t: 1 })).toBe(33)
  })

  test('anotarCache: escritura de 1 h fija ttl de 1 h y restante lo respeta; solo de 5 min fija 5 min', () => {
    expect(TTL_CACHE_1H_MS).toBe(3_600_000)

    const deUnaHora = anotarCache(null, { ...usoDe(1_000, 90_000, 7_000), cache_creation: { ephemeral_1h_input_tokens: 100 } }, T)
    expect(deUnaHora).toEqual({ leidos: 90_000, entrada: 98_000, t: T, ttl: 3_600_000 })
    expect(deUnaHora!.ttl).toBe(TTL_CACHE_1H_MS)
    expect(restante(deUnaHora, T + 6 * 60_000)).toBe(3_240_000)

    const soloCinco = anotarCache(null, { ...usoDe(1_000, 90_000, 7_000), cache_creation: { ephemeral_5m_input_tokens: 100, ephemeral_1h_input_tokens: 0 } }, T)
    expect(soloCinco!.ttl).toBe(TTL_CACHE_MS)
    expect(restante(soloCinco, T + 180_000)).toBe(120_000)
  })

  test('anotarCache: una respuesta posterior sin escritura conserva el ttl de 1 h', () => {
    const deUnaHora = anotarCache(null, { ...usoDe(1_000, 90_000, 7_000), cache_creation: { ephemeral_1h_input_tokens: 100 } }, T)
    const sinDesglose = anotarCache(deUnaHora, usoDe(500, 1_500, 0), T + 60_000)
    expect(sinDesglose!.ttl).toBe(3_600_000)
    const ambosCero = anotarCache(deUnaHora, { ...usoDe(500, 1_500, 0), cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 } }, T + 60_000)
    expect(ambosCero!.ttl).toBe(3_600_000)
  })

  test('anotarCache: sin cache_creation omite la clave ttl', () => {
    const r = anotarCache(null, usoDe(1_000, 90_000, 7_000), T)
    expect(r).toEqual({ leidos: 90_000, entrada: 98_000, t: T })
    expect('ttl' in r!).toBe(false)
    // Un uso con cache_creation en 0 tampoco la añade.
    const cero = anotarCache(null, { ...usoDe(1_000, 90_000, 7_000), cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 } }, T)
    expect('ttl' in cero!).toBe(false)
  })

  test('decidirAvisoContexto: avisa una vez a los 80 y otra a los 95, y rearma bajo 80', () => {
    const A80 = 'El contexto pasó del 80 %: conviene compactar pronto.'
    const A95 = 'El contexto pasó del 95 %: compacta o haz /clear antes de seguir.'
    const casos: [0 | 80 | 95, number | undefined, string | null, 0 | 80 | 95][] = [
      [0, undefined, null, 0],
      [80, undefined, null, 80],
      [95, Number.NaN, null, 95],
      [0, 79, null, 0],
      [0, 80, A80, 80],
      [0, 94.9, A80, 80],
      [80, 85, null, 80],
      [80, 95, A95, 95],
      [0, 96, A95, 95],
      [95, 100, null, 95],
      [95, 90, null, 95],
      [95, 79.9, null, 0],
      [80, 50, null, 0],
    ]

    for (const [antes, p, aviso, despues] of casos) {
      expect(decidirAvisoContexto(antes, p)).toEqual({ aviso, avisado: despues })
    }
  })
})

describe('caché y contexto en el panel', () => {
  /** El motor bajo el panel con un reloj movible: `reloj.t` es la hora; `avisos` recoge los toasts. */
  function motor(on: On, toastFalla = false, extraUso: Record<string, unknown> = {}, inicial: Record<string, unknown> = {}) {
    const reloj = { t: AHORA }
    const avisos: string[] = []
    const desgloseUso: { valor: SessionContextBreakdown | undefined } = { valor: undefined }
    on('clock.now', () => ({ value: reloj.t }))
    on('clock.every', () => ({ value: undefined }))
    on('clock.after', () => ({ value: undefined }))
    motorMide(on)
    on('session.usage', (_$, e) => {
      const breakdown =
        e.breakdown === undefined || desgloseUso.valor === undefined
          ? undefined
          : e.breakdown === 'full'
            ? {
                ...desgloseUso.valor,
                categories: desgloseUso.valor.categories.map(c => (c.name === 'Messages' ? { ...c, tokens: 50_000 } : c)),
              }
            : desgloseUso.valor

      return {
        value: {
          startedAt: 0,
          context: { ...MEDIDA.context, ...(breakdown === undefined ? {} : { breakdown }) },
          rateLimits: MEDIDA.rateLimits,
        },
      }
    })
    motorStore(on, inicial)
    on('session.id', () => ({ value: 's1' }))
    on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
    motorResponde(on, 'claude-opus-5-5', extraUso)
    on('ui.toast', (_$, e) => {
      if (toastFalla) throw new Error('sin toast')
      avisos.push(e.text)

      return { value: undefined }
    })

    return { reloj, avisos, desgloseUso }
  }

  const medirPorcentaje = ($: Engine, percent: number) => $.session.measure({ ...MEDIDA, context: { ...MEDIDA.context, percent } })
  const conMensajes = (tokens: number): SessionContextBreakdown => ({
    ...DESGLOSE,
    categories: DESGLOSE.categories.map(c => (c.name === 'Messages' ? { ...c, tokens } : c)),
  })

  test('en línea: el % de contexto es el del panel si hay desglose y reserva', async ($, on) => {
    const { desgloseUso } = motor(on)
    const enLinea = async (valor: string) => {
      const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, placement: 'inline' }, surface: 'terminal' })
      const nodo = (await ui.findAll({ type: 'Text' })).find(n => n.text === valor)
      await ui.unmount()

      return { texto: nodo?.text, color: nodo?.props.color }
    }

    desgloseUso.valor = DESGLOSE
    await $.session.measure(MEDIDA)
    expect(await enLinea('54%')).toEqual({ texto: '54%', color: 'success' })

    desgloseUso.valor = {
      ...DESGLOSE,
      categories: DESGLOSE.categories.filter(c => c.name !== 'Autocompact buffer'),
    }
    await $.session.measure(MEDIDA)
    expect(await enLinea('48%')).toEqual({ texto: '48%', color: 'success' })

    desgloseUso.valor = conMensajes(81_540)
    await $.session.measure(MEDIDA)
    expect(await enLinea('72%')).toEqual({ texto: '72%', color: 'warning' })

    desgloseUso.valor = conMensajes(69_850)
    await $.session.measure(MEDIDA)
    expect(await enLinea('65%')).toEqual({ texto: '65%', color: 'success' })
  })

  /** El texto y el color de la línea del caché en Inicio. */
  async function lineaCache($: Engine) {
    const ui = await $.ui.mount({ ...PANE_40, surface: 'terminal' })
    const nodo = await ui.find({ type: 'Text', text: /caché/ })
    await ui.unmount()

    return { texto: nodo?.text, color: nodo?.props.color }
  }

  test('la línea del caché: sin dato, tras la respuesta del hilo principal (no la del subagente), con su cuenta regresiva y colores', async ($, on) => {
    const { reloj } = motor(on)
    await $.session.measure(MEDIDA)

    expect((await lineaCache($)).texto).toBe('caché: tras la 1.ª respuesta')

    // Un subagente no mueve el caché del hilo principal.
    await paso($, 'claude-opus-5-5', 'medium', 'agente-1')
    expect((await lineaCache($)).texto).toBe('caché: tras la 1.ª respuesta')

    await paso($, 'claude-opus-5-5', 'medium')
    expect(await lineaCache($)).toEqual({ texto: 'caché ⏱  en 5 min · aciertos 92 %', color: 'success' })

    reloj.t = AHORA + 120_000
    expect(await lineaCache($)).toEqual({ texto: 'caché ⏱  en 3 min · aciertos 92 %', color: 'success' })

    reloj.t = AHORA + 250_000
    expect(await lineaCache($)).toEqual({ texto: 'caché ⏱  <1 min · aciertos 92 %', color: 'warning' })

    reloj.t = AHORA + 300_000
    expect(await lineaCache($)).toEqual({ texto: 'caché vencido · aciertos 92 %', color: 'error' })

    // /clear borra el caché de la sesión que termina.
    await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
    expect((await lineaCache($)).texto).toBe('caché: tras la 1.ª respuesta')
  })

  test('la línea del caché: con escritura de 1 h, a los 6 min quedan 54 min y no está vencido', async ($, on) => {
    const { reloj } = motor(on, false, { cache_creation: { ephemeral_1h_input_tokens: 7_000 } })
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'medium')

    reloj.t = AHORA + 6 * 60_000
    const linea = await lineaCache($)
    expect(linea).toEqual({ texto: 'caché ⏱  en 54 min · aciertos 92 %', color: 'success' })
    expect(linea.texto).not.toContain('caché vencido')
  })

  test('toasts de contexto: una vez a los 80 %, otra a los 95 %, y se rearman bajo 80 %', async ($, on) => {
    const { avisos } = motor(on)
    const A80 = 'El contexto pasó del 80 %: conviene compactar pronto.'
    const A95 = 'El contexto pasó del 95 %: compacta o haz /clear antes de seguir.'

    await medirPorcentaje($, 79)
    expect(avisos).toEqual([])
    await medirPorcentaje($, 80)
    await medirPorcentaje($, 90)
    expect(avisos).toEqual([A80])
    await medirPorcentaje($, 95)
    await medirPorcentaje($, 99)
    await medirPorcentaje($, 85)
    expect(avisos).toEqual([A80, A95])

    await medirPorcentaje($, 79)
    await medirPorcentaje($, 96)
    expect(avisos).toEqual([A80, A95, A95])
  })

  test('toasts de contexto: una medición sin porcentaje ni avisa ni rearma', async ($, on) => {
    const { avisos } = motor(on)
    await medirPorcentaje($, 85)
    await $.session.measure({ context: { window: 200_000 }, rateLimits: [], changed: ['context'] })
    await medirPorcentaje($, 86)
    expect(avisos).toHaveLength(1)
  })

  test('un toast que falla no rompe la medición', async ($, on) => {
    const hora = Math.floor(AHORA / 3_600_000) * 3_600_000
    motor(on, true, {}, { 'uso:s1': { [hora]: { [clave('claude-opus-5-5', 'high')]: [200_000, 100_000, 0, 0] } } })

    const uiAntes = await $.ui.mount({ ...PANE_40, surface: 'terminal' })
    const textosAntes = (await uiAntes.findAll({ type: 'Text' })).map(t => t.text ?? '')
    expect(textosAntes.map(t => t.trimEnd())).not.toContain('Opus 5.5 high')
    await uiAntes.unmount()

    await medirPorcentaje($, 96)

    const ui = await $.ui.mount({ ...PANE_40, surface: 'terminal' })
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    expect(textos.map(t => t.trimEnd())).toContain('Opus 5.5 high')
    const ses = textos.indexOf('SESIÓN  ')
    expect(ses).toBeGreaterThan(-1)
    expect(textos.slice(ses).some(t => t.includes('300k'))).toBe(true)
    await ui.unmount()
  })

  test('toasts de contexto: con desglose usan el porcentaje sobre lo que cabe antes de compactar', async ($, on) => {
    const { avisos, desgloseUso } = motor(on)
    desgloseUso.valor = DESGLOSE
    const A80 = 'El contexto pasó del 80 %: conviene compactar pronto.'
    const A95 = 'El contexto pasó del 95 %: compacta o haz /clear antes de seguir.'

    desgloseUso.valor = conMensajes(94_900)
    await medirPorcentaje($, 67)
    expect(avisos).toEqual([A80])

    desgloseUso.valor = conMensajes(119_950)
    await medirPorcentaje($, 79)
    expect(avisos).toEqual([A80, A95])

    desgloseUso.valor = conMensajes(51_400)
    await medirPorcentaje($, 45)
    expect(avisos).toEqual([A80, A95])

    desgloseUso.valor = conMensajes(94_900)
    await medirPorcentaje($, 67)
    expect(avisos).toEqual([A80, A95, A80])
  })

  test('toasts de contexto: con desglose activo, una medición sin percent ni avisa ni rearma', async ($, on) => {
    const { avisos, desgloseUso } = motor(on)
    const A80 = 'El contexto pasó del 80 %: conviene compactar pronto.'

    desgloseUso.valor = conMensajes(94_900)
    await medirPorcentaje($, 67)
    expect(avisos).toEqual([A80])

    desgloseUso.valor = conMensajes(51_400)
    await $.session.measure({ context: { window: 200_000 }, rateLimits: [], changed: ['context'] })

    desgloseUso.valor = conMensajes(94_900)
    await medirPorcentaje($, 67)
    expect(avisos).toEqual([A80])
  })

  test('toasts de contexto: un desglose sin reserva usa percent', async ($, on) => {
    const { avisos, desgloseUso } = motor(on)
    const A80 = 'El contexto pasó del 80 %: conviene compactar pronto.'
    desgloseUso.valor = {
      ...DESGLOSE,
      categories: DESGLOSE.categories
        .filter(c => c.name !== 'Autocompact buffer')
        .map(c => (c.name === 'Messages' ? { ...c, tokens: 170_000 } : c)),
    }

    await medirPorcentaje($, 50)
    expect(avisos).toEqual([])
    await medirPorcentaje($, 85)
    expect(avisos).toEqual([A80])
  })
})

describe('agentes (puro)', () => {
  const nuevo = (id: unknown, t: number, extra: Partial<Parameters<typeof anotarAgente>[1]> = {}) => ({ id, tipo: 'impl-o:qcc-trabajador', descripcion: 'trabajo', t, ...extra })

  /** Congela la lista y sus elementos: una función que los mutara lanzaría. */
  const congelar = <T extends object>(lista: T[]): T[] => Object.freeze(lista.map(x => Object.freeze({ ...x }))) as T[]

  test('rolDeAgente: sin espacios, sin `qcc-` ni el prefijo de su plugin; un nombre sin `qcc-` queda tal cual', () => {
    expect(rolDeAgente('qcc-explorador')).toBe('explorador')
    expect(rolDeAgente(' qcc-explorador ')).toBe('explorador')
    expect(rolDeAgente('explorador')).toBe('explorador')
    expect(rolDeAgente('commit:qcc-generador-commit')).toBe('generador-commit')
    expect(rolDeAgente('impl-n:qcc-revisor')).toBe('revisor')
    expect(rolDeAgente('impl-o:qcc-trabajador')).toBe('trabajador')
    expect(rolDeAgente('qcc-panel:qcc-revisor')).toBe('revisor')
    expect(rolDeAgente('otro:qcc-explorador')).toBe('explorador')
    expect(rolDeAgente('caveman:cavecrew-builder')).toBe('caveman:cavecrew-builder')
    expect(rolDeAgente('Explore')).toBe('Explore')
  })

  test('nombreModelo: familia y esfuerzo, «—» sin esfuerzo', () => {
    expect(nombreModelo('claude-opus-5-5', 'high')).toBe('Opus 5.5 high')
    expect(nombreModelo('claude-sonnet-5-5', 'xhigh')).toBe('Sonnet 5.5 xhigh')
    expect(nombreModelo('claude-haiku-5-5', undefined)).toBe('Haiku 5.5 —')
  })

  test('anotarAgente: agrega en curso y sin herramientas; un id repetido o inválido no cambia nada; nunca muta', () => {
    const a = anotarAgente(undefined, nuevo('a1', 1_000, { llamada: 'tu-1' }))
    expect(a).toEqual([
      { id: 'a1', tipo: 'impl-o:qcc-trabajador', descripcion: 'trabajo', desde: 1_000, estado: 'corriendo', herramientas: 0, llamada: 'tu-1' },
    ])

    const base = congelar(a)
    expect(anotarAgente(base, nuevo('a1', 2_000))).toEqual(a)
    for (const id of [undefined, null, 7, '', '   ', {}, ['a2']]) expect(anotarAgente(base, nuevo(id, 2_000))).toEqual(a)

    // Sin tipo, descripción ni llamada de texto, quedan vacíos y sin `llamada`.
    expect(anotarAgente(base, { id: 'a2', tipo: 5, descripcion: null, llamada: 9, t: 3_000 })[1]).toEqual({
      id: 'a2',
      tipo: '',
      descripcion: '',
      desde: 3_000,
      estado: 'corriendo',
      herramientas: 0,
    })
    expect(base).toHaveLength(1)
  })

  test('agentesEnCurso: cuenta solo los que corren con ese modelo·esfuerzo', () => {
    const agente = (id: string, extra: Partial<AgenteVisto> = {}): AgenteVisto => ({
      id,
      tipo: 'impl-o:qcc-trabajador',
      descripcion: 'trabajo',
      desde: 1_000,
      estado: 'corriendo',
      herramientas: 0,
      ...extra,
    })
    const lista = congelar([
      agente('a1', { modelo: 'Sonnet 5.5 high' }),
      agente('a2', { modelo: 'Sonnet 5.5 high' }),
      agente('a3', { modelo: 'Sonnet 5.5 high', estado: 'listo', fin: 2_000 }),
      agente('a4', { modelo: 'Sonnet 5.5 high', estado: 'fallo', fin: 2_000 }),
      agente('a5', { modelo: 'Haiku 5.5 high' }),
      agente('a6', { modelo: 'Sonnet 5.5 medium' }),
      agente('a7'),
    ])

    expect(agentesEnCurso(lista, 'Sonnet 5.5 high')).toBe(2)
    expect(agentesEnCurso(lista, 'Haiku 5.5 high')).toBe(1)
    expect(agentesEnCurso(lista, 'Opus 5.5 high')).toBe(0)
    expect(agentesEnCurso([], 'Sonnet 5.5 high')).toBe(0)
  })

  test('anotarAgente: con más de 40 se cae el terminado más viejo; sin terminados, el más viejo de todos', () => {
    expect(TOPE_AGENTES).toBe(40)
    let l: AgenteVisto[] = []
    for (let i = 0; i < 40; i++) l = anotarAgente(l, nuevo(`a${i}`, i))
    // a5 terminó a las 100 y a2 a las 50: el terminado más viejo es a2, aunque se lanzó antes que a5.
    l = cerrarAgente(l, { id: 'a5' }, true, 100)
    l = cerrarAgente(l, { id: 'a2' }, false, 50)

    const con = anotarAgente(congelar(l), nuevo('nuevo', 200))
    expect(con).toHaveLength(40)
    expect(con.map(a => a.id)).not.toContain('a2')
    expect(con.map(a => a.id)).toContain('a5')
    expect(con.at(-1)?.id).toBe('nuevo')
    expect(con[0]?.id).toBe('a0')

    let todos: AgenteVisto[] = []
    for (let i = 0; i < 40; i++) todos = anotarAgente(todos, nuevo(`b${i}`, i))
    const sin = anotarAgente(todos, nuevo('b40', 40))
    expect(sin).toHaveLength(40)
    expect(sin[0]?.id).toBe('b1')
    expect(sin.at(-1)?.id).toBe('b40')
  })

  test('anotarHerramienta: suma al agente conocido; uno desconocido o un id que no es texto no crea nada', () => {
    const base = congelar(anotarAgente(anotarAgente(undefined, nuevo('a1', 1)), nuevo('a2', 2)))
    const dos = anotarHerramienta(anotarHerramienta(base, 'a1'), 'a1')
    expect(dos.map(a => [a.id, a.herramientas])).toEqual([
      ['a1', 2],
      ['a2', 0],
    ])
    for (const id of ['zzz', '', undefined, null, 4, {}]) expect(anotarHerramienta(base, id)).toEqual(base)
    expect(anotarHerramienta(undefined, 'a1')).toEqual([])
  })

  test('cerrarAgente: por id o por llamada, listo o fallo; uno ya cerrado o desconocido no cambia', () => {
    const base = congelar(anotarAgente(anotarAgente(undefined, nuevo('a1', 1, { llamada: 'tu-1' })), nuevo('a2', 2, { llamada: 'tu-2' })))

    const porId = cerrarAgente(base, { id: 'a1' }, true, 500)
    expect(porId.map(a => [a.id, a.estado, a.fin])).toEqual([
      ['a1', 'listo', 500],
      ['a2', 'corriendo', undefined],
    ])
    // Sin id, por la llamada del `Agent`; si falló, `fallo`.
    expect(cerrarAgente(base, { llamada: 'tu-2' }, false, 700).map(a => [a.estado, a.fin])).toEqual([
      ['corriendo', undefined],
      ['fallo', 700],
    ])
    // Un id desconocido cae a la llamada.
    expect(cerrarAgente(base, { id: 'zzz', llamada: 'tu-1' }, true, 9)[0]?.estado).toBe('listo')
    // Ya cerrado: conserva su estado y su hora.
    expect(cerrarAgente(porId, { id: 'a1' }, false, 900)).toEqual(porId)
    // Desconocido o sin datos: igual.
    expect(cerrarAgente(base, { id: 'zzz' }, true, 9)).toEqual(base)
    expect(cerrarAgente(base, {}, true, 9)).toEqual(base)
    expect(cerrarAgente(base, { id: 5, llamada: null }, true, 9)).toEqual(base)
    expect(cerrarAgente(undefined, { id: 'a1' }, true, 9)).toEqual([])
  })

  test('espera en segundo plano: solo cuenta a los que corren; pasarAEspera exige fondo', () => {
    const agente = (id: string, extra: Partial<AgenteVisto> = {}): AgenteVisto => ({
      id,
      tipo: 'impl-o:qcc-trabajador',
      descripcion: 'trabajo',
      desde: 1_000,
      estado: 'corriendo',
      herramientas: 0,
      ...extra,
    })
    const listoConEspera = congelar([agente('a1', { estado: 'listo', espera: 'X' })])
    expect(filasEnEspera(listoConEspera)).toEqual([])

    const sinFondo = congelar([agente('a2')])
    expect(pasarAEspera(sinFondo, 'a2', 'X')).toEqual(sinFondo)

    const listoConFondo = congelar([agente('a3', { estado: 'listo', fondo: true })])
    expect(esperaFondo(listoConFondo, 'a3')).toBe(false)
  })

  test('quitarFondo suelta la marca y no muta', () => {
    const base = congelar(anotarFondo(anotarAgente(anotarAgente(undefined, nuevo('a1', 1)), nuevo('a2', 2)), 'a1'))
    expect(base[0]?.fondo).toBe(true)

    const suelto = quitarFondo(base, 'a1')
    expect(suelto[0]).not.toHaveProperty('fondo')
    expect(suelto[1]).toEqual(base[1])
    expect(base[0]?.fondo).toBe(true)
    expect(suelto).not.toBe(base)
    // Sin marca o desconocido: copia sin cambios.
    expect(quitarFondo(suelto, 'a1')).toEqual(suelto)
    expect(quitarFondo(base, 'zzz')).toEqual(base)
    expect(quitarFondo(undefined, 'a1')).toEqual([])
  })

  test('reanudarAgente reabre al terminado, quita la marca de espera y no muta', () => {
    const agente = (id: string, extra: Partial<AgenteVisto> = {}): AgenteVisto => ({
      id,
      tipo: 'impl-o:qcc-trabajador',
      descripcion: 'trabajo',
      desde: 1_000,
      estado: 'corriendo',
      herramientas: 0,
      ...extra,
    })
    const base = congelar([
      agente('a1', { espera: 'fil-1' }),
      agente('a2', { desde: 2_000 }),
      agente('a3', { estado: 'listo', fin: 3_000, espera: 'fil-2' }),
      agente('a4', { estado: 'fallo', fin: 4_000 }),
    ])
    expect(base[0]?.espera).toBe('fil-1')

    const reanudado = reanudarAgente(base, 'a1')
    expect(reanudado[0]).not.toHaveProperty('espera')
    expect(reanudado[1]).toEqual(base[1])
    expect(base[0]?.espera).toBe('fil-1')
    expect(reanudado).not.toBe(base)

    const esperado = (id: string): AgenteVisto => ({
      id,
      tipo: 'impl-o:qcc-trabajador',
      descripcion: 'trabajo',
      desde: 1_000,
      estado: 'corriendo',
      herramientas: 0,
    })
    // Uno terminado (listo o fallo) vuelve a correr sin fin ni espera.
    const listo = reanudarAgente(base, 'a3')
    expect(listo[2]).toEqual(esperado('a3'))
    expect(listo[2]).not.toHaveProperty('fin')
    expect(listo[2]).not.toHaveProperty('espera')
    expect(base[2]).toMatchObject({ estado: 'listo', fin: 3_000, espera: 'fil-2' })
    const fallo = reanudarAgente(base, 'a4')
    expect(fallo[3]).toEqual(esperado('a4'))
    expect(fallo[3]).not.toHaveProperty('fin')
    expect(base[3]).toMatchObject({ estado: 'fallo', fin: 4_000 })

    // Sin nada que cambiar o desconocido: la misma lista; sin lista, vacía.
    expect(reanudarAgente(base, 'a2')).toEqual(base)
    expect(reanudarAgente(base, 'a2')).toBe(base)
    expect(reanudarAgente(base, 'zzz')).toEqual(base)
    expect(reanudarAgente(base, 'zzz')).toBe(base)
    expect(reanudarAgente(undefined, 'a1')).toEqual([])
  })

  test('anotarArchivo: ×N por archivo, el último tocado al final y rutas inválidas ignoradas', () => {
    expect(TOPE_ARCHIVOS).toBe(10)
    let l: ArchivoTocado[] = []
    l = anotarArchivo(l, 'a.ts', 'trabajador', 1)
    l = anotarArchivo(l, 'b.ts', 'principal', 2)
    l = anotarArchivo(congelar(l), 'a.ts', 'revisor', 3)
    expect(l).toEqual([
      { ruta: 'b.ts', veces: 1, agente: 'principal', t: 2 },
      { ruta: 'a.ts', veces: 2, agente: 'revisor', t: 3 },
    ])

    const base = congelar(l)
    for (const ruta of [undefined, null, 5, '', '  ', {}, ['a.ts']]) expect(anotarArchivo(base, ruta, 'x', 9)).toEqual(l)
    expect(anotarArchivo(undefined, 5, 'x', 9)).toEqual([])

    let muchos: ArchivoTocado[] = []
    for (let i = 0; i < 11; i++) muchos = anotarArchivo(muchos, `f${i}.ts`, 'principal', i)
    expect(muchos).toHaveLength(11)
    expect(muchos[0]?.ruta).toBe('f0.ts')
    expect(muchos.at(-1)?.ruta).toBe('f10.ts')
    const diez = resumenAgentes([], muchos, 100, 40).archivos
    expect(diez).toHaveLength(10)
    expect(diez[0]?.ruta).toBe('f10.ts')
    expect(diez.at(-1)?.ruta).toBe('f1.ts')

    let lista: ArchivoTocado[] = []
    for (let i = 0; i < 3; i++) lista = anotarArchivo(lista, 'a.ts', 'principal', i)
    for (let i = 0; i < 10; i++) lista = anotarArchivo(lista, `b${i}.ts`, 'principal', 10 + i)
    expect(resumenAgentes([], lista, 100, 40).archivos.map(a => a.ruta)).not.toContain('a.ts')
    lista = anotarArchivo(lista, 'a.ts', 'principal', 30)
    const tras = resumenAgentes([], lista, 100, 40).archivos
    expect(tras).toHaveLength(10)
    expect(tras[0]).toEqual({ ruta: 'a.ts', cola: ' ×4 · principal' })
  })

  test('resumenAgentes: resumen, líneas con los agentes en curso primero y luego los terminados, cada grupo del más reciente al más viejo, tiempos y rutas recortadas', () => {
    const agentes: AgenteVisto[] = [
      { id: 'a1', tipo: 'impl-o:qcc-trabajador', descripcion: 'Editar API', desde: 1_000, estado: 'listo', fin: 66_000, herramientas: 7 },
      { id: 'a2', tipo: '', descripcion: '', desde: 2_000, estado: 'corriendo', herramientas: 0 },
      { id: 'a3', tipo: 'Explore', descripcion: 'Buscar', desde: 3_000, estado: 'fallo', fin: 3_500, herramientas: 5 },
    ]
    const archivos: ArchivoTocado[] = [
      { ruta: 'a.ts', veces: 2, agente: 'trabajador', t: 1 },
      { ruta: 'D:/muy/larga/ruta/al/archivo.ts', veces: 1, agente: 'principal', t: 2 },
    ]

    expect(resumenAgentes(agentes, archivos, 12_000, 30)).toEqual({
      resumen: '3 agentes · 1 corriendo · 1 con fallo · 12 herramientas',
      agentes: [
        { glifo: '▸', color: 'warning', rol: 'agente', descripcion: '', cola: ' 10 s · 0 herr.', detalle: '' },
        { glifo: '✗', color: 'error', rol: 'Explore', descripcion: 'Buscar', cola: ' 0 s · 5 herr.', detalle: '' },
        { glifo: '✓', color: 'success', rol: 'trabajador', descripcion: 'Editar API', cola: ' 1 min 5 s · 7 herr.', detalle: '' },
      ],
      archivos: [
        { ruta: '…/al/archivo.ts', cola: ' ×1 · principal' },
        { ruta: 'a.ts', cola: ' ×2 · trabajador' },
      ],
    })

    expect(resumenAgentes([agentes[1] as AgenteVisto], [], 12_000, 30).resumen).toBe('1 agente · 1 corriendo · 0 herramientas')
    expect(resumenAgentes(undefined, undefined, 12_000, 30)).toEqual({ resumen: '0 agentes · 0 corriendo · 0 herramientas', agentes: [], archivos: [] })
  })

  test('resumenAgentes: el que espera su tarea de fondo sale con ◐ en warning y suma «esperando»; listo con espera no cuenta', () => {
    const base = { tipo: 'impl-o:qcc-trabajador', descripcion: 'trabajo', desde: 1_000, herramientas: 2 }
    const agentes: AgenteVisto[] = [
      { ...base, id: 'a1', estado: 'corriendo' },
      { ...base, id: 'a2', estado: 'corriendo', espera: 'fil-1' },
      { ...base, id: 'a3', estado: 'listo', fin: 2_000, espera: 'fil-2' },
    ]

    const r = resumenAgentes(congelar(agentes), [], 5_000, 80)
    expect(r.resumen).toBe('3 agentes · 1 corriendo · 1 esperando · 6 herramientas')
    expect(r.agentes.map(a => [a.glifo, a.color])).toEqual([
      ['◐', 'warning'],
      ['▸', 'warning'],
      ['✓', 'success'],
    ])
  })

  test('rutaRelativa: quita la raíz si la ruta está dentro, sin distinguir barras y con mayúsculas solo en Windows', () => {
    expect(rutaRelativa('d:/qcc/src/a.ts', 'D:\\QCC')).toBe('src/a.ts')
    expect(rutaRelativa('D:\\QCC\\Src\\a.ts', 'd:/qcc')).toBe('Src\\a.ts')
    expect(rutaRelativa('/home/u/Proy/a.ts', '/home/u/proy')).toBe('/home/u/Proy/a.ts')
    expect(rutaRelativa('/home/u/proy/a.ts', '/home/u/proy')).toBe('a.ts')
    expect(rutaRelativa('D:\\QCC\\a.ts', 'D:\\QCC\\')).toBe('a.ts')
    expect(rutaRelativa('D:\\QCC-otro\\a.ts', 'D:\\QCC')).toBe('D:\\QCC-otro\\a.ts')
    expect(rutaRelativa('D:\\QCC\\a.ts', '')).toBe('D:\\QCC\\a.ts')
    expect(rutaRelativa('E:\\otro\\a.ts', 'D:\\QCC')).toBe('E:\\otro\\a.ts')
  })

  test('resumenAgentes: ruta relativa a la raíz, rol recortado si es largo y ruta por caracteres si no hay separador', () => {
    const archivos: ArchivoTocado[] = [
      { ruta: 'D:/QCC/qcc-panel/hooks/register.tsx', veces: 1, agente: 'caveman:cavecrew-builder', t: 2 },
    ]
    expect(resumenAgentes([], archivos, 12_000, 40, [], 'D:/QCC').archivos).toEqual([
      { ruta: '…/hooks/register.tsx', cola: ' ×1 · caveman:cavec…' },
    ])

    const larguisimo: ArchivoTocado[] = [
      { ruta: 'D:/x/un-nombre-de-archivo-larguisimo.ts', veces: 1, agente: 'principal', t: 2 },
    ]
    expect(resumenAgentes([], larguisimo, 12_000, 30).archivos).toEqual([
      { ruta: '…-larguisimo.ts', cola: ' ×1 · principal' },
    ])
  })

  test('anotarGasto: suma salida y total en dos peticiones y se queda con el último modelo', () => {
    const base = congelar(anotarAgente(anotarAgente(undefined, nuevo('a1', 1)), nuevo('a2', 2)))
    const uno = anotarGasto(
      base,
      'a1',
      { input_tokens: 10, output_tokens: 1_000, cache_read_input_tokens: 80_000, cache_creation_input_tokens: 5_000 },
      'Sonnet medium',
    )
    const dos = anotarGasto(congelar(uno), 'a1', { input_tokens: 5, output_tokens: 1_000, cache_read_input_tokens: 12_985 }, 'Sonnet high')

    expect(uno[0]).toMatchObject({ id: 'a1', salida: 1_000, total: 86_010, modelo: 'Sonnet medium' })
    expect(dos[0]).toMatchObject({ id: 'a1', salida: 2_000, total: 100_000, modelo: 'Sonnet high' })
    // El otro agente queda intacto, sin campos nuevos.
    expect(dos[1]).toEqual(base[1])
    // Solo modelo: no escribe tokens; solo tokens: conserva el modelo anterior.
    expect(anotarGasto(base, 'a2', null, ' Opus high ')[1]).toEqual({ ...base[1], modelo: 'Opus high' })
    expect(anotarGasto(dos, 'a1', { output_tokens: 1 }, '')[0]).toMatchObject({ salida: 2_001, total: 100_001, modelo: 'Sonnet high' })
  })

  test('anotarGasto: id desconocido o que no es texto, uso null o modelo vacío no crean nada ni mutan la entrada', () => {
    const base = congelar(anotarAgente(anotarAgente(undefined, nuevo('a1', 1)), nuevo('a2', 2)))
    const uso = { input_tokens: 1, output_tokens: 1 }

    for (const id of ['zzz', '', undefined, null, 4, {}]) expect(anotarGasto(base, id, uso, 'Sonnet high')).toEqual(base)
    expect(anotarGasto(base, 'a1', null, '')).toEqual(base)
    expect(anotarGasto(base, 'a1', undefined, undefined)).toEqual(base)
    // Cifras inválidas cuentan 0.
    expect(anotarGasto(base, 'a1', { input_tokens: -5, output_tokens: Number.NaN, cache_read_input_tokens: '9' }, '  ')).toEqual(base)
    expect(anotarGasto(base, 'a1', { input_tokens: -5, output_tokens: 10, cache_read_input_tokens: Number.NaN }, '')[0]).toMatchObject({ salida: 10, total: 10 })
    expect(anotarGasto(undefined, 'a1', uso, 'Sonnet high')).toEqual([])
    expect(anotarGasto(base, 'a1', uso, 'Sonnet high')).not.toBe(base)
  })

  test('resumenAgentes: detalle con tokens y modelo, solo con modelo, vacío sin datos o con la forma vieja', () => {
    const viejo: AgenteVisto = { id: 'a0', tipo: '', descripcion: '', desde: 0, estado: 'listo', fin: 1, herramientas: 0 }
    const completo: AgenteVisto = { ...viejo, id: 'a1', salida: 2_000, total: 100_000, modelo: 'Sonnet high' }
    const soloModelo: AgenteVisto = { ...viejo, id: 'a2', modelo: 'Sonnet high' }
    const sinSalida: AgenteVisto = { ...viejo, id: 'a3', salida: 0, total: 950 }
    const detalles = resumenAgentes([viejo, completo, soloModelo, sinSalida], [], 12_000, 40).agentes.map(a => a.detalle)

    // Del más reciente al más viejo.
    expect(detalles).toEqual(['  total 950', '  Sonnet high', '  sal 2k · total 100k · Sonnet high', ''])
  })

  test('resumenAgentes: el detalle omite la salida si con ella no cabe y hay total y modelo; sin modelo conserva la línea', () => {
    const agente: AgenteVisto = { id: 'a1', tipo: '', descripcion: '', desde: 0, estado: 'listo', fin: 1, herramientas: 0, salida: 120_000, total: 12_300_000, modelo: 'Sonnet 5.5 medium' }
    const detalle = (ancho: number, a: AgenteVisto = agente) => resumenAgentes([a], [], 12_000, ancho).agentes[0]?.detalle

    expect(detalle(44)).toBe('  sal 120k · total 12,3M · Sonnet 5.5 medium')
    expect(detalle(43)).toBe('  total 12,3M · Sonnet 5.5 medium')
    expect(detalle(40)).toBe('  total 12,3M · Sonnet 5.5 medium')

    const sinModelo: AgenteVisto = { ...agente, modelo: undefined }
    expect(detalle(10, sinModelo)).toBe('  sal 120k · total 12,3M')
  })

  test('anotarAgente: al pasar el tope sale el terminado con el fin más antiguo, no el primero de la lista', () => {
    const fines = [500, 100, 900]
    const base: AgenteVisto[] = Array.from({ length: TOPE_AGENTES }, (_, i) => {
      const fin = fines[i]
      const agente = { id: `a${i}`, tipo: 'qcc-x', descripcion: '', desde: i + 1, herramientas: 0 }

      return fin === undefined ? { ...agente, estado: 'corriendo' } : { ...agente, estado: 'listo', fin }
    })
    const ids = anotarAgente(base, nuevo('nuevo', 1_000)).map(a => a.id)

    expect(ids).toHaveLength(TOPE_AGENTES)
    expect(ids).toContain('nuevo')
    expect(ids).toContain('a0')
    expect(ids).not.toContain('a1')
  })
})

describe('agentes en el panel', () => {
  /** El motor bajo el panel: reloj movible, `Agent` con compuerta y fallo por `description`, y `Edit` que puede fallar. */
  function motor(on: On, inicial: Record<string, unknown> = {}) {
    const reloj = { t: AHORA }
    const compuertas = new Map<string, Promise<void>>()
    const fallan = new Set<string>()
    const agentIds = new Map<string, string>()
    const resultados = new Map<string, { agentId: string; totalDurationMs?: number; isAsync?: boolean; status?: string; description?: string }>()
    on('clock.now', () => ({ value: reloj.t }))
    on('clock.every', () => ({ value: undefined }))
    on('clock.after', () => ({ value: undefined }))
    motorMide(on)
    motorUsa(on)
    const guardados = motorStore(on, inicial)
    on('session.id', () => ({ value: 's1' }))
    on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
    on('tool.call', async (_$, e) => {
      if (e.tool === 'Agent') {
        const descripcion = String((e as unknown as Record<string, unknown>).description ?? '')
        await compuertas.get(descripcion)
        if (fallan.has(descripcion)) throw new Error('agente caído')

        return { result: 'listo', ...resultados.get(descripcion) }
      }
      if (e.tool === 'Edit' && fallan.has(String((e as unknown as Record<string, unknown>).file_path))) throw new Error('edición caída')

      return { result: 'listo' }
    })
    on('agent.spawn', (_$, e) => {
      const agentId = agentIds.get(e.description)

      return { model: 'claude-haiku-5-5', ...(agentId === undefined ? {} : { agentId }) }
    })

    /** Cierra la compuerta del `Agent` con esa descripción; devuelve cómo abrirla. */
    function detener(descripcion: string): () => void {
      let abrir: () => void = () => undefined
      compuertas.set(descripcion, new Promise<void>(r => (abrir = r)))

      return abrir
    }

    return { reloj, fallan, agentIds, resultados, guardados, detener }
  }

  const lanzarAgente = ($: Engine, description: string, subagent_type: string, tool_use_id: string) =>
    $.tool.call({ tool: 'Agent', subagent_type, description, prompt: 'prueba', tool_use_id })
  const spawn = ($: Engine, description: string, subagentType: string, tool_use_id: string) =>
    $.agent.spawn({ tool_use_id, prompt: 'prueba', description, subagentType })
  const editar = ($: Engine, file_path: string, agentId?: string) =>
    $.tool.call({ tool: 'Edit', file_path, ...(agentId === undefined ? {} : { agentId }) })

  /** Los textos de la pestaña «Agentes», desde su bloque hasta el final. */
  async function deAgentes(ui: Ui) {
    const arbol = await ui.findAll({})
    const i = arbol.findIndex(n => n.type === 'Box' && n.key === 'agentes')
    expect(i).toBeGreaterThan(-1)

    return arbol
      .slice(i)
      .filter(n => n.type === 'Text')
      .map(n => n.text ?? '')
  }

  test('sin agentes anotados no hay botón «Agentes»; con uno, sale con la tecla a', async ($, on) => {
    const { agentIds } = motor(on)
    agentIds.set('Revisar API', 'ag-1')
    await $.session.measure(MEDIDA)
    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })

    expect(await ui.find({ type: 'Button', key: 'pestana-agentes' })).toBeUndefined()

    // Una herramienta de un agente que nadie lanzó no crea el agente, ni la pestaña.
    await editar($, 'src/z.ts', 'ag-desconocido')
    expect(await ui.find({ type: 'Button', key: 'pestana-agentes' })).toBeUndefined()

    await spawn($, 'Revisar API', 'impl-o:qcc-trabajador', 'tu-1')
    const boton = await ui.find({ type: 'Button', key: 'pestana-agentes' })
    expect(boton?.props.hotkey).toBe('a')
    expect(boton?.props.label).toBe('Agentes')
    await ui.unmount()
  })

  test('spawn, herramientas del agente y vuelta dibujan la pestaña: resumen, líneas y archivos tocados', async ($, on) => {
    const m = motor(on)
    motorResponde(on, 'claude-haiku-5-5')
    m.agentIds.set('Editar API', 'ag-1')
    m.agentIds.set('Buscar usos', 'ag-2')
    await $.session.measure(MEDIDA)
    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })

    const abrir = m.detener('Editar API')
    const vuelo = lanzarAgente($, 'Editar API', 'impl-o:qcc-trabajador', 'tu-1')
    await esperar()
    await spawn($, 'Editar API', 'impl-o:qcc-trabajador', 'tu-1')
    // Dos ediciones y una lectura del agente, y una edición del hilo principal.
    await editar($, 'src/a.ts', 'ag-1')
    await editar($, 'src/a.ts', 'ag-1')
    await $.tool.call({ tool: 'Read', file_path: 'src/leido.ts', agentId: 'ag-1' })
    await editar($, 'src/b.ts')
    m.reloj.t += 5_000

    await ui.press({ key: 'pestana-agentes' })
    expect(await deAgentes(ui)).toEqual([
      '1 agente · 1 corriendo · 3 herramientas',
      '▸ ',
      'trabajador',
      ' 5 s · 3 herr.',
      '  Editar API',
      'Archivos tocados',
      'src/b.ts',
      ' ×1 · principal',
      'src/a.ts',
      ' ×2 · trabajador',
    ])

    // Da su respuesta final y vuelve bien: queda ✓ con el tiempo fijo, aunque el reloj siga.
    await paso($, 'claude-haiku-5-5', 'low', 'ag-1')
    abrir()
    await vuelo
    m.reloj.t += 60_000
    // Un segundo agente, de otro tipo, que falla.
    m.fallan.add('Buscar usos')
    await spawn($, 'Buscar usos', 'Explore', 'tu-2')
    await $.tool.call({ tool: 'Grep', agentId: 'ag-2' })
    const error = await lanzarAgente($, 'Buscar usos', 'Explore', 'tu-2').then(
      () => null,
      (err: unknown) => err,
    )
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).not.toMatch(/panel/i)

    const textos = await deAgentes(ui)
    expect(textos.slice(0, 9)).toEqual([
      '2 agentes · 0 corriendo · 1 con fallo · 4 herramientas',
      '✗ ',
      'Explore',
      ' 0 s · 1 herr.',
      '  Buscar usos',
      '✓ ',
      'trabajador',
      ' 5 s · 3 herr.',
      '  Editar API',
    ])
    await ui.unmount()
  })

  test('el título de Archivos tocados dice cuántos hay cuando la lista se corta en 10', async ($, on) => {
    const m = motor(on)
    m.agentIds.set('Revisar', 'ag-1')
    await $.session.measure(MEDIDA)
    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })

    await spawn($, 'Revisar', 'impl-o:qcc-trabajador', 'tu-1')
    for (let i = 1; i <= 10; i++) await editar($, `archivo-${String(i).padStart(2, '0')}.ts`)
    await ui.press({ key: 'pestana-agentes' })
    let textos = await deAgentes(ui)
    expect(textos).toContain('Archivos tocados')

    await editar($, 'archivo-11.ts')
    await editar($, 'archivo-12.ts')
    textos = await deAgentes(ui)
    expect(textos).toContain('Archivos tocados · 10 de 12')
    expect(textos).not.toContain('Archivos tocados')
    expect(textos.filter(t => t.includes('archivo-'))).toHaveLength(10)

    await editar($, 'archivo-12.ts')
    textos = await deAgentes(ui)
    expect(textos).toContain('Archivos tocados · 10 de 12')
    await ui.unmount()
  })

  test('la pestaña Agentes muestra las rutas relativas a la raíz de la sesión', async ($, on) => {
    const m = motor(on)
    on('session.root', () => ({ value: 'D:\\QCC' }))
    m.agentIds.set('Editar API', 'ag-1')
    await $.session.measure(MEDIDA)
    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })

    const abrir = m.detener('Editar API')
    const vuelo = lanzarAgente($, 'Editar API', 'impl-o:qcc-trabajador', 'tu-1')
    await esperar()
    await spawn($, 'Editar API', 'impl-o:qcc-trabajador', 'tu-1')
    await editar($, 'D:\\QCC\\src\\a.ts', 'ag-1')
    await ui.press({ key: 'pestana-agentes' })

    const textos = await deAgentes(ui)
    expect(textos).toContain('src\\a.ts')
    expect(textos.join('\n')).not.toContain('D:\\QCC')

    abrir()
    await vuelo
    await ui.unmount()
  })

  test('un Agent que falla sin agentId se cierra como fallo por su tool_use_id; si sale bien, no lo cierra', async ($, on) => {
    const m = motor(on)
    m.agentIds.set('Sin id', 'ag-1')
    await $.session.measure(MEDIDA)
    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })

    // Vuelve bien: sigue en curso (lo cierra su respuesta final).
    await spawn($, 'Sin id', 'qcc-revisor', 'tu-8')
    await lanzarAgente($, 'Sin id', 'qcc-revisor', 'tu-8')
    await ui.press({ key: 'pestana-agentes' })
    expect((await deAgentes(ui))[0]).toBe('1 agente · 1 corriendo · 0 herramientas')

    // Falla sin `agentId` en el resultado: se cierra por su `tool_use_id`.
    m.agentIds.set('Falla', 'ag-2')
    m.fallan.add('Falla')
    const abrir = m.detener('Falla')
    const vuelo = lanzarAgente($, 'Falla', 'qcc-revisor', 'tu-9').catch((err: unknown) => err)
    await esperar()
    await spawn($, 'Falla', 'qcc-revisor', 'tu-9')
    m.reloj.t += 3_000
    abrir()
    expect(await vuelo).toBeInstanceOf(Error)
    expect((await deAgentes(ui)).slice(0, 9)).toEqual([
      '2 agentes · 1 corriendo · 1 con fallo · 0 herramientas',
      '▸ ',
      'revisor',
      ' 3 s · 0 herr.',
      '  Sin id',
      '✗ ',
      'revisor',
      ' 3 s · 0 herr.',
      '  Falla',
    ])
    await ui.unmount()
  })

  test('un Agent en segundo plano sigue en curso al volver y lo cierra su respuesta final', async ($, on) => {
    const m = motor(on)
    const modelo = motorControlado(on, 'claude-haiku-5-5')
    m.agentIds.set('Fondo', 'ag-1')
    m.resultados.set('Fondo', { agentId: 'ag-1', isAsync: true, status: 'async_launched' })
    await $.session.measure(MEDIDA)
    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })

    const abrir = m.detener('Fondo')
    const vuelo = lanzarAgente($, 'Fondo', 'Explore', 'tu-1')
    await esperar()
    await spawn($, 'Fondo', 'Explore', 'tu-1')
    abrir()
    await vuelo
    // Una respuesta que pide herramienta no es la final: sigue en curso y ya cuenta en « x1».
    modelo.pidenHerramienta.add('ag-1')
    await paso($, 'claude-haiku-5-5', 'low', 'ag-1')
    expect(await textosDe(ui)).toContain(' x1')

    await ui.press({ key: 'pestana-agentes' })
    expect((await deAgentes(ui))[0]).toBe('1 agente · 1 corriendo · 0 herramientas')

    // La respuesta sin herramientas es la final: lo cierra.
    modelo.pidenHerramienta.delete('ag-1')
    await paso($, 'claude-haiku-5-5', 'low', 'ag-1')
    expect((await deAgentes(ui)).slice(0, 2)).toEqual(['1 agente · 0 corriendo · 0 herramientas', '✓ '])
    await ui.unmount()
  })

  test('un agente que lanzó una tarea en segundo plano y termina su turno sigue en curso (amarillo) hasta su respuesta final', async ($, on) => {
    const m = motor(on)
    const modelo = motorControlado(on, 'claude-haiku-5-5')
    on('turn.complete', (_$, e) => ({ text: e.answer }))
    m.agentIds.set('Espera', 'ag-1')
    await $.session.measure(MEDIDA)
    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    await spawn($, 'Espera', 'Explore', 'tu-1')

    // Lanza su tarea en segundo plano y responde que la espera: no es la final.
    modelo.pidenHerramienta.add('ag-1')
    await paso($, 'claude-haiku-5-5', 'low', 'ag-1')
    await $.tool.call({ tool: 'Bash', command: 'sleep 60', run_in_background: true, agentId: 'ag-1' })
    modelo.pidenHerramienta.delete('ag-1')
    await paso($, 'claude-haiku-5-5', 'low', 'ag-1')
    expect(await textosDe(ui)).toContain(' x1')
    expect(await coloresDe(ui, 'Haiku 5.5 low')).toEqual(['warning'])

    // Termina el turno del hilo principal: el agente sigue esperando su tarea y su glifo de actividad no vuelve a ○.
    await $.turn.complete({ reason: 'answer', answer: 'ok', durationMs: 10, isAborted: false, turnId: 't' })
    expect(await coloresDe(ui, 'Haiku 5.5 low')).toEqual(['warning'])

    // En «Agentes» sale esperando su tarea, no trabajando.
    await ui.press({ key: 'pestana-agentes' })
    expect((await deAgentes(ui)).slice(0, 2)).toEqual(['1 agente · 0 corriendo · 1 esperando · 1 herramienta', '◐ '])
    const resumen = (await ui.findAll({ type: 'Text' })).find(n => n.text === '1 agente · 0 corriendo · 1 esperando · 1 herramienta')
    expect(resumen?.text).toBe('1 agente · 0 corriendo · 1 esperando · 1 herramienta')
    expect(resumen?.props.wrap).toBe('wrap')

    // Al reanudarse deja de esperar; su respuesta sin herramientas sí es la final.
    const abrir = modelo.detener('ag-1')
    const vuelo = paso($, 'claude-haiku-5-5', 'low', 'ag-1')
    await esperar()
    expect((await deAgentes(ui)).slice(0, 2)).toEqual(['1 agente · 1 corriendo · 1 herramienta', '▸ '])
    abrir()
    await vuelo
    expect((await deAgentes(ui)).slice(0, 2)).toEqual(['1 agente · 0 corriendo · 1 herramienta', '✓ '])
    await ui.press({ key: 'pestana-inicio' })
    expect(await textosDe(ui)).toContain(' x0')
    await ui.unmount()
  })

  test('un agente con una tarea de fondo que luego pide herramientas cierra ✓ con su respuesta sin herramientas', async ($, on) => {
    const m = motor(on)
    const modelo = motorControlado(on, 'claude-haiku-5-5')
    m.agentIds.set('Fondo', 'ag-1')
    await $.session.measure(MEDIDA)
    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    await spawn($, 'Fondo', 'Explore', 'tu-1')

    modelo.pidenHerramienta.add('ag-1')
    await paso($, 'claude-haiku-5-5', 'low', 'ag-1')
    await $.tool.call({ tool: 'Bash', command: 'sleep 60', run_in_background: true, agentId: 'ag-1' })
    // Sigue trabajando con otra herramienta: ya no espera su tarea de fondo.
    await paso($, 'claude-haiku-5-5', 'low', 'ag-1')
    modelo.pidenHerramienta.delete('ag-1')
    await paso($, 'claude-haiku-5-5', 'low', 'ag-1')

    expect(await textosDe(ui)).toContain(' x0')
    await ui.press({ key: 'pestana-agentes' })
    expect((await deAgentes(ui)).slice(0, 2)).toEqual(['1 agente · 0 corriendo · 1 herramienta', '✓ '])
    await ui.unmount()
  })

  test('una petición de agente que falla lo deja ✗ y otra que pide herramienta lo reabre; su respuesta final da ✓', async ($, on) => {
    const m = motor(on)
    const modelo = motorControlado(on, 'claude-haiku-5-5')
    m.agentIds.set('Falla', 'ag-1')
    await $.session.measure(MEDIDA)
    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    await spawn($, 'Falla', 'Explore', 'tu-1')
    await ui.press({ key: 'pestana-agentes' })
    expect((await deAgentes(ui)).slice(0, 2)).toEqual(['1 agente · 1 corriendo · 0 herramientas', '▸ '])

    // La petición falla: el error sube intacto y el agente deja de salir en curso.
    modelo.fallan.add('ag-1')
    const error = await paso($, 'claude-haiku-5-5', 'low', 'ag-1').then(
      () => null,
      (err: unknown) => err,
    )
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toMatch(/turn\.step/)
    expect((error as Error).message).not.toMatch(/panel/i)
    expect((await deAgentes(ui)).slice(0, 2)).toEqual(['1 agente · 0 corriendo · 1 con fallo · 0 herramientas', '✗ '])

    // Otra petición suya que pide herramienta lo devuelve a ▸.
    modelo.fallan.clear()
    modelo.pidenHerramienta.add('ag-1')
    await paso($, 'claude-haiku-5-5', 'low', 'ag-1')
    expect((await deAgentes(ui)).slice(0, 2)).toEqual(['1 agente · 1 corriendo · 0 herramientas', '▸ '])

    // Su respuesta final sin herramientas lo cierra ✓.
    modelo.pidenHerramienta.delete('ag-1')
    await paso($, 'claude-haiku-5-5', 'low', 'ag-1')
    expect((await deAgentes(ui)).slice(0, 2)).toEqual(['1 agente · 0 corriendo · 0 herramientas', '✓ '])
    await ui.unmount()
  })

  test('un agente con ✓ que hace otra petición vuelve a ▸ y sigue en curso', async ($, on) => {
    const m = motor(on)
    const modelo = motorControlado(on, 'claude-haiku-5-5')
    m.agentIds.set('Reabre', 'ag-1')
    await $.session.measure(MEDIDA)
    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    await spawn($, 'Reabre', 'Explore', 'tu-1')
    await ui.press({ key: 'pestana-agentes' })

    await paso($, 'claude-haiku-5-5', 'low', 'ag-1')
    expect((await deAgentes(ui)).slice(0, 2)).toEqual(['1 agente · 0 corriendo · 0 herramientas', '✓ '])

    // Otra petición que pide herramienta lo reabre en ▸ mientras corre.
    const abrir = modelo.detener('ag-1')
    modelo.pidenHerramienta.add('ag-1')
    const otra = paso($, 'claude-haiku-5-5', 'low', 'ag-1')
    await esperar()
    expect((await deAgentes(ui)).slice(0, 2)).toEqual(['1 agente · 1 corriendo · 0 herramientas', '▸ '])
    abrir()
    await otra
    expect((await deAgentes(ui)).slice(0, 2)).toEqual(['1 agente · 1 corriendo · 0 herramientas', '▸ '])

    // Su respuesta final sin herramientas lo cierra ✓ otra vez.
    modelo.pidenHerramienta.delete('ag-1')
    await paso($, 'claude-haiku-5-5', 'low', 'ag-1')
    expect((await deAgentes(ui)).slice(0, 2)).toEqual(['1 agente · 0 corriendo · 0 herramientas', '✓ '])
    await ui.unmount()
  })

  test('un Edit que falla sigue lanzando el mismo error y no anota el archivo', async ($, on) => {
    const m = motor(on)
    m.agentIds.set('Editar', 'ag-1')
    m.fallan.add('src/roto.ts')
    await $.session.measure(MEDIDA)
    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    await spawn($, 'Editar', 'impl-o:qcc-trabajador', 'tu-1')

    const error = await editar($, 'src/roto.ts', 'ag-1').then(
      () => null,
      (err: unknown) => err,
    )
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).not.toMatch(/panel/i)
    await editar($, 'src/ok.ts', 'ag-1')

    await ui.press({ key: 'pestana-agentes' })
    const textos = await deAgentes(ui)
    // La herramienta que falló igual se llamó; el archivo roto no figura.
    expect(textos[0]).toBe('1 agente · 1 corriendo · 2 herramientas')
    expect(textos).toContain('src/ok.ts')
    expect(textos).not.toContain('src/roto.ts')
    await ui.unmount()
  })

  test('Write y NotebookEdit cuentan; un file_path que no es texto o falta no rompe ni anota nada', async ($, on) => {
    const m = motor(on)
    m.agentIds.set('Algo', 'ag-1')
    await $.session.measure(MEDIDA)
    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    await spawn($, 'Algo', 'impl-o:qcc-trabajador', 'tu-1')
    expect(await $.tool.call({ tool: 'Edit', file_path: 42 })).toEqual({ result: 'listo' })
    expect(await $.tool.call({ tool: 'Edit' })).toEqual({ result: 'listo' })
    await $.tool.call({ tool: 'Write', file_path: 'nuevo.md', agentId: 'ag-1' })
    await $.tool.call({ tool: 'NotebookEdit', notebook_path: 'cuaderno.ipynb' })

    await ui.press({ key: 'pestana-agentes' })
    expect(await deAgentes(ui)).toEqual([
      '1 agente · 1 corriendo · 1 herramienta',
      '▸ ',
      'trabajador',
      ' 0 s · 1 herr.',
      '  Algo',
      'Archivos tocados',
      'cuaderno.ipynb',
      ' ×1 · principal',
      'nuevo.md',
      ' ×1 · trabajador',
    ])
    await ui.unmount()
  })

  test('prefs:pestana «agentes» sin agentes abre Inicio y no se borra; con un agente abre Agentes', async ($, on) => {
    const m = motor(on, { 'prefs:pestana': 'agentes' })
    m.agentIds.set('Algo', 'ag-1')
    on('session.model', () => ({ value: 'claude-opus-5-5' }))
    on('settings.read', () => ({ value: {} }))
    on('command.register', () => ({ value: undefined }))
    on('session.start', (_$, e) => ({ cwd: e.cwd }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    await $.session.start({ cwd: 'D:\\GitHub-Personal\\mods-claude' })
    await esperar()

    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    expect(await textosDe(ui)).toContain('ctx   ')
    expect(m.guardados.get('prefs:pestana')).toBe('agentes')

    await spawn($, 'Algo', 'impl-o:qcc-trabajador', 'tu-1')
    expect((await deAgentes(ui))[0]).toBe('1 agente · 1 corriendo · 0 herramientas')
    await ui.unmount()
  })

  test('/clear vacía agentes y archivos; otra razón de cierre no', async ($, on) => {
    const m = motor(on)
    m.agentIds.set('Algo', 'ag-1')
    await $.session.measure(MEDIDA)
    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    await spawn($, 'Algo', 'impl-o:qcc-trabajador', 'tu-1')
    await editar($, 'src/a.ts', 'ag-1')
    await ui.press({ key: 'pestana-agentes' })
    expect((await deAgentes(ui)).slice(0, 1)).toEqual(['1 agente · 1 corriendo · 1 herramienta'])

    await $.session.end({ reason: 'other', sessionId: 's1', resume: { id: 's1' } })
    expect((await deAgentes(ui)).slice(0, 1)).toEqual(['1 agente · 1 corriendo · 1 herramienta'])

    await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
    expect(await ui.find({ type: 'Button', key: 'pestana-agentes' })).toBeUndefined()
    expect(await textosDe(ui)).toContain('ctx   ')
    expect(m.guardados.get('prefs:pestana')).toBe('agentes')

    // Un agente nuevo tras /clear empieza de cero, sin archivos.
    await spawn($, 'Algo', 'impl-o:qcc-trabajador', 'tu-2')
    expect(await deAgentes(ui)).toEqual(['1 agente · 1 corriendo · 0 herramientas', '▸ ', 'trabajador', ' 0 s · 0 herr.', '  Algo'])
    await ui.unmount()
  })

  test('un turn.step con agentId suma salida y total al agente y muestra su modelo·esfuerzo bajo la descripción', async ($, on) => {
    const m = motor(on)
    const modelo = motorControlado(on, 'claude-sonnet-5-5')
    modelo.pidenHerramienta.add('ag-1')
    m.agentIds.set('Editar API', 'ag-1')
    await $.session.measure(MEDIDA)
    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    await spawn($, 'Editar API', 'impl-o:qcc-trabajador', 'tu-1')
    await ui.press({ key: 'pestana-agentes' })

    // Sin respuestas todavía: no hay tercera línea.
    expect(await deAgentes(ui)).toEqual(['1 agente · 1 corriendo · 0 herramientas', '▸ ', 'trabajador', ' 0 s · 0 herr.', '  Editar API'])

    await paso($, 'claude-sonnet-5-5', 'high', 'ag-1')
    expect(await deAgentes(ui)).toEqual([
      '1 agente · 1 corriendo · 0 herramientas',
      '▸ ',
      'trabajador',
      ' 0 s · 0 herr.',
      '  Editar API',
      '  sal 2k · total 100k · Sonnet 5.5 high',
    ])

    await paso($, 'claude-sonnet-5-5', 'high', 'ag-1')
    expect((await deAgentes(ui)).slice(4)).toEqual(['  Editar API', '  sal 4k · total 200k · Sonnet 5.5 high'])

    // La respuesta sin herramientas es la final: lo cierra como listo.
    modelo.pidenHerramienta.delete('ag-1')
    await paso($, 'claude-sonnet-5-5', 'high', 'ag-1')
    expect((await deAgentes(ui)).slice(0, 2)).toEqual(['1 agente · 0 corriendo · 0 herramientas', '✓ '])
    await ui.unmount()
  })

  test('un turn.step de un agentId desconocido o sin agentId no crea agentes ni cambia las líneas', async ($, on) => {
    const m = motor(on)
    motorResponde(on, 'claude-sonnet-5-5')
    m.agentIds.set('Editar API', 'ag-1')
    await $.session.measure(MEDIDA)
    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    await spawn($, 'Editar API', 'impl-o:qcc-trabajador', 'tu-1')
    await ui.press({ key: 'pestana-agentes' })
    const antes = await deAgentes(ui)

    // Un agente que nadie lanzó no se crea.
    await paso($, 'claude-sonnet-5-5', 'high', 'ag-desconocido')
    // El hilo principal no es un agente.
    await paso($, 'claude-sonnet-5-5', 'high')
    expect(await deAgentes(ui)).toEqual(antes)
    await ui.unmount()
  })
})

describe('opencode en el panel', () => {
  const DIA_MS = 86_400_000
  const PULSO_MS = 120
  const HORA_ACTUAL = inicioDeHora(AHORA)
  /** Una hora antes de que empiece la ventana semanal de `MEDIDA` (su reinicio menos 7 días). */
  const FUERA = inicioSemana(MEDIDA.rateLimits, AHORA) - 3_600_000
  const COLOR_SUB = 'purple_FOR_SUBAGENTS_ONLY'

  /** 300k de Opus 5.5 high en esta sesión (el consumo también los suma). */
  const USO_CLAUDE = { 'uso:s1': { [HORA_ACTUAL]: { [clave('claude-opus-5-5', 'high')]: [200_000, 100_000, 0, 0] } } }

  const REGISTRO: RegistroOpencode = {
    [HORA_ACTUAL]: { 'DeepSeek 4.1|medium': [300_000, 100_000, 0, 0] },
    [HORA_ACTUAL - DIA_MS]: { 'GLM 5.3|': [200_000, 0, 0, 0] },
  }

  const deOpencode = (extra: Partial<AgenteOpencode> = {}): AgenteOpencode => ({
    id: 'ses_1',
    titulo: 'Arreglo',
    modelo: 'DeepSeek 4.1',
    esfuerzo: 'medium',
    desde: AHORA,
    estado: 'corriendo',
    salida: 0,
    total: 0,
    ...extra,
  })

  const datos = (extra: Partial<DatosOpencode> = {}): DatosOpencode => ({ registro: {}, sesion: {}, agentes: [], ...extra })

  /**
   * El motor bajo el panel, con el estado de la extensión en `extension.valor`: `undefined` es que nadie lo escribió.
   * `escritos` guarda cada escritura de estado que hace el panel.
   */
  function preparar(on: On, valor?: unknown, inicial: Record<string, unknown> = {}) {
    const reloj = mock.clock(on, { now: AHORA })
    const extension = { valor }
    const escritos: { plugin: string; key: string; value: unknown }[] = []
    motorMide(on)
    motorUsa(on)
    const guardados = motorStore(on, inicial)
    on('session.id', () => ({ value: 's1' }))
    on('state.get', (_$, e, next) =>
      e.plugin === 'panel-opencode' && e.key === 'datos' && extension.valor !== undefined
        ? { value: { value: extension.valor as DatosOpencode | null, version: 1 } }
        : next(e),
    )
    on('state.set', (_$, e, next) => {
      escritos.push({ plugin: e.plugin, key: e.key, value: e.value })

      return next(e)
    })
    on('agent.spawn', (_$, e) => ({ model: 'claude-haiku-5-5', agentId: `ag-${e.tool_use_id}` }))

    return { reloj, extension, escritos, guardados }
  }

  /** Lo que `session.start` pide al motor. */
  async function abrirSesion($: Engine, on: On) {
    on('session.model', () => ({ value: 'claude-opus-5-5' }))
    on('settings.read', () => ({ value: {} }))
    on('command.register', () => ({ value: undefined }))
    on('session.start', (_$, e) => ({ cwd: e.cwd }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    await $.session.start({ cwd: 'D:\\GitHub-Personal\\mods-claude' })
    await esperar()
  }

  const lanzar = ($: Engine, description: string) =>
    $.agent.spawn({ tool_use_id: description, prompt: 'prueba', description, subagentType: 'impl-o:qcc-trabajador' })

  type Vista = 'inicio' | 'consumo' | 'flujos' | 'agentes'
  type Nodo = { type: string; key: unknown; text: string; props: Record<string, unknown> }

  /** Todos los nodos de una pestaña recién montada, con su texto y sus props (colores incluidos). */
  async function dibujar($: Engine, vista: Vista, columnas = 40): Promise<Nodo[]> {
    const ui = await $.ui.mount({
      ...PANE,
      props: { ...PANE.props, bodyColumns: columnas + MARCO, scroll: { offset: 0, bodyRows: 40 } },
      surface: 'terminal',
    })
    await ui.press({ key: `pestana-${vista}` })
    const nodos = (await ui.findAll({})).map(n => ({ type: n.type, key: n.key, text: n.text ?? '', props: n.props }))
    await ui.unmount()

    return nodos
  }

  const dibujarTodo = async ($: Engine) => ({
    inicio: await dibujar($, 'inicio'),
    consumo: await dibujar($, 'consumo'),
    agentes: await dibujar($, 'agentes'),
  })

  /** Los nodos desde la caja `key` hasta el final del panel. */
  function desdeCaja(nodos: Nodo[], key: string): Nodo[] {
    const i = nodos.findIndex(n => n.type === 'Box' && n.key === key)
    expect(i).toBeGreaterThan(-1)

    return nodos.slice(i)
  }

  const textosDesde = (nodos: Nodo[], key: string) => desdeCaja(nodos, key).filter(n => n.type === 'Text').map(n => n.text)

  /** El texto de las cajas cuya clave empieza con `prefijo`, con los espacios de alineación reducidos a uno. */
  const cajasCon = (nodos: Nodo[], prefijo: string) =>
    nodos.filter(n => n.type === 'Box' && String(n.key).startsWith(prefijo)).map(n => n.text.replace(/ +/g, ' '))

  const subtotales = (nodos: Nodo[]) => nodos.filter(n => n.type === 'Text' && /^Claude .* · opencode /.test(n.text)).map(n => n.text)

  /** La leyenda de la fila `origen` de la composición de Consumo: los colores de sus partes como «directo 24% · sub 16% · opencode 60%», o «directo … · sub …» sin opencode. */
  const leyendaOrigen = (nodos: Nodo[]) => {
    const cajas = nodos.filter(n => n.type === 'Box' && /^colores-origen-\d+$/.test(String(n.key)))
    if (cajas.length > 0) {
      const partes = cajas
        .flatMap(c => c.text.split('■'))
        .map(t => t.trim())
        .filter(t => t !== '')

      return partes.join(' · ')
    }

    return nodos.find(n => n.type === 'Text' && n.props.dimColor === true && /^directo \d/.test(n.text))?.text
  }

  /** La fila de «Esta sesión» de un modelo y esfuerzo: el color de su glifo de actividad, su « xN» y el color de su barra. */
  function filaDe(nodos: Nodo[], nombre: string) {
    const i = nodos.findIndex(n => String(n.key).startsWith(`n-${nombre}-`))
    expect(i).toBeGreaterThan(-1)
    const dentro = nodos.slice(i)

    return {
      cuadrado: dentro.find(n => n.type === 'Text' && /^ [●◐○]$/.test(n.text ?? ''))?.props.color,
      x: dentro.find(n => n.type === 'Text' && /^ x\d+$/.test(n.text))?.text,
      barra: dentro.find(esBarraDeFila)?.props.color,
    }
  }

  const cabecera = (nodos: Nodo[]) => nodos.find(n => n.key === 'cabecera-panel')?.text

  test('sin extensión, con datos null o de otra forma, Inicio, Consumo y Agentes se dibujan iguales', async ($, on) => {
    const { extension } = preparar(on, undefined, USO_CLAUDE)
    await $.session.measure(MEDIDA)
    await lanzar($, 'Revisar API')
    const sin = await dibujarTodo($)
    expect(textosDesde(sin.agentes, 'agentes')[0]).toBe('1 agente · 1 corriendo · 0 herramientas')

    for (const valor of [null, 5, 'x', [], { registro: 1, sesion: {}, agentes: [] }]) {
      extension.valor = valor
      expect(await dibujarTodo($)).toEqual(sin)
    }

    // Control: con datos válidos cambian las tres.
    extension.valor = datos({ registro: REGISTRO, sesion: REGISTRO, agentes: [deOpencode()] })
    const con = await dibujarTodo($)
    for (const vista of ['inicio', 'consumo', 'agentes'] as const) expect(con[vista]).not.toEqual(sin[vista])
  })

  test('con datos, la sección sin nada de opencode se dibuja igual que sin datos y sin subtotales', async ($, on) => {
    const { extension } = preparar(on, undefined, USO_CLAUDE)
    await $.session.measure(MEDIDA)
    await lanzar($, 'Revisar API')
    const sin = await dibujarTodo($)

    extension.valor = datos({ registro: { [FUERA]: { 'DeepSeek 4.1|medium': [5_000_000, 0, 0, 0] } } })
    const fuera = await dibujarTodo($)
    expect(fuera).toEqual(sin)
    expect(subtotales(fuera.inicio)).toEqual([])
    expect(leyendaOrigen(fuera.consumo)).not.toContain('opencode')

    // Solo el consumo tiene algo: la sesión y los agentes quedan iguales.
    extension.valor = datos({ registro: REGISTRO })
    const soloConsumo = await dibujarTodo($)
    expect(leyendaOrigen(soloConsumo.consumo)).toMatch(/^directo (<1|\d+)% · sub (<1|\d+)% · opencode \d+%$/)
    expect(soloConsumo.inicio).toEqual(sin.inicio)
    expect(soloConsumo.agentes).toEqual(sin.agentes)
  })

  test('«Semana» mezcla las filas de los dos, con cabecera, filas, composición y evolución', async ($, on) => {
    const registro = { ...REGISTRO, [FUERA]: { 'DeepSeek 4.1|medium': [5_000_000, 0, 0, 0] } } as RegistroOpencode
    preparar(on, datos({ registro }), {
      ...USO_CLAUDE,
      'uso:otra': { [HORA_ACTUAL - DIA_MS]: { [clave('claude-sonnet-5-5', 'low')]: [100_000, 0, 0, 0] } },
    })
    await $.session.measure(MEDIDA)
    const nodos = await dibujar($, 'consumo')

    expect(cajasCon(nodos, 's-')).toEqual([
      'DeepSeek 4.1 medium████ 400k 100k 40%',
      'Opus 5.5 high ███ 300k 100k 30%',
      'GLM 5.3 — ██ 200k 0 20%',
      'Sonnet 5.5 low █ 100k 0 10%',
    ])
    expect(celdasDeBarras(nodos.slice(0, nodos.findIndex(n => n.key === 'consumo-composicion')), 's-')).toEqual([[4, 0], [3, 1], [2, 2], [1, 3]])
    expect(textosDesde(nodos, 'consumo-cabecera').slice(0, 2)).toEqual([
      'SEMANA 1M · sal 200k',
      expect.stringMatching(/^anotado desde .+ · con caché$/),
    ])
    expect(leyendaOrigen(nodos)).toBe('directo 40% · sub 0% · opencode 60%')
    const ini = nodos.findIndex(n => n.type === 'Box' && n.key === 'consumo-evolucion')
    const fin = nodos.findIndex((n, i) => i > ini && n.type === 'Box')
    const evo = nodos.slice(ini + 1, fin)
    expect(evo.every(n => n.type === 'Text')).toBe(true)
    const filas = evo.filter(n => n.props.wrap === 'truncate-end')
    expect(filas).toHaveLength(4)
    expect(filas[0]?.text).toContain('máx 700k')
  })

  test('«Semana» junta en «otros» las filas chicas y deja encabezado y pie iguales', async ($, on) => {
    preparar(on, datos({}), {
      'uso:s1': {
        [HORA_ACTUAL]: {
          [clave('claude-opus-5-5', 'high')]: [600_000, 0, 0, 0],
          [clave('claude-opus-5-5', 'medium')]: [300_000, 0, 0, 0],
        },
      },
      'uso:otra': {
        [HORA_ACTUAL]: {
          [clave('claude-fable-5-1', 'high')]: [95_000, 0, 0, 0],
          [clave('claude-haiku-5-5', 'low')]: [3_000, 0, 0, 0],
          [clave('claude-sonnet-5-5', 'low')]: [2_000, 0, 0, 0],
        },
      },
    })
    await $.session.measure(MEDIDA)
    const nodos = await dibujar($, 'consumo')

    const textos = textosDesde(nodos, 'tabla-s')
    expect(textos.some(t => t.includes('otros'))).toBe(true)
    expect(textos.some(t => t.includes('Haiku 5.5') || t.includes('Sonnet 5.5'))).toBe(false)
    expect(textosDesde(nodos, 'consumo-cabecera').slice(0, 2)).toEqual([
      'SEMANA 1M · sal 0',
      expect.stringMatching(/^anotado desde .+ · con caché$/),
    ])
    expect(subtotales(nodos)).toEqual([])
    expect(leyendaOrigen(nodos)).toBe('directo 100 % · sub 0 %')
  })

  test('«Semana» sin filas de Claude sale con las de opencode', async ($, on) => {
    preparar(on, datos({ registro: REGISTRO }))
    await $.session.measure(MEDIDA)
    const nodos = await dibujar($, 'consumo')

    expect(cajasCon(nodos, 's-')).toEqual([
      'DeepSeek 4.1 medium████ 400k 100k 67%',
      'GLM 5.3 — ██ 200k 0 33%',
    ])
    expect(celdasDeBarras(nodos.slice(0, nodos.findIndex(n => n.key === 'consumo-composicion')), 's-')).toEqual([[4, 0], [2, 2]])
    expect(textosDesde(nodos, 'tabla-s')).not.toContain('sin consumo en este periodo')
    expect(textosDesde(nodos, 'consumo-cabecera').slice(0, 2)).toEqual([
      'SEMANA 600k · sal 100k',
      expect.stringMatching(/^anotado desde .+ · con caché$/),
    ])
    expect(leyendaOrigen(nodos)).toBe('directo 0% · sub 0% · opencode 100%')
    const ini = nodos.findIndex(n => n.type === 'Box' && n.key === 'consumo-evolucion')
    const fin = nodos.findIndex((n, i) => i > ini && n.type === 'Box')
    const evo = nodos.slice(ini + 1, fin)
    expect(evo.every(n => n.type === 'Text')).toBe(true)
    const filas = evo.filter(n => n.props.wrap === 'truncate-end')
    expect(filas).toHaveLength(4)
    expect(filas[0]?.text).toContain('máx 400k')
  })

  test('«Esta sesión» suma lo de opencode a la tabla, con su línea de subtotales', async ($, on) => {
    preparar(on, datos({ sesion: REGISTRO }), USO_CLAUDE)
    await $.session.measure(MEDIDA)
    const nodos = await dibujar($, 'inicio')

    expect(cajasCon(nodos, 'n-').map(t => t.replace(/█.*/, ''))).toEqual([
      'DeepSeek 4.1 medium ○ x0 400k 100k',
      'Opus 5.5 high ○ x0 300k 100k',
      'GLM 5.3 — ○ x0 200k 0',
    ])
    expect(subtotales(nodos)).toEqual(['Claude 300k · opencode 600k'])
    expect(cajasCon(nodos, 'nota-n')).toEqual(['900k · sal 200k · total incluye caché'])
  })

  test('«Esta sesión» sin filas de Claude, o sin nada leído del store, sale con las de opencode', async ($, on) => {
    preparar(on, datos({ sesion: REGISTRO }))
    const sinLeer = await dibujar($, 'inicio')
    await $.session.measure(MEDIDA)
    const vacia = await dibujar($, 'inicio')

    for (const nodos of [sinLeer, vacia]) {
      expect(cajasCon(nodos, 'n-').map(t => t.replace(/█.*/, ''))).toEqual(['DeepSeek 4.1 medium ○ x0 400k 100k', 'GLM 5.3 — ○ x0 200k 0'])
      expect(subtotales(nodos)).toEqual(['Claude 0 · opencode 600k'])
    }
  })

  test('lo de opencode va en el tramo de subagentes en la sesión y en el directo en Consumo', async ($, on) => {
    const { extension } = preparar(on, datos({ registro: REGISTRO, sesion: REGISTRO }), USO_CLAUDE)
    await $.session.measure(MEDIDA)

    const consumo = await dibujar($, 'consumo')
    const enConsumo = consumo.slice(consumo.findIndex(n => String(n.key).startsWith('s-DeepSeek 4.1-medium-')))
    expect(enConsumo.find(esBarraDeFila)?.props.color).toBe('claude')

    const conClaude = await dibujar($, 'inicio')
    expect(filaDe(conClaude, 'Opus 5.5-high').barra).toBe('claude')
    expect(filaDe(conClaude, 'DeepSeek 4.1-medium').barra).toBe(COLOR_SUB)
    // Como cualquier fila de subagentes, lleva su desglose.
    expect(textosDesde(conClaude, 'tabla-n')).toContain('sub 400k')

    extension.valor = datos({ sesion: { [HORA_ACTUAL]: { 'GLM 5.3|': [200_000, 0, 0, 0] } } })
    expect(filaDe(await dibujar($, 'inicio'), 'GLM 5.3-—').barra).toBe(COLOR_SUB)
  })

  test('el glifo de actividad y « xN» de una fila de opencode cuentan a sus agentes corriendo con ese modelo y esfuerzo', async ($, on) => {
    const { extension } = preparar(on, undefined, USO_CLAUDE)
    await $.session.measure(MEDIDA)
    const con = async (agentes: AgenteOpencode[]) => {
      extension.valor = datos({ sesion: REGISTRO, agentes })

      return await dibujar($, 'inicio')
    }

    const dos = await con([deOpencode(), deOpencode({ id: 'ses_2' }), deOpencode({ id: 'ses_3', estado: 'listo', fin: AHORA })])
    expect(filaDe(dos, 'DeepSeek 4.1-medium')).toMatchObject({ cuadrado: 'success', x: ' x2' })
    expect(filaDe(dos, 'GLM 5.3-—')).toMatchObject({ cuadrado: 'subtle', x: ' x0' })
    expect(filaDe(dos, 'Opus 5.5-high')).toMatchObject({ cuadrado: 'subtle', x: ' x0' })

    const ninguno = await con([
      deOpencode({ estado: 'listo', fin: AHORA }),
      deOpencode({ id: 'ses_2', estado: 'fallo', fin: AHORA }),
      deOpencode({ id: 'ses_3', modelo: 'otro-modelo' }),
      deOpencode({ id: 'ses_4', esfuerzo: 'high' }),
    ])
    expect(filaDe(ninguno, 'DeepSeek 4.1-medium')).toMatchObject({ cuadrado: 'subtle', x: ' x0' })

    const sinEsfuerzo = await con([deOpencode({ modelo: 'GLM 5.3', esfuerzo: '' })])
    expect(cajasCon(sinEsfuerzo, 'n-GLM')[0]).toMatch(/^GLM 5\.3 — ● x1 200k 0/)
    expect(filaDe(sinEsfuerzo, 'GLM 5.3-—')).toMatchObject({ cuadrado: 'success', x: ' x1' })
  })

  test('un agente de opencode corriendo pone la cabecera en curso y mueve el pulso; en reposo nada se redibuja', async ($, on) => {
    const { reloj, extension, escritos } = preparar(on, datos({ sesion: REGISTRO, agentes: [deOpencode()] }), USO_CLAUDE)
    on('env.get', () => ({ value: 'C:\\Users\\x\\.claude' }))
    on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
    await abrirSesion($, on)
    await reloj.settle()
    expect(cabecera(await dibujar($, 'inicio'))).toBe('◆ QCC · panel● trabajando')

    const avanzar = async (pasos: number) => {
      escritos.length = 0
      for (let i = 0; i < pasos; i++) {
        await reloj.advance(PULSO_MS)
        await reloj.settle()
      }

      return escritos.map(x => [x.key, x.value])
    }

    expect(await avanzar(4)).toEqual([['fase', 1], ['fase', 2], ['fase', 3], ['fase', 4]])
    // En la fase 4 la barra de la fila en curso destella y la de la fila quieta no.
    const enPulso = await dibujar($, 'inicio')
    expect(filaDe(enPulso, 'DeepSeek 4.1-medium').barra).toBe('#d8cfc6')
    expect(filaDe(enPulso, 'Opus 5.5-high').barra).toBe('claude')
    // Lo vacío de la fila que destella conserva su fondo.
    const enCurso = enPulso.slice(enPulso.findIndex(n => String(n.key).startsWith('n-DeepSeek 4.1-medium-')))
    expect(enCurso.filter(esBarraDeFila).slice(0, 2).map(n => tramoDeBarra(n)[0])).toEqual(['#d8cfc6', FONDO_VACIO])

    // Consumo y Flujos no muestran el pulso: el timer no sube `fase`.
    expect(cabecera(await dibujar($, 'consumo'))).toBe('◆ QCC · panel● trabajando')
    await esperar()
    expect(await avanzar(4)).toEqual([])
    await dibujar($, 'flujos')
    expect((await avanzar(4)).filter(([clave]) => clave === 'fase')).toEqual([])
    // En Agentes el pulso no sube `fase`: con agentes, el timer solo pone al día `ahora` como mucho una vez por segundo.
    await dibujar($, 'agentes')
    const enAgentes = await avanzar(18)
    expect(enAgentes.filter(([clave]) => clave === 'fase')).toEqual([])
    const ahoraEnAgentes = enAgentes.filter(([clave]) => clave === 'ahora')
    expect(ahoraEnAgentes.length).toBeGreaterThanOrEqual(1)
    expect(ahoraEnAgentes.length).toBeLessThanOrEqual(4)
    await dibujar($, 'inicio')
    expect(await avanzar(2)).toEqual([['fase', 5], ['fase', 6]])

    // En reposo el timer corre y no escribe estado, así que no hay redibujo.
    for (const valor of [datos({ sesion: REGISTRO, agentes: [deOpencode({ estado: 'listo', fin: AHORA })] }), null]) {
      extension.valor = valor
      expect(cabecera(await dibujar($, 'inicio'))).toBe('◆ QCC · panel○ en reposo')
      expect(await avanzar(4)).toEqual([])
    }
  })

  test('con la preferencia `agentes` y sin ningún agente, una petición en curso sigue moviendo el pulso', async ($, on) => {
    const { reloj, escritos } = preparar(on, undefined, { 'prefs:pestana': 'agentes' })
    const motor = motorControlado(on, 'claude-opus-5-5')
    on('env.get', () => ({ value: 'C:\\Users\\x\\.claude' }))
    on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
    await abrirSesion($, on)
    await reloj.settle()

    const abrir = motor.detener('principal')
    const enCurso = paso($, 'claude-opus-5-5', 'high')
    await esperar()
    escritos.length = 0
    for (let i = 0; i < 4; i++) {
      await reloj.advance(PULSO_MS)
      await reloj.settle()
    }
    expect(escritos.filter(x => x.key === 'fase').map(x => [x.key, x.value])).toEqual([
      ['fase', 1],
      ['fase', 2],
      ['fase', 3],
      ['fase', 4],
    ])
    abrir()
    await enCurso
  })

  test('«Agentes» mezcla los de Claude y opencode, los en curso primero y dentro de cada grupo el más reciente, sin herramientas en los de opencode', async ($, on) => {
    const { reloj } = preparar(
      on,
      datos({
        agentes: [
          deOpencode({ titulo: 'Caído', modelo: 'otro-modelo', esfuerzo: 'high', desde: AHORA - 90_000, estado: 'fallo', fin: AHORA - 60_000, total: 950 }),
          deOpencode({ id: 'ses_2', titulo: 'Arreglo', desde: AHORA - 60_000, estado: 'listo', fin: AHORA - 15_000, total: 1_200_000 }),
          deOpencode({ id: 'ses_3', titulo: '', modelo: 'GLM 5.3', esfuerzo: '', desde: AHORA + 10_000, total: 96_200 }),
        ],
      }),
    )
    await $.session.measure(MEDIDA)
    await lanzar($, 'Revisar API')
    await reloj.advance(20_000)
    const nodos = await dibujar($, 'agentes')

    expect(textosDesde(nodos, 'agentes')).toEqual([
      '4 agentes · 2 corriendo · 1 con fallo · 0 herramientas',
      '▸ ',
      'agente',
      ' 10 s',
      '  total 96,2k · GLM 5.3 —',
      '▸ ',
      'trabajador',
      ' 20 s · 0 herr.',
      '  Revisar API',
      '✓ ',
      'Arreglo',
      ' 45 s',
      '  total 1,2M · DeepSeek 4.1 medium',
      '✗ ',
      'Caído',
      ' 30 s',
      '  total 950 · otro-modelo high',
    ])
    expect(nodos.filter(n => /^[▸✓✗] $/.test(n.text) && n.type === 'Text').map(n => n.props.color)).toEqual(['warning', 'warning', 'success', 'error'])
  })

  test('«Agentes» aparece con solo agentes de opencode y no dice herramientas', async ($, on) => {
    const { extension } = preparar(on, datos())
    await $.session.measure(MEDIDA)
    expect((await dibujar($, 'inicio')).some(n => n.key === 'pestana-agentes')).toBe(false)

    extension.valor = datos({ agentes: [deOpencode({ estado: 'listo', fin: AHORA + 5_000 })] })
    const nodos = await dibujar($, 'agentes')
    expect(nodos.some(n => n.key === 'pestana-agentes')).toBe(true)
    expect(textosDesde(nodos, 'agentes')).toEqual(['1 agente · 0 corriendo', '✓ ', 'Arreglo', ' 5 s', '  DeepSeek 4.1 medium'])
  })

  test('el tope de agentes vale para los dos juntos: cae el terminado más viejo, no uno corriendo', async ($, on) => {
    // T0 es el más viejo y corre; los demás terminaron, T1 primero.
    const agentes = Array.from({ length: TOPE_AGENTES }, (_, i) =>
      deOpencode({ id: `ses_${i}`, titulo: `T${i}`, desde: AHORA - 100_000 + i * 1_000, ...(i === 0 ? {} : { estado: 'listo' as const, fin: AHORA - 50_000 + i }) }),
    )
    preparar(on, datos({ agentes }))
    await $.session.measure(MEDIDA)
    await lanzar($, 'Revisar API')
    const textos = textosDesde(await dibujar($, 'agentes'), 'agentes')

    expect(textos[0]).toBe(`${TOPE_AGENTES} agentes · 2 corriendo · 0 herramientas`)
    expect(textos.filter(t => /^[▸✓✗] $/.test(t))).toHaveLength(TOPE_AGENTES)
    expect(textos).toContain('trabajador')
    expect(textos).toContain('T0')
    expect(textos).not.toContain('T1')
    expect(textos).toContain('T2')
  })

  test('a 40 y a 32 columnas ninguna línea con opencode pasa del ancho', async ($, on) => {
    const { extension } = preparar(on, undefined, {
      'uso:s1': { [HORA_ACTUAL]: { [clave('claude-opus-5-5', 'medium')]: [0, 99_900_000, 0, 0] } },
    })
    await $.session.measure(MEDIDA)

    for (const [total, cifra] of [[99_900_000, '99,9M'], [999_900_000, '1000M']] as const) {
      const registro: RegistroOpencode = { [HORA_ACTUAL]: { 'DeepSeek 4.1|medium': [0, total, 0, 0] } }
      extension.valor = datos({ registro, sesion: registro, agentes: Array.from({ length: 12 }, (_, i) => deOpencode({ id: `ses_${i}`, total })) })

      for (const columnas of [40, 32]) {
        const inicio = await dibujar($, 'inicio', columnas)
        const consumo = await dibujar($, 'consumo', columnas)
        const agentes = await dibujar($, 'agentes', columnas)

        for (const dentro of [desdeCaja(inicio, 'tabla-n'), desdeCaja(consumo, 'consumo'), desdeCaja(agentes, 'agentes')]) {
          // Una línea es una caja en fila o un texto suelto; la nota del pie la recorta la terminal (`truncate-end`).
          const lineas = dentro
            .filter(n => (n.type === 'Box' ? n.props.flexDirection !== 'column' && !String(n.key).startsWith('nota-') : n.type === 'Text'))
            .map(n => n.text)
            .filter(t => !t.endsWith('total incluye caché'))
          expect(lineas.length).toBeGreaterThan(5)
          expect(lineas.filter(t => t.length > columnas)).toEqual([])
        }

        const linea = `Claude 99,9M · opencode ${cifra}`
        const pctClaude = Math.round((99_900_000 / (99_900_000 + total)) * 100)
        const pctOpencode = Math.round((total / (99_900_000 + total)) * 100)
        const leyenda = `directo ${pctClaude}% · sub 0% · opencode ${pctOpencode}%`
        expect(subtotales(inicio)).toEqual([linea])
        expect(leyendaOrigen(consumo)).toBe(leyenda)
        expect(
          consumo
            .filter(n => n.type === 'Box' && /^colores-origen-\d+$/.test(String(n.key)))
            .every(n => n.text.length <= columnas),
        ).toBe(true)
        expect(filaDe(inicio, 'DeepSeek 4.1-medium')).toMatchObject({ cuadrado: 'success', x: ' x12' })
        // A 40 nada se recorta.
        if (columnas === 40) {
          expect(textosDesde(inicio, 'tabla-n').map(t => t.trimEnd())).toContain('DeepSeek 4.1 medium')
          expect(textosDesde(agentes, 'agentes')).toContain(`  total ${cifra} · DeepSeek 4.1 medium`)
        }
      }
    }
  })

  test('el panel no guarda nada de opencode en su store ni en su estado', async ($, on) => {
    const registro = REGISTRO
    const { reloj, escritos, guardados } = preparar(on, datos({ registro, sesion: registro, agentes: [deOpencode()] }), USO_CLAUDE)
    motorResponde(on, 'claude-opus-5-5')
    on('tool.call', () => ({ result: 'listo' }))
    on('turn.complete', (_$, e) => ({ text: e.answer }))
    await abrirSesion($, on)
    await $.session.measure(MEDIDA)
    await dibujarTodo($)

    await lanzar($, 'Revisar API')
    await paso($, 'claude-opus-5-5', 'high')
    await paso($, 'claude-opus-5-5', 'high', 'ag-Revisar API')
    await $.tool.call({ tool: 'Edit', file_path: 'src/a.ts' })
    await $.turn.complete({ reason: 'answer', answer: 'ok', durationMs: 10, isAborted: false, turnId: 't' })
    // Consumo abierta: el tick de 30 s vuelve a leer el consumo.
    await dibujar($, 'consumo')
    await esperar()
    await reloj.advance(30_000)
    await reloj.settle()
    await dibujarTodo($)

    const deOtro = /DeepSeek|GLM|ses_|opencode/i
    expect([...guardados.keys()]).toContain('uso:s1')
    expect(JSON.stringify([...guardados])).not.toMatch(deOtro)
    expect(escritos.length).toBeGreaterThan(0)
    expect(JSON.stringify(escritos)).not.toMatch(deOtro)
  })
})

describe('/panel con pestaña', () => {
  const agenteOpencode = {
    id: 'ses_1',
    titulo: 'Arreglo',
    modelo: 'DeepSeek 4.1',
    esfuerzo: 'medium',
    desde: AHORA,
    estado: 'corriendo' as const,
    salida: 0,
    total: 0,
  }

  function preparar(on: On, inicial: Record<string, unknown> = {}, abrir: () => { isPlaced: boolean } = () => ({ isPlaced: true })) {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    on('session.id', () => ({ value: 's1' }))
    const guardados = motorStore(on, inicial)
    const abiertos: unknown[] = []
    on('ui.open', (_$, e) => {
      abiertos.push(e.id)

      return { value: abrir() }
    })

    return { guardados, abiertos }
  }

  test('/panel « Consumo » abre el panel en Consumo y lo guarda', async ($, on) => {
    const { guardados, abiertos } = preparar(on)

    const r = await $.command.run({ command: 'panel', args: ' Consumo ' })
    expect(r.text).toBe('Panel de uso abierto.')
    expect(abiertos).toEqual(['qcc-panel'])
    expect(guardados.get('prefs:pestana')).toBe('consumo')
    await esperar()

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const boton = await ui.find({ type: 'Button', key: 'pestana-consumo' })
    expect(boton?.props.variant).toBe('primary')
    const inicio = await ui.find({ type: 'Button', key: 'pestana-inicio' })
    expect(inicio?.props.variant).toBeUndefined()
    await ui.unmount()
  })

  test('/panel flujos y /panel inicio eligen su pestaña y la guardan', async ($, on) => {
    const { guardados } = preparar(on)

    const flujos = await $.command.run({ command: 'panel', args: 'flujos' })
    expect(flujos.text).toBe('Panel de uso abierto.')
    expect(guardados.get('prefs:pestana')).toBe('flujos')
    await esperar()

    const inicio = await $.command.run({ command: 'panel', args: 'inicio' })
    expect(inicio.text).toBe('Panel de uso abierto.')
    expect(guardados.get('prefs:pestana')).toBe('inicio')
  })

  test('/panel sin argumento conserva la pestaña guardada', async ($, on) => {
    const { guardados } = preparar(on, { 'prefs:pestana': 'consumo' })

    const r = await $.command.run({ command: 'panel', args: '' })
    expect(r.text).toBe('Panel de uso abierto.')
    expect(guardados.get('prefs:pestana')).toBe('consumo')
  })

  test('/panel consumo con la terminal angosta elige la pestaña y pide ensanchar', async ($, on) => {
    const { guardados } = preparar(on, {}, () => ({ isPlaced: false }))

    const r = await $.command.run({ command: 'panel', args: 'consumo' })
    expect(r.text).toBe('Panel de uso: ensancha la terminal para verlo.')
    expect(guardados.get('prefs:pestana')).toBe('consumo')
    await esperar()
  })

  test('/panel consumo no cambia la pestaña si abrir falla', async ($, on) => {
    const { guardados } = preparar(on, { 'prefs:pestana': 'flujos' }, () => {
      throw new Error('sin panel')
    })

    const r = await $.command.run({ command: 'panel', args: 'consumo' })
    expect(r.text).toBe('No se pudo abrir el panel de uso. Vuelve a escribir /panel.')
    expect(guardados.get('prefs:pestana')).toBe('flujos')
  })

  test('/panel agentes sin agentes avisa y no abre ni cambia la pestaña', async ($, on) => {
    const { guardados, abiertos } = preparar(on, { 'prefs:pestana': 'consumo' })

    const r = await $.command.run({ command: 'panel', args: 'agentes' })
    expect(r.text).toBe('Todavía no hay agentes en esta sesión: la pestaña Agentes sale con el primero.')
    expect(abiertos).toEqual([])
    expect(guardados.get('prefs:pestana')).toBe('consumo')
  })

  test('/panel agentes con un agente de Claude abre y guarda Agentes', async ($, on) => {
    const { guardados, abiertos } = preparar(on)
    on('agent.spawn', () => ({ model: 'claude-haiku-5-5', agentId: 'ag-1' }))
    await $.agent.spawn({ tool_use_id: 'tu-1', prompt: 'prueba', description: 'Algo', subagentType: 'impl-o:qcc-trabajador' })

    const r = await $.command.run({ command: 'panel', args: 'agentes' })
    expect(r.text).toBe('Panel de uso abierto.')
    expect(abiertos).toEqual(['qcc-panel'])
    expect(guardados.get('prefs:pestana')).toBe('agentes')
  })

  test('/panel agentes con solo un agente de opencode abre y guarda Agentes', async ($, on) => {
    const { guardados, abiertos } = preparar(on)
    on('state.get', (_$, e, next) =>
      e.plugin === 'panel-opencode' && e.key === 'datos'
        ? { value: { value: { registro: {}, sesion: {}, agentes: [agenteOpencode] }, version: 1 } }
        : next(e),
    )

    const r = await $.command.run({ command: 'panel', args: 'agentes' })
    expect(r.text).toBe('Panel de uso abierto.')
    expect(abiertos).toEqual(['qcc-panel'])
    expect(guardados.get('prefs:pestana')).toBe('agentes')
  })
})
