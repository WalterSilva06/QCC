import { describe, expect, test } from 'claude-code/testing'

import type { Consumo, FilaConsumo } from '../types'
import { cabeceraConsumo, composicion, origenes, partesDeOrigen, resumenPeriodo } from '../hooks/graficos'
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
  if (f.leyenda === '') return `${f.etiqueta}  ${f.barra.join('')}`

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
    expect(estrecha[1]).toBe('desde jue 11, 21:00 · con caché')
    expect(estrecha[1]).toHaveLength(31)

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

  test('a 40 columnas la comparación cabe en Hoy, Semana, Mes y Año con 119M y salida de 1,1M; a 32 sale la forma corta', () => {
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
      const corta = comparacion.split(' vs ')[0] ?? ''
      expect(estrecha[0]).toBe(`${izquierda}${' '.repeat(32 - izquierda.length - corta.length)}${corta}`)
      expect(estrecha[0]).toHaveLength(32)
      expect(estrecha[0]).not.toContain('vs ')
      for (const linea of estrecha) expect(linea.length).toBeLessThanOrEqual(32)

      const justa = cabeceraConsumo(c, periodo, izquierda.length + 6)
      expect(justa[0]).toBe(izquierda)
      for (const linea of justa) expect(linea.length).toBeLessThanOrEqual(izquierda.length + 6)
    }
  })

  test('comparación igual al redondear da = y los anterior ausentes, null o 0 no comparan', () => {
    const igual = consumo({ desde: DESDE_HOY, anterior: 1_004_000 })
    const lineas = cabeceraConsumo(igual, 'hoy', 40)
    expect(lineas[0]).toBe(`HOY 1M · sal 0${' '.repeat(17)}= vs ayer`)

    const izquierda = 'HOY 1M · sal 0'
    const sinSitio = cabeceraConsumo(igual, 'hoy', izquierda.length + 5)
    expect(sinSitio[0]).toBe(izquierda)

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

  test('TODO con variantes cortas: con caché a 40, fecha sola a 28 y recortada con … a 20', () => {
    const c = consumo({ total: 1_000_000, registroDesde: new Date(2026, 4, 15).getTime() })

    expect(cabeceraConsumo(c, 'todo', 40)[1]).toBe('anotado desde 15 may 2026 · con caché')
    expect(cabeceraConsumo(c, 'todo', 28)[1]).toBe('anotado desde 15 may 2026')
    const recortada = cabeceraConsumo(c, 'todo', 20)[1]
    expect(recortada).toHaveLength(20)
    expect(recortada?.endsWith('…')).toBe(true)
  })

  test('anotado desde cuando registroDesde es posterior al inicio; en HOY la fecha es HH:MM', () => {
    const c = consumo({ desde: DESDE_HOY, registroDesde: new Date(2026, 5, 11, 9, 5).getTime() })
    expect(cabeceraConsumo(c, 'hoy', 50)).toEqual([
      'HOY 1M · sal 0',
      'anotado desde 09:05 · total incluye caché',
    ])
  })

  test('cada línea mide a lo más interior: a 40 y a 32', () => {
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
    expect(mes[1]).toBe('desde 1 jun 2026 · con caché')
  })

  test('con origenDesde en TODO la segunda línea es anotado: Claude y opencode por día y mes corto', () => {
    const c = consumo({
      registroDesde: new Date(2026, 4, 15).getTime(),
      origenDesde: { claude: new Date(2026, 11, 2).getTime(), opencode: new Date(2026, 10, 23).getTime() },
    })
    expect(cabeceraConsumo(c, 'todo', 50)).toEqual([
      'HISTÓRICO 1M · sal 0',
      'anotado: Claude 2 dic · opencode 23 nov',
    ])
  })

  test('con origenDesde en años distintos cada fecha lleva el año de dos dígitos', () => {
    const c = consumo({
      origenDesde: { claude: new Date(2025, 11, 30).getTime(), opencode: new Date(2026, 0, 2).getTime() },
    })
    expect(cabeceraConsumo(c, 'anio', 50)[1]).toBe('anotado: Claude 30 dic 25 · opencode 2 ene 26')
    expect(cabeceraConsumo(c, 'anio', 40)[1]).toBe('Claude 30 dic 25 · opencode 2 ene 26')
  })

  test('origenDesde con menos de un día de diferencia o fuera de Año y TODO no cambia la segunda línea', () => {
    const cercano = consumo({
      registroDesde: new Date(2026, 4, 15).getTime(),
      origenDesde: { claude: new Date(2026, 11, 2, 0).getTime(), opencode: new Date(2026, 11, 3, 0).getTime() },
    })
    expect(cabeceraConsumo(cercano, 'todo', 50)[1]).toBe('anotado desde 15 may 2026 · total incluye caché')

    const semana = consumo({
      desde: DESDE_SEMANA,
      origenDesde: { claude: new Date(2026, 11, 2).getTime(), opencode: new Date(2025, 10, 23).getTime() },
    })
    expect(cabeceraConsumo(semana, 'semana', 60)[1]).toBe('desde jue 11, 21:00 · total incluye caché')
  })

  test('a las 10:10 la hora y los minutos van sin cero delante', () => {
    const c = consumo({ desde: new Date(2026, 5, 11, 10, 10).getTime() })

    expect(cabeceraConsumo(c, 'hoy', 60)[1]).toBe('desde 10:10 · total incluye caché')
    expect(cabeceraConsumo(c, 'semana', 60)[1]).toBe('desde jue 11, 10:10 · total incluye caché')
  })

  test('la comparación corta cabe justo con un espacio de separación', () => {
    const linea = 'HOY 12,4M · sal 96k ▲ 18 %'
    const c = consumo({ desde: DESDE_HOY, total: 12_400_000, salida: 96_000, anterior: 10_500_000 })

    expect(cabeceraConsumo(c, 'hoy', linea.length)[0]).toBe(linea)
  })
})

