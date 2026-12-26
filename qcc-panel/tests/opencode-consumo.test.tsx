import { describe, expect, test } from 'claude-code/testing'

import { conOpencode, familia, inicioDeHora, juntarOtros, leerAgentesOpencode, leerDatosOpencode, nombreEsfuerzo, resumir } from '../hooks/consumo'
import type { Consumo, FilaConsumo, RegistroOpencode } from '../types'

const AHORA = Date.parse('2026-10-09T15:00:00Z')
const HORA = 3_600_000
const DIA = 86_400_000

function inicioDeDia(ms: number): number {
  const f = new Date(ms)
  f.setHours(0, 0, 0, 0)

  return f.getTime()
}

describe('leerAgentesOpencode', () => {
  const valido = { id: 's1', titulo: 't', modelo: 'DeepSeek 4.1', esfuerzo: 'medium', desde: 10, estado: 'corriendo', salida: 0, total: 0 }

  test('sin forma válida devuelve null', () => {
    expect(leerAgentesOpencode(undefined)).toBeNull()
    expect(leerAgentesOpencode(null)).toBeNull()
    expect(leerAgentesOpencode([])).toBeNull()
    expect(leerAgentesOpencode({})).toBeNull()
    expect(leerAgentesOpencode({ agentes: 3 })).toBeNull()
  })

  test('descarta agentes inválidos y claves extra', () => {
    const valor = { agentes: [{ ...valido, extra: 1 }, { titulo: 'sin id' }] }

    expect(leerAgentesOpencode(valor)).toEqual([valido])
  })

  test('no recorre registro, sesion ni porDia', () => {
    const lanzar = () => {
      throw new Error('no se debe leer')
    }
    const valor = { agentes: [valido] }
    Object.defineProperties(valor, {
      registro: { get: lanzar },
      sesion: { get: lanzar },
      porDia: { get: lanzar },
    })

    expect(leerAgentesOpencode(valor)).toEqual([valido])
  })

  test('agentes válidos no salvan un registro o una sesión con otra forma', () => {
    const valor = { registro: [], sesion: null, agentes: [valido] }

    expect(leerAgentesOpencode(valor)).toEqual([valido])
    expect(leerDatosOpencode(valor)).toBeNull()
  })

  test('descarta un agente con solo el título inválido o con «desde» no finito', () => {
    const malos = [{ ...valido, titulo: 42 }, ...[NaN, Infinity, -Infinity].map(desde => ({ ...valido, desde }))]

    expect(leerAgentesOpencode({ agentes: [...malos, valido] })).toEqual([valido])
  })
})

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

  const conHistorial = {
    registro: { '1000': { 'DeepSeek 4.1|medium': [1, 2, 3, 4] } },
    porDia: { '1000': { 'DeepSeek 4.1|medium': [5, 6, 7, 8] } },
    horas: 2,
    sesion: { '1000': { 'DeepSeek 4.1|medium': [5, 0, 0, 0] } },
    agentes: [
      { id: 's1', titulo: 't', modelo: 'DeepSeek 4.1', esfuerzo: 'medium', desde: 10, fin: 20, estado: 'listo', salida: 5, total: 9 },
    ],
  }

  test('sin historial valida registro sin copiarlo, ignora porDia y conserva el resto', () => {
    const completo = leerDatosOpencode(conHistorial)
    const sinHistorial = leerDatosOpencode(conHistorial, false)

    expect(sinHistorial).toEqual({
      registro: {},
      horas: completo?.horas,
      sesion: completo?.sesion,
      agentes: completo?.agentes,
    })
    expect(sinHistorial).not.toHaveProperty('porDia')
    expect(sinHistorial?.horas).toBe(2)
    expect(sinHistorial?.sesion).toEqual(completo?.sesion)
    expect(sinHistorial?.agentes).toEqual(completo?.agentes)
  })

  test('sin historial un registro inválido devuelve null', () => {
    expect(leerDatosOpencode({ ...conHistorial, registro: 1 }, false)).toBeNull()
    expect(leerDatosOpencode({ ...conHistorial, registro: [] }, false)).toBeNull()
  })

  test('con historial por defecto conserva registro y porDia', () => {
    const datos = leerDatosOpencode(conHistorial)

    expect(datos).toEqual({
      registro: conHistorial.registro,
      porDia: conHistorial.porDia,
      horas: 2,
      sesion: conHistorial.sesion,
      agentes: conHistorial.agentes,
    })
  })
})

