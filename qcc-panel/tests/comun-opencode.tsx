/**
 * Ayudas de los tests de opencode en el panel.
 */
import type { On } from 'claude-code'
import { expect, mock } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { clave, inicioDeHora, inicioSemana } from '../hooks/consumo'
import type { AgenteOpencode, DatosOpencode, RegistroOpencode } from '../types'
import {
  AHORA,
  MARCO,
  MEDIDA,
  PANE,
  esBarraDeFila,
  esperar,
  motorMide,
  motorStore,
  motorUsa,
} from './comun'

export const DIA_MS = 86_400_000
export const PULSO_MS = 120
export const HORA_ACTUAL = inicioDeHora(AHORA)
/** Una hora antes de que empiece la ventana semanal de `MEDIDA` (su reinicio menos 7 días). */
export const FUERA = inicioSemana(MEDIDA.rateLimits, AHORA) - 3_600_000
export const COLOR_SUB = 'purple_FOR_SUBAGENTS_ONLY'

/** 300k de Opus 5.5 high en esta sesión (el consumo también los suma). */
export const USO_CLAUDE = { 'uso:s1': { [HORA_ACTUAL]: { [clave('claude-opus-5-5', 'high')]: [200_000, 100_000, 0, 0] } } }

export const REGISTRO: RegistroOpencode = {
  [HORA_ACTUAL]: { 'DeepSeek 4.1|medium': [300_000, 100_000, 0, 0] },
  [HORA_ACTUAL - DIA_MS]: { 'GLM 5.3|': [200_000, 0, 0, 0] },
}

export const deOpencode = (extra: Partial<AgenteOpencode> = {}): AgenteOpencode => ({
  id: 'ses_1',
  titulo: 'Arreglo',
  modelo: 'DeepSeek 4.1',
  esfuerzo: 'medium',
  desde: AHORA,
  estado: 'corriendo',
  salida: 0,
  total: 0,
  ...extra,
})

export const datos = (extra: Partial<DatosOpencode> = {}): DatosOpencode => ({ registro: {}, sesion: {}, agentes: [], ...extra })

/**
 * El motor bajo el panel, con el estado de la extensión en `extension.valor`: `undefined` es que nadie lo escribió.
 * `escritos` guarda cada escritura de estado que hace el panel.
 */
export function preparar(on: On, valor?: unknown, inicial: Record<string, unknown> = {}) {
  const reloj = mock.clock(on, { now: AHORA })
  const extension = { valor }
  const escritos: { plugin: string; key: string; value: unknown }[] = []
  motorMide(on)
  motorUsa(on)
  const guardados = motorStore(on, inicial)
  on('session.id', () => ({ value: 's1' }))
  on('state.get', (_$, e, next) =>
    e.plugin === 'panel-opencode' && e.key === 'datos' && extension.valor !== undefined
      ? { value: { value: extension.valor as DatosOpencode | null, version: 1 } }
      : next(e),
  )
  on('state.set', (_$, e, next) => {
    escritos.push({ plugin: e.plugin, key: e.key, value: e.value })

    return next(e)
  })
  on('agent.spawn', (_$, e) => ({ model: 'claude-haiku-5-5', agentId: `ag-${e.tool_use_id}` }))

  return { reloj, extension, escritos, guardados }
}

/** Lo que `session.start` pide al motor. */
export async function abrirSesion($: Engine, on: On) {
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('settings.read', () => ({ value: {} }))
  on('command.register', () => ({ value: undefined }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  await $.session.start({ cwd: 'D:\\GitHub-Personal\\mods-claude' })
  await esperar()
}

export const lanzar = ($: Engine, description: string) =>
  $.agent.spawn({ tool_use_id: description, prompt: 'prueba', description, subagentType: 'impl-o:qcc-trabajador' })

type Vista = 'inicio' | 'consumo' | 'flujos' | 'agentes'
type Nodo = { type: string; key: unknown; text: string; props: Record<string, unknown> }

/** Todos los nodos de una pestaña recién montada, con su texto y sus props (colores incluidos). */
export async function dibujar($: Engine, vista: Vista, columnas = 40): Promise<Nodo[]> {
  const ui = await $.ui.mount({
    ...PANE,
    props: { ...PANE.props, bodyColumns: columnas + MARCO, scroll: { offset: 0, bodyRows: 40 } },
    surface: 'terminal',
  })
  await ui.press({ key: `pestana-${vista}` })
  const nodos = (await ui.findAll({})).map(n => ({ type: n.type, key: n.key, text: n.text ?? '', props: n.props }))
  await ui.unmount()

  return nodos
}

export const dibujarTodo = async ($: Engine) => ({
  inicio: await dibujar($, 'inicio'),
  consumo: await dibujar($, 'consumo'),
  agentes: await dibujar($, 'agentes'),
})

/** Los nodos desde la caja `key` hasta el final del panel. */
export function desdeCaja(nodos: Nodo[], key: string): Nodo[] {
  const i = nodos.findIndex(n => n.type === 'Box' && n.key === key)
  expect(i).toBeGreaterThan(-1)

  return nodos.slice(i)
}

/** Los pedazos con color del resumen salen como Text anidados sin key; se descartan por su texto y color. */
const esAnidadoResumen = (n: Nodo) =>
  (n.props.color === 'error' || n.props.color === 'warning') && /^\d+ (con fallo|esperando)$/.test(n.text)

export const textosDesde = (nodos: Nodo[], key: string) =>
  desdeCaja(nodos, key).filter(n => n.type === 'Text' && !esAnidadoResumen(n)).map(n => n.text)

/** El texto de las cajas cuya clave empieza con `prefijo`, con los espacios de alineación reducidos a uno. */
export const cajasCon = (nodos: Nodo[], prefijo: string) =>
  nodos.filter(n => n.type === 'Box' && String(n.key).startsWith(prefijo)).map(n => n.text.replace(/ +/g, ' '))

export const subtotales = (nodos: Nodo[]) => nodos.filter(n => n.type === 'Text' && /^Claude .* · opencode /.test(n.text)).map(n => n.text)

/** La leyenda de la fila `origen` de la composición de Consumo: los colores de sus partes como «directo 24% · sub 16% · opencode 60%», o «directo … · sub …» sin opencode. */
export const leyendaOrigen = (nodos: Nodo[]) => {
  const cajas = nodos.filter(n => n.type === 'Box' && /^colores-origen-\d+$/.test(String(n.key)))
  if (cajas.length > 0) {
    const partes = cajas
      .flatMap(c => c.text.split('■'))
      .map(t => t.trim())
      .filter(t => t !== '')

    return partes.join(' · ')
  }

  return nodos.find(n => n.type === 'Text' && n.props.dimColor === true && /^directo \d/.test(n.text))?.text
}

/** La fila de «Esta sesión» de un modelo y esfuerzo: el color de su glifo de actividad, su « xN» y el color de su barra. */
export function filaDe(nodos: Nodo[], nombre: string) {
  const i = nodos.findIndex(n => String(n.key).startsWith(`n-${nombre}-`))
  expect(i).toBeGreaterThan(-1)
  const dentro = nodos.slice(i)

  return {
    cuadrado: dentro.find(n => n.type === 'Text' && /^ [●◐○]$/.test(n.text ?? ''))?.props.color,
    x: dentro.find(n => n.type === 'Text' && /^ x\d+$/.test(n.text))?.text,
    barra: dentro.find(esBarraDeFila)?.props.color,
  }
}

export const cabecera = (nodos: Nodo[]) => nodos.find(n => n.key === 'cabecera-panel')?.text
