import { describe, expect, test } from 'claude-code/testing'

import type { Consumo, FilaConsumo } from '../types'
import { cabeceraConsumo, composicion, origenes } from '../hooks/graficos'
import type { FilaComposicion } from '../hooks/graficos'

const DESDE_HOY = new Date(2026, 5, 11, 0, 0).getTime()
const DESDE_SEMANA = new Date(2026, 5, 11, 21, 0).getTime()
const DESDE_MES = new Date(2026, 5, 1, 0, 0).getTime()
const DESDE_ANIO = new Date(2026, 0, 1, 0, 0).getTime()

function consumo(cambios: Partial<Consumo> = {}): Consumo {
  return {
    desde: DESDE_MES,
    filas: [],
    total: 1_000_000,
    salida: 0,
    cuentas: [0, 0, 0, 0],
    registroDesde: null,
    unidad: 'dia',
    tramos: [],
    ...cambios,
  }
}

function fila(origen: 'principal' | 'subagente', total: number, sub?: number): FilaConsumo {
  return {
    modelo: 'Opus 5.5',
    esfuerzo: 'high',
    origen,
    total,
    salida: 0,
    cuentas: [0, 0, 0, total],
    ...(sub === undefined ? {} : { sub }),
  }
}

function impresa(f: FilaComposicion): string {
  return `${f.etiqueta}  ${f.barra.join('')} ${f.leyenda}`
}

describe('cabeceraConsumo', () => {
  test('HOY: título, total con salida y subida frente a ayer', () => {
    const c = consumo({ desde: DESDE_HOY, total: 12_400_000, salida: 96_000, anterior: 10_500_000 })
    const lineas = cabeceraConsumo(c, 'hoy', 40)

    expect(lineas).toEqual([
      `HOY 12,4M · sal 96k${' '.repeat(7)}▲ 18 % vs ayer`,
      'desde 00:00 · total incluye caché',
    ])
  })

  test('SEMANA: título, ▼ frente a ant. si cabe y fecha con día corto', () => {
    const c = consumo({ desde: DESDE_SEMANA, anterior: 1_050_000 })
    const estrecha = cabeceraConsumo(c, 'semana', 40)
    expect(estrecha[0]).toBe(`SEMANA 1M · sal 0${' '.repeat(40 - 17 - 13)}▼ 5 % vs ant.`)
    expect(estrecha[1]?.startsWith('desde jue 11, 21:00 · total incl')).toBe(true)
    expect(estrecha[1]).toHaveLength(40)
    expect(estrecha[1]?.endsWith('…')).toBe(true)

    const ancha = cabeceraConsumo(c, 'semana', 60)
    expect(ancha[0]).toBe(`SEMANA 1M · sal 0${' '.repeat(60 - 17 - 13)}▼ 5 % vs ant.`)
    expect(ancha[1]).toBe('desde jue 11, 21:00 · total incluye caché')
  })

  test('MES: ▼ frente a ant. y fecha día mes año', () => {
    const c = consumo({ desde: DESDE_MES, anterior: 1_050_000 })
    const lineas = cabeceraConsumo(c, 'mes', 40)

    expect(lineas).toEqual([
      `MES 1M · sal 0${' '.repeat(13)}▼ 5 % vs ant.`,
      'desde 1 jun 2026 · total incluye caché',
    ])
  })

  test('AÑO: ▲ frente a ant. y fecha día mes año', () => {
    const c = consumo({ desde: DESDE_ANIO, anterior: 800_000 })
    const lineas = cabeceraConsumo(c, 'anio', 40)

    expect(lineas).toEqual([
      `AÑO 1M · sal 0${' '.repeat(12)}▲ 25 % vs ant.`,
      'desde 1 ene 2026 · total incluye caché',
    ])
  })

  test('a 40 columnas la comparación cabe en Hoy, Semana, Mes y Año con 119M y salida de 1,1M; a 32 no cabe', () => {
    const anterior = 100_847_458
    const casos = [
      ['hoy', DESDE_HOY, 'HOY', '▲ 18 % vs ayer'],
      ['semana', DESDE_SEMANA, 'SEMANA', '▲ 18 % vs ant.'],
      ['mes', DESDE_MES, 'MES', '▲ 18 % vs ant.'],
      ['anio', DESDE_ANIO, 'AÑO', '▲ 18 % vs ant.'],
    ] as const

    for (const [periodo, desde, titulo, comparacion] of casos) {
      const c = consumo({ desde, total: 119_000_000, salida: 1_100_000, anterior })
      const izquierda = `${titulo} 119M · sal 1,1M`
      const ancha = cabeceraConsumo(c, periodo, 40)
      expect(ancha[0]).toBe(`${izquierda}${' '.repeat(40 - izquierda.length - comparacion.length)}${comparacion}`)
      expect(ancha[0]).toHaveLength(40)

      const estrecha = cabeceraConsumo(c, periodo, 32)
      expect(estrecha[0]).toBe(izquierda)
      expect(estrecha[0]).not.toContain('vs ')
      for (const linea of estrecha) expect(linea.length).toBeLessThanOrEqual(32)
    }
  })

  test('comparación igual al redondear da = y los anterior ausentes, null o 0 no comparan', () => {
    const igual = consumo({ desde: DESDE_HOY, anterior: 1_004_000 })
    const lineas = cabeceraConsumo(igual, 'hoy', 40)
    expect(lineas[0]).toBe(`HOY 1M · sal 0${' '.repeat(17)}= vs ayer`)

    for (const anterior of [undefined, null, 0]) {
      const c = consumo({ desde: DESDE_HOY, anterior })
      expect(cabeceraConsumo(c, 'hoy', 40)[0]).toBe('HOY 1M · sal 0')
    }
  })

  test('TODO: HISTÓRICO sin comparación y anotado desde el dato más viejo', () => {
    const conDato = consumo({ total: 1_000_000, anterior: 900_000, registroDesde: new Date(2026, 4, 15).getTime() })
    const lineas = cabeceraConsumo(conDato, 'todo', 50)
    expect(lineas).toEqual([
      'HISTÓRICO 1M · sal 0',
      'anotado desde 15 may 2026 · total incluye caché',
    ])

    const sinDato = consumo({ registroDesde: null })
    expect(cabeceraConsumo(sinDato, 'todo', 40)[1]).toBe('anotado desde — · total incluye caché')
  })

  test('anotado desde cuando registroDesde es posterior al inicio; en HOY la fecha es HH:MM', () => {
    const c = consumo({ desde: DESDE_HOY, registroDesde: new Date(2026, 5, 11, 9, 5).getTime() })
    expect(cabeceraConsumo(c, 'hoy', 50)).toEqual([
      'HOY 1M · sal 0',
      'anotado desde 09:05 · total incluye caché',
    ])
  })

  test('cada línea mide a lo más interior: a 40 y a 32, recortando con …', () => {
    const casos: [Consumo, 'hoy' | 'semana' | 'mes' | 'anio' | 'todo'][] = [
      [consumo({ desde: DESDE_HOY, total: 12_400_000, salida: 96_000, anterior: 10_500_000 }), 'hoy'],
      [consumo({ desde: DESDE_SEMANA, anterior: 1_050_000 }), 'semana'],
      [consumo({ desde: DESDE_MES, anterior: 1_050_000 }), 'mes'],
      [consumo({ desde: DESDE_ANIO, anterior: 800_000 }), 'anio'],
      [consumo({ registroDesde: new Date(2026, 4, 15).getTime() }), 'todo'],
    ]
    for (const [c, periodo] of casos) {
      for (const interior of [40, 32]) {
        const lineas = cabeceraConsumo(c, periodo, interior)
        expect(lineas).toHaveLength(2)
        for (const linea of lineas) expect(linea.length).toBeLessThanOrEqual(interior)
      }
    }

    const mes = cabeceraConsumo(casos[2]![0], 'mes', 32)
    expect(mes[0]).toBe(`MES 1M · sal 0${' '.repeat(32 - 14 - 13)}▼ 5 % vs ant.`)
    expect(mes[1]).toHaveLength(32)
    expect(mes[1]?.endsWith('…')).toBe(true)
  })
})