describe('resumenPeriodo', () => {
  test('HOY: pico por hora local, ritmo por hora y sesiones y respuestas', () => {
    const ahora = new Date(2026, 5, 11, 14, 0).getTime()
    const c = consumo({
      desde: new Date(2026, 5, 11, 12, 0).getTime(),
      total: 4_000_000,
      unidad: 'hora',
      tramos: [
        { inicio: new Date(2026, 5, 11, 13, 0).getTime(), total: 1_500_000 },
        { inicio: new Date(2026, 5, 11, 14, 0).getTime(), total: 2_500_000 },
      ],
      sesiones: 3,
      respuestas: 1,
    })
    expect(resumenPeriodo(c, 'hoy', ahora, 60)).toEqual([
      'pico 14h 2,5M · 2M/h',
      '3 sesiones · 1 respuesta',
    ])
  })

  test('HOY: el ritmo cuenta desde el primer dato si el registro empezó hoy', () => {
    const ahora = new Date(2026, 5, 11, 16, 0).getTime()
    const base = {
      desde: new Date(2026, 5, 11, 0, 0).getTime(),
      total: 2_000_000,
      unidad: 'hora' as const,
      tramos: [
        { inicio: new Date(2026, 5, 11, 14, 0).getTime(), total: 1_500_000 },
        { inicio: new Date(2026, 5, 11, 15, 0).getTime(), total: 500_000 },
      ],
    }
    const conRegistroHoy = consumo({ ...base, registroDesde: new Date(2026, 5, 11, 14, 0).getTime() })
    expect(resumenPeriodo(conRegistroHoy, 'hoy', ahora, 60)).toEqual(['pico 14h 1,5M · 1M/h'])
    const conRegistroAnterior = consumo({ ...base, registroDesde: new Date(2026, 5, 10, 9, 0).getTime() })
    expect(resumenPeriodo(conRegistroAnterior, 'hoy', ahora, 60)).toEqual(['pico 14h 1,5M · 125k/h'])
  })

  test('SEMANA: pico con día corto, promedio diario desde el inicio y otra cuenta aparte', () => {
    const ahora = new Date(2026, 5, 11, 12, 0).getTime()
    const c = consumo({
      desde: new Date(2026, 5, 8, 0, 0).getTime(),
      total: 7_000_000,
      unidad: 'dia',
      tramos: [
        { inicio: new Date(2026, 5, 8, 0, 0).getTime(), total: 1_000_000 },
        { inicio: new Date(2026, 5, 9, 0, 0).getTime(), total: 3_000_000 },
        { inicio: new Date(2026, 5, 10, 0, 0).getTime(), total: 1_500_000 },
      ],
      sesiones: 1,
      respuestas: 5,
      otraCuenta: 2_000_000,
    })
    expect(resumenPeriodo(c, 'semana', ahora, 60)).toEqual([
      'pico mar 9 3M · 2M/día',
      '1 sesión · 5 respuestas',
      'otra cuenta: 2M (aparte)',
    ])
  })

  test('MES: pico, días activos y proyección de cierre, sesiones, respuestas y otra cuenta', () => {
    const ahora = new Date(2026, 5, 20, 0, 0).getTime()
    const c = consumo({
      desde: DESDE_MES,
      total: 3_800_000,
      unidad: 'dia',
      tramos: [
        { inicio: new Date(2026, 5, 14, 0, 0).getTime(), total: 0 },
        { inicio: new Date(2026, 5, 15, 0, 0).getTime(), total: 1_000_000 },
        { inicio: new Date(2026, 5, 16, 0, 0).getTime(), total: 500_000 },
      ],
      sesiones: 10,
      respuestas: 40,
      otraCuenta: 500_000,
    })
    expect(resumenPeriodo(c, 'mes', ahora, 60)).toEqual([
      'pico lun 15 1M · 200k/día',
      '2 días activos · proyección 6M',
      '10 sesiones · 40 respuestas',
      'otra cuenta: 500k (aparte)',
    ])
  })

  test('MES con un solo día activo usa el singular', () => {
    const ahora = new Date(2026, 5, 20, 0, 0).getTime()
    const c = consumo({
      desde: DESDE_MES,
      total: 1_900_000,
      unidad: 'dia',
      tramos: [{ inicio: new Date(2026, 5, 15, 0, 0).getTime(), total: 1_900_000 }],
    })
    expect(resumenPeriodo(c, 'mes', ahora, 60)).toEqual([
      'pico lun 15 1,9M · 100k/día',
      '1 día activo · proyección 3M',
    ])
  })

  test('AÑO: récord del mes con su año y promedio por mes entre el primero y el último tramo con uso', () => {
    const ahora = new Date(2026, 11, 31, 12, 0).getTime()
    const c = consumo({
      desde: DESDE_ANIO,
      total: 1_000_000_000,
      unidad: 'mes',
      tramos: [
        { inicio: new Date(2026, 9, 1).getTime(), total: 600_000_000 },
        { inicio: new Date(2026, 10, 1).getTime(), total: 0 },
        { inicio: new Date(2026, 11, 1).getTime(), total: 400_000_000 },
      ],
      sesiones: 2,
    })
    expect(resumenPeriodo(c, 'anio', ahora, 60)).toEqual([
      'récord oct 2026 600M · 333M/mes',
      '2 sesiones',
    ])
  })

  test('TODO con unidad mes: récord por mes y año', () => {
    const c = consumo({
      desde: new Date(2025, 0, 1).getTime(),
      total: 1_000_000_000,
      unidad: 'mes',
      tramos: [
        { inicio: new Date(2025, 10, 1).getTime(), total: 600_000_000 },
        { inicio: new Date(2025, 11, 1).getTime(), total: 400_000_000 },
      ],
    })
    expect(resumenPeriodo(c, 'todo', new Date(2026, 5, 11).getTime(), 60)).toEqual([
      'récord nov 2025 600M · 500M/mes',
    ])
  })

  test('AÑO con unidad año: récord por año y promedio por año', () => {
    const c = consumo({
      desde: new Date(2020, 0, 1).getTime(),
      total: 1_000_000_000,
      unidad: 'anio',
      tramos: [
        { inicio: new Date(2024, 0, 1).getTime(), total: 0 },
        { inicio: new Date(2025, 0, 1).getTime(), total: 600_000_000 },
        { inicio: new Date(2026, 0, 1).getTime(), total: 400_000_000 },
      ],
    })
    expect(resumenPeriodo(c, 'anio', new Date(2026, 6, 1).getTime(), 60)).toEqual([
      'récord 2025 600M · 500M/año',
    ])
  })

  test('sin campos opcionales no hay líneas de sesiones, respuestas ni otra cuenta', () => {
    const ahora = new Date(2026, 5, 11, 12, 0).getTime()
    const c = consumo({
      desde: new Date(2026, 5, 8, 0, 0).getTime(),
      total: 7_000_000,
      unidad: 'dia',
      tramos: [{ inicio: new Date(2026, 5, 9, 0, 0).getTime(), total: 3_000_000 }],
    })
    expect(resumenPeriodo(c, 'semana', ahora, 60)).toEqual(['pico mar 9 3M · 2M/día'])
  })

  test('total 0 devuelve [] salvo la línea de otra cuenta', () => {
    const ahora = new Date(2026, 5, 11, 12, 0).getTime()
    const tramos = [{ inicio: new Date(2026, 5, 9, 0, 0).getTime(), total: 3_000_000 }]

    expect(resumenPeriodo(consumo({ total: 0, tramos, sesiones: 5, respuestas: 5 }), 'semana', ahora, 60)).toEqual([])
    expect(resumenPeriodo(consumo({ total: 0, otraCuenta: 2_000_000 }), 'semana', ahora, 60)).toEqual([
      'otra cuenta: 2M (aparte)',
    ])
  })

  test('cada línea se recorta a interior con …', () => {
    const ahora = new Date(2026, 5, 11, 14, 0).getTime()
    const c = consumo({
      desde: new Date(2026, 5, 11, 12, 0).getTime(),
      total: 4_000_000,
      unidad: 'hora',
      tramos: [{ inicio: new Date(2026, 5, 11, 14, 0).getTime(), total: 2_500_000 }],
      sesiones: 3,
      otraCuenta: 2_000_000,
    })
    const lineas = resumenPeriodo(c, 'hoy', ahora, 8)
    expect(lineas).toHaveLength(3)
    for (const linea of lineas) {
      expect(linea).toHaveLength(8)
      expect(linea.endsWith('…')).toBe(true)
    }
  })
})

