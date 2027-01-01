import { describe, expect, test } from 'claude-code/testing'

import {
  archivar,
  comoArchivo,
  compararAnterior,
  conArchivo,
  conOpencode,
  esConsumoVigente,
  horasAnteriores,
  inicioDeDia,
  inicioDeTramo,
  juntarOtros,
  leerDatosOpencode,
  mesDe,
  mesesEnRango,
  PREFIJO_ARCHIVO,
  porTramo,
  rangoPeriodo,
  resumir,
  unirOrigenes,
  vistaConsumo,
} from '../hooks/consumo'
import type { Consumo, DatosOpencode, FilaConsumo, RegistroOpencode } from '../types'

const HORA = 3_600_000

function fila(modelo: string, total: number, cuentas: [number, number, number, number], sub?: number): FilaConsumo {
  const f: FilaConsumo = { modelo, esfuerzo: 'high', origen: 'principal', total, salida: cuentas[1], cuentas }
  if (sub !== undefined) f.sub = sub

  return f
}

function consumo(total: number, filas: FilaConsumo[], cuentas: [number, number, number, number]): Consumo {
  return { desde: 0, filas, total, salida: cuentas[1], cuentas, registroDesde: null, unidad: 'dia', tramos: [] }
}

function suma(c: readonly number[]): number {
  return c.reduce((s, n) => s + n, 0)
}

describe('porTramo', () => {
  test('24 horas con huecos en 0', () => {
    const inicio = new Date(2026, 4, 10, 0, 0, 0, 0).getTime()
    const h3 = inicioDeTramo(inicio + 3 * HORA, 'hora')
    const h20 = inicioDeTramo(inicio + 20 * HORA, 'hora')
    const totales = new Map([[h3, 100], [h20, 50]])
    const hasta = new Date(2026, 4, 10, 23, 30, 0, 0).getTime()
    const tramos = porTramo(totales, 'hora', inicio, hasta)

    expect(tramos).toHaveLength(24)
    expect(tramos[3]).toEqual({ inicio: h3, total: 100 })
    expect(tramos[20]).toEqual({ inicio: h20, total: 50 })
    expect(suma(tramos.map(t => t.total))).toBe(150)
    expect(tramos.filter((t, i) => i !== 3 && i !== 20).every(t => t.total === 0)).toBe(true)
  })

  test('31 días sin huecos', () => {
    const desde = new Date(2026, 0, 1, 0, 0, 0, 0).getTime()
    const hasta = new Date(2026, 0, 31, 18, 0, 0, 0).getTime()
    const dia15 = inicioDeTramo(new Date(2026, 0, 15, 12, 0, 0, 0).getTime(), 'dia')
    const tramos = porTramo(new Map([[dia15, 70]]), 'dia', desde, hasta)

    expect(tramos).toHaveLength(31)
    expect(tramos.map(t => t.inicio)).toEqual(Array.from({ length: 31 }, (_, i) => new Date(2026, 0, i + 1).getTime()))
    expect(tramos[14]).toEqual({ inicio: dia15, total: 70 })
    expect(suma(tramos.map(t => t.total))).toBe(70)
  })

  test('12 meses sin huecos', () => {
    const desde = new Date(2026, 0, 1).getTime()
    const hasta = new Date(2026, 11, 31, 23, 0, 0, 0).getTime()
    const mayo = inicioDeTramo(new Date(2026, 4, 15).getTime(), 'mes')
    const tramos = porTramo(new Map([[mayo, 10]]), 'mes', desde, hasta)

    expect(tramos).toHaveLength(12)
    expect(tramos.map(t => t.inicio)).toEqual(Array.from({ length: 12 }, (_, m) => new Date(2026, m, 1).getTime()))
    expect(tramos[4]).toEqual({ inicio: mayo, total: 10 })
  })

  test('un año calendario por días da una entrada por día, sin duplicar ni perder ninguno', () => {
    const desde = new Date(2026, 0, 1).getTime()
    const hasta = new Date(2026, 11, 31, 23, 59, 0, 0).getTime()
    const tramos = porTramo(new Map([[desde, 0]]), 'dia', desde, hasta)
    const esperados: number[] = []
    for (let d = new Date(2026, 0, 1); d.getFullYear() === 2026; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
      esperados.push(d.getTime())
    }

    expect(tramos.map(t => t.inicio)).toEqual(esperados)
    expect(tramos.at(-1)?.inicio).toBe(new Date(2026, 11, 31).getTime())
  })

  test('totales vacío da []', () => {
    const t = new Date(2026, 4, 10).getTime()
    expect(porTramo(new Map(), 'hora', t, t + HORA)).toEqual([])
    expect(porTramo(new Map(), 'dia', t, t)).toEqual([])
  })

  test('inicioDeTramo alinea cada unidad en local', () => {
    const ms = new Date(2026, 4, 10, 13, 45, 12, 345).getTime()
    expect(inicioDeTramo(ms, 'hora')).toBe(ms - (45 * 60_000 + 12_345))
    expect(inicioDeTramo(ms, 'dia')).toBe(inicioDeDia(ms))
    expect(inicioDeTramo(ms, 'dia')).toBe(new Date(2026, 4, 10).getTime())
    expect(inicioDeTramo(ms, 'mes')).toBe(new Date(2026, 4, 1).getTime())
    expect(inicioDeTramo(ms, 'anio')).toBe(new Date(2026, 0, 1).getTime())
  })
})

