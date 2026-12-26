import { describe, expect, test } from 'claude-code/testing'

import { barraApilada, columnas, disposicionColumnas, etiquetasAlineadas, periodoValido, pestanaValida, textoCache } from '../hooks/formato'

describe('formato puro de consumo', () => {
  test('textoCache: variantes de más larga a más corta según el ancho', () => {
    expect(textoCache('en 54 min', 92, 60)).toBe('caché ⏱  en 54 min · aciertos 92 %')
    expect(textoCache('en menos de 1 min', 92, 60)).toBe('caché ⏱  en menos de 1 min · aciertos 92 %')
    expect(textoCache(null, 92, 60)).toBe('caché vencido · aciertos 92 %')

    expect(textoCache('en 54 min', 92, 40)).toBe('caché ⏱  en 54 min · aciertos 92 %')
    expect(textoCache('en menos de 1 min', 92, 40)).toBe('caché ⏱  <1 min · aciertos 92 %')
    expect(textoCache(null, 92, 40)).toBe('caché vencido · aciertos 92 %')

    expect(textoCache('en 54 min', 92, 28)).toBe('caché ⏱  54 min · ac. 92 %')
    expect(textoCache('en menos de 1 min', 92, 28)).toBe('caché ⏱  <1 min · ac. 92 %')
    expect(textoCache(null, 92, 28)).toBe('caché vencido · ac. 92 %')

    expect(textoCache('en 54 min', 100, 28)).toBe('caché ⏱  54 min · ac. 100 %')
    expect(textoCache('en menos de 1 min', 100, 28)).toBe('caché ⏱  <1 min · ac. 100 %')
    expect(textoCache(null, 100, 28)).toBe('caché vencido · ac. 100 %')

    for (const aciertos of [92, 100]) {
      for (const cuenta of ['en 54 min', 'en menos de 1 min', null]) {
        const texto = textoCache(cuenta, aciertos, 28)
        expect(texto.length + (texto.includes('⏱') ? 1 : 0)).toBeLessThanOrEqual(28)
      }
    }

    expect(textoCache('en 54 min', null, 60)).toBe('caché ⏱  en 54 min')
    expect(textoCache(null, null, 28)).toBe('caché vencido')
    expect(textoCache('en 54 min', 92, 5)).toBe('caché ⏱  54 min · ac. 92 %')
  })

  test('pestanaValida: inicio, consumo, agentes y flujos; semana guardado da consumo; basura da inicio', () => {
    expect(pestanaValida('inicio')).toBe('inicio')
    expect(pestanaValida('consumo')).toBe('consumo')
    expect(pestanaValida('agentes')).toBe('agentes')
    expect(pestanaValida('flujos')).toBe('flujos')
    expect(pestanaValida('semana')).toBe('consumo')
    for (const x of ['otra', '', 7, true, null, undefined, {}, ['consumo']]) expect(pestanaValida(x)).toBe('inicio')
    expect(pestanaValida('agentes', { agentes: false })).toBe('inicio')
  })

  test('etiquetasAlineadas: una familia larga se corta sin tapar versión ni esfuerzo', () => {
    const etiquetas = etiquetasAlineadas([
      { modelo: 'Opus 5.5', esfuerzo: 'xhigh' },
      { modelo: 'DeepSeek 4.1', esfuerzo: 'max' },
      { modelo: 'muse-spark-1.3-contributor', esfuerzo: 'xhigh' },
    ], 28)
    expect(etiquetas).toHaveLength(3)
    for (const e of etiquetas) expect(e.length).toBeLessThanOrEqual(28)
    expect(new Set(etiquetas.map(e => e.length)).size).toBe(1)
    expect(etiquetas[0]?.trimEnd().endsWith('5.5 xhigh')).toBe(true)
    expect(etiquetas[1]?.trimEnd().endsWith('4.1 max')).toBe(true)
    expect(etiquetas[2]).toContain('…')
    expect(etiquetas[2]?.trimEnd().endsWith('xhigh')).toBe(true)

    const angostas = etiquetasAlineadas([
      { modelo: 'Sonnet 5.5', esfuerzo: 'high' },
      { modelo: 'Haiku 5.5', esfuerzo: 'max' },
    ], 14)
    expect(angostas).toEqual(['Sonnet 5.5 hi…', 'Haiku  5.5 max'])
  })

  test('periodoValido: los cinco valores y el resto cae en semana', () => {
    for (const p of ['hoy', 'semana', 'mes', 'anio', 'todo'] as const) expect(periodoValido(p)).toBe(p)
    for (const x of ['dia', '', 7, true, null, undefined, {}, ['hoy']]) expect(periodoValido(x)).toBe('semana')
  })

  test('disposicionColumnas: grosor y espacio a la izquierda', () => {
    expect(disposicionColumnas(7, 40)).toEqual({ grosor: 5, izq: 2 })
    expect(disposicionColumnas(24, 40)).toEqual({ grosor: 1, izq: 8 })
    expect(disposicionColumnas(0, 40)).toEqual({ grosor: 40, izq: 0 })
    expect(disposicionColumnas(40, 5)).toEqual({ grosor: 1, izq: 0 })
  })

  test('columnas: alto 4, el máximo llena las cuatro filas y el 0 deja espacio', () => {
    expect(columnas([10, 0], 10, 4)).toEqual([
      '█████     ',
      '█████     ',
      '█████     ',
      '█████     ',
    ])
  })

  test('columnas: cada fila mide exactamente el ancho', () => {
    const siete = columnas([1, 2, 3, 4, 5, 6, 7], 40, 4)
    expect(siete).toHaveLength(4)
    for (const fila of siete) expect(fila).toHaveLength(40)

    const veinticuatro = columnas(Array.from({ length: 24 }, (_, i) => i + 1), 40, 4)
    for (const fila of veinticuatro) expect(fila).toHaveLength(40)
    expect(veinticuatro[3]?.startsWith('        ')).toBe(true)

    const sobran = columnas(Array.from({ length: 30 }, (_, i) => i + 1), 10, 2)
    expect(sobran).toHaveLength(2)
    for (const fila of sobran) expect(fila).toHaveLength(10)
    expect(sobran).toEqual(columnas(Array.from({ length: 10 }, (_, i) => i + 21), 10, 2))
  })

  test('columnas: un valor chico distinto de 0 deja ▁ abajo y el vacío da espacios', () => {
    const filas = columnas([100, 1], 10, 4)
    expect(filas[0]).toBe('█████     ')
    expect(filas[0].slice(5)).toBe('     ')
    expect(filas[3]).toBe('█████▁▁▁▁▁')
    expect(columnas([], 7, 3)).toEqual(['       ', '       ', '       '])
    for (const fila of columnas([5], 6, 2)) expect(fila).toHaveLength(6)
  })

  test('barraApilada: los largos suman el ancho, parte 0 es vacía y suma 0 da espacios', () => {
    expect(barraApilada([3, 1, 0], 8)).toEqual(['██████', '▒▒', ''])
    const bars = barraApilada([3, 1, 0], 8)
    expect(bars.join('').length).toBe(8)

    expect(barraApilada([100, 1, 1], 3)).toEqual(['█', '▒', '░'])
    expect(barraApilada([0, 0, 0], 5)).toEqual(['     ', '', ''])
    expect(barraApilada([5], 4)).toEqual(['████'])
    expect(barraApilada([1, 1, 1, 1], 10).map(s => s.length).reduce((a, b) => a + b, 0)).toBe(10)
    expect(barraApilada([1, 1, 1, 1], 10)[3]?.startsWith('▓')).toBe(true)
  })

  test('barraApilada: la celda de una parte que quedó en 0 sale de la mayor', () => {
    expect(barraApilada([100, 90, 5], 5)).toEqual(['██', '▒▒', '░'])
  })
})
