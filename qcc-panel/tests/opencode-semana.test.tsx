import { describe, expect, test } from 'claude-code/testing'

import { conOpencode, familia, inicioDeHora, leerDatosOpencode, nombreEsfuerzo, resumir } from '../hooks/semana'
import type { RegistroOpencode, Semana } from '../types'

const AHORA = Date.parse('2026-10-09T15:00:00Z')
const HORA = 3_600_000
const DIA = 86_400_000

function inicioDeDia(ms: number): number {
  const f = new Date(ms)
  f.setHours(0, 0, 0, 0)

  return f.getTime()
}

describe('leerDatosOpencode', () => {
  test('sin forma válida equivale a no tener extensión', () => {
    expect(leerDatosOpencode(undefined)).toBeNull()
    expect(leerDatosOpencode(null)).toBeNull()
    expect(leerDatosOpencode(5)).toBeNull()
    expect(leerDatosOpencode('x')).toBeNull()
    expect(leerDatosOpencode([])).toBeNull()
    expect(leerDatosOpencode({})).toBeNull()
    expect(leerDatosOpencode({ registro: {}, sesion: {}, agentes: 3 })).toBeNull()
    expect(leerDatosOpencode({ registro: [], sesion: {}, agentes: [] })).toBeNull()
    expect(leerDatosOpencode({ registro: {}, sesion: null, agentes: [] })).toBeNull()
  })

  test('forma válida vacía se conserva', () => {
    expect(leerDatosOpencode({ registro: {}, sesion: {}, agentes: [] })).toEqual({ registro: {}, sesion: {}, agentes: [] })
  })

  test('descarta horas, modelos, cuentas y agentes con forma incorrecta', () => {
    const valor = {
      registro: {
        '1000': {
          'DeepSeek 4.1|medium': [1, 2, 3, 4],
          'malo|high': [1, 2, 3],
          'negativo|low': [-1, 0, 0, 0],
        },
        '1001': { 'x|': 'no' },
        nohora: { 'a|low': [1, 0, 0, 0] },
      },
      sesion: { '1000': { 'DeepSeek 4.1|medium': [5, 0, 0, 0] } },
      agentes: [
        { id: 's1', titulo: 't', modelo: 'DeepSeek 4.1', esfuerzo: 'medium', desde: 10, fin: 20, estado: 'listo', salida: 5, total: 9, extra: 1 },
        { id: 's2', titulo: '', modelo: 'GLM 5.3', esfuerzo: '', desde: 30, estado: 'corriendo', salida: 0, total: 0 },
        { id: 'mal', titulo: 't', modelo: 'm', esfuerzo: '', desde: 10, estado: 'otro', salida: 1, total: 1 },
        { id: 'mal2', titulo: 't', modelo: 'm', esfuerzo: '', desde: 10, fin: 'x', estado: 'listo', salida: 1, total: 1 },
        'no',
      ],
    }

    expect(leerDatosOpencode(valor)).toEqual({
      registro: { '1000': { 'DeepSeek 4.1|medium': [1, 2, 3, 4] } },
      sesion: { '1000': { 'DeepSeek 4.1|medium': [5, 0, 0, 0] } },
      agentes: [
        { id: 's1', titulo: 't', modelo: 'DeepSeek 4.1', esfuerzo: 'medium', desde: 10, fin: 20, estado: 'listo', salida: 5, total: 9 },
        { id: 's2', titulo: '', modelo: 'GLM 5.3', esfuerzo: '', desde: 30, estado: 'corriendo', salida: 0, total: 0 },
      ],
    })
  })
})

