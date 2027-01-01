import type { SessionContextBreakdown } from 'claude-code'
import { describe, expect, test } from 'claude-code/testing'

import { aDesglose, barra, barraPartida, conPulso, cuotaUsado, desgloseTramos, duracion, etiquetasAlineadas, falta, lineaContexto, lineaLimite, marcador, ordenar, ordenLeyenda, pct, pctParte, pestanaValida, relleno, repartir, resumenContexto, tokens, tono, tonoCompactacion, totalConSalida, tramos, unirPorColor, yaReinicio } from '../hooks/formato'
import type { Desglose, Parte } from '../types'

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

  test('barra: lo mayor que 0 lleva al menos una celda y solo el 100 % llena la barra entera', async () => {
    const llenas = (porcentaje: number, ancho: number) => [...barra(porcentaje, ancho)].filter(c => c === '█').length

    expect(llenas(0, 12)).toBe(0)
    expect(llenas(0.1, 12)).toBe(1)
    expect(llenas(3, 12)).toBe(1)
    expect(llenas(50, 12)).toBe(6)
    expect(llenas(97, 12)).toBe(11)
    expect(llenas(99.9, 12)).toBe(11)
    expect(llenas(100, 12)).toBe(12)
    expect(llenas(130, 12)).toBe(12)
    expect(llenas(3, 1)).toBe(1)
    expect(barra(3, 1)).toBe('█')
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

  test('barraPartida: sub muy pequeño deja una celda de sub y sub casi igual a la parte deja una principal', async () => {
    expect(barraPartida(50, 0.1, 12)).toEqual({ principal: '█████', sub: '█', vacio: '      ' })
    expect(barraPartida(50, 49.9, 12)).toEqual({ principal: '█', sub: '█████', vacio: '      ' })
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

  test('ordenar: 5 h, semana y después los demás límites', async () => {
    const limites = ['spend_limit', 'seven_day', 'five_hour'].map(kind => ({ kind }))

    expect(ordenar(limites).map(l => l.kind)).toEqual(['five_hour', 'seven_day', 'spend_limit'])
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
