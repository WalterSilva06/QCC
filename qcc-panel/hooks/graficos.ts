// Lógica pura de los gráficos de consumo: cabecera del periodo y composición. Sin `$`, para poder probarla solo.

import type { Consumo, Periodo } from '../types'
import { etiquetaDia } from './consumo'
import { barraApilada, tokens } from './formato'

export const TITULOS: Record<Periodo, string> = {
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
export function fechaCorta(ms: number, periodo: Periodo): string {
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

/** Variantes de la fecha de inicio, de más larga a más corta: con «total incluye caché», «con caché» y sola. */
function textoDesde(c: Consumo, periodo: Periodo): string[] {
  const anotado = periodo === 'todo' || (c.registroDesde !== null && c.registroDesde > c.desde)
  const fecha = anotado
    ? `anotado desde ${c.registroDesde === null ? '—' : fechaCorta(c.registroDesde, periodo)}`
    : `desde ${fechaCorta(c.desde, periodo)}`

  return [`${fecha} · total incluye caché`, `${fecha} · con caché`, fecha]
}

const DIA_MS = 86_400_000

function fechaDiaMes(ms: number, conAnio: boolean): string {
  const f = new Date(ms)
  const base = `${f.getDate()} ${MESES_CORTOS[f.getMonth()] ?? ''}`

  return conAnio ? `${base} ${String(f.getFullYear()).slice(-2)}` : base
}

/** Variantes de las fechas de origen de Claude y opencode, de más larga a más corta; `[]` si no aplica. */
function textoOrigenes(c: Consumo, periodo: Periodo): string[] {
  const origen = c.origenDesde
  if (periodo !== 'anio' && periodo !== 'todo') return []
  if (origen === undefined || Math.abs(origen.claude - origen.opencode) <= DIA_MS) return []
  const conAnio = new Date(origen.claude).getFullYear() !== new Date(origen.opencode).getFullYear()
  const fechas = `Claude ${fechaDiaMes(origen.claude, conAnio)} · opencode ${fechaDiaMes(origen.opencode, conAnio)}`

  return [`anotado: ${fechas}`, fechas]
}

/**
 * Las dos líneas de la cabecera del periodo: título, total con salida y comparación abreviada con el
 * periodo anterior (`vs ayer` o `vs ant.`) pegada a la derecha si cabe; si no cabe entera se acorta a
 * la flecha y el % (`▲ 18 %`), y si tampoco cabe (o es un `=` sin forma corta) se omite; debajo,
 * desde cuándo se suma o, en Año e Histórico con las dos fechas de inicio separadas más de un día,
 * `anotado: Claude … · opencode …` con día y mes corto (y año de dos dígitos si difieren). Cada línea
 * mide a lo más `interior`: la segunda usa la variante más larga que quepa, y si ninguna cabe se
 * recorta la más corta con «…».
 */
export function cabeceraConsumo(c: Consumo, periodo: Periodo, interior: number): string[] {
  const limite = Math.max(0, interior)
  const izquierda = recortar(`${TITULOS[periodo]} ${tokens(c.total)} · sal ${tokens(c.salida)}`, limite)
  const completa = comparacion(c, periodo)
  const corta = completa.startsWith('=') ? '' : (completa.split(' vs ')[0] ?? '')
  const derecha = [completa, corta].find(x => x !== '' && izquierda.length + 1 + x.length <= limite) ?? ''
  let primera = izquierda
  if (derecha !== '') {
    primera = `${izquierda}${' '.repeat(limite - izquierda.length - derecha.length)}${derecha}`
  }
  const origenes = textoOrigenes(c, periodo)
  const variantes = origenes.length > 0 ? origenes : textoDesde(c, periodo)
  const segunda = variantes.find(v => v.length <= limite) ?? recortar(variantes[variantes.length - 1] ?? '', limite)

  return [primera, segunda]
}

/**
 * Las líneas de resumen del periodo, cada una recortada a `interior` y solo si aplica: pico (o récord)
 * de un tramo con su ritmo o promedio; en Mes, días activos y proyección de cierre; sesiones y
 * respuestas; y el consumo de otra cuenta aparte. Sin consumo (`total` 0), solo la línea de otra cuenta.
 */
export function resumenPeriodo(c: Consumo, periodo: Periodo, ahora: number, interior: number): string[] {
  const limite = Math.max(0, interior)
  const otra = (c.otraCuenta ?? 0) > 0
  const lineaOtra = `otra cuenta: ${tokens(c.otraCuenta ?? 0)} (aparte)`
  if (c.total <= 0) return otra ? [recortar(lineaOtra, limite)] : []

  const inicio = Math.max(c.desde, c.registroDesde ?? c.desde)
  const dias = Math.max(1, (ahora - inicio) / DIA_MS)
  const lineas: string[] = []

  const conUso = c.tramos.filter(t => t.total > 0)
  if (conUso.length > 0) {
    const pico = conUso.reduce((mayor, t) => (t.total > mayor.total ? t : mayor))
    const f = new Date(pico.inicio)
    if (periodo === 'hoy') {
      const ritmo = c.total / Math.max(1, (ahora - inicio) / 3_600_000)
      lineas.push(`pico ${f.getHours()}h ${tokens(pico.total)} · ${tokens(ritmo)}/h`)
    } else if (periodo === 'semana' || periodo === 'mes') {
      lineas.push(`pico ${etiquetaDia(pico.inicio)} ${tokens(pico.total)} · ${tokens(c.total / dias)}/día`)
    } else {
      const primero = c.tramos.findIndex(t => t.total > 0)
      const ultimo = c.tramos.map(t => t.total > 0).lastIndexOf(true)
      const promedio = c.total / Math.max(1, ultimo - primero + 1)
      if (c.unidad === 'anio') {
        lineas.push(`récord ${f.getFullYear()} ${tokens(pico.total)} · ${tokens(promedio)}/año`)
      } else {
        lineas.push(`récord ${MESES_CORTOS[f.getMonth()] ?? ''} ${f.getFullYear()} ${tokens(pico.total)} · ${tokens(promedio)}/mes`)
      }
    }
  }

  if (periodo === 'mes') {
    const activos = c.tramos.filter(t => t.total > 0).length
    const f = new Date(ahora)
    const finMes = new Date(f.getFullYear(), f.getMonth() + 1, 1).getTime()
    const proyeccion = c.total + (c.total / dias) * Math.max(0, (finMes - ahora) / DIA_MS)
    lineas.push(`${activos} ${activos === 1 ? 'día activo' : 'días activos'} · proyección ${tokens(proyeccion)}`)
  }

  const partes: string[] = []
  const sesiones = c.sesiones ?? 0
  const respuestas = c.respuestas ?? 0
  if (sesiones > 0) partes.push(`${sesiones} ${sesiones === 1 ? 'sesión' : 'sesiones'}`)
  if (respuestas > 0) partes.push(`${respuestas} ${respuestas === 1 ? 'respuesta' : 'respuestas'}`)
  if (partes.length > 0) lineas.push(partes.join(' · '))

  if (otra) lineas.push(lineaOtra)

  return lineas.map(l => recortar(l, limite))
}

/** Una fila de la composición: etiqueta, barra apilada por partes y leyenda. */
export type FilaComposicion = { etiqueta: string; barra: string[]; leyenda: string }

/** Porcentaje redondeado de una parte sobre un total: `0%` si no hay parte, `<1%` si redondea a 0. */
function porcentaje(parte: number, total: number): string {
  if (parte <= 0) return '0%'
  const redondeado = Math.round((parte / total) * 100)

  return redondeado === 0 ? '<1%' : `${redondeado}%`
}

/** Leyenda de la fila por origen sin opencode: directo y subagentes sobre su suma. */
function leyendaOrigen(origen: { directo: number; subagentes: number }): string {
  const { directo, subagentes } = origen
  const suma = directo + subagentes
  if (suma <= 0) return '—'

  return `directo ${porcentaje(directo, suma).replace('%', ' %')} · sub ${porcentaje(subagentes, suma).replace('%', ' %')}`
}

/**
 * Las partes de la leyenda de colores de la fila por origen cuando hay opencode: `directo N%`,
 * `sub N%` y `opencode N%`, con el porcentaje redondeado sobre la suma y `<1%` si redondea a 0 sin
 * ser 0. Sin opencode devuelve `[]`.
 */
export function partesDeOrigen(origen: { directo: number; subagentes: number; opencode: number }): string[] {
  const { directo, subagentes, opencode } = origen
  if (opencode <= 0) return []
  const total = directo + subagentes + opencode
  if (total <= 0) return []

  return [
    `directo ${porcentaje(directo, total)}`,
    `sub ${porcentaje(subagentes, total)}`,
    `opencode ${porcentaje(opencode, total)}`,
  ]
}

function leyendaTokens(cuentas: readonly [number, number, number, number]): string {
  const [entrada, salida, leida, escrita] = cuentas
  const total = entrada + salida + leida + escrita
  if (total <= 0) return '—'
  const cache = leida + escrita

  return `caché ${porcentaje(cache, total).replace('%', ' %')} · sal ${porcentaje(salida, total).replace('%', ' %')}`
}

function recortarLeyenda(leyenda: string, etiqueta: string, interior: number): string {
  const disponible = interior - etiqueta.length - 2 - 4 - 1
  if (leyenda.length <= disponible) return leyenda
  const corta = leyenda.replaceAll(' %', '%')
  if (corta.length <= disponible) return corta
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
 * si la leyenda no cabe, se prueba antes sin el espacio ante `%` y, si tampoco cabe, se recorta con
 * «…». Con opencode, la fila por origen no lleva leyenda y su barra ocupa todo el ancho salvo la
 * etiqueta.
 */
export function composicion(
  origen: { directo: number; subagentes: number; opencode: number },
  cuentas: readonly [number, number, number, number],
  interior: number,
): FilaComposicion[] {
  const conOpencode = origen.opencode > 0
  const partesOrigen = conOpencode
    ? [origen.directo, origen.subagentes, origen.opencode]
    : [origen.directo, origen.subagentes]
  const filaOrigen: FilaComposicion = conOpencode
    ? {
        etiqueta: 'origen',
        barra: barraApilada(partesOrigen, Math.max(4, Math.max(0, interior) - 8)),
        leyenda: '',
      }
    : fila('origen', partesOrigen, leyendaOrigen(origen), interior)

  return [
    filaOrigen,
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