describe('resumir con cuentas y tramos', () => {
  const ahora = new Date(2026, 4, 10, 12, 30, 0, 0).getTime()
  const h = inicioDeTramo(ahora, 'hora')
  const registro = {
    [String(h)]: {
      'claude-opus-5-5|medium': [10, 2, 3, 4] as [number, number, number, number],
      'claude-opus-5-5|medium|sub': [1, 2, 0, 0] as [number, number, number, number],
    },
  }

  test('las cuentas separadas de cada fila y del total suman a total', () => {
    const r = resumir([registro], h, ahora)

    const principal = r.filas.find(f => f.origen === 'principal')
    const sub = r.filas.find(f => f.origen === 'subagente')
    expect(principal?.cuentas).toEqual([10, 2, 3, 4])
    expect(sub?.cuentas).toEqual([1, 2, 0, 0])
    expect(r.cuentas).toEqual([11, 4, 3, 4])
    for (const f of r.filas) expect(suma(f.cuentas)).toBe(f.total)
    expect(suma(r.cuentas)).toBe(r.total)
    expect(r.total).toBe(22)
    expect(r.unidad).toBe('dia')
  })

  test('con tramos de hora, los tramos son horas del rango pedido', () => {
    const desde = new Date(2026, 4, 10, 10, 0, 0, 0).getTime()
    const r = resumir([registro], desde, ahora, { unidad: 'hora', desde, hasta: ahora })

    expect(r.unidad).toBe('hora')
    expect(r.tramos.map(t => t.inicio)).toEqual([
      new Date(2026, 4, 10, 10).getTime(),
      new Date(2026, 4, 10, 11).getTime(),
      new Date(2026, 4, 10, 12).getTime(),
    ])
    expect(r.tramos.map(t => t.total)).toEqual([0, 0, 22])
  })

  test('sin tramos ni uso en el periodo, tramos es []', () => {
    const r = resumir([], h, ahora, { unidad: 'hora', desde: h, hasta: ahora })
    expect(r.tramos).toEqual([])
    expect(r.cuentas).toEqual([0, 0, 0, 0])
  })

  test('sin tope de 7 días por defecto', () => {
    const inicio = new Date(2026, 4, 1, 0, 0, 0, 0).getTime()
    const registro8 = { [String(inicio)]: { 'claude-opus-5-5|high': [1, 0, 0, 0] as [number, number, number, number] } }
    const r = resumir([registro8], inicio, new Date(2026, 4, 10, 12).getTime())

    expect(r.unidad).toBe('dia')
    expect(r.tramos).toHaveLength(10)
    expect(r.tramos[0]?.total).toBe(1)
  })
})

