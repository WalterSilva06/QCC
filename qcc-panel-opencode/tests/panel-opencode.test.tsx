import type { On } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { comando, FALLO_LECTURA, FALLO_VINCULOS, HORAS_REGISTRO } from '../hooks/opencode'
import type { DatosOpencode } from '../types'

const AHORA = Date.parse('2026-10-09T12:00:00Z')
const HOME = 'C:\\Users\\x'
const BASE = 'C:\\Users\\x\\.local\\share\\opencode\\opencode.db'
const VINCULOS = 'C:\\Users\\x\\.claude\\flujos\\registros\\opencode-sesiones.jsonl'
const SALIDA = JSON.stringify({
  registro: [[3_600_000, 'deepseek-v4.1-flash', 'low', 1, 2, 3, 4]],
  sesion: [[3_600_000, 'deepseek-v4.1-flash', 'low', 5, 6, 7, 8]],
  porDia: [[86_400_000, 'deepseek-v4.1-flash', 'low', 9, 10, 11, 12]],
  agentes: [{
    id: 'ses_a',
    titulo: 'Uno',
    modelo: 'deepseek-v4.1-flash',
    variante: 'low',
    desde: 100,
    fin: 200,
    estado: 'listo',
    salida: 5,
    total: 50,
  }],
})
const SALIDA_ACTIVA = (() => {
  const crudo = JSON.parse(SALIDA) as { agentes: { estado: string; fin: number | null }[] }
  crudo.agentes[0].estado = 'corriendo'
  crudo.agentes[0].fin = null

  return JSON.stringify(crudo)
})()
const DATOS: DatosOpencode = {
  registro: { '3600000': { 'DeepSeek 4.1|low': [1, 2, 3, 4] } },
  sesion: { '3600000': { 'DeepSeek 4.1|low': [5, 6, 7, 8] } },
  porDia: { '86400000': { 'DeepSeek 4.1|low': [9, 10, 11, 12] } },
  agentes: [{
    id: 'ses_a',
    titulo: 'Uno',
    modelo: 'DeepSeek 4.1',
    esfuerzo: 'low',
    desde: 100,
    fin: 200,
    estado: 'listo',
    salida: 5,
    total: 50,
  }],
  horas: HORAS_REGISTRO,
}
const DATOS_ACTIVA: DatosOpencode = {
  ...DATOS,
  agentes: [{
    id: 'ses_a',
    titulo: 'Uno',
    modelo: 'DeepSeek 4.1',
    esfuerzo: 'low',
    desde: 100,
    estado: 'corriendo',
    salida: 5,
    total: 50,
  }],
}

type Estado = {
  id: string
  fallaSesion: boolean
  exitCode: number
  stdout: string
  stderr: string
  retener: boolean
  falla: boolean
  fallaDias: 'codigo' | 'rechazo' | null
  recientes: unknown[] | null
  liberar: (() => void)[]
}

