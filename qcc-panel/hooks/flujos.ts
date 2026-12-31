// Lo puro del resumen de corridas de los flujos: arma el comando que lee los registros
// (impl.jsonl, auditar.jsonl y commit.jsonl), valida su salida y arma las líneas del panel.
// Sin `$`, para poder probarlo solo.

import type { CorridaFlujo, Periodo } from '../types'

import { barra, duracion, tokens } from './formato'
import { fechaCorta, TITULOS } from './graficos'

function unir(base: string, ...partes: string[]): string {
  return [base.replace(/[\\/]+$/, ''), ...partes].join(base.includes('\\') ? '\\' : '/')
}

/** Carpeta de los registros de los flujos: `FLUJOS_REGISTROS` o `~/.claude/flujos/registros`; `null` sin ninguna. */
export function rutaRegistros(home: string, flujos?: string): string | null {
  const carpeta = flujos?.trim() ?? ''
  if (carpeta !== '') return unir(carpeta)

  const limpio = home.trim()
  if (limpio === '') return null

  return unir(limpio, '.claude', 'flujos', 'registros')
}

/**
 * Código que corre `node -e`: recibe por argumentos (`process.argv.slice(1)`) la carpeta de los
 * registros, lee `impl.jsonl`, `auditar.jsonl` y `commit.jsonl` (archivo ausente o línea rota se
 * saltan) e imprime un JSON con un arreglo de corridas. Un archivo que existe y no se puede leer
 * termina el proceso con error. Los valores nunca van pegados al código.
 */
export const CODIGO = String.raw`const fs = require('node:fs')
const path = require('node:path')
const [carpeta] = process.argv.slice(1)
const numero = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const filas = nombre => {
  let texto
  try {
    texto = fs.readFileSync(path.join(carpeta, nombre), 'utf8')
  } catch (e) {
    if (e.code === 'ENOENT') return []
    throw new Error('registro-ilegible ' + nombre + ' ' + e.code)
  }
  const lista = []
  for (const linea of texto.split(/\r?\n/)) {
    if (linea.trim() === '') continue
    try {
      const fila = JSON.parse(linea)
      if (fila && typeof fila === 'object' && !Array.isArray(fila)) lista.push(fila)
    } catch {
      // Una línea rota se salta.
    }
  }
  return lista
}
const tokensDe = roles => {
  if (!roles || typeof roles !== 'object') return 0
  let total = 0
  for (const r of Object.values(roles)) {
    if (!r || typeof r !== 'object' || !r.tokens || typeof r.tokens !== 'object') continue
    total += numero(r.tokens.entrada) + numero(r.tokens.leidos) + numero(r.tokens.escritos) + numero(r.tokens.salida)
  }
  return total
}
const veredicto = fila => {
  const v = fila.veredictos
  if (!Array.isArray(v) || v.length === 0) return null
  return String(v[v.length - 1]).trim().endsWith('APROBADO')
}
const fecha = fila => (typeof fila.t === 'string' ? Date.parse(fila.t) : NaN)
const corridas = []
for (const fila of filas('impl.jsonl')) {
  const t = fecha(fila)
  if (Number.isNaN(t)) continue
  const modo = fila.modo
  const flujo = modo === 'normal' ? 'impl-n' : modo === 'opencode' ? 'impl-o' : modo === 'solo-opencode' ? 'impl-d' : 'impl'
  corridas.push({
    flujo,
    t,
    tokens: tokensDe(fila.roles),
    minutos: numero(fila.minutos),
    aprobado: veredicto(fila),
    commits: 0,
    error: String(fila.resultado ?? '').startsWith('DETENIDO'),
  })
}
for (const fila of filas('auditar.jsonl')) {
  const t = fecha(fila)
  if (Number.isNaN(t)) continue
  corridas.push({
    flujo: fila.modo === 'normal' ? 'auditar-n' : fila.modo === 'opencode' ? 'auditar-o' : 'auditar',
    t,
    tokens: tokensDe(fila.roles),
    minutos: numero(fila.minutos),
    aprobado: null,
    commits: 0,
    error: String(fila.resultado ?? '').startsWith('DETENIDO'),
  })
}
for (const fila of filas('commit.jsonl')) {
  const t = fecha(fila)
  if (Number.isNaN(t)) continue
  corridas.push({
    flujo: 'commit',
    t,
    tokens: tokensDe(fila.roles),
    minutos: numero(fila.minutos),
    aprobado: null,
    commits: numero(fila.commits),
    error: fila.codigo !== 0,
  })
}
process.stdout.write(JSON.stringify(corridas))
`