describe('unirOrigenes y juntarOtros con cuentas', () => {
  test('unirOrigenes suma las cuentas de las filas que une y conserva las del consumo', () => {
    const ahora = new Date(2026, 4, 10, 12, 0, 0, 0).getTime()
    const h = inicioDeTramo(ahora, 'hora')
    const base = resumir([{
      [String(h)]: {
        'claude-opus-5-5|high': [10, 2, 3, 4],
        'claude-opus-5-5|high|sub': [1, 2, 0, 0],
      },
    }], h, ahora)
    const r = unirOrigenes(base)

    expect(r.filas).toHaveLength(1)
    expect(r.filas[0]?.cuentas).toEqual([11, 4, 3, 4])
    expect(r.cuentas).toEqual([11, 4, 3, 4])
    expect(suma(r.filas[0]?.cuentas ?? [])).toBe(r.filas[0]?.total)
    expect(r.cuentas).toEqual(base.cuentas)
  })

  test('juntarOtros pone en «otros» la suma de las cuentas de las filas juntadas', () => {
    const s = consumo(1000, [
      fila('A', 995, [500, 100, 300, 95]),
      fila('D', 3, [1, 0, 1, 1]),
      fila('E', 2, [0, 1, 1, 0]),
    ], [501, 101, 302, 96])
    const r = juntarOtros(s)

    expect(r?.filas.at(-1)).toEqual({
      modelo: 'otros',
      esfuerzo: '—',
      origen: 'principal',
      total: 5,
      salida: 1,
      cuentas: [1, 1, 2, 1],
    })
    expect(suma(r?.filas.at(-1)?.cuentas ?? [])).toBe(r?.filas.at(-1)?.total)
    expect(r?.cuentas).toEqual([501, 101, 302, 96])
    for (const f of r?.filas ?? []) expect(suma(f.cuentas)).toBe(f.total)
  })

  test('juntarOtros con tope conserva tope - 1 filas y junta el resto en «otros» sin perder total ni cuentas', () => {
    const filas = Array.from({ length: 15 }, (_, i) => fila(String.fromCharCode(65 + i), 10, [3, 2, 4, 1]))
    const s = consumo(150, filas, [45, 30, 60, 15])
    const r = juntarOtros(s, 0.005, 6)

    expect(r?.filas).toHaveLength(6)
    expect(r?.filas.slice(0, 5).map(f => f.modelo)).toEqual(['A', 'B', 'C', 'D', 'E'])
    expect(r?.filas[5]).toEqual({
      modelo: 'otros',
      esfuerzo: '—',
      origen: 'principal',
      total: 100,
      salida: 20,
      cuentas: [30, 20, 40, 10],
    })
    expect(r?.filas.reduce((sum, f) => sum + f.total, 0)).toBe(s.total)
    expect(r?.filas.reduce((sum, f) => sum + f.cuentas[0], 0)).toBe(s.cuentas[0])
    expect(s.filas).toHaveLength(15)
  })

  test('juntarOtros con tope mayor que las filas no cambia nada', () => {
    const s = consumo(1000, [
      fila('A', 600, [600, 0, 0, 0]),
      fila('B', 300, [300, 0, 0, 0]),
      fila('C', 100, [100, 0, 0, 0]),
    ], [1000, 0, 0, 0])

    expect(juntarOtros(s, 0.005, 10)).toEqual(s)
  })

  test('juntarOtros con tope funde en la nueva «otros» la que dejó el mínimo sin duplicarla', () => {
    const s = consumo(10000, [
      fila('A', 4000, [4000, 0, 0, 0]),
      fila('B', 3000, [3000, 0, 0, 0]),
      fila('C', 1500, [1500, 0, 0, 0]),
      fila('D', 1000, [1000, 0, 0, 0]),
      fila('E', 498, [498, 0, 0, 0]),
      fila('F', 1, [1, 0, 0, 0]),
      fila('G', 1, [1, 0, 0, 0]),
    ], [10000, 0, 0, 0])
    const r = juntarOtros(s, 0.005, 4)

    expect(r?.filas.map(f => [f.modelo, f.total])).toEqual([
      ['A', 4000],
      ['B', 3000],
      ['C', 1500],
      ['otros', 1500],
    ])
    expect(r?.filas.filter(f => f.modelo === 'otros')).toHaveLength(1)
  })

  test('el «otros» del tope suma sub solo si alguna fila juntada lo trae', () => {
    const conSub = consumo(600, [
      fila('A', 100, [100, 0, 0, 0], 7),
      fila('B', 100, [100, 0, 0, 0], 5),
      fila('C', 100, [100, 0, 0, 0]),
      fila('D', 100, [100, 0, 0, 0], 2),
      fila('E', 100, [100, 0, 0, 0], 1),
      fila('F', 100, [100, 0, 0, 0]),
    ], [600, 0, 0, 0])
    const r = juntarOtros(conSub, 0.005, 3)
    expect(r?.filas.at(-1)).toEqual({
      modelo: 'otros',
      esfuerzo: '—',
      origen: 'principal',
      total: 400,
      salida: 0,
      cuentas: [400, 0, 0, 0],
      sub: 3,
    })

    const sinSub = consumo(600, Array.from({ length: 6 }, (_, i) => fila(String.fromCharCode(65 + i), 100, [100, 0, 0, 0])), [600, 0, 0, 0])
    const r2 = juntarOtros(sinSub, 0.005, 3)
    expect('sub' in (r2?.filas.at(-1) ?? {})).toBe(false)
  })
})

