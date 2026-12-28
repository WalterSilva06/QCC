// Recupera el consumo de los transcripts de Claude Code. Puro: sin `$`, para poder probarlo solo.

import { comoArchivo, type Registro } from './consumo'

/**
 * Código que corre `node -e`: recibe por argumentos (`process.argv.slice(1)`) las carpetas
 * `projects` en JSON y la ruta del archivo con los ids de sesión ya anotados; recorre los
 * `.jsonl` de cada carpeta existente y escribe por stdout `sesiónId → horaMs → modelo| o
 * modelo||sub → [entrada, salida, leída, escrita]`, sin las sesiones conocidas. Por stderr
 * escribe solo el número de transcripts y carpetas que no pudo leer (los errores ENOENT no
 * cuentan), o nada si es 0.
 */
export const CODIGO = String.raw`const fs = require('node:fs')
const path = require('node:path')
const [carpetasJson, rutaConocidas] = process.argv.slice(1)
let carpetas = []
try {
  const leidas = JSON.parse(carpetasJson)
  if (Array.isArray(leidas)) carpetas = leidas.filter(c => typeof c === 'string')
} catch {}
let conocidas = new Set()
try {
  const lista = JSON.parse(fs.readFileSync(rutaConocidas, 'utf8'))
  if (Array.isArray(lista)) conocidas = new Set(lista.filter(s => typeof s === 'string'))
} catch {}
const vistos = new Set()
let ilegibles = 0
const porId = new Map()
const numero = v => typeof v === 'number' && Number.isFinite(v) ? v : 0

function leerArchivo(ruta, raiz) {
  let real
  try {
    real = fs.realpathSync(ruta)
  } catch (e) {
    if (e.code !== 'ENOENT') ilegibles++

    return
  }
  if (vistos.has(real)) return

  vistos.add(real)
  let texto
  try {
    texto = fs.readFileSync(ruta, 'utf8')
  } catch (e) {
    if (e.code !== 'ENOENT') ilegibles++

    return
  }
  const enSub = path.relative(raiz, ruta).split(/[\\/]/).includes('subagents')
  for (const linea of texto.split(/\r?\n/)) {
    if (!linea.includes('"usage"')) continue

    let e
    try {
      e = JSON.parse(linea)
    } catch {
      continue
    }
    if (!e || e.type !== 'assistant') continue

    const m = e.message
    if (!m || typeof m !== 'object' || !m.usage || typeof m.usage !== 'object') continue
    if (typeof m.model !== 'string' || m.model === '' || m.model === '<synthetic>') continue
    if (typeof m.id !== 'string' || m.id === '') continue
    if (typeof e.sessionId !== 'string' || e.sessionId === '') continue
    const t = typeof e.timestamp === 'string' ? Date.parse(e.timestamp) : NaN
    if (!Number.isFinite(t)) continue

    const u = m.usage
    const cuentas = [numero(u.input_tokens), numero(u.output_tokens), numero(u.cache_read_input_tokens), numero(u.cache_creation_input_tokens)]
    const total = cuentas[0] + cuentas[1] + cuentas[2] + cuentas[3]
    const sub = e.isSidechain === true || enSub
    const conocida = conocidas.has(e.sessionId)
    const actual = porId.get(m.id)
    if (conocida) {
      if (actual) actual.conocida = true
      else porId.set(m.id, { conocida: true })

      continue
    }
    if (!actual) {
      porId.set(m.id, { conocida: false, sesion: e.sessionId, t, modelo: m.model, sub, cuentas, total })

      continue
    }
    if (!actual.conocida && total > actual.total) {
      actual.sesion = e.sessionId
      actual.t = t
      actual.modelo = m.model
      actual.sub = sub
      actual.cuentas = cuentas
      actual.total = total
    }
  }
}

function recorrer(carpeta, raiz) {
  let real
  try {
    real = fs.realpathSync(carpeta)
  } catch (e) {
    if (e.code !== 'ENOENT') ilegibles++

    return
  }
  if (vistos.has(real)) return

  vistos.add(real)
  let entradas
  try {
    entradas = fs.readdirSync(carpeta, { withFileTypes: true })
  } catch (e) {
    if (e.code !== 'ENOENT') ilegibles++

    return
  }
  for (const entrada of entradas) {
    const ruta = path.join(carpeta, entrada.name)
    if (entrada.isDirectory()) {
      recorrer(ruta, raiz)
    } else if (entrada.isFile() && entrada.name.endsWith('.jsonl')) {
      leerArchivo(ruta, raiz)
    } else if (entrada.isSymbolicLink()) {
      let info
      try {
        info = fs.statSync(ruta)
      } catch {
        continue
      }
      if (info.isDirectory()) recorrer(ruta, raiz)
      else if (info.isFile() && entrada.name.endsWith('.jsonl')) leerArchivo(ruta, raiz)
    }
  }
}

for (const carpeta of carpetas) recorrer(carpeta, carpeta)
const salida = {}
for (const msg of porId.values()) {
  if (msg.conocida) continue

  const porHora = salida[msg.sesion] ?? {}
  const hora = String(Math.floor(msg.t / 3600000) * 3600000)
  const porClave = porHora[hora] ?? {}
  const clave = msg.modelo + '|' + (msg.sub ? '|sub' : '')
  const antes = porClave[clave] ?? [0, 0, 0, 0]
  porClave[clave] = [antes[0] + msg.cuentas[0], antes[1] + msg.cuentas[1], antes[2] + msg.cuentas[2], antes[3] + msg.cuentas[3]]
  porHora[hora] = porClave
  salida[msg.sesion] = porHora
}
if (ilegibles > 0) process.stderr.write(String(ilegibles))
process.stdout.write(JSON.stringify(salida))`

/** Argumentos de `node -e` que leen los transcripts de `carpetas` y saltan las sesiones de `rutaConocidas`. */
export function comando(carpetas: readonly string[], rutaConocidas: string): string[] {
  return ['node', '-e', CODIGO, JSON.stringify(carpetas), rutaConocidas]
}

/**
 * Valida la salida JSON del proceso de recuperación y la convierte a `sesión → registro`;
 * un JSON inválido o que no sea objeto da `null`.
 */
export function leerRecuperado(salida: string): Record<string, Registro> | null {
  let crudo: unknown
  try {
    crudo = JSON.parse(salida)
  } catch {
    return null
  }
  if (typeof crudo !== 'object' || crudo === null || Array.isArray(crudo)) return null

  return comoArchivo(crudo)
}
