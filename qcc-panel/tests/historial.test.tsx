import { describe, expect, test } from 'claude-code/testing'

import { anotarLimites, anotarRespuesta, comoMeta, cuentaDe, proyectoDe, respuestasDesde, type Meta } from '../hooks/historial'

describe('historial puro de metadatos por sesión', () => {
  test('cuentaDe: último segmento sin barra final; vacía o ausente da .claude', () => {
    expect(cuentaDe('C:\\Users\\x\\.claude-cuenta1\\')).toBe('.claude-cuenta1')
    expect(cuentaDe('/home/x/.claude/')).toBe('.claude')
    expect(cuentaDe(undefined)).toBe('.claude')
    expect(cuentaDe(null)).toBe('.claude')
    expect(cuentaDe('')).toBe('.claude')
    expect(cuentaDe('///')).toBe('.claude')
  })

  test('proyectoDe: último segmento; falta da vacío', () => {
    expect(proyectoDe('D:\\GitHub-Personal\\QCC\\')).toBe('QCC')
    expect(proyectoDe('/home/x/repo')).toBe('repo')
    expect(proyectoDe(undefined)).toBe('')
    expect(proyectoDe(null)).toBe('')
    expect(proyectoDe('')).toBe('')
  })

  test('comoMeta: basura da null y filtra respuestas y limites', () => {
    for (const x of [null, undefined, 7, 'hola', [], { proyecto: 'QCC' }, { cuenta: 3 }]) expect(comoMeta(x)).toBeNull()

    expect(comoMeta({
      cuenta: 'c1',
      respuestas: {
        '1000': 2,
        '2000': 0,
        '3000': -1,
        '4000': 'x',
        'x': 5,
        '': 4,
      },
      limites: [
        [100, 10, null],
        [200, null, 20],
        [300, null, null],
        [400, 1],
        ['x', 1, 2],
        [500, 1, undefined],
        [600, NaN, 2],
        [700, 5, 'x'],
        'basura',
      ],
    })).toEqual({
      cuenta: 'c1',
      proyecto: '',
      respuestas: { '1000': 2 },
      limites: [
        [100, 10, null],
        [200, null, 20],
        [300, null, null],
      ],
    })
  })

  test('comoMeta: sin respuestas o con un arreglo quedan vacías', () => {
    expect(comoMeta({ cuenta: 'c1' })?.respuestas).toEqual({})
    expect(comoMeta({ cuenta: 'c1', respuestas: [2, 3] })?.respuestas).toEqual({})
  })

  test('anotarRespuesta: dos en la misma hora suman y no muta la original', () => {
    const h = 3600000
    const m: Meta = { cuenta: 'vieja', proyecto: 'viejo', respuestas: { [String(h)]: 1 }, limites: [[10, 1, 2]] }
    const r1 = anotarRespuesta(m, h + 1000, 'c1', 'p1')
    const r2 = anotarRespuesta(r1, h + 2000, 'c1', 'p1')
    expect(r2).toEqual({ cuenta: 'c1', proyecto: 'p1', respuestas: { [String(h)]: 3 }, limites: [[10, 1, 2]] })
    expect(m.respuestas[String(h)]).toBe(1)

    expect(anotarRespuesta(null, h + 5, 'c1', 'p1')).toEqual({
      cuenta: 'c1',
      proyecto: 'p1',
      respuestas: { [String(h)]: 1 },
      limites: [],
    })
  })

  test('anotarLimites: mismos % da null; sin medición da null; agrega si cambia', () => {
    const base: Meta = { cuenta: 'c1', proyecto: 'p1', respuestas: {}, limites: [[100, 10, 20]] }
    expect(anotarLimites(base, 200, 'c1', 'p1', [
      { kind: 'five_hour', percentUsed: 10 },
      { kind: 'seven_day', percentUsed: 20 },
    ])).toBeNull()
    expect(anotarLimites(null, 200, 'c1', 'p1', [])).toBeNull()
    expect(anotarLimites(null, 200, 'c1', 'p1', [{ kind: 'otro', percentUsed: 5 }])).toBeNull()

    const nueva = anotarLimites(base, 200, 'c2', 'p2', [
      { kind: 'five_hour', percentUsed: 11 },
      { kind: 'seven_day', percentUsed: 20 },
    ])
    expect(nueva).toEqual({
      cuenta: 'c2',
      proyecto: 'p2',
      respuestas: {},
      limites: [[100, 10, 20], [200, 11, 20]],
    })
    expect(base.limites).toEqual([[100, 10, 20]])

    expect(anotarLimites(null, 300, 'c1', 'p1', [
      { kind: 'seven_day', percentUsed: 30 },
      { kind: 'five_hour', percentUsed: NaN },
    ])).toEqual({
      cuenta: 'c1',
      proyecto: 'p1',
      respuestas: {},
      limites: [[300, null, 30]],
    })
  })

  test('respuestasDesde: suma solo horas dentro de la última hora', () => {
    const h = 3600000
    const metas: Meta[] = [
      { cuenta: 'a', proyecto: 'p', respuestas: { [String(h)]: 2, [String(2 * h)]: 1 }, limites: [] },
      { cuenta: 'b', proyecto: 'p', respuestas: { [String(2 * h)]: 4, [String(3 * h)]: 1 }, limites: [] },
    ]
    expect(respuestasDesde(metas, 2 * h + 500)).toBe(6)
    expect(respuestasDesde(metas, h + 500)).toBe(8)
    expect(respuestasDesde(metas, 4 * h)).toBe(0)
    expect(respuestasDesde([], 0)).toBe(0)
  })

  test('cuentaDe y proyectoDe recortan los espacios antes de quitar las barras finales', () => {
    expect(cuentaDe('  /home/x/.claude-dos/  ')).toBe('.claude-dos')
    expect(cuentaDe('   ')).toBe('.claude')
    expect(proyectoDe('C:\\Users\\x\\proyecto\\  ')).toBe('proyecto')
    expect(proyectoDe('   ')).toBe('')
  })

  test('comoMeta: descarta las respuestas con clave en blanco o valor no finito', () => {
    const respuestas = { '1000': 2, ' ': 3, '\t': 4, '2000': Infinity, '3000': NaN }

    expect(comoMeta({ cuenta: 'c1', respuestas })?.respuestas).toEqual({ '1000': 2 })
  })
})