describe('leerDatosOpencode y conOpencode con porDia y cuentas', () => {
  test('conserva porDia con forma válida y lo omite si falta o es inválido', () => {
    const base = { registro: {}, sesion: {}, agentes: [] }
    expect(leerDatosOpencode(base)?.porDia).toBeUndefined()

    const valido = leerDatosOpencode({ ...base, porDia: { '1000': { 'DeepSeek 4.1|medium': [1, 2, 3, 4] } } })
    expect(valido?.porDia).toEqual({ '1000': { 'DeepSeek 4.1|medium': [1, 2, 3, 4] } })

    const limpio = leerDatosOpencode({ ...base, porDia: { '1000': { 'DeepSeek 4.1|medium': [1, 2] } } })
    expect(limpio?.porDia).toEqual({})
    const invalido = leerDatosOpencode({ ...base, porDia: [] })
    expect(invalido?.porDia).toBeUndefined()
    expect('porDia' in (invalido ?? {})).toBe(false)
    const nulo = leerDatosOpencode({ ...base, porDia: null })
    expect(nulo?.porDia).toBeUndefined()
    expect('porDia' in (nulo ?? {})).toBe(false)
  })

  test('conserva horas si es un número finito mayor que 0 y la omite si no', () => {
    const base = { registro: {}, sesion: {}, agentes: [] }
    const conHoras = leerDatosOpencode({ ...base, horas: 360 })
    expect(conHoras?.horas).toBe(360)
    expect('horas' in (conHoras ?? {})).toBe(true)

    const sinHoras = leerDatosOpencode(base)
    expect(sinHoras?.horas).toBeUndefined()
    expect('horas' in (sinHoras ?? {})).toBe(false)
    for (const horas of [0, -1, NaN, Infinity, '360', null]) {
      const r = leerDatosOpencode({ ...base, horas })
      expect(r?.horas).toBeUndefined()
      expect('horas' in (r ?? {})).toBe(false)
    }
  })

  test('conOpencode suma las cuentas de opencode a las filas y al total combinado', () => {
    const ahora = new Date(2026, 4, 10, 12, 0, 0, 0).getTime()
    const h = inicioDeTramo(ahora, 'hora')
    const base = resumir([{ [String(h)]: { 'DeepSeek 4.1|medium': [10, 0, 2, 0] } }], h, ahora)
    const registro: RegistroOpencode = { [String(h)]: { 'DeepSeek 4.1|medium': [30, 5, 1, 0] } }
    const r = conOpencode(base, registro, 'directo', h, ahora)

    expect(r.semana?.filas[0]?.cuentas).toEqual([40, 5, 3, 0])
    expect(r.semana?.cuentas).toEqual([40, 5, 3, 0])
    expect(r.semana?.cuentas).toEqual([
      base.cuentas[0] + 30,
      base.cuentas[1] + 5,
      base.cuentas[2] + 1,
      base.cuentas[3],
    ])
    expect(suma(r.semana?.cuentas ?? [])).toBe(r.semana?.total)
    expect(r.semana?.tramos.at(-1)).toEqual({ inicio: inicioDeDia(ahora), total: 48 })
  })

  test('conOpencode con tramos de día suma un registro por día en los tramos pedidos', () => {
    const ahora = new Date(2026, 5, 17, 14, 30, 0, 0).getTime()
    const desde = new Date(2026, 5, 15, 0, 0, 0, 0).getTime()
    const tramos = { unidad: 'dia' as const, desde, hasta: ahora }
    const dia15 = new Date(2026, 5, 15).getTime()
    const dia17 = new Date(2026, 5, 17).getTime()
    const antes = new Date(2026, 5, 14).getTime()
    const base = resumir([{ [String(dia15)]: { 'claude-opus-5-5|high': [1, 0, 0, 0] } }], desde, ahora, tramos)
    const registro: RegistroOpencode = {
      [String(antes)]: { 'DeepSeek 4.1|medium': [100, 0, 0, 0] },
      [String(dia15)]: { 'DeepSeek 4.1|medium': [10, 2, 0, 0] },
      [String(dia17)]: { 'DeepSeek 4.1|medium': [20, 3, 0, 0] },
    }
    const r = conOpencode(base, registro, 'directo', desde, ahora, tramos)

    expect(r.opencode).toBe(35)
    expect(r.semana?.unidad).toBe('dia')
    expect(r.semana?.tramos).toEqual([
      { inicio: dia15, total: 1 + 12 },
      { inicio: new Date(2026, 5, 16).getTime(), total: 0 },
      { inicio: dia17, total: 23 },
    ])
    expect(r.semana?.total).toBe(1 + 35)
  })
})