describe('conOpencode', () => {
  test('sin registro o sin horas en la ventana devuelve el mismo consumo de base', () => {
    const base: Consumo = {
      desde: 0,
      filas: [{ modelo: 'Opus 5.5', esfuerzo: 'medium', origen: 'principal', total: 119, salida: 1, cuentas: [118, 1, 0, 0] }],
      total: 119,
      salida: 1,
      cuentas: [118, 1, 0, 0],
      registroDesde: 100,
      unidad: 'dia',
      tramos: [{ inicio: 0, total: 119 }],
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
    expect(r.semana?.filas).toEqual([
      { modelo: 'DeepSeek 4.1', esfuerzo: 'medium', origen: 'principal', total: 35, salida: 5, cuentas: [30, 5, 0, 0] },
    ])
    expect(r.semana?.total).toBe(35)
    expect(r.semana?.unidad).toBe('dia')
    expect(r.semana?.tramos.at(-1)).toEqual({ inicio: inicioDeDia(AHORA), total: 35 })
  })

  test('por día suma los dos y la lista llega hasta el día de la consulta', () => {
    const h = inicioDeHora(AHORA)
    const ayer = h - DIA
    const base = resumir([{ [String(h)]: { 'claude-opus-5-5|high': [110, 9, 0, 0] } }], ayer - DIA, AHORA)
    const registro: RegistroOpencode = { [String(ayer)]: { 'DeepSeek 4.1|medium': [220, 0, 0, 0] } }
    const r = conOpencode(base, registro, 'directo', ayer - DIA, AHORA)

    expect(r.semana?.tramos).toEqual([
      { inicio: inicioDeDia(ayer), total: 220 },
      { inicio: inicioDeDia(AHORA), total: 119 },
    ])
    expect(r.semana?.total).toBe(339)
  })

  test('un registro de opencode de más de 7 días da más de 7 tramos', () => {
    const h = inicioDeHora(AHORA)
    let registro: RegistroOpencode = {}
    for (let i = 0; i < 8; i++) {
      registro[String(h - i * DIA)] = { 'DeepSeek 4.1|medium': [1, 0, 0, 0] }
    }
    const r = conOpencode(null, registro, 'directo', h - 10 * DIA, AHORA)

    expect(r.semana?.tramos.length).toBeGreaterThan(7)
    expect(r.semana?.tramos.at(-1)?.inicio).toBe(inicioDeDia(AHORA))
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

describe('juntarOtros', () => {
  function fila(modelo: string, total: number, sub?: number): FilaConsumo {
    const f: FilaConsumo = { modelo, esfuerzo: 'high', origen: 'principal', total, salida: 0, cuentas: [total, 0, 0, 0] }
    if (sub !== undefined) f.sub = sub

    return f
  }

  function consumo(total: number, filas: FilaConsumo[]): Consumo {
    return { desde: 0, filas, total, salida: 0, cuentas: [total, 0, 0, 0], registroDesde: null, unidad: 'dia', tramos: [] }
  }

  test('junta al final las filas bajo el 0,5 % y deja las demás en su orden', () => {
    const s = consumo(1000, [fila('A', 600), fila('B', 300), fila('C', 95), fila('D', 3), fila('E', 2)])
    const r = juntarOtros(s)

    expect(r?.filas).toEqual([
      fila('A', 600),
      fila('B', 300),
      fila('C', 95),
      { modelo: 'otros', esfuerzo: '—', origen: 'principal', total: 5, salida: 0, cuentas: [5, 0, 0, 0] },
    ])
    expect(r?.total).toBe(1000)
  })

  test('una sola fila chica no se junta', () => {
    const s = consumo(1000, [fila('A', 600), fila('B', 397), fila('C', 3)])

    expect(juntarOtros(s)).toEqual(s)
  })

  test('la fila con exactamente 0,5 % se queda y las de abajo se juntan', () => {
    const s = consumo(1000, [fila('A', 990), fila('B', 5), fila('C', 3), fila('D', 2)])
    const r = juntarOtros(s)

    expect(r?.filas.map(f => [f.modelo, f.total])).toEqual([
      ['A', 990],
      ['B', 5],
      ['otros', 5],
    ])
  })

  test('sub suma solo si alguna de las juntadas lo trae', () => {
    const conSub = consumo(1000, [fila('A', 990), fila('B', 4, 2), fila('C', 3, 1), fila('D', 3)])
    const r = juntarOtros(conSub)

    expect(r?.filas.at(-1)).toEqual({ modelo: 'otros', esfuerzo: '—', origen: 'principal', total: 10, salida: 0, cuentas: [10, 0, 0, 0], sub: 3 })

    const sinSub = consumo(1000, [fila('A', 992), fila('B', 4), fila('C', 4)])
    const r2 = juntarOtros(sinSub)

    expect(r2?.filas.at(-1)).toEqual({ modelo: 'otros', esfuerzo: '—', origen: 'principal', total: 8, salida: 0, cuentas: [8, 0, 0, 0] })
    expect('sub' in (r2?.filas.at(-1) ?? {})).toBe(false)
  })

  test('null devuelve null y total 0 devuelve el mismo consumo', () => {
    expect(juntarOtros(null)).toBeNull()
    const s = consumo(0, [fila('D', 3), fila('E', 2)])

    expect(juntarOtros(s)).toEqual(s)
  })

  test('no muta el consumo de entrada', () => {
    const s = consumo(1000, [fila('A', 995), fila('D', 3), fila('E', 2)])
    const copia = structuredClone(s)
    const r = juntarOtros(s)

    expect(s).toEqual(copia)
    expect(r?.filas).not.toBe(s.filas)
  })
})