/** Argumentos de `node -e` que leen los registros de los flujos con el código de `CODIGO`. */
export function comando(carpeta: string): string[] {
  return ['node', '-e', CODIGO, carpeta]
}

/** Motivo legible cuando falla la lectura de los registros de los flujos: nombra el archivo ilegible y su código de error, o deja el texto genérico. */
export function motivoRegistros(stderr: string, carpeta: string): string {
  const m = /Error: registro-ilegible ((?:impl|auditar|commit)\.jsonl) ([A-Z]+)/.exec(stderr)
  if (m === null) return `revisa los .jsonl de ${carpeta}`
  const [, archivo, codigo] = m
  if (codigo === 'EACCES' || codigo === 'EPERM') return `no se pudo leer ${archivo} (${codigo}); revisa sus permisos en ${carpeta}`

  return `no se pudo leer ${archivo} (${codigo}); revísalo en ${carpeta}`
}

function esNumero(valor: unknown): valor is number {
  return typeof valor === 'number' && Number.isFinite(valor)
}

function leerCorrida(valor: unknown): CorridaFlujo | null {
  if (typeof valor !== 'object' || valor === null) return null

  const c = valor as Record<string, unknown>
  if (typeof c.flujo !== 'string') return null
  if (!esNumero(c.t) || !esNumero(c.tokens) || !esNumero(c.minutos) || !esNumero(c.commits)) return null
  if (c.aprobado !== null && typeof c.aprobado !== 'boolean') return null
  if (typeof c.error !== 'boolean') return null

  return { flujo: c.flujo, t: c.t, tokens: c.tokens, minutos: c.minutos, aprobado: c.aprobado, commits: c.commits, error: c.error }
}

/** Valida la salida JSON del proceso que lee los registros y la convierte; JSON inválido o que no sea arreglo da `null` y los elementos con forma mala se saltan. */
export function leerCorridas(salida: string): CorridaFlujo[] | null {
  let crudo: unknown
  try {
    crudo = JSON.parse(salida)
  } catch {
    return null
  }
  if (!Array.isArray(crudo)) return null

  const lista: CorridaFlujo[] = []
  for (const valor of crudo) {
    const corrida = leerCorrida(valor)
    if (corrida !== null) lista.push(corrida)
  }

  return lista
}

/** Lo sumado de un flujo en un periodo. */
export type ResumenFlujo = {
  flujo: string
  corridas: number
  tokens: number
  minutos: number
  aprobadas: number
  revisadas: number
  commits: number
  errores: number
  /** Hora en ms de la corrida más reciente del periodo. */
  ultima: number
}

/** Suma las corridas desde `desde` por flujo, ordenado por tokens desc y luego corridas desc. */
export function resumenFlujos(corridas: readonly CorridaFlujo[], desde: number): ResumenFlujo[] {
  const porFlujo = new Map<string, ResumenFlujo>()
  for (const c of corridas) {
    if (c.t < desde) continue
    const r = porFlujo.get(c.flujo) ?? { flujo: c.flujo, corridas: 0, tokens: 0, minutos: 0, aprobadas: 0, revisadas: 0, commits: 0, errores: 0, ultima: c.t }
    r.ultima = Math.max(r.ultima, c.t)
    r.corridas += 1
    r.tokens += c.tokens
    r.minutos += c.minutos
    if (c.aprobado !== null) r.revisadas += 1
    if (c.aprobado === true) r.aprobadas += 1
    r.commits += c.commits
    if (c.error) r.errores += 1
    porFlujo.set(c.flujo, r)
  }

  return [...porFlujo.values()].sort((a, b) => b.tokens - a.tokens || b.corridas - a.corridas)
}

function recortar(texto: string, interior: number): string {
  if (interior <= 0) return ''
  if (texto.length <= interior) return texto

  return `${texto.slice(0, interior - 1).trimEnd()}…`
}

/** Cabecera de la pestaña Flujos: total del periodo y desde cuándo cuenta. */
export function cabeceraFlujos(corridas: readonly CorridaFlujo[], periodo: Periodo, desde: number, interior: number): string[] {
  const dentro = corridas.filter(c => c.t >= desde)
  if (dentro.length === 0) return []
  const suma = dentro.reduce((total, c) => total + c.tokens, 0)
  const n = dentro.length === 1 ? '1 corrida' : `${dentro.length} corridas`
  const primera = suma > 0 ? `${TITULOS[periodo]} ${tokens(suma)} · ${n}` : `${TITULOS[periodo]} · ${n}`
  let segunda: string
  if (periodo === 'todo') {
    const masVieja = dentro.reduce((min, c) => Math.min(min, c.t), Infinity)
    segunda = `anotado desde ${fechaCorta(masVieja, 'todo')}`
  } else {
    segunda = `desde ${fechaCorta(desde, periodo)}`
  }

  return [recortar(primera, interior), recortar(segunda, interior)]
}