describe('mesDe y mesesEnRango', () => {
  test('mesDe da AAAA-MM local', () => {
    expect(PREFIJO_ARCHIVO).toBe('archivo:')
    expect(mesDe(new Date(2026, 5, 17, 14, 30).getTime())).toBe('2026-06')
    expect(mesDe(new Date(2025, 11, 31, 23, 59).getTime())).toBe('2025-12')
  })

  test('mesesEnRango incluye ambos extremos y cruza el año', () => {
    expect(mesesEnRango(new Date(2025, 10, 15).getTime(), new Date(2026, 1, 3).getTime())).toEqual([
      '2025-11',
      '2025-12',
      '2026-01',
      '2026-02',
    ])
    expect(mesesEnRango(new Date(2026, 5, 1).getTime(), new Date(2026, 5, 30).getTime())).toEqual(['2026-06'])
  })
})

describe('rangoPeriodo', () => {
  const ahora = new Date(2026, 5, 17, 14, 30, 15, 250).getTime()

  test('hoy va de 00:00 a ahora, con 24 tramos de hora y ayer a la misma hora', () => {
    const r = rangoPeriodo('hoy', [], ahora, null)

    expect(r.desde).toBe(new Date(2026, 5, 17).getTime())
    expect(r.hasta).toBe(ahora)
    expect(r.unidad).toBe('hora')
    expect(r.tramoDesde).toBe(r.desde)
    expect(r.tramoHasta).toBe(new Date(2026, 5, 18).getTime() - 1)
    expect(r.anterior).toEqual({
      desde: new Date(2026, 5, 16).getTime(),
      hasta: new Date(2026, 5, 16, 14, 30, 15, 250).getTime(),
    })
    const tramos = porTramo(new Map([[r.desde, 5]]), r.unidad, r.tramoDesde, r.tramoHasta)
    expect(tramos).toHaveLength(24)
  })

  test('semana empieza en inicioSemana, con 7 días y la ventana anterior corrida', () => {
    const limites = [{ kind: 'seven_day', resetsAt: new Date(2026, 5, 20, 12, 0).toISOString() }]
    const r = rangoPeriodo('semana', limites, ahora, null)
    const esperado = Date.parse(limites[0]?.resetsAt ?? '') - 7 * 24 * HORA

    expect(r.desde).toBe(esperado)
    expect(r.hasta).toBe(ahora)
    expect(r.unidad).toBe('dia')
    expect(r.tramoDesde).toBe(new Date(2026, 5, 11).getTime())
    expect(r.tramoHasta).toBe(ahora)
    expect(r.anterior).toEqual({ desde: esperado - 7 * 24 * HORA, hasta: ahora - 7 * 24 * HORA })
    const tramos = porTramo(new Map([[new Date(2026, 5, 12).getTime(), 1]]), r.unidad, r.tramoDesde, r.tramoHasta)
    expect(tramos).toHaveLength(7)
  })

  test('semana que empieza en d-7 cubre ese día con 8 tramos y la suma iguala al total', () => {
    const r = rangoPeriodo('semana', [], ahora, null)
    const viejo = new Date(2026, 5, 10, 20, 0).getTime()
    const reciente = new Date(2026, 5, 16, 9, 0).getTime()
    const registroViejo = { [String(viejo)]: { 'claude-opus-5-5|high': [12, 0, 0, 0] as [number, number, number, number] } }
    const registroReciente = { [String(reciente)]: { 'claude-opus-5-5|high': [5, 0, 0, 0] as [number, number, number, number] } }

    expect(r.desde).toBe(ahora - 7 * 24 * HORA)
    expect(r.tramoDesde).toBe(new Date(2026, 5, 10).getTime())
    expect(r.tramoHasta).toBe(ahora)
    const uso = resumir([registroViejo, registroReciente], r.desde, ahora, {
      unidad: r.unidad,
      desde: r.tramoDesde,
      hasta: r.tramoHasta,
    })
    expect(uso.tramos).toHaveLength(8)
    expect(uso.tramos[0]).toEqual({ inicio: new Date(2026, 5, 10).getTime(), total: 12 })
    expect(suma(uso.tramos.map(t => t.total))).toBe(uso.total)
    expect(uso.total).toBe(17)
  })

  test('semana que empieza hace 3 días arranca en el día d-6 y da 7 tramos', () => {
    const limites = [{ kind: 'seven_day', resetsAt: new Date(2026, 5, 21, 14, 30).toISOString() }]
    const r = rangoPeriodo('semana', limites, ahora, null)

    expect(r.desde).toBe(new Date(2026, 5, 14, 14, 30).getTime())
    expect(r.tramoDesde).toBe(new Date(2026, 5, 11).getTime())
    expect(r.tramoHasta).toBe(ahora)
    const tramos = porTramo(new Map([[new Date(2026, 5, 14).getTime(), 1]]), r.unidad, r.tramoDesde, r.tramoHasta)
    expect(tramos).toHaveLength(7)
  })

  test('mes empieza el día 1 y el anterior el día 1 del mes previo', () => {
    const r = rangoPeriodo('mes', [], ahora, null)

    expect(r.desde).toBe(new Date(2026, 5, 1).getTime())
    expect(r.hasta).toBe(ahora)
    expect(r.unidad).toBe('dia')
    expect(r.tramoDesde).toBe(r.desde)
    expect(r.tramoHasta).toBe(new Date(2026, 6, 1).getTime() - 1)
    expect(r.anterior).toEqual({
      desde: new Date(2026, 4, 1).getTime(),
      hasta: new Date(2026, 4, 17, 14, 30, 15, 250).getTime(),
    })
  })

  test('mes el 31 de marzo compara con febrero hasta su último ms', () => {
    const marzo = new Date(2026, 2, 31, 14, 30, 0, 0).getTime()
    const r = rangoPeriodo('mes', [], marzo, null)

    expect(r.anterior).toEqual({
      desde: new Date(2026, 1, 1).getTime(),
      hasta: new Date(2026, 2, 1).getTime() - 1,
    })
  })

  test('año empieza el 1 de enero y el anterior el 1 de enero del año previo', () => {
    const r = rangoPeriodo('anio', [], ahora, null)

    expect(r.desde).toBe(new Date(2026, 0, 1).getTime())
    expect(r.hasta).toBe(ahora)
    expect(r.unidad).toBe('mes')
    expect(r.tramoDesde).toBe(r.desde)
    expect(r.tramoHasta).toBe(new Date(2027, 0, 1).getTime() - 1)
    expect(r.anterior).toEqual({
      desde: new Date(2025, 0, 1).getTime(),
      hasta: new Date(2025, 5, 17, 14, 30, 15, 250).getTime(),
    })
  })

  test('todo empieza en el dato más viejo, en meses o en años si pasa de 24', () => {
    const primero = new Date(2025, 0, 1).getTime()
    const rMes = rangoPeriodo('todo', [], ahora, primero)
    expect(rMes).toEqual({
      desde: primero,
      hasta: ahora,
      unidad: 'mes',
      tramoDesde: primero,
      tramoHasta: ahora,
      anterior: null,
    })

    const viejo = new Date(2023, 0, 1).getTime()
    const rAnio = rangoPeriodo('todo', [], ahora, viejo)
    expect(rAnio.desde).toBe(viejo)
    expect(rAnio.unidad).toBe('anio')
    expect(rAnio.anterior).toBeNull()

    const rVacio = rangoPeriodo('todo', [], ahora, null)
    expect(rVacio.desde).toBe(ahora)
    expect(rVacio.tramoDesde).toBe(ahora)
  })
})