/** Motor simulado: proceso retenible y con fallo, reloj, estado y vínculos con la sesión abierta. */
function motor(on: On, opciones: { env?: Record<string, string> } = {}) {
  const reloj = mock.clock(on, { now: AHORA })
  mock.env(on, { USERPROFILE: HOME, ...(opciones.env ?? {}) })
  const estado: Estado = {
    id: 's1',
    fallaSesion: false,
    exitCode: 0,
    stdout: SALIDA,
    stderr: '',
    retener: false,
    falla: false,
    fallaDias: null,
    recientes: null,
    liberar: [],
  }
  const guardado: Record<string, { valor: unknown; version: number }> = {
    datos: { valor: undefined, version: 0 },
    aviso: { valor: undefined, version: 0 },
  }
  const corridas: { argv: string[]; timeoutMs: number | undefined }[] = []
  const avisos: string[] = []
  on('state.get', (_$, e) => ({ value: { value: guardado[e.key]?.valor, version: guardado[e.key]?.version ?? 0 } }))
  on('state.set', (_$, e) => {
    const previo = guardado[e.key] ?? { valor: undefined, version: 0 }
    previo.valor = e.value
    previo.version++
    guardado[e.key] = previo

    return { value: { isSet: true, version: previo.version } }
  })
  on('session.id', () => {
    if (estado.fallaSesion) throw new Error('sesión caída')

    return { value: estado.id }
  })
  on('process.run', async (_$, e) => {
    corridas.push({ argv: [...e.argv], timeoutMs: e.init?.timeoutMs })
    const conDias = e.argv.at(-1) !== '0'
    if (estado.retener) await new Promise<void>(r => estado.liberar.push(r))
    if (estado.falla || (conDias && estado.fallaDias === 'rechazo')) return { deny: 'proceso rechazado' }
    if (conDias && estado.fallaDias === 'codigo') {
      return {
        value: {
          exitCode: 1,
          stdout: estado.stdout,
          stderr: estado.stderr,
          isStdoutTruncated: false,
          isStderrTruncated: false,
        },
      }
    }
    let stdout = estado.stdout
    if (!conDias) {
      try {
        const crudo = JSON.parse(stdout) as Record<string, unknown>
        if (estado.recientes !== null && estado.recientes.length > 0) crudo.porDia = estado.recientes
        else delete crudo.porDia
        stdout = JSON.stringify(crudo)
      } catch {
        // Una salida rota sigue rota sin historial.
      }
    }

    return {
      value: {
        exitCode: estado.exitCode,
        stdout,
        stderr: estado.stderr,
        isStdoutTruncated: false,
        isStderrTruncated: false,
      },
    }
  })
  on('ui.toast', (_$, e) => {
    avisos.push(e.text)

    return { value: undefined }
  })
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.end', (_$, e) => ({ sessionId: e.sessionId }))

  return { reloj, estado, guardado, corridas, avisos }
}

const datos = (m: { guardado: Record<string, { valor: unknown }> }) => (m.guardado.datos?.valor as DatosOpencode | null | undefined) ?? null
const aviso = (m: { guardado: Record<string, { valor: unknown }> }) => (m.guardado.aviso?.valor as string | null | undefined) ?? null

const liberar = (estado: Estado) => {
  while (estado.liberar.length > 0) estado.liberar.shift()?.()
}

const abrir = ($: Engine) => $.session.start({ cwd: 'D:\\proyecto' })