describe('conOpencode', () => {
  test('sin registro o sin horas en la ventana devuelve la misma semana de base', () => {
    const base: Semana = {
      desde: 0,
      filas: [{ modelo: 'Opus 5.5', esfuerzo: 'medium', origen: 'principal', total: 119, salida: 1 }],
      total: 119,
      salida: 1,
      registroDesde: 100,
      dias: [{ inicio: 0, total: 119 }],
    }

    const sinRegistro = conOpencode(base, undefined, 'directo', 0, AHORA)
    expect(sinRegistro.semana).toBe(base)
    expect(sinRegistro).toEqual({ semana: base, claude: 119, opencode: 0 })

    const fuera = conOpencode(base, { [String(inicioDeHora(AHORA) - HORA)]: { 'DeepSeek 4.1|medium': [1, 0, 0, 0] } }, 'directo', inicioDeHora(AHORA), AHORA)
    expect(fuera.semana).toBe(base)
    expect(fuera).toEqual({ semana: base, claude: 119, opencode: 0 })
  })

  test('mezcla las filas de mayor a menor con porcentaje sobre el total de los dos', () => {
    const h = inicioDeHora(AHORA)
    const base = resumir([{ [String(h)]: { 'claude-opus-5-5|medium': [100, 10, 9, 0] } }], h, AHORA)
    const registro: RegistroOpencode = { [String(h)]: { 'DeepSeek 4.1|medium': [200, 10, 10, 0] } }
    const r = conOpencode(base, registro, 'directo', h, AHORA)

    expect(r.claude).toBe(119)
    expect(r.opencode).toBe(220)
    expect(r.semana?.total).toBe(339)
    expect(r.semana?.salida).toBe(20)
    expect(r.semana?.filas.map(f => [f.modelo, f.esfuerzo, f.origen, f.total])).toEqual([
      ['DeepSeek 4.1', 'medium', 'principal', 220],
      ['Opus 5.5', 'medium', 'principal', 119],
    ])
  })

  test('dos filas con la misma clave suman y el esfuerzo vacío queda como «—»', () => {
    const h = inicioDeHora(AHORA)
    const base = resumir([{ [String(h)]: { 'DeepSeek 4.1|medium': [10, 0, 0, 0] } }], h, AHORA)
    const registro: RegistroOpencode = {
      [String(h)]: {
        'DeepSeek 4.1|medium': [20, 0, 0, 0],
        'GLM 5.3|': [5, 0, 0, 0],
      },
    }
    const r = conOpencode(base, registro, 'directo', h, AHORA)

    expect(r.semana?.filas.map(f => [f.modelo, f.esfuerzo, f.total])).toEqual([
      ['DeepSeek 4.1', 'medium', 30],
      ['GLM 5.3', '—', 5],
    ])
    expect(r.semana?.total).toBe(35)
  })

  test('un id de Claude en opencode no se une a la fila de Claude', () => {
    const h = inicioDeHora(AHORA)
    const base = resumir([{ [String(h)]: { 'claude-sonnet-5-5|low': [50, 0, 0, 0] } }], h, AHORA)
    const registro: RegistroOpencode = { [String(h)]: { 'claude-sonnet-5-5|low': [80, 0, 0, 0] } }
    const r = conOpencode(base, registro, 'directo', h, AHORA)

    expect(r.semana?.filas.map(f => [f.modelo, f.total])).toEqual([
      ['claude-sonnet-5-5', 80],
      ['Sonnet 5.5', 50],
    ])
  })

  test('con origen sub las filas de opencode quedan como subagente', () => {
    const h = inicioDeHora(AHORA)
    const base = resumir([{ [String(h)]: { 'claude-opus-5-5|high': [10, 0, 0, 0] } }], h, AHORA)
    const registro: RegistroOpencode = { [String(h)]: { 'DeepSeek 4.1|medium': [40, 0, 0, 0] } }
    const r = conOpencode(base, registro, 'sub', h, AHORA)

    expect(r.semana?.filas.map(f => [f.modelo, f.origen, f.total])).toEqual([
      ['DeepSeek 4.1', 'subagente', 40],
      ['Opus 5.5', 'principal', 10],
    ])
    expect(r.opencode).toBe(40)
  })

  test('sin semana de Claude, la semana sale solo con las filas de opencode', () => {
    const h = inicioDeHora(AHORA)
    const registro: RegistroOpencode = { [String(h)]: { 'DeepSeek 4.1|medium': [30, 5, 0, 0] } }
    const r = conOpencode(null, registro, 'directo', h - DIA, AHORA)

    expect(r.claude).toBe(0)
    expect(r.opencode).toBe(35)
    expect(r.semana?.filas).toEqual([{ modelo: 'DeepSeek 4.1', esfuerzo: 'medium', origen: 'principal', total: 35, salida: 5 }])
    expect(r.semana?.total).toBe(35)
    expect(r.semana?.dias.at(-1)).toEqual({ inicio: inicioDeDia(AHORA), total: 35 })
  })

  test('por día suma los dos y la lista llega hasta el día de la consulta', () => {
    const h = inicioDeHora(AHORA)
    const ayer = h - DIA
    const base = resumir([{ [String(h)]: { 'claude-opus-5-5|high': [110, 9, 0, 0] } }], ayer - DIA, AHORA)
    const registro: RegistroOpencode = { [String(ayer)]: { 'DeepSeek 4.1|medium': [220, 0, 0, 0] } }
    const r = conOpencode(base, registro, 'directo', ayer - DIA, AHORA)

    expect(r.semana?.dias).toEqual([
      { inicio: inicioDeDia(ayer), total: 220 },
      { inicio: inicioDeDia(AHORA), total: 119 },
    ])
    expect(r.semana?.total).toBe(339)
  })

  test('los días se recortan a los 7 más recientes', () => {
    const h = inicioDeHora(AHORA)
    let registro: RegistroOpencode = {}
    for (let i = 0; i < 8; i++) {
      registro[String(h - i * DIA)] = { 'DeepSeek 4.1|medium': [1, 0, 0, 0] }
    }
    const r = conOpencode(null, registro, 'directo', h - 10 * DIA, AHORA)

    expect(r.semana?.dias).toHaveLength(7)
    expect(r.semana?.dias.at(-1)?.inicio).toBe(inicioDeDia(AHORA))
  })

  test('registroDesde toma el menor de los dos registros', () => {
    const h = inicioDeHora(AHORA)
    const base = resumir([{ [String(h)]: { 'claude-opus-5-5|high': [10, 0, 0, 0] } }], h - 2 * DIA, AHORA)
    const registro: RegistroOpencode = {
      [String(h - DIA)]: { 'DeepSeek 4.1|medium': [20, 0, 0, 0] },
      [String(h)]: { 'DeepSeek 4.1|medium': [30, 0, 0, 0] },
    }
    const r = conOpencode(base, registro, 'directo', h - 2 * DIA, AHORA)

    expect(base.registroDesde).toBe(h)
    expect(r.semana?.registroDesde).toBe(h - DIA)
  })
})

describe('familia y esfuerzo con nombres de opencode', () => {
  test('los nombres ya puestos y los ids que no son de Claude quedan intactos', () => {
    expect(familia('DeepSeek 4.1')).toBe('DeepSeek 4.1')
    expect(familia('GLM 5.3')).toBe('GLM 5.3')
    expect(familia('otro-modelo')).toBe('otro-modelo')
    expect(familia('claude-opus-5-5')).toBe('Opus 5.5')
    expect(familia('claude-3-5-sonnet-20241022')).toBe('Sonnet 3.5')
  })

  test('el esfuerzo vacío se muestra «—»', () => {
    expect(nombreEsfuerzo('')).toBe('—')
    expect(nombreEsfuerzo('medium')).toBe('medium')
  })
})