describe('compararAnterior', () => {
  const ahora = new Date(2026, 5, 17, 14, 30, 0, 0).getTime()

  test('completo suma las horas del periodo anterior', () => {
    const rango = rangoPeriodo('hoy', [], ahora, new Date(2026, 0, 1).getTime())
    const registros = [
      {
        [String(new Date(2026, 5, 16, 10).getTime())]: { 'claude-opus-5-5|high': [1, 2, 3, 4] as [number, number, number, number] },
        [String(new Date(2026, 5, 16, 14).getTime())]: { 'claude-opus-5-5|high': [10, 0, 0, 0] as [number, number, number, number] },
        [String(new Date(2026, 5, 16, 15).getTime())]: { 'claude-opus-5-5|high': [1000, 0, 0, 0] as [number, number, number, number] },
        [String(new Date(2026, 5, 15, 23).getTime())]: { 'claude-opus-5-5|high': [500, 0, 0, 0] as [number, number, number, number] },
      },
      {
        [String(new Date(2026, 5, 16, 11).getTime())]: { 'claude-sonnet-5|high': [5, 5, 0, 0] as [number, number, number, number] },
      },
    ]

    expect(compararAnterior(registros, rango, new Date(2026, 0, 1).getTime())).toBe(10 + 10 + 10)
  })

  test('incompleto o sin periodo anterior da null', () => {
    const completo = new Date(2026, 0, 1).getTime()
    const rangoHoy = rangoPeriodo('hoy', [], ahora, completo)
    expect(compararAnterior([], rangoHoy, new Date(2026, 5, 16, 5).getTime())).toBeNull()
    expect(compararAnterior([], rangoHoy, null)).toBeNull()

    const rangoTodo = rangoPeriodo('todo', [], ahora, completo)
    expect(compararAnterior([], rangoTodo, completo)).toBeNull()
  })

  test('mes cuenta el día de corte a la mitad', () => {
    const ahoraMes = new Date(2026, 5, 17, 12).getTime()
    const rango = rangoPeriodo('mes', [], ahoraMes, new Date(2026, 0, 1).getTime())
    const registros = [
      {
        [String(new Date(2026, 4, 17).getTime())]: { 'claude-opus-5-5|high': [1000, 0, 0, 0] as [number, number, number, number] },
        [String(new Date(2026, 4, 16).getTime())]: { 'claude-opus-5-5|high': [100, 0, 0, 0] as [number, number, number, number] },
      },
    ]

    expect(compararAnterior(registros, rango, new Date(2026, 0, 1).getTime())).toBe(600)
  })

  test('año cuenta el día de corte a la mitad', () => {
    const ahoraAnio = new Date(2026, 5, 17, 12).getTime()
    const rango = rangoPeriodo('anio', [], ahoraAnio, new Date(2025, 0, 1).getTime())
    const registros = [
      {
        [String(new Date(2025, 5, 17).getTime())]: { 'claude-opus-5-5|high': [1000, 0, 0, 0] as [number, number, number, number] },
      },
    ]

    expect(compararAnterior(registros, rango, new Date(2025, 0, 1).getTime())).toBe(500)
  })

  test('semana cuenta entera la hora real cerca del corte', () => {
    const ahoraSemana = new Date(2026, 5, 17, 0, 30).getTime()
    const rango = rangoPeriodo('semana', [], ahoraSemana, new Date(2026, 0, 1).getTime())
    const registros = [
      {
        [String(new Date(2026, 5, 10).getTime())]: { 'claude-opus-5-5|high': [1000, 0, 0, 0] as [number, number, number, number] },
      },
    ]

    expect(compararAnterior(registros, rango, new Date(2026, 0, 1).getTime())).toBe(1000)
  })
})

