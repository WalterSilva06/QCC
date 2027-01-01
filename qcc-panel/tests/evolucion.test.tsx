import { describe, expect, test } from 'claude-code/testing'

import { evolucion } from '../hooks/evolucion'
import type { Tramo } from '../types'

function tramosDe(fechas: Date[], totales: number[]): Tramo[] {
  return fechas.map((f, i) => ({ inicio: f.getTime(), total: totales[i] ?? 0 }))
}

describe('evolución en el tiempo', () => {
  test('24 horas en 40 columnas: filas de 40, eje con 0h 6h 12h 18h y actual', () => {
    const fechas = Array.from({ length: 24 }, (_, h) => new Date(2026, 5, 17, h))
    const totales = fechas.map((_, h) => (h + 1) * 1000)
    const ahora = new Date(2026, 5, 17, 13, 30).getTime()
    const ev = evolucion(tramosDe(fechas, totales), 'hora', 40, 4, ahora)

    expect(ev.filas).toHaveLength(4)
    for (const fila of ev.filas) expect(fila).toHaveLength(40)
    expect(ev.eje).toHaveLength(40)
    expect(ev.eje.indexOf('0h')).toBe(8)
    expect(ev.eje.indexOf('6h')).toBe(14)
    expect(ev.eje.indexOf('12h')).toBe(20)
    expect(ev.eje.indexOf('18h')).toBe(26)
    expect(ev.maximo).toBe(24_000)
    expect(ev.actual).toEqual({ ini: 21, fin: 22 })
    for (const fila of ev.filas) expect(fila[31]).toBe('█')
  })

  test('7 días en 40 columnas: grosor 5, eje con los días y maximo', () => {
    const fechas = Array.from({ length: 7 }, (_, d) => new Date(2026, 5, 17 + d, 12))
    const totales = [10, 30, 20, 50, 40, 60, 70]
    const ev = evolucion(tramosDe(fechas, totales), 'dia', 40, 4, new Date(2026, 5, 23, 12).getTime())

    expect(ev.maximo).toBe(70)
    for (const fila of ev.filas) expect(fila).toHaveLength(40)
    expect(ev.eje).toHaveLength(40)
    const dias = ['mié', 'jue', 'vie', 'sáb', 'dom', 'lun', 'mar']
    dias.forEach((dia, i) => {
      const pos = 2 + i * 5
      expect(ev.eje.slice(pos, pos + 3)).toBe(dia)
    })
    expect(ev.actual).toEqual({ ini: 32, fin: 37 })
    expect(ev.ejeActual).toEqual({ ini: 32, fin: 35 })
    expect(ev.eje.slice(ev.ejeActual.ini, ev.ejeActual.fin)).toBe('mar')
  })

  test('7 días en 40 columnas con el último día sin consumo: resalta su rótulo', () => {
    const fechas = Array.from({ length: 7 }, (_, d) => new Date(2026, 5, 17 + d, 12))
    const totales = [10, 30, 20, 50, 40, 60, 0]
    const ev = evolucion(tramosDe(fechas, totales), 'dia', 40, 4, new Date(2026, 5, 23, 12).getTime())

    expect(ev.ejeActual).toEqual({ ini: 32, fin: 35 })
    expect(ev.eje.slice(ev.ejeActual.ini, ev.ejeActual.fin)).toBe('mar')
  })

  test('8 días en 40 columnas: grosor 5, eje con los 8 días sin solaparse y maximo', () => {
    const fechas = Array.from({ length: 8 }, (_, d) => new Date(2026, 5, 17 + d, 12))
    const totales = [10, 30, 20, 50, 40, 60, 70, 55]
    const ev = evolucion(tramosDe(fechas, totales), 'dia', 40, 4, new Date(2026, 5, 24, 12).getTime())

    expect(ev.maximo).toBe(70)
    for (const fila of ev.filas) expect(fila).toHaveLength(40)
    expect(ev.eje).toHaveLength(40)
    const dias = ['mié', 'jue', 'vie', 'sáb', 'dom', 'lun', 'mar', 'mié']
    dias.forEach((dia, i) => {
      const pos = i * 5
      expect(ev.eje.slice(pos, pos + 3)).toBe(dia)
    })
    expect(ev.eje.replace(/ /g, '')).toBe('miéjueviesábdomlunmarmié')
    expect(ev.actual).toEqual({ ini: 35, fin: 40 })
  })

  test('8 días en 28 columnas: 8 rótulos de 2 letras separados por un espacio', () => {
    const fechas = Array.from({ length: 8 }, (_, d) => new Date(2026, 5, 17 + d, 12))
    const totales = [10, 30, 20, 50, 40, 60, 70, 55]
    const ev = evolucion(tramosDe(fechas, totales), 'dia', 28, 4, new Date(2026, 5, 24, 12).getTime())

    expect(ev.maximo).toBe(70)
    for (const fila of ev.filas) expect(fila).toHaveLength(28)
    expect(ev.eje).toBe('  mi ju vi sá do lu ma mi   ')
    expect(ev.actual).toEqual({ ini: 23, fin: 26 })
    expect(ev.ejeActual).toEqual({ ini: 23, fin: 25 })
    expect(ev.eje.slice(ev.ejeActual.ini, ev.ejeActual.fin)).toBe('mi')
  })

  test('horas: ejeActual solo cuando el tramo actual tiene rótulo dibujado', () => {
    const fechas = Array.from({ length: 24 }, (_, h) => new Date(2026, 5, 17, h))
    const tramos = tramosDe(fechas, fechas.map((_, h) => h + 1))

    const aLasCatorce = evolucion(tramos, 'hora', 40, 4, new Date(2026, 5, 17, 14).getTime())
    expect(aLasCatorce.ejeActual).toBeNull()

    const aLasDoce = evolucion(tramos, 'hora', 40, 4, new Date(2026, 5, 17, 12).getTime())
    expect(aLasDoce.ejeActual).toEqual({ ini: 20, fin: 23 })
    expect(aLasDoce.eje.slice(aLasDoce.ejeActual.ini, aLasDoce.ejeActual.fin)).toBe('12h')
  })

  test('8 días en 14 y 15 columnas: los rótulos no se pegan; se omite el último', () => {
    const fechas = Array.from({ length: 8 }, (_, d) => new Date(2026, 5, 17 + d, 12))
    const totales = [10, 30, 20, 50, 40, 60, 70, 55]
    const ahora = new Date(2026, 5, 24, 12).getTime()

    const catorce = evolucion(tramosDe(fechas, totales), 'dia', 14, 4, ahora)
    expect(catorce.eje).toBe('   mié dom    ')
    expect(catorce.eje).toHaveLength(14)
    expect(catorce.actual).toEqual({ ini: 10, fin: 11 })

    const quince = evolucion(tramosDe(fechas, totales), 'dia', 15, 4, ahora)
    expect(quince.eje).toBe('   mié dom     ')
    expect(quince.eje).toHaveLength(15)
  })

  test('31 días: eje con 1, 8, 15, 22 y 29', () => {
    const fechas = Array.from({ length: 31 }, (_, d) => new Date(2026, 5, 1 + d, 12))
    const totales = fechas.map((_, d) => (d === 10 ? 500 : d + 1))
    const ev = evolucion(tramosDe(fechas, totales), 'dia', 40, 4, new Date(2026, 5, 20).getTime())

    expect(ev.maximo).toBe(500)
    expect(ev.eje).toHaveLength(40)
    for (const [pos, texto] of [[4, '1'], [11, '8'], [18, '15'], [25, '22'], [32, '29']] as const) {
      expect(ev.eje.slice(pos, pos + texto.length)).toBe(texto)
    }
    expect(ev.eje.replace(/ /g, '')).toBe('18152229')
  })

  test('12 meses: una inicial por tramo', () => {
    const fechas = Array.from({ length: 12 }, (_, m) => new Date(2026, m, 1))
    const totales = fechas.map((_, m) => m * 100)
    const ev = evolucion(tramosDe(fechas, totales), 'mes', 40, 4, new Date(2026, 5, 17).getTime())

    expect(ev.eje).toHaveLength(40)
    expect(ev.eje.replace(/ /g, '')).toBe('EFMAMJJASOND')
    const iniciales = ['E', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D']
    iniciales.forEach((letra, m) => {
      expect(ev.eje.slice(2 + m * 3, 3 + m * 3)).toBe(letra)
    })
    expect(ev.maximo).toBe(1100)
    expect(ev.actual).toEqual({ ini: 17, fin: 20 })
  })

  test('más tramos que ancho: cada columna es el mayor de su grupo y cada fila mide el ancho', () => {
    const fechas = Array.from({ length: 100 }, (_, h) => new Date(2026, 5, 17, h))
    const totales = fechas.map((_, h) => h + 1)
    const ev = evolucion(tramosDe(fechas, totales), 'hora', 40, 3, new Date(2026, 5, 17, 24).getTime())

    expect(ev.filas).toHaveLength(3)
    for (const fila of ev.filas) expect(fila).toHaveLength(40)
    expect(ev.eje).toHaveLength(40)
    expect(ev.maximo).toBe(100)
    expect(ev.actual).not.toBeNull()
  })

  test('31 días en 28 columnas: dos días en la misma columna dejan el mayor como máximo', () => {
    const fechas = Array.from({ length: 31 }, (_, d) => new Date(2026, 5, 1 + d, 12))
    const totales = fechas.map((_, d) => (d === 10 ? 3_000_000 : d === 11 ? 4_000_000 : 0))
    const ev = evolucion(tramosDe(fechas, totales), 'dia', 28, 4, new Date(2026, 5, 20).getTime())

    expect(ev.maximo).toBe(4_000_000)
    expect(ev.filas).toHaveLength(4)
    for (const fila of ev.filas) expect(fila).toHaveLength(28)
    expect(ev.eje).toHaveLength(28)
  })

  test('sin tramos: filas y eje en blanco, maximo 0 y actual null', () => {
    const ev = evolucion([], 'hora', 40, 4, Date.now())

    expect(ev.filas).toEqual([' '.repeat(40), ' '.repeat(40), ' '.repeat(40), ' '.repeat(40)])
    expect(ev.eje).toBe(' '.repeat(40))
    expect(ev.maximo).toBe(0)
    expect(ev.actual).toBeNull()
    expect(ev.ejeActual).toBeNull()
  })

  test('actual null si ahora es anterior al primer tramo', () => {
    const fechas = Array.from({ length: 24 }, (_, h) => new Date(2026, 5, 17, h))
    const ev = evolucion(tramosDe(fechas, fechas.map(() => 1)), 'hora', 40, 4, new Date(2026, 5, 16).getTime())

    expect(ev.actual).toBeNull()
  })

  test('actual en el primer tramo: a las 0:30 marca la columna de las 0h', () => {
    const fechas = Array.from({ length: 24 }, (_, h) => new Date(2026, 5, 17, h))
    const ev = evolucion(tramosDe(fechas, fechas.map(() => 1)), 'hora', 40, 4, new Date(2026, 5, 17, 0, 30).getTime())

    expect(ev.actual).toEqual({ ini: 8, fin: 9 })
  })

  test('día con grosor menor a 3: solo primero, del medio y último', () => {
    const fechas = Array.from({ length: 7 }, (_, d) => new Date(2026, 5, 17 + d, 12))
    const ev = evolucion(tramosDe(fechas, fechas.map(() => 1)), 'dia', 16, 2, new Date(2026, 5, 17).getTime())

    expect(ev.eje).toHaveLength(16)
    expect(ev.eje.slice(1, 4)).toBe('mié')
    expect(ev.eje.slice(7, 10)).toBe('sáb')
    expect(ev.eje.slice(13, 16)).toBe('mar')
    expect(ev.eje.replace(/ /g, '')).toBe('miésábmar')
  })

  test('meses con más de 12 tramos: año de 2 dígitos solo en enero', () => {
    const fechas = Array.from({ length: 24 }, (_, m) => new Date(2025, m, 1))
    const ev = evolucion(tramosDe(fechas, fechas.map(() => 1)), 'mes', 40, 2, new Date(2025, 0, 1).getTime())

    expect(ev.eje).toHaveLength(40)
    expect(ev.eje.slice(8, 10)).toBe('25')
    expect(ev.eje.slice(20, 22)).toBe('26')
    expect(ev.eje.replace(/ /g, '')).toBe('2526')
  })

  test('años: 4 dígitos si grosor alcanza, 2 si no', () => {
    const cinco = Array.from({ length: 5 }, (_, a) => new Date(2022 + a, 0, 1))
    const anchos = evolucion(tramosDe(cinco, cinco.map(() => 1)), 'anio', 40, 2, new Date(2022, 0, 1).getTime())
    expect(anchos.eje.slice(0, 4)).toBe('2022')
    expect(anchos.eje.slice(8, 12)).toBe('2023')

    const tres = Array.from({ length: 3 }, (_, a) => new Date(2022 + a, 0, 1))
    const angostos = evolucion(tramosDe(tres, tres.map(() => 1)), 'anio', 10, 2, new Date(2022, 0, 1).getTime())
    expect(angostos.eje.slice(0, 2)).toBe('22')
    expect(angostos.eje.slice(3, 5)).toBe('23')
    expect(angostos.eje).toHaveLength(10)
  })

  test('10 horas en 4 columnas: los tramos se agrupan y el actual ocupa la última', () => {
    const fechas = Array.from({ length: 10 }, (_, h) => new Date(2026, 5, 17, h))
    const ev = evolucion(tramosDe(fechas, fechas.map((_, h) => h + 1)), 'hora', 4, 3, new Date(2026, 5, 17, 9).getTime())

    expect(ev.maximo).toBe(10)
    expect(ev.eje).toBe('0h6h')
    expect(ev.actual).toEqual({ ini: 3, fin: 4 })
  })

  test('años con grosor 4: los cuatro dígitos', () => {
    const fechas = [2022, 2023, 2024].map(a => new Date(a, 0, 1))

    expect(evolucion(tramosDe(fechas, [1, 1, 1]), 'anio', 12, 2, new Date(2022, 0, 1).getTime()).eje).toBe('202220232024')
  })

  test('8 meses en 8 columnas: las 8 iniciales, sin el hueco de los 8 días', () => {
    const fechas = Array.from({ length: 8 }, (_, m) => new Date(2026, m, 1))
    const ev = evolucion(tramosDe(fechas, fechas.map(() => 1)), 'mes', 8, 2, new Date(2026, 7, 1).getTime())

    expect(ev.eje).toBe('EFMAMJJA')
    expect(ev.actual).toEqual({ ini: 7, fin: 8 })
  })
})