describe('composicion', () => {
  test('con opencode: Claude y opencode en origen, caché y salida en tokens', () => {
    const filas = composicion({ directo: 50, subagentes: 12, opencode: 38 }, [8, 1, 80, 11], 40)

    expect(filas.map(f => f.etiqueta)).toEqual(['origen', 'tokens'])
    expect(filas[0]?.leyenda).toBe('Claude 62 % · opencode 38 %')
    expect(filas[0]?.barra).toHaveLength(3)
    expect(filas[0]?.barra.join('')).toHaveLength(4)
    expect(filas[1]?.leyenda).toBe('caché 91 % · sal 1 %')
    expect(filas[1]?.barra).toHaveLength(4)
    expect(filas[1]?.barra.join('')).toHaveLength(11)
    for (const f of filas) {
      expect(impresa(f)).toHaveLength(40)
    }
  })

  test('sin opencode: directo y sub; cada fila cabe en interior', () => {
    const filas = composicion({ directo: 80, subagentes: 20, opencode: 0 }, [8, 1, 80, 11], 40)

    expect(filas[0]?.leyenda).toBe('directo 80 % · sub 20 %')
    expect(filas[0]?.barra).toHaveLength(2)
    for (const f of filas) expect(impresa(f)).toHaveLength(40)

    for (const interior of [40, 32]) {
      const angostas = composicion({ directo: 50, subagentes: 12, opencode: 38 }, [8, 1, 80, 11], interior)
      for (const f of angostas) expect(impresa(f).length).toBeLessThanOrEqual(interior)
    }
    const a32 = composicion({ directo: 50, subagentes: 12, opencode: 38 }, [8, 1, 80, 11], 32)
    expect(a32[0]?.leyenda).toHaveLength(19)
    expect(a32[0]?.leyenda.endsWith('…')).toBe(true)
    expect(a32[0]?.barra.join('')).toHaveLength(4)
    expect(impresa(a32[0]!)).toHaveLength(32)
    expect(impresa(a32[1]!)).toHaveLength(32)
  })

  test('sin datos: barra de espacios y leyenda —', () => {
    const filas = composicion({ directo: 0, subagentes: 0, opencode: 0 }, [0, 0, 0, 0], 40)

    for (const f of filas) {
      expect(f.leyenda).toBe('—')
      expect(f.barra.join('')).toBe(' '.repeat(30))
      expect(impresa(f)).toHaveLength(40)
    }
    expect(filas[0]?.barra).toHaveLength(2)
    expect(filas[1]?.barra).toHaveLength(4)
  })
})

describe('origenes', () => {
  test('suma subagentes de las filas, resta directo y suma opencode por diferencia de totales', () => {
    const claude = consumo({
      total: 100,
      filas: [fila('principal', 60, 15), fila('principal', 20), fila('subagente', 25)],
    })
    const mezclado = consumo({ total: 130 })
    expect(origenes(claude, mezclado)).toEqual({ directo: 60, subagentes: 40, opencode: 30 })
  })

  test('opencode nunca es negativo', () => {
    const claude = consumo({ total: 100 })
    const mezclado = consumo({ total: 90 })
    expect(origenes(claude, mezclado)).toEqual({ directo: 100, subagentes: 0, opencode: 0 })
  })
})