describe('archivado mensual', () => {
  const corte = new Date(2026, 5, 17).getTime()

  test('archivar pasa las horas viejas a días sumando cuentas y deja las nuevas', () => {
    const h15a = new Date(2026, 5, 15, 10).getTime()
    const h15b = new Date(2026, 5, 15, 11).getTime()
    const h16 = new Date(2026, 5, 16, 9).getTime()
    const h17 = new Date(2026, 5, 17, 12).getTime()
    const r = {
      [String(h15a)]: { 'opus|high': [1, 2, 3, 4] as [number, number, number, number] },
      [String(h15b)]: { 'opus|high': [10, 20, 30, 40] as [number, number, number, number], 'opus|high|sub': [1, 0, 0, 0] as [number, number, number, number] },
      [String(h16)]: { 'opus|high': [5, 0, 0, 0] as [number, number, number, number] },
      [String(h17)]: { 'opus|high': [7, 0, 0, 0] as [number, number, number, number] },
    }
    const { quedan, dias } = archivar(r, corte)

    expect(quedan).toEqual({ [String(h17)]: { 'opus|high': [7, 0, 0, 0] } })
    expect(dias).toEqual({
      [String(new Date(2026, 5, 15).getTime())]: {
        'opus|high': [11, 22, 33, 44],
        'opus|high|sub': [1, 0, 0, 0],
      },
      [String(new Date(2026, 5, 16).getTime())]: { 'opus|high': [5, 0, 0, 0] },
    })

    const otra = archivar(quedan ?? {}, corte)
    expect(otra.dias).toEqual({})
    expect(otra.quedan).toBe(quedan)
  })

  test('sin horas viejas devuelve el mismo registro y uno vacío queda null', () => {
    const r = { [String(new Date(2026, 5, 17, 12).getTime())]: { 'opus|high': [1, 0, 0, 0] as [number, number, number, number] } }
    const sinViejas = archivar(r, corte)
    expect(sinViejas.quedan).toBe(r)
    expect(sinViejas.dias).toEqual({})
    expect(archivar({}, corte)).toEqual({ quedan: null, dias: {} })

    const todoViejo = archivar(r, corte + 24 * HORA)
    expect(todoViejo.quedan).toBeNull()
    expect(Object.keys(todoViejo.dias)).toEqual([String(new Date(2026, 5, 17).getTime())])
  })

  test('comoArchivo descarta basura y sesiones vacías', () => {
    const valido = { '1000': { 'opus|high': [1, 2, 3, 4] as [number, number, number, number] } }
    const x = {
      s1: valido,
      s2: 'basura',
      s3: null,
      s4: [],
      s5: {},
      s6: { '1000': { 'opus|high': [1, 2] } },
      s7: { abc: { 'opus|high': [1, 2, 3, 4] } },
    }

    expect(comoArchivo(x)).toEqual({ s1: valido })
    expect(comoArchivo(null)).toEqual({})
    expect(comoArchivo('x')).toEqual({})
  })

  test('horasAnteriores da las horas previas a la más vieja de uso, y todas con uso vacío', () => {
    const r = {
      [String(HORA)]: { 'opus|': [1, 0, 0, 0] as [number, number, number, number] },
      [String(2 * HORA)]: { 'opus|': [2, 0, 0, 0] as [number, number, number, number] },
      [String(3 * HORA)]: { 'opus|': [3, 0, 0, 0] as [number, number, number, number] },
    }
    const uso = { [String(4 * HORA)]: {}, [String(2 * HORA)]: {} }

    expect(horasAnteriores(r, uso)).toEqual({ [String(HORA)]: { 'opus|': [1, 0, 0, 0] } })
    expect(horasAnteriores(r, {})).toEqual(r)
    expect(horasAnteriores({}, uso)).toEqual({})
  })

  test('conArchivo suma los días anteriores a la hora más vieja de uso y no duplica', () => {
    const dia15 = new Date(2026, 5, 15).getTime()
    const dia16 = new Date(2026, 5, 16).getTime()
    const dia17 = new Date(2026, 5, 17).getTime()
    const uso = {
      [String(new Date(2026, 5, 17, 10).getTime())]: { 'opus|high': [1, 0, 0, 0] as [number, number, number, number] },
    }
    const archivo = {
      [String(dia15)]: { 'opus|high': [2, 0, 0, 0] as [number, number, number, number] },
      [String(dia16)]: { 'opus|high': [3, 0, 0, 0] as [number, number, number, number] },
      [String(dia17)]: { 'opus|high': [9, 0, 0, 0] as [number, number, number, number] },
    }
    const r = conArchivo(uso, archivo)

    expect(Object.keys(r).sort()).toEqual([
      String(dia15),
      String(dia16),
      String(new Date(2026, 5, 17, 10).getTime()),
    ].sort())
    expect(r[String(dia17)]).toBeUndefined()
    expect(r[String(dia16)]).toEqual({ 'opus|high': [3, 0, 0, 0] })

    expect(conArchivo({}, archivo)).toEqual(archivo)
  })
})