describe('composicion', () => {
  test('con opencode: origen a todo el ancho, caché y salida en tokens', () => {
    const filas = composicion({ directo: 50, subagentes: 12, opencode: 38 }, [8, 1, 80, 11], 40)

    expect(filas.map(f => f.etiqueta)).toEqual(['origen', 'tokens'])
    expect(filas[0]?.leyenda).toBe('')
    expect(filas[0]?.barra).toHaveLength(3)
    expect(filas[0]?.barra.join('')).toHaveLength(32)
    expect(filas[1]?.leyenda).toBe('caché 91 % · sal 1 %')
    expect(filas[1]?.barra).toHaveLength(4)
    expect(filas[1]?.barra.join('')).toHaveLength(11)
    expect(impresa(filas[0]!)).toHaveLength(40)
    expect(impresa(filas[1]!)).toHaveLength(40)

    const a32 = composicion({ directo: 50, subagentes: 12, opencode: 38 }, [8, 1, 80, 11], 32)
    expect(a32[0]?.leyenda).toBe('')
    expect(a32[0]?.barra).toHaveLength(3)
    expect(a32[0]?.barra.join('')).toHaveLength(24)
    expect(impresa(a32[0]!)).toHaveLength(32)
    expect(impresa(a32[1]!)).toHaveLength(32)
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
  })

  test('sin opencode a 32 columnas: la leyenda de origen se recorta con … y la barra tiene 4 celdas', () => {
    const filas = composicion({ directo: 80, subagentes: 20, opencode: 0 }, [8, 1, 80, 11], 32)

    expect(filas[0]?.leyenda).toHaveLength(19)
    expect(filas[0]?.leyenda.endsWith('…')).toBe(true)
    expect(filas[0]?.barra.join('')).toHaveLength(4)
    expect(impresa(filas[0]!)).toHaveLength(32)
    expect(impresa(filas[1]!)).toHaveLength(32)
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

  test('una salida positiva que redondea a 0 sale <1 % y la fila mide 40', () => {
    const filas = composicion({ directo: 80, subagentes: 20, opencode: 0 }, [100, 5, 9_000, 895], 40)

    expect(filas[1]?.leyenda).toBe('caché 99 % · sal <1 %')
    expect(impresa(filas[1]!)).toHaveLength(40)
  })

  test('una salida 0 sale 0 %', () => {
    const filas = composicion({ directo: 80, subagentes: 20, opencode: 0 }, [100, 0, 9_000, 900], 40)

    expect(filas[1]?.leyenda).toContain('sal 0 %')
  })

  test('un subagente positivo que redondea a 0 sale <1 %', () => {
    const filas = composicion({ directo: 999, subagentes: 1, opencode: 0 }, [8, 1, 80, 11], 40)

    expect(filas[0]?.leyenda).toBe('directo 100 % · sub <1 %')
  })

  test('a 32 columnas usa la forma sin espacio ante % si cabe entera', () => {
    const filas = composicion({ directo: 80, subagentes: 20, opencode: 0 }, [8, 1, 80, 11], 32)

    expect(filas[1]?.leyenda).toBe('caché 91% · sal 1%')
    expect(filas[1]?.leyenda.includes('…')).toBe(false)
    expect(impresa(filas[1]!)).toHaveLength(32)
  })

  test('una leyenda que mide justo lo disponible conserva el espacio ante el %', () => {
    const filas = composicion({ directo: 50, subagentes: 50, opencode: 0 }, [8, 1, 80, 11], 36)

    expect(filas[0]?.leyenda).toBe('directo 50 % · sub 50 %')
  })
})

describe('partesDeOrigen', () => {
  test('con opencode: directo, sub y opencode con su porcentaje redondeado sobre la suma', () => {
    expect(partesDeOrigen({ directo: 50, subagentes: 12, opencode: 38 })).toEqual([
      'directo 50%',
      'sub 12%',
      'opencode 38%',
    ])
  })

  test('sin opencode: ninguna parte', () => {
    expect(partesDeOrigen({ directo: 10, subagentes: 5, opencode: 0 })).toEqual([])
  })

  test('una parte positiva que redondea a 0 sale <1%, y una parte 0 sale 0%', () => {
    expect(partesDeOrigen({ directo: 999, subagentes: 1, opencode: 1000 })).toEqual([
      'directo 50%',
      'sub <1%',
      'opencode 50%',
    ])
    expect(partesDeOrigen({ directo: 50, subagentes: 0, opencode: 50 })).toEqual([
      'directo 50%',
      'sub 0%',
      'opencode 50%',
    ])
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