/** Barra y cifra de la parte de `tokensFlujo` sobre `total` en `ancho` columnas: la cifra ocupa 5 (con `padStart(5)`) y la barra el resto; con total 0, barra vacía y `   0%`. */
export function barraFlujo(tokensFlujo: number, total: number, ancho: number): { barra: string; cifra: string } {
  if (total <= 0) return { barra: barra(0, Math.max(1, ancho - 5)), cifra: '0%'.padStart(5) }

  const pct = (tokensFlujo / total) * 100
  const redondeado = Math.round(pct)
  const cifra = (pct > 0 && redondeado === 0 ? '<1%' : `${redondeado}%`).padStart(5)

  return { barra: barra(pct, Math.max(1, ancho - 5)), cifra }
}

/** Las dos líneas de un flujo en el panel: nombre, corridas y tokens; debajo, su tiempo, su resultado y, en impl, las corridas detenidas. Con detenidas, si no cabe, el tiempo se suelta antes que el aviso. */
export function lineasFlujo(f: Omit<ResumenFlujo, 'ultima'>, interior: number): [string, string] {
  const corrida = f.corridas === 1 ? 'corrida' : 'corridas'
  const primera = f.tokens > 0 ? `${f.flujo} · ${f.corridas} ${corrida} · ${tokens(f.tokens)}` : `${f.flujo} · ${f.corridas} ${corrida}`
  const minutos = Math.round(f.minutos)
  const tiempo = minutos === 0 ? '0 min' : duracion(minutos * 60_000)
  let segunda: string
  if (f.flujo === 'commit') {
    segunda = `${f.commits} ${f.commits === 1 ? 'commit' : 'commits'} · ${f.errores} con error`
  } else if (f.flujo.startsWith('auditar')) {
    segunda = `${tiempo} · ${f.errores} ${f.errores === 1 ? 'detenida' : 'detenidas'}`
  } else if (f.revisadas === 0) {
    const detenidas = f.errores > 0 ? ` · ${f.errores} ${f.errores === 1 ? 'detenida' : 'detenidas'}` : ''
    segunda = `${tiempo} · aprobadas —${detenidas}`
  } else {
    const detenidas = f.errores > 0 ? ` · ${f.errores} ${f.errores === 1 ? 'detenida' : 'detenidas'}` : ''
    segunda = `${tiempo} · ${Math.round((f.aprobadas / f.revisadas) * 100)} % aprobadas${detenidas}`
  }

  if (f.flujo !== 'commit' && !f.flujo.startsWith('auditar') && segunda.length > interior) segunda = segunda.replace('aprobadas', 'aprob.')
  if (f.errores > 0 && f.flujo !== 'commit' && segunda.length > interior) segunda = segunda.slice(tiempo.length + ' · '.length)

  return [recortar(primera, interior), recortar(segunda, interior)]
}

/** Cuánto hace de `t` hasta `ahora`, en una sola unidad. */
export function haceCuanto(t: number, ahora: number): string {
  const ms = ahora - t
  if (ms < 60_000) return 'ahora'
  if (ms < 3_600_000) return `hace ${Math.floor(ms / 60_000)} min`
  if (ms < 86_400_000) return `hace ${Math.floor(ms / 3_600_000)} h`

  return `hace ${Math.floor(ms / 86_400_000)} d`
}

/** Separa de la segunda línea la parte que anuncia corridas detenidas o con error, sin cambiar el texto; si solo queda el aviso, devuelve `''` y la línea entera, y sin fallo visible la línea entera y `''`. */
export function partirFallo(segunda: string, errores: number): [string, string] {
  if (errores <= 0) return [segunda, '']
  const detenidas = segunda.lastIndexOf(` · ${errores} d`)
  const conError = segunda.lastIndexOf(` · ${errores} c`)
  const i = detenidas > conError ? detenidas : conError
  if (i < 0) return segunda.startsWith(`${errores} d`) ? ['', segunda] : [segunda, '']
  const corte = i + ' · '.length

  return [segunda.slice(0, corte), segunda.slice(corte)]
}
