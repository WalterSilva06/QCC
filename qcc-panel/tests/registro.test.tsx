import { describe, expect, test } from 'claude-code/testing'

import {
  anotar,
  archivar,
  clave,
  comoArchivo,
  comoRegistro,
  etiquetaDia,
  familia,
  inicioDeHora,
  inicioSemana,
  resumir,
  unirOrigenes,
} from '../hooks/consumo'
import type { Cuentas, Registro } from '../hooks/consumo'
import type { Consumo } from '../types'
import { AHORA, MEDIDA } from './comun'

const USO = { input_tokens: 1_000, output_tokens: 2_000, cache_read_input_tokens: 90_000, cache_creation_input_tokens: 7_000 }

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
})