describe('esConsumoVigente', () => {
  test('una fila sin cuentas, de una versión anterior, no es vigente', () => {
    const vigente = consumo(10, [fila('Opus 5.5', 10, [10, 0, 0, 0])], [10, 0, 0, 0])
    const { cuentas: _cuentas, ...vieja } = vigente.filas[0]!

    expect(esConsumoVigente(vigente)).toBe(true)
    expect(esConsumoVigente({ ...vigente, filas: [vieja as FilaConsumo] })).toBe(false)
  })
})

describe('vistaConsumo', () => {
  const ahora = new Date(2026, 5, 17, 12, 0, 0, 0).getTime()

  test('sin semana no hay vista', () => {
    const r = vistaConsumo(null, null, 'semana', [], ahora)

    expect(r.vista).toBeNull()
  })

  test('sin datos de opencode conserva el total y el anterior de Claude', () => {
    const sem: Consumo = {
      ...consumo(500, [fila('Opus 5.5', 500, [400, 100, 0, 0])], [400, 100, 0, 0]),
      anterior: 77,
    }
    const r = vistaConsumo(sem, null, 'semana', [], ahora)

    expect(r.vista?.total).toBe(500)
    expect(r.vista?.anterior).toBe(77)
  })

  test('en año sin datos de opencode no hay origenDesde', () => {
    const sem: Consumo = {
      ...consumo(200, [fila('Opus 5.5', 200, [200, 0, 0, 0])], [200, 0, 0, 0]),
      registroDesde: new Date(2026, 4, 1).getTime(),
    }
    const r = vistaConsumo(sem, null, 'anio', [], ahora)

    expect(r.vista?.total).toBe(200)
    expect(r.vista?.origenDesde).toBeUndefined()
  })

  test('en todo suma el porDia de opencode y origenDesde lleva las dos fechas', () => {
    const registroClaude = new Date(2026, 4, 1).getTime()
    const diaOpencode = new Date(2026, 5, 10).getTime()
    const sem: Consumo = {
      ...consumo(200, [fila('Opus 5.5', 200, [200, 0, 0, 0])], [200, 0, 0, 0]),
      registroDesde: registroClaude,
    }
    const datos: DatosOpencode = {
      registro: {},
      porDia: { [String(diaOpencode)]: { 'DeepSeek 4.1|medium': [10, 5, 0, 0] } },
      sesion: {},
      agentes: [],
    }
    const r = vistaConsumo(sem, datos, 'todo', [], ahora)

    expect(r.vista?.total).toBe(200 + 15)
    expect(r.vista?.origenDesde).toEqual({ claude: registroClaude, opencode: diaOpencode })
  })
})