describe('panel-opencode', () => {
  test('al abrir la sesión lee en segundo plano: session.start no espera al proceso', async ($, on) => {
    const m = motor(on)
    m.estado.retener = true
    await abrir($)
    await m.reloj.settle()
    expect(m.corridas.length).toBe(1)
    expect(datos(m)).toBeNull()
    m.estado.retener = false
    liberar(m.estado)
    await m.reloj.settle()
    expect(datos(m)).toEqual(DATOS)
  })

  test('el comando lleva los valores como argumentos y un timeout', async ($, on) => {
    const m = motor(on)
    await abrir($)
    await m.reloj.settle()
    expect(m.corridas[0]?.argv).toEqual(comando(BASE, VINCULOS, 's1', HORAS_REGISTRO))
    expect(m.corridas[0]?.timeoutMs).toBe(20_000)
  })

  test('FLUJOS_REGISTROS cambia la carpeta de vínculos', async ($, on) => {
    const m = motor(on, { env: { FLUJOS_REGISTROS: 'D:\\registros' } })
    await abrir($)
    await m.reloj.settle()
    expect(m.corridas[0]?.argv[4]).toBe('D:\\registros\\opencode-sesiones.jsonl')
  })

  test('XDG_DATA_HOME define la carpeta de la base y no cambia los vínculos', async ($, on) => {
    const m = motor(on, { env: { XDG_DATA_HOME: 'D:\\datos' } })
    await abrir($)
    await m.reloj.settle()
    expect(m.corridas[0]?.argv[3]).toBe('D:\\datos\\opencode\\opencode.db')
    expect(m.corridas[0]?.argv[4]).toBe(VINCULOS)
  })

  test('con XDG_DATA_HOME el aviso de base que no se abre nombra su ruta', async ($, on) => {
    const m = motor(on, { env: { XDG_DATA_HOME: 'D:\\datos' } })
    m.estado.exitCode = 1
    m.estado.stderr = 'SqliteError: unable to open database file'
    await abrir($)
    await m.reloj.settle()
    expect(datos(m)).toBeNull()
    expect(aviso(m)).toBe('opencode: no se pudo abrir D:\\datos\\opencode\\opencode.db; abre opencode una vez para crearla')
    expect(m.avisos).toEqual([])
  })

  test('sin USERPROFILE usa HOME para la base', async ($, on) => {
    const m = motor(on, { env: { USERPROFILE: '', HOME: '/home/x' } })
    await abrir($)
    await m.reloj.settle()
    expect(m.corridas[0]?.argv[3]).toBe('/home/x/.local/share/opencode/opencode.db')
  })

  test('relee cada 60 s', async ($, on) => {
    const m = motor(on)
    await abrir($)
    await m.reloj.settle()
    expect(m.corridas.length).toBe(1)
    await m.reloj.advance(60_000)
    expect(m.corridas.length).toBe(2)
    await m.reloj.advance(60_000)
    expect(m.corridas.length).toBe(3)
    await m.reloj.advance(59_000)
    expect(m.corridas.length).toBe(3)
  })

  test('el historial por día se pide cada 10 minutos y se conserva entre lecturas sin él', async ($, on) => {
    const m = motor(on)
    await abrir($)
    await m.reloj.settle()
    expect(m.corridas.length).toBe(1)
    expect(m.corridas[0]?.argv.at(-1)).toBe('1')
    expect(datos(m)).toEqual(DATOS)
    for (let minuto = 1; minuto <= 9; minuto++) {
      await m.reloj.advance(60_000)
      expect(m.corridas.length).toBe(1 + minuto)
      expect(m.corridas[minuto]?.argv.at(-1)).toBe('0')
      expect(datos(m)).toEqual(DATOS)
    }
    await m.reloj.advance(60_000)
    expect(m.corridas.length).toBe(11)
    expect(m.corridas[10]?.argv.at(-1)).toBe('1')
    expect(datos(m)).toEqual(DATOS)
  })

  test('la lectura rápida reemplaza los días releídos y agrega los nuevos sobre el historial completo', async ($, on) => {
    const m = motor(on)
    const completo = JSON.parse(SALIDA) as Record<string, unknown>
    completo.porDia = [
      [86_400_000, 'deepseek-v4.1-flash', 'low', 9, 10, 11, 12],
      [259_200_000, 'deepseek-v4.1-flash', 'low', 3, 3, 3, 3],
    ]
    m.estado.stdout = JSON.stringify(completo)
    await abrir($)
    await m.reloj.settle()
    expect(datos(m)?.porDia).toEqual({
      '86400000': { 'DeepSeek 4.1|low': [9, 10, 11, 12] },
      '259200000': { 'DeepSeek 4.1|low': [3, 3, 3, 3] },
    })
    m.estado.recientes = [
      [86_400_000, 'deepseek-v4.1-flash', 'low', 1, 2, 3, 4],
      [172_800_000, 'deepseek-v4.1-flash', 'low', 5, 6, 7, 8],
    ]
    await m.reloj.advance(60_000)
    await m.reloj.settle()
    expect(m.corridas[1]?.argv.at(-1)).toBe('0')
    expect(datos(m)?.porDia).toEqual({
      '86400000': { 'DeepSeek 4.1|low': [1, 2, 3, 4] },
      '172800000': { 'DeepSeek 4.1|low': [5, 6, 7, 8] },
      '259200000': { 'DeepSeek 4.1|low': [3, 3, 3, 3] },
    })
  })

  test('la lectura rápida sin días recientes conserva lo ya actualizado', async ($, on) => {
    const m = motor(on)
    const completo = JSON.parse(SALIDA) as Record<string, unknown>
    completo.porDia = [
      [86_400_000, 'deepseek-v4.1-flash', 'low', 9, 10, 11, 12],
      [259_200_000, 'deepseek-v4.1-flash', 'low', 3, 3, 3, 3],
    ]
    m.estado.stdout = JSON.stringify(completo)
    await abrir($)
    await m.reloj.settle()
    m.estado.recientes = [
      [86_400_000, 'deepseek-v4.1-flash', 'low', 1, 2, 3, 4],
      [172_800_000, 'deepseek-v4.1-flash', 'low', 5, 6, 7, 8],
    ]
    await m.reloj.advance(60_000)
    await m.reloj.settle()
    m.estado.recientes = null
    await m.reloj.advance(60_000)
    await m.reloj.settle()
    expect(m.corridas[2]?.argv.at(-1)).toBe('0')
    expect(datos(m)?.porDia).toEqual({
      '86400000': { 'DeepSeek 4.1|low': [1, 2, 3, 4] },
      '172800000': { 'DeepSeek 4.1|low': [5, 6, 7, 8] },
      '259200000': { 'DeepSeek 4.1|low': [3, 3, 3, 3] },
    })
  })

  test('si falla la lectura completa sin historial previo, días recientes no publican porDia', async ($, on) => {
    const m = motor(on)
    m.estado.fallaDias = 'codigo'
    m.estado.recientes = [
      [86_400_000, 'deepseek-v4.1-flash', 'low', 1, 2, 3, 4],
      [172_800_000, 'deepseek-v4.1-flash', 'low', 5, 6, 7, 8],
    ]
    await abrir($)
    await m.reloj.settle()
    expect(m.corridas.map(c => c.argv.at(-1))).toEqual(['1', '0'])
    const leidos = datos(m)
    expect(leidos).not.toBeNull()
    expect('porDia' in (leidos ?? {})).toBe(false)
    expect(leidos).toMatchObject({ registro: DATOS.registro, sesion: DATOS.sesion, agentes: DATOS.agentes })
    m.estado.recientes = null
    await m.reloj.advance(60_000)
    await m.reloj.settle()
    expect('porDia' in (datos(m) ?? {})).toBe(false)
  })

  test('si el historial falla con exitCode, repite sin él y deja registro, sesión y agentes', async ($, on) => {
    const m = motor(on)
    m.estado.fallaDias = 'codigo'
    await abrir($)
    await m.reloj.settle()
    expect(m.corridas.map(c => c.argv.at(-1))).toEqual(['1', '0'])
    const esperado = { registro: DATOS.registro, sesion: DATOS.sesion, agentes: DATOS.agentes, horas: HORAS_REGISTRO }
    expect(datos(m)).toEqual(esperado)
    expect('porDia' in (datos(m) ?? {})).toBe(false)
    expect(aviso(m)).toBeNull()
    expect(m.avisos).toEqual([])
    await m.reloj.advance(60_000)
    await m.reloj.settle()
    expect(m.corridas.map(c => c.argv.at(-1))).toEqual(['1', '0', '0'])
    expect(datos(m)).toEqual(esperado)
  })

  test('si el historial falla rechazado, repite sin él y deja registro, sesión y agentes', async ($, on) => {
    const m = motor(on)
    m.estado.fallaDias = 'rechazo'
    await abrir($)
    await m.reloj.settle()
    expect(m.corridas.map(c => c.argv.at(-1))).toEqual(['1', '0'])
    expect(datos(m)).toEqual({ registro: DATOS.registro, sesion: DATOS.sesion, agentes: DATOS.agentes, horas: HORAS_REGISTRO })
    expect('porDia' in (datos(m) ?? {})).toBe(false)
    expect(aviso(m)).toBeNull()
    expect(m.avisos).toEqual([])
  })

  test('si fallan historial y repetición, la lectura siguiente vuelve a pedir el historial', async ($, on) => {
    const m = motor(on)
    m.estado.exitCode = 1
    await abrir($)
    await m.reloj.settle()
    expect(m.corridas.map(c => c.argv.at(-1))).toEqual(['1', '0'])
    expect(datos(m)).toBeNull()
    expect(aviso(m)).toBe('opencode: no se pudo leer su base; se reintenta cada minuto')
    expect(m.avisos).toEqual([])
    m.estado.exitCode = 0
    await m.reloj.advance(60_000)
    await m.reloj.settle()
    expect(m.corridas.map(c => c.argv.at(-1))).toEqual(['1', '0', '1'])
    expect(datos(m)).toEqual(DATOS)
    expect(aviso(m)).toBeNull()
  })

  test('tras /clear dentro de los 10 minutos relee sin historial y conserva el último porDia', async ($, on) => {
    const m = motor(on)
    await abrir($)
    await m.reloj.settle()
    expect(m.corridas[0]?.argv.at(-1)).toBe('1')
    await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
    expect(datos(m)).toBeNull()
    await m.reloj.advance(1_000)
    await m.reloj.settle()
    expect(m.corridas.length).toBe(2)
    expect(m.corridas[1]?.argv.at(-1)).toBe('0')
    expect(datos(m)).toEqual(DATOS)
  })

  test('una sola lectura a la vez: la de 60 s se salta si la anterior sigue en vuelo', async ($, on) => {
    const m = motor(on)
    m.estado.retener = true
    await abrir($)
    await m.reloj.settle()
    await m.reloj.advance(60_000)
    await m.reloj.advance(60_000)
    expect(m.corridas.length).toBe(1)
    m.estado.retener = false
    liberar(m.estado)
    await m.reloj.settle()
    await m.reloj.advance(60_000)
    expect(m.corridas.length).toBe(2)
  })

  test('tras /clear: datos en null al instante, y a 1 s lee la sesión nueva sin esperar a una lectura vieja', async ($, on) => {
    const m = motor(on)
    m.estado.retener = true
    await abrir($)
    await m.reloj.settle()
    m.estado.id = 's2'
    await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
    expect(datos(m)).toBeNull()
    expect(m.corridas.length).toBe(1)
    await m.reloj.advance(1_000)
    expect(m.corridas.length).toBe(2)
    expect(m.corridas[1]?.argv[5]).toBe('s2')
    m.estado.retener = false
    m.estado.stdout = SALIDA
    m.estado.liberar.shift()?.()
    await m.reloj.settle()
    expect(datos(m)).toBeNull()
    m.estado.stdout = JSON.stringify({ registro: [], sesion: [], agentes: [], porDia: [] })
    m.estado.liberar.shift()?.()
    await m.reloj.settle()
    expect(datos(m)).toEqual({ registro: {}, sesion: {}, agentes: [], porDia: {}, horas: HORAS_REGISTRO })
  })

  test('tras /resume vacía datos y aviso al instante y a 1 s lee la sesión nueva con su porDia', async ($, on) => {
    const m = motor(on)
    m.estado.stderr = 'vinculos-ilegibles'
    await abrir($)
    await m.reloj.settle()
    expect(datos(m)).toEqual(DATOS)
    expect(aviso(m)).toBe(FALLO_VINCULOS)
    m.estado.stderr = ''
    m.estado.id = 's2'
    await $.session.end({ reason: 'resume', sessionId: 's1', resume: { id: 's2' } })
    expect(datos(m)).toBeNull()
    expect(aviso(m)).toBeNull()
    await m.reloj.advance(1_000)
    await m.reloj.settle()
    expect(m.corridas.length).toBe(2)
    expect(m.corridas[1]?.argv[5]).toBe('s2')
    expect(m.corridas[1]?.argv.at(-1)).toBe('0')
    expect(datos(m)).toEqual(DATOS)
    expect(aviso(m)).toBeNull()
  })

  test('una lectura vieja que termina tras /resume no escribe datos', async ($, on) => {
    const m = motor(on)
    m.estado.retener = true
    await abrir($)
    await m.reloj.settle()
    m.estado.id = 's2'
    await $.session.end({ reason: 'resume', sessionId: 's1', resume: { id: 's2' } })
    expect(m.corridas.length).toBe(1)
    m.estado.retener = false
    liberar(m.estado)
    await m.reloj.settle()
    expect(datos(m)).toBeNull()
    m.estado.stdout = JSON.stringify({ registro: [], sesion: [], agentes: [], porDia: [] })
    await m.reloj.advance(1_000)
    await m.reloj.settle()
    expect(datos(m)).toEqual({ registro: {}, sesion: {}, agentes: [], porDia: {}, horas: HORAS_REGISTRO })
  })

  test('una sesión que no es /clear no toca los datos', async ($, on) => {
    const m = motor(on)
    await abrir($)
    await m.reloj.settle()
    expect(datos(m)).toEqual(DATOS)
    await $.session.end({ reason: 'other', sessionId: 's1', resume: { id: 's1' } })
    expect(datos(m)).toEqual(DATOS)
  })

  test('JSON roto o proceso con código 1 sin pista: conserva los datos y avisa de lectura', async ($, on) => {
    const m = motor(on)
    await abrir($)
    await m.reloj.settle()
    expect(datos(m)).toEqual(DATOS)
    m.estado.stdout = 'esto no es json'
    await m.reloj.advance(60_000)
    expect(datos(m)).toEqual(DATOS)
    expect(aviso(m)).toBe('opencode: no se pudo leer su base; se reintenta cada minuto; se muestra la última lectura')
    m.estado.stdout = SALIDA
    m.estado.exitCode = 1
    await m.reloj.advance(60_000)
    expect(datos(m)).toEqual(DATOS)
    expect(aviso(m)).toBe('opencode: no se pudo leer su base; se reintenta cada minuto; se muestra la última lectura')
    expect(m.avisos).toEqual([])
  })

  test('proceso rechazado tras una buena: conserva los datos y avisa de proceso', async ($, on) => {
    const m = motor(on)
    await abrir($)
    await m.reloj.settle()
    m.estado.falla = true
    await m.reloj.advance(60_000)
    expect(datos(m)).toEqual(DATOS)
    expect(aviso(m)).toBe('opencode: node no arrancó o tardó más de 20 s; prueba «node -v» en la terminal; se muestra la última lectura')
    expect(m.avisos).toEqual([])
  })

  test('una lectura fallida tras una buena conserva los datos y la siguiente buena los renueva', async ($, on) => {
    const m = motor(on)
    await abrir($)
    await m.reloj.settle()
    expect(datos(m)).toEqual(DATOS)
    m.estado.exitCode = 1
    await m.reloj.advance(60_000)
    expect(datos(m)).toEqual(DATOS)
    expect(aviso(m)).toBe(`${FALLO_LECTURA}; se muestra la última lectura`)
    m.estado.exitCode = 0
    await m.reloj.advance(60_000)
    expect(datos(m)).toEqual(DATOS)
    expect(aviso(m)).toBeNull()
  })

  test('sin carpeta personal no corre nada y deja su aviso', async ($, on) => {
    const m = motor(on, { env: { USERPROFILE: '', HOME: '' } })
    await abrir($)
    await m.reloj.settle()
    expect(m.corridas).toEqual([])
    expect(datos(m)).toBeNull()
    expect(aviso(m)).toBe('opencode: no se encontró la carpeta personal (USERPROFILE o HOME)')
    expect(m.avisos).toEqual([])
  })

  test('exitCode distinto de 0 con stderr de Node viejo deja el aviso de Node', async ($, on) => {
    const m = motor(on)
    m.estado.exitCode = 1
    m.estado.stderr = 'Error [ERR_UNKNOWN_BUILTIN_MODULE]: No such built-in module: node:sqlite'
    await abrir($)
    await m.reloj.settle()
    expect(datos(m)).toBeNull()
    expect(aviso(m)).toBe('opencode: necesita Node 22.13 o posterior (en la rama 23, 23.5)')
    expect(m.avisos).toEqual([])
  })

  test('proceso rechazado deja FALLO_PROCESO de aviso', async ($, on) => {
    const m = motor(on)
    m.estado.falla = true
    await abrir($)
    await m.reloj.settle()
    expect(datos(m)).toBeNull()
    expect(aviso(m)).toBe('opencode: node no arrancó o tardó más de 20 s; prueba «node -v» en la terminal')
    expect(m.avisos).toEqual([])
  })

  test('vínculos ilegibles conserva los datos con aviso y la lectura buena siguiente lo quita', async ($, on) => {
    const m = motor(on)
    m.estado.exitCode = 0
    m.estado.stderr = 'vinculos-ilegibles'
    await abrir($)
    await m.reloj.settle()
    expect(datos(m)).toEqual(DATOS)
    expect(aviso(m)).toBe(FALLO_VINCULOS)
    expect(m.corridas.length).toBe(1)
    expect(m.avisos).toEqual([])
    m.estado.stderr = ''
    await m.reloj.advance(60_000)
    expect(aviso(m)).toBeNull()
  })

  test('base con otro esquema deja FALLO_ESQUEMA y la lectura buena siguiente lo quita', async ($, on) => {
    const m = motor(on)
    m.estado.exitCode = 1
    m.estado.stderr = 'SqliteError: no such table: session_v2'
    await abrir($)
    await m.reloj.settle()
    expect(datos(m)).toBeNull()
    expect(aviso(m)).toBe('opencode: su base no tiene el formato esperado; actualiza opencode y panel-opencode')
    m.estado.exitCode = 0
    m.estado.stderr = ''
    await m.reloj.advance(60_000)
    expect(datos(m)).toEqual(DATOS)
    expect(aviso(m)).toBeNull()
  })

  test('una lectura buena posterior deja aviso en null', async ($, on) => {
    const m = motor(on)
    m.estado.exitCode = 1
    m.estado.stderr = 'SqliteError: unable to open database file'
    await abrir($)
    await m.reloj.settle()
    expect(datos(m)).toBeNull()
    expect(aviso(m)).toBe('opencode: no se pudo abrir ~/.local/share/opencode/opencode.db; abre opencode una vez para crearla')
    m.estado.exitCode = 0
    m.estado.stderr = ''
    await m.reloj.advance(60_000)
    expect(datos(m)).toEqual(DATOS)
    expect(aviso(m)).toBeNull()
  })

  test('/clear vacía el aviso', async ($, on) => {
    const m = motor(on)
    m.estado.falla = true
    await abrir($)
    await m.reloj.settle()
    expect(aviso(m)).toBe('opencode: node no arrancó o tardó más de 20 s; prueba «node -v» en la terminal')
    await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
    expect(datos(m)).toBeNull()
    expect(aviso(m)).toBeNull()
  })

  test('una lectura vieja que termina tras /clear no escribe aviso', async ($, on) => {
    const m = motor(on)
    m.estado.retener = true
    m.estado.exitCode = 1
    m.estado.stderr = 'SqliteError: unable to open database file'
    await abrir($)
    await m.reloj.settle()
    await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
    expect(m.corridas.length).toBe(1)
    m.estado.retener = false
    liberar(m.estado)
    await m.reloj.settle()
    expect(datos(m)).toBeNull()
    expect(aviso(m)).toBeNull()
    m.estado.exitCode = 0
    m.estado.stderr = ''
    await m.reloj.advance(1_000)
    await m.reloj.settle()
    expect(datos(m)).toEqual(DATOS)
    expect(aviso(m)).toBeNull()
  })

  test('un error inesperado en la lectura conserva los datos y avisa de lectura', async ($, on) => {
    const m = motor(on)
    await abrir($)
    await m.reloj.settle()
    expect(datos(m)).toEqual(DATOS)
    m.estado.fallaSesion = true
    await m.reloj.advance(60_000)
    await m.reloj.settle()
    expect(datos(m)).toEqual(DATOS)
    expect(aviso(m)).toBe(`${FALLO_LECTURA}; se muestra la última lectura`)
  })

  test('con fallos seguidos conserva la última lectura buena hasta 5 min y después la deja en null', async ($, on) => {
    const m = motor(on)
    await abrir($)
    await m.reloj.settle()
    expect(datos(m)).toEqual(DATOS)
    m.estado.exitCode = 1
    for (let minuto = 1; minuto <= 4; minuto++) {
      await m.reloj.advance(60_000)
      await m.reloj.settle()
      expect(datos(m)).toEqual(DATOS)
      expect(aviso(m)).toBe(`${FALLO_LECTURA}; se muestra la última lectura`)
    }
    await m.reloj.advance(60_000)
    await m.reloj.settle()
    expect(datos(m)).toBeNull()
    expect(aviso(m)).toBe(FALLO_LECTURA)
  })

  test('tras /clear, si la lectura de la sesión nueva falla, no conserva la lectura anterior', async ($, on) => {
    const m = motor(on)
    await abrir($)
    await m.reloj.settle()
    expect(datos(m)).toEqual(DATOS)
    m.estado.id = 's2'
    m.estado.exitCode = 1
    await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
    expect(datos(m)).toBeNull()
    await m.reloj.advance(1_000)
    await m.reloj.settle()
    expect(datos(m)).toBeNull()
    expect(aviso(m)).toBe(FALLO_LECTURA)
  })

  test('una lectura buena renueva los 5 min de vigencia de la última lectura', async ($, on) => {
    const m = motor(on)
    await abrir($)
    await m.reloj.settle()
    m.estado.exitCode = 1
    await m.reloj.advance(60_000)
    await m.reloj.settle()
    expect(datos(m)).toEqual(DATOS)
    expect(aviso(m)).toBe(`${FALLO_LECTURA}; se muestra la última lectura`)
    m.estado.exitCode = 0
    await m.reloj.advance(60_000)
    await m.reloj.settle()
    expect(datos(m)).toEqual(DATOS)
    expect(aviso(m)).toBeNull()
    m.estado.exitCode = 1
    for (let minuto = 3; minuto <= 6; minuto++) {
      await m.reloj.advance(60_000)
      await m.reloj.settle()
      expect(datos(m)).toEqual(DATOS)
      expect(aviso(m)).toBe(`${FALLO_LECTURA}; se muestra la última lectura`)
    }
    await m.reloj.advance(60_000)
    await m.reloj.settle()
    expect(datos(m)).toBeNull()
    expect(aviso(m)).toBe(FALLO_LECTURA)
  })

  test('el refresco de 60 s que cae en la espera de /clear no lee ni repuebla los datos', async ($, on) => {
    const m = motor(on)
    await abrir($)
    await m.reloj.settle()
    await m.reloj.advance(59_500)
    await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
    await m.reloj.advance(500)
    await m.reloj.settle()
    expect(m.corridas.length).toBe(1)
    expect(datos(m)).toBeNull()
    await m.reloj.advance(500)
    await m.reloj.settle()
    expect(m.corridas.length).toBe(2)
    expect(datos(m)).toEqual(DATOS)
  })

  test('con un agente corriendo relee cada 15 s y vuelve a 60 s cuando termina', async ($, on) => {
    const m = motor(on)
    m.estado.stdout = SALIDA_ACTIVA
    await abrir($)
    await m.reloj.settle()
    expect(m.corridas.length).toBe(1)
    await m.reloj.advance(15_000)
    await m.reloj.settle()
    expect(m.corridas.length).toBe(2)
    m.estado.stdout = SALIDA
    await m.reloj.advance(15_000)
    await m.reloj.settle()
    expect(m.corridas.length).toBe(3)
    expect(datos(m)?.agentes[0]).toMatchObject({ estado: 'listo', fin: 200 })
    await m.reloj.advance(15_000)
    await m.reloj.settle()
    expect(m.corridas.length).toBe(3)
    await m.reloj.advance(15_000)
    await m.reloj.settle()
    expect(m.corridas.length).toBe(4)
  })

  test('las relecturas de 15 s piden sin historial y conservan porDia', async ($, on) => {
    const m = motor(on)
    m.estado.stdout = SALIDA_ACTIVA
    await abrir($)
    await m.reloj.settle()
    expect(m.corridas[0]?.argv.at(-1)).toBe('1')
    await m.reloj.advance(15_000)
    await m.reloj.settle()
    await m.reloj.advance(15_000)
    await m.reloj.settle()
    expect(m.corridas.length).toBe(3)
    expect(m.corridas[1]?.argv.at(-1)).toBe('0')
    expect(m.corridas[2]?.argv.at(-1)).toBe('0')
    expect(datos(m)?.porDia).toEqual(DATOS.porDia)
    expect(datos(m)?.agentes[0]).toMatchObject({ estado: 'corriendo' })
    expect(datos(m)?.agentes[0]?.fin).toBeUndefined()
  })

  test('con un agente corriendo, si falla la relectura de 15 s vuelve al ritmo de 60 s', async ($, on) => {
    const m = motor(on)
    m.estado.stdout = SALIDA_ACTIVA
    await abrir($)
    await m.reloj.settle()
    expect(m.corridas.length).toBe(1)
    m.estado.exitCode = 1
    await m.reloj.advance(15_000)
    await m.reloj.settle()
    expect(m.corridas.length).toBe(2)
    expect(datos(m)).toEqual(DATOS_ACTIVA)
    expect(aviso(m)).toBe(`${FALLO_LECTURA}; se muestra la última lectura`)
    await m.reloj.advance(15_000)
    await m.reloj.settle()
    await m.reloj.advance(15_000)
    await m.reloj.settle()
    expect(m.corridas.length).toBe(2)
  })

  test('con un agente corriendo, una sola lectura a la vez: la de 15 s se salta si la anterior sigue en vuelo', async ($, on) => {
    const m = motor(on)
    m.estado.stdout = SALIDA_ACTIVA
    await abrir($)
    await m.reloj.settle()
    expect(m.corridas.length).toBe(1)
    m.estado.retener = true
    await m.reloj.advance(15_000)
    await m.reloj.settle()
    expect(m.corridas.length).toBe(2)
    await m.reloj.advance(30_000)
    await m.reloj.settle()
    expect(m.corridas.length).toBe(2)
    m.estado.retener = false
    liberar(m.estado)
    await m.reloj.settle()
  })
})
