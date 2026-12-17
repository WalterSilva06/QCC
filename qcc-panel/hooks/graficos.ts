// Lógica pura de los gráficos de consumo: cabecera del periodo y composición. Sin `$`, para poder probarla solo.

import type { Consumo, Periodo } from '../types'
import { etiquetaDia } from './consumo'
import { barraApilada, tokens } from './formato'

const TITULOS: Record<Periodo, string> = {
  hoy: 'HOY',
  semana: 'SEMANA',
  mes: 'MES',
  anio: 'AÑO',
  todo: 'HISTÓRICO',
}

const VS: Record<Periodo, string> = {
  hoy: 'ayer',
  semana: 'ant.',
  mes: 'ant.',
  anio: 'ant.',
  todo: '',
}

const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

function recortar(texto: string, limite: number): string {
  const ancho = Math.max(0, limite)
  if (texto.length <= ancho) return texto
  if (ancho === 0) return ''
  if (ancho === 1) return '…'

  return `${texto.slice(0, ancho - 1).trimEnd()}…`
}

function dos(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

/** Fecha de un inicio o del dato más viejo, según el periodo. */
function fechaCorta(ms: number, periodo: Periodo): string {
  const f = new Date(ms)
  if (periodo === 'hoy') return `${dos(f.getHours())}:${dos(f.getMinutes())}`
  if (periodo === 'semana') return `${etiquetaDia(ms)}, ${dos(f.getHours())}:${dos(f.getMinutes())}`

  return `${f.getDate()} ${MESES_CORTOS[f.getMonth()] ?? ''} ${f.getFullYear()}`
}

function comparacion(c: Consumo, periodo: Periodo): string {
  const anterior = c.anterior
  if (periodo === 'todo' || typeof anterior !== 'number' || anterior <= 0) return ''
  const pct = Math.round((Math.abs(c.total - anterior) / anterior) * 100)
  if (pct === 0) return `= vs ${VS[periodo]}`
  const flecha = c.total > anterior ? '▲' : '▼'

  return `${flecha} ${pct} % vs ${VS[periodo]}`
}

function textoDesde(c: Consumo, periodo: Periodo): string {
  const anotado = periodo === 'todo' || (c.registroDesde !== null && c.registroDesde > c.desde)
  if (!anotado) return `desde ${fechaCorta(c.desde, periodo)} · total incluye caché`
  const fecha = c.registroDesde === null ? '—' : fechaCorta(c.registroDesde, periodo)

  return `anotado desde ${fecha} · total incluye caché`
}

/**
 * Las dos líneas de la cabecera del periodo: título, total con salida y comparación abreviada con el
 * periodo anterior (`vs ayer` o `vs ant.`) pegada a la derecha si cabe; debajo, desde cuándo se suma.
 * Cada línea mide a lo más `interior`.
 */
export function cabeceraConsumo(c: Consumo, periodo: Periodo, interior: number): string[] {
  const limite = Math.max(0, interior)
  const izquierda = recortar(`${TITULOS[periodo]} ${tokens(c.total)} · sal ${tokens(c.salida)}`, limite)
  const derecha = comparacion(c, periodo)
  let primera = izquierda
  if (derecha !== '' && izquierda.length + 1 + derecha.length <= limite) {
    primera = `${izquierda}${' '.repeat(limite - izquierda.length - derecha.length)}${derecha}`
  }
  const segunda = recortar(textoDesde(c, periodo), limite)

  return [primera, segunda]
}

/** Una fila de la composición: etiqueta, barra apilada por partes y leyenda. */
export type FilaComposicion = { etiqueta: string; barra: string[]; leyenda: string }

function leyendaOrigen(origen: { directo: number; subagentes: number; opencode: number }): string {
  const { directo, subagentes, opencode } = origen
  if (opencode > 0) {
    const suma = directo + subagentes + opencode
    if (suma <= 0) return '—'
    const claude = directo + subagentes

    return `Claude ${Math.round((claude / suma) * 100)} % · opencode ${Math.round((opencode / suma) * 100)} %`
  }
  const suma = directo + subagentes
  if (suma <= 0) return '—'

  return `directo ${Math.round((directo / suma) * 100)} % · sub ${Math.round((subagentes / suma) * 100)} %`
}

function leyendaTokens(cuentas: readonly [number, number, number, number]): string {
  const [entrada, salida, leida, escrita] = cuentas
  const total = entrada + salida + leida + escrita
  if (total <= 0) return '—'
  const cache = leida + escrita

  return `caché ${Math.round((cache / total) * 100)} % · sal ${Math.round((salida / total) * 100)} %`
}

function recortarLeyenda(leyenda: string, etiqueta: string, interior: number): string {
  const disponible = interior - etiqueta.length - 2 - 4 - 1
  if (leyenda.length <= disponible) return leyenda
  if (disponible <= 0) return ''
  if (disponible === 1) return '…'

  return `${leyenda.slice(0, disponible - 1).trimEnd()}…`
}

function fila(etiqueta: string, partes: readonly number[], leyenda: string, interior: number): FilaComposicion {
  const limite = Math.max(0, interior)
  const recortada = recortarLeyenda(leyenda, etiqueta, limite)
  const ancho = Math.max(4, limite - 6 - 2 - recortada.length - 1)
  const barra = barraApilada(partes, ancho)

  return { etiqueta, barra, leyenda: recortada }
}

/**
 * Las dos filas de composición: por origen (directo, subagentes y opencode si lo hay) y por tokens
 * (entrada, salida, caché leída y escrita). La barra se ajusta para que la fila quepa en `interior`;
 * la leyenda se recorta con «…» si hace falta.
 */
export function composicion(
  origen: { directo: number; subagentes: number; opencode: number },
  cuentas: readonly [number, number, number, number],
  interior: number,
): FilaComposicion[] {
  const partesOrigen = origen.opencode > 0
    ? [origen.directo, origen.subagentes, origen.opencode]
    : [origen.directo, origen.subagentes]

  return [
    fila('origen', partesOrigen, leyendaOrigen(origen), interior),
    fila('tokens', cuentas, leyendaTokens(cuentas), interior),
  ]
}

/** El consumo separado en directo, subagentes y opencode, a partir de lo solo-Claude y lo mezclado. */
export function origenes(claude: Consumo, mezclado: Consumo): { directo: number; subagentes: number; opencode: number } {
  const subagentes = claude.filas.reduce((s, f) => s + (f.origen === 'subagente' ? f.total : f.sub ?? 0), 0)
  const directo = claude.total - subagentes
  const opencode = Math.max(0, mezclado.total - claude.total)

  return { directo, subagentes, opencode }
}
