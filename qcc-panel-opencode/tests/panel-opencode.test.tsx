import type { On } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { comando, HORAS_REGISTRO } from '../hooks/opencode'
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

type Estado = {
  id: string
  exitCode: number
  stdout: string
  retener: boolean
  falla: boolean
  liberar: (() => void)[]
}

/** Motor simulado: proceso retenible y con fallo, reloj, estado y vínculos con la sesión abierta. */
function motor(on: On, opciones: { env?: Record<string, string> } = {}) {
  const reloj = mock.clock(on, { now: AHORA })
  mock.env(on, { USERPROFILE: HOME, ...(opciones.env ?? {}) })
  const estado: Estado = { id: 's1', exitCode: 0, stdout: SALIDA, retener: false, falla: false, liberar: [] }
  const guardado: { valor: DatosOpencode | null | undefined; version: number } = { valor: undefined, version: 0 }
  const corridas: { argv: string[]; timeoutMs: number | undefined }[] = []
  const avisos: string[] = []
  on('state.get', () => ({ value: { value: guardado.valor, version: guardado.version } }))
  on('state.set', (_$, e) => {
    guardado.valor = e.value as DatosOpencode | null
    guardado.version++

    return { value: { isSet: true, version: guardado.version } }
  })
  on('session.id', () => ({ value: estado.id }))
  on('process.run', async (_$, e) => {
    corridas.push({ argv: [...e.argv], timeoutMs: e.init?.timeoutMs })
    if (estado.retener) await new Promise<void>(r => estado.liberar.push(r))
    if (estado.falla) return { deny: 'proceso rechazado' }

    return {
      value: {
        exitCode: estado.exitCode,
        stdout: estado.stdout,
        stderr: '',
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

const datos = (m: { guardado: { valor: DatosOpencode | null | undefined } }) => m.guardado.valor ?? null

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

  test('una sesión que no es /clear no toca los datos', async ($, on) => {
    const m = motor(on)
    await abrir($)
    await m.reloj.settle()
    expect(datos(m)).toEqual(DATOS)
    await $.session.end({ reason: 'other', sessionId: 's1', resume: { id: 's1' } })
    expect(datos(m)).toEqual(DATOS)
  })

  test('JSON roto, proceso que falla o rechazado: datos en null y sin avisos', async ($, on) => {
    const m = motor(on)
    await abrir($)
    await m.reloj.settle()
    expect(datos(m)).toEqual(DATOS)
    m.estado.stdout = 'esto no es json'
    await m.reloj.advance(60_000)
    expect(datos(m)).toBeNull()
    m.estado.stdout = SALIDA
    m.estado.exitCode = 1
    await m.reloj.advance(60_000)
    expect(datos(m)).toBeNull()
    m.estado.exitCode = 0
    m.estado.falla = true
    await m.reloj.advance(60_000)
    expect(datos(m)).toBeNull()
    expect(m.avisos).toEqual([])
  })

  test('una lectura fallida tras una buena deja null y la siguiente buena lo recupera', async ($, on) => {
    const m = motor(on)
    await abrir($)
    await m.reloj.settle()
    expect(datos(m)).toEqual(DATOS)
    m.estado.exitCode = 1
    await m.reloj.advance(60_000)
    expect(datos(m)).toBeNull()
    m.estado.exitCode = 0
    await m.reloj.advance(60_000)
    expect(datos(m)).toEqual(DATOS)
  })

  test('sin carpeta personal no corre nada ni avisa', async ($, on) => {
    const m = motor(on, { env: { USERPROFILE: '', HOME: '' } })
    await abrir($)
    await m.reloj.settle()
    expect(m.corridas).toEqual([])
    expect(datos(m)).toBeNull()
    expect(m.avisos).toEqual([])
  })
})
