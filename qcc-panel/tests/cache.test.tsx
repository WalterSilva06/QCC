import { describe, expect, test } from 'claude-code/testing'

import { TTL_CACHE_1H_MS, TTL_CACHE_MS, anotarCache, decidirAvisoContexto, restante, tasaAciertos } from '../hooks/cache'
import type { Cache } from '../types'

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
