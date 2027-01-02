#!/usr/bin/env node
// Lo que /impl y /auditar necesitan al empezar y al cerrar una corrida (ver FLUJOS.md#impl y LIMITES.md).
//
//   node <plugin>/herramientas/corrida.mjs --inicio                 la skill lo corre al cargar: imprime LÍMITES, BASE,
//                                                                   MAPA, VERIFICAR (del config o deducido de package.json),
//                                                                   REGLAS y MEMORIA y anota la lectura; si no puede
//                                                                   escribirla, suma `LECTURA: no (<motivo>)` al final
//                                          [--descartes]            con `--descartes` (/auditar), además `DESCARTES: <ruta>`
//                                                                   con los de auditorías anteriores que siguen valiendo
//   node <plugin>/herramientas/corrida.mjs --arbol                  imprime el árbol git del estado actual (sucios incluidos)
//   node <plugin>/herramientas/corrida.mjs --diff <árbol> [args]    `git diff <árbol> <estado actual> [args]`, con los
//                                                                   archivos sin seguimiento (args: `--stat`, `-- <rutas>`);
//                                                                   el árbol va en cualquier posición antes de `--`
//   node <plugin>/herramientas/corrida.mjs --fin [--resultado <r>]  imprime `LÍMITES: 5h +7 % · sem +1 %` (con la parte
//                                          [--fallas < fallas]      propia por ventana si hubo gasto ajeno de la cuenta:
//                                                                   `5h +3,5 % (de +28 % de la cuenta)`; sin ningún
//                                                                   porcentaje, termina en el motivo entre paréntesis: el
//                                                                   de la lectura final, o `al empezar, <motivo>` el de la
//                                                                   inicial), anota la corrida
//                                                                   en `registros/impl.jsonl` o `registros/auditar.jsonl`
//                                                                   (con la cuenta, la parte, las fallas del flujo que
//                                                                   llegan por stdin, la espera de AskUserQuestion y los
//                                                                   comandos colgados) y, tras anotar la fila, borra la
//                                                                   lectura inicial, las sospechas (salvo con un resultado
//                                                                   `DETENIDO`), los descartes y el estado de opencode
//   node <plugin>/herramientas/corrida.mjs --cambios                /auditar-o:o: imprime `CAMBIOS:`, `FUERA:` y el MAPA de
//                                          [--con <clase,…>]        lo que no miró una auditoría anterior del mismo pedido
//                                                                   (con `--todo` en el comando, de todo), sin las clases de
//                                                                   `CLASES` que `--con` no nombra, y deja ese alcance para
//                                                                   `--archivos` y `--fin`, que con `COMPLETO` anota lo
//                                                                   mirado en `vistos.jsonl`, junto a los informes
//   node <plugin>/herramientas/corrida.mjs --archivos [carpetas]    imprime `<líneas> <ruta>` de cada archivo de texto de la
//                                                                   `BASE` (tras `--cambios`, los de su alcance), solo los de
//                                                                   esas carpetas si las hay, con los nombres del MAPA
//                                                                   (`docs/`, `'src/*'`: solo los sueltos)
//   node <plugin>/herramientas/corrida.mjs --sospechas              junta en `qcc-impl/<sesión>.sospechas.md` los bloques
//                                                                   SOSPECHAS de los inspectores de la corrida e imprime
//                                                                   `SOSPECHAS EN: <ruta>`; sin bloques o si no puede
//                                                                   escribir, `SOSPECHAS EN: s/d (<motivo>)`
//   node <plugin>/herramientas/corrida.mjs --informe                imprime `INFORME: <ruta>` con el informe de /auditar, en
//                                          [--areas < áreas]        `auditorias/<proyecto>/<AAAA-MM-DD_HHMM>_<sesión>.md`
//                                                                   junto a los registros, fuera del repo; con `--areas` lo
//                                                                   escribe con la respuesta del verificador y las áreas no
//                                                                   miradas que llegan por stdin y guarda sus descartes en
//                                                                   `descartes.jsonl`, al lado; sin él no crea nada
//
// Límites: una lectura sin snapshot o rota es «sin dato» (`s/d`, nunca ceros); una de más de 10 minutos sale `s/d` al
// empezar, pero guarda su % y el gasto sale aproximado (`≈+`). Un reinicio de la ventana dentro de la corrida da la cota
// mínima, el % de la lectura final (`≥+`). Con un snapshot final anterior al inicio de la corrida que es viejo o cuyo
// reinicio pasó al cerrar, o con un reinicio anterior a la corrida, el gasto es `s/d`.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { deducir, lineasDeducidas, lineaOmitidos } from './verificar.mjs'
import { esperaDe, colgadosDe } from './espera.mjs'
import { costoEventos, mensajesDe, parteDe, lineaParte, num, anexar, esPrincipal } from './compartido.mjs'

const VENTANAS = [['5h', 'five_hour'], ['sem', 'seven_day']]
/** Más vieja que esto (segundos), la lectura del snapshot es «sin dato». */
const LIMITES_MAX_SEG = 10 * 60
/** Desde este % de la ventana de 5 h, `--inicio` avisa `MARGEN BAJO`: una corrida mediana gasta 10–20 %. */
const MARGEN_5H = 85
/** Líneas por explorador con las que se parte el MAPA. */
const LINEAS_POR_EXPLORADOR = 2000
const TOPE_MAPA = 60
const ARBOL_VACIO = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
/** Lecturas iniciales y copias del índice de git más viejas que esto (ms) son de corridas cortadas: `--inicio` las borra. */
const VIDA_INICIO_MS = 24 * 3600 * 1000
/** Prefijo de las copias del índice de git en el temporal. */
const PREFIJO_INDICE = 'qcc-impl-indice-'

const configDe = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')
/** El snapshot del panel en la carpeta de la cuenta (`QCC_LIMITES` lo cambia, para los tests). */
const rutaLimites = () => process.env.QCC_LIMITES || path.join(configDe(), 'qcc-limites.json')
/** Los registros compartidos entre cuentas, los mismos de /commit (`FLUJOS_REGISTROS` lo cambia). */
const rutaRegistros = () => process.env.FLUJOS_REGISTROS || path.join(os.homedir(), '.claude', 'flujos', 'registros')
/** Las lecturas iniciales, en el temporal del sistema (`QCC_IMPL_TMP` lo cambia, para los tests). */
const dirInicio = () => process.env.QCC_IMPL_TMP || path.join(os.tmpdir(), 'qcc-impl')
const sesionId = () => (/^[\w-]+$/.test(process.env.CLAUDE_CODE_SESSION_ID ?? '') ? process.env.CLAUDE_CODE_SESSION_ID : 'sin-sesion')
const rutaInicio = () => path.join(dirInicio(), `${sesionId()}.json`)
/** Las sospechas de los inspectores de /auditar, que `--sospechas` escribe para el verificador. */
const rutaSospechas = () => path.join(dirInicio(), `${sesionId()}.sospechas.md`)
/** Los descartes de auditorías anteriores que siguen valiendo, que `--inicio --descartes` escribe para los inspectores. */
const rutaDescartes = () => path.join(dirInicio(), `${sesionId()}.descartes.md`)
/** El comienzo de los archivos de estado de `trabajar.mjs` (`/impl-o:o`): `<prefijo><frente>.json` y el mensaje `<prefijo><frente>.md`. */
export const prefijoOpencode = () => path.join(dirInicio(), `${sesionId()}.opencode-`)
/** Carpeta de `projects/` de un directorio: Claude Code la nombra con la ruta, cada carácter no alfanumérico como `-`. */
const carpetaProyecto = (cwd) => path.join(configDe(), 'projects', path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-'))

/**
 * La carpeta de `projects/` donde está el transcript `<sesionId>.jsonl`: la del `cwd` si lo tiene y, si no, la primera
 * carpeta de `projects/` que lo tiene; sin transcript en ninguna, la del `cwd`.
 */
export function carpetaDeSesion(cwd, sesionId) {
  const propia = carpetaProyecto(cwd)
  if (fs.existsSync(path.join(propia, `${sesionId}.jsonl`))) return propia
  const projects = path.join(configDe(), 'projects')
  try {
    for (const e of fs.readdirSync(projects, { withFileTypes: true })) {
      if (!e.isDirectory()) continue
      const carpeta = path.join(projects, e.name)
      if (fs.existsSync(path.join(carpeta, `${sesionId}.jsonl`))) return carpeta
    }
  } catch {}
  return propia
}

/** El `accountUuid` del evento `session-owner` de un transcript. */
const duenioDe = (eventos) => eventos.find((e) => e.type === 'session-owner')?.accountUuid

/**
 * Costo en USD entre `desde` y `hasta`: `{ propio, total }`, `propio` de `sesion` y sus subagentes y `total` de todos los
 * transcripts de la misma cuenta (mismo `accountUuid` de `session-owner`); los errores de lectura se saltan.
 */
export function costosDeCuenta(config, sesion, desde, hasta) {
  let propio = 0
  let total = 0
  try {
    const propios = leerJsonl(sesion)
    const duenio = duenioDe(propios)
    if (!duenio) return { propio, total }
    const rutaSesion = path.resolve(String(sesion))
    const ds = Date.parse(desde)
    const projects = path.join(config, 'projects')
    for (const proyecto of fs.readdirSync(projects, { withFileTypes: true })) {
      if (!proyecto.isDirectory()) continue
      const carpeta = path.join(projects, proyecto.name)
      let archivos = []
      try {
        archivos = fs.readdirSync(carpeta, { withFileTypes: true })
      } catch {}
      for (const archivo of archivos) {
        if (!archivo.isFile() || !archivo.name.endsWith('.jsonl')) continue
        const ruta = path.join(carpeta, archivo.name)
        try {
          if (!(fs.statSync(ruta).mtimeMs >= ds)) continue
          const esPropio = path.resolve(ruta) === rutaSesion
          const eventos = esPropio ? propios : leerJsonl(ruta)
          if (duenioDe(eventos) !== duenio) continue
          const sumar = (costo) => {
            total += costo
            if (esPropio) propio += costo
          }
          sumar(costoEventos(eventos, desde, hasta))
          const id = archivo.name.slice(0, -'.jsonl'.length)
          const subagents = path.join(carpeta, id, 'subagents')
          let subs = []
          try {
            subs = fs.readdirSync(subagents, { withFileTypes: true })
          } catch {}
          for (const sub of subs) {
            if (!sub.isFile() || !sub.name.endsWith('.jsonl')) continue
            const rutaSub = path.join(subagents, sub.name)
            try {
              if (!(fs.statSync(rutaSub).mtimeMs >= ds)) continue
              sumar(costoEventos(leerJsonl(rutaSub), desde, hasta))
            } catch {}
          }
        } catch {}
      }
    }
  } catch {}
  return { propio, total }
}

/**
 * La parte propia de cada ventana a partir del texto de `resumen` (`5h +28 % · sem ≥+4 %`): `{ five_hour, seven_day }`
 * con las ventanas que tienen número, o `undefined` sin ninguna, sin costo total o con costo ajeno de hasta el 5 %
 * (sin superposición no hay parte).
 */
export function partesDe(limites, costos) {
  const { propio = 0, total = 0 } = costos ?? {}
  if (!(total > 0) || !(total - propio > total * 0.05)) return undefined
  const claves = { '5h': 'five_hour', sem: 'seven_day' }
  const partes = {}
  for (const segmento of String(limites ?? '').split(' · ')) {
    const m = segmento.match(/^(5h|sem) (≈|≥)?\+(\d+(?:,\d+)?) %$/)
    if (!m) continue
    const aumento = Number(m[3].replace(',', '.'))
    const parte = parteDe(aumento, propio, total)
    if (typeof parte === 'number' && Number.isFinite(parte)) partes[claves[m[1]]] = Math.round(parte * 10) / 10
  }
  return Object.keys(partes).length ? partes : undefined
}

/**
 * Lectura del snapshot: `{ t, edad, five_hour?: { pct, resetsAt }, seven_day?: … }`, con `edad` los segundos del snapshot
 * (con sus milésimas: la hora del snapshot es `t` menos `edad`); sin snapshot, roto o con más de `LIMITES_MAX_SEG`,
 * `{ t, sinDato: <motivo> }`. Un snapshot viejo lleva además `edad` y su %, que `resumen` usa marcándolo con `≈`.
 */
export function leer(archivo = rutaLimites(), ahora = Date.now()) {
  const t = new Date(ahora).toISOString()
  let s
  try {
    s = JSON.parse(fs.readFileSync(archivo, 'utf8'))
  } catch {
    return { t, sinDato: 'sin snapshot del panel' }
  }
  const edad = (ahora - Date.parse(s?.t)) / 1000
  if (!Number.isFinite(edad)) return { t, sinDato: 'snapshot roto' }
  const lectura = edad > LIMITES_MAX_SEG ? { t, edad, sinDato: 'snapshot viejo' } : { t, edad }
  for (const [, k] of VENTANAS) if (Number.isFinite(s[k]?.pct)) lectura[k] = { pct: s[k].pct, resetsAt: s[k].resetsAt }
  return lectura
}

/**
 * «5h +7 % · sem +1,5 %» entre dos lecturas: `≈+` si alguna es de un snapshot viejo; si la ventana se reinició en medio,
 * `≥+<% final>`, la cota mínima, cuando el reinicio cae dentro de la corrida y antes del snapshot final (sin `resetsAt`,
 * cuando el % inicial es fresco). `s/d` si falta el % de alguna, si el snapshot final no es posterior al inicio de la
 * corrida y es viejo o su reinicio pasó al cerrar (no la midió) o si el reinicio no cumple lo anterior (el % final puede
 * ser de antes de la corrida).
 */
export function resumen(inicio, fin) {
  const t0 = Date.parse(inicio?.t)
  const tf = Date.parse(fin?.t)
  const tb = tf - (fin?.edad ?? 0) * 1000
  return VENTANAS.map(([nombre, k]) => {
    const a = inicio?.[k]
    const b = fin?.[k]
    const ra = Date.parse(a?.resetsAt)
    // Un snapshot final fresco anterior a la corrida la mide igual (el panel no lo reescribe hasta que una ventana sube un
    // punto), salvo que el reinicio haya pasado al cerrar: su % es de antes del reinicio.
    if (!a || !b || (!(tb > t0) && (fin.sinDato || tf >= ra))) return `${nombre} s/d`
    const rb = Date.parse(b.resetsAt)
    // Se reinició si bajó el %, si el snapshot final es posterior al reinicio previsto o si cambió la hora de reinicio.
    const reinicio = b.pct < a.pct || tb >= ra || Math.abs(ra - rb) > 60_000
    if (!reinicio) return `${nombre} ${inicio.sinDato || fin.sinDato ? '≈' : ''}+${String(Math.round((b.pct - a.pct) * 10) / 10).replace('.', ',')} %`
    const dentro = Number.isFinite(ra) ? ra >= t0 && tb >= ra : !inicio.sinDato
    return dentro ? `${nombre} ≥+${String(b.pct).replace('.', ',')} %` : `${nombre} s/d`
  }).join(' · ')
}

/** «LÍMITES: 5h 62 % · sem 30 %», con `MARGEN BAJO` desde `MARGEN_5H`; `s/d (<motivo>)` sin dato. Una ventana ya reiniciada es `s/d`. */
export function lineaLimites(lectura) {
  if (lectura.sinDato) return `LÍMITES: s/d (${lectura.sinDato})`
  const vigente = (k) => Number.isFinite(lectura[k]?.pct) && !(Date.parse(lectura[k].resetsAt) <= Date.parse(lectura.t))
  const pct = (k) => (vigente(k) ? `${String(lectura[k].pct).replace('.', ',')} %` : 's/d')
  const bajo = vigente('five_hour') && lectura.five_hour.pct >= MARGEN_5H ? ` · MARGEN BAJO (5h ≥ ${MARGEN_5H} %)` : ''
  return `LÍMITES: ${VENTANAS.map(([n, k]) => `${n} ${pct(k)}`).join(' · ')}${bajo}`
}

const git = (cwd, args, env = process.env) => execFileSync('git', args, { cwd, env, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).trim()

/** Motivo legible de un fallo de git: sin binario, fuera de un repo, dueño dudoso, otra línea `fatal:`/`error:` o un `usage:`. */
export function motivoGit(e) {
  if (e?.code === 'ENOENT') return 'git no está en el PATH'
  const err = String(e?.stderr ?? '')
  if (err.includes('not a git repository')) return 'no es un repo git'
  if (err.includes('dubious ownership')) {
    const ruta = /repository at '(.+)'/.exec(err)?.[1]
    return `git no confía en el dueño de esta carpeta: agrégala a safe.directory con git config --global --add safe.directory ${ruta && !/['"$`]/.test(ruta) ? `"${ruta}"` : '<ruta>'}`
  }
  const lineas = err.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const linea = lineas.find((l) => l.startsWith('fatal:') || l.startsWith('error:'))
  if (linea) return `git falló: ${linea.replace(/\s+/g, ' ').slice(0, 200)}`
  const usage = lineas.find((l) => l.startsWith('usage:'))
  if (usage) return `git falló: opción o uso inválido: ${usage.replace(/\s+/g, ' ').slice(0, 200)}`
  return `git falló: ${(lineas.at(-1) ?? e?.message ?? '').replace(/\s+/g, ' ').slice(0, 200)}`
}

/**
 * Estado del árbol git del directorio de trabajo: `{ arbol }` con el árbol actual, con los archivos sin seguimiento
 * que `.gitignore` no excluye, o `{ motivo }` si no se puede armar. Usa una copia del índice en el temporal: el índice
 * real no cambia. Una ruta que git no puede agregar queda en el árbol como está en el índice, o fuera si es nueva; si
 * git add aborta sin agregar nada, da `{ motivo }`.
 */
export function estadoArbol(cwd = process.cwd()) {
  let copia
  try {
    const indice = path.resolve(cwd, git(cwd, ['rev-parse', '--git-path', 'index'], { ...process.env, LC_ALL: 'C' }))
    copia = path.join(os.tmpdir(), `${PREFIJO_INDICE}${process.pid}-${Date.now()}`)
    if (fs.existsSync(indice)) fs.copyFileSync(indice, copia)
    const env = { ...process.env, LC_ALL: 'C', GIT_INDEX_FILE: copia }
    // Con --ignore-errors, salida 1: agregó todo lo demás; otra salida: no agregó nada y aborta.
    try { git(cwd, ['add', '-A', '--ignore-errors'], env) } catch (e) { if (e.status !== 1) throw e }
    return { arbol: git(cwd, ['write-tree'], env) }
  } catch (e) {
    return { motivo: motivoGit(e) }
  } finally {
    if (copia) fs.rmSync(copia, { force: true })
  }
}

/** Árbol git del estado actual del directorio, o `null` si no se puede armar. */
export function arbolActual(cwd = process.cwd()) {
  return estadoArbol(cwd).arbol ?? null
}

/**
 * Las líneas del MAPA a partir de `[{ ruta, lineas }]`: una por carpeta de hasta `tope` líneas; las más grandes se
 * parten en sus subcarpetas, con sus archivos sueltos aparte (`carpeta/*`). Una carpeta que pasa de `tope` sin
 * subcarpetas nombra sus archivos de 300 líneas o más.
 */
export function mapa(filas, tope = LINEAS_POR_EXPLORADOR) {
  const nuevo = () => ({ lineas: 0, hijos: new Map(), archivos: [] })
  const raiz = nuevo()
  for (const { ruta, lineas } of filas) {
    if (!(lineas > 0)) continue
    const partes = ruta.split('/')
    let nodo = raiz
    nodo.lineas += lineas
    for (const p of partes.slice(0, -1)) {
      if (!nodo.hijos.has(p)) nodo.hijos.set(p, nuevo())
      nodo = nodo.hijos.get(p)
      nodo.lineas += lineas
    }
    nodo.archivos.push({ nombre: partes.at(-1), lineas })
  }
  const grandes = (archivos) => {
    const g = archivos.filter((a) => a.lineas >= 300).sort((a, b) => b.lineas - a.lineas).slice(0, 5)
    return g.length ? `; ${g.map((a) => `${a.nombre} ${a.lineas}`).join(', ')}` : ''
  }
  const salida = []
  const emitir = (nodo, prefijo) => {
    const nombre = prefijo || './'
    if (nodo.lineas <= tope || nodo.hijos.size === 0) {
      const todos = []
      const juntar = (n) => {
        todos.push(...n.archivos)
        for (const h of n.hijos.values()) juntar(h)
      }
      juntar(nodo)
      salida.push(`- ${nombre} — ${nodo.lineas} (${todos.length} archivos${nodo.lineas > tope ? grandes(todos) : ''})`)
      return
    }
    const sueltos = nodo.archivos.reduce((s, a) => s + a.lineas, 0)
    if (sueltos) salida.push(`- ${nombre}* — ${sueltos} (${nodo.archivos.length} archivos sueltos${sueltos > tope ? grandes(nodo.archivos) : ''})`)
    for (const [n, h] of [...nodo.hijos].sort(([a], [b]) => a.localeCompare(b))) emitir(h, `${prefijo}${n}/`)
  }
  if (raiz.lineas) emitir(raiz, '')
  const cabeza = `MAPA: ${raiz.lineas} líneas de texto (versionadas y sin commit, sin lockfiles):`
  if (salida.length > TOPE_MAPA) return [cabeza, ...salida.slice(0, TOPE_MAPA), `- … ${salida.length - TOPE_MAPA} carpetas más`]
  return [cabeza, ...salida]
}

/** `[{ ruta, lineas }]` de los archivos de texto del árbol `base`, sin lockfiles. */
export function filasDe(cwd, base) {
  const sinLockfiles = ['*.lock', '*.lockb', '*.lock.json', '*-lock.json', '*-lock.yaml', '*.lock.hcl', '*.lockfile'].map((p) => `:!${p}`)
  return git(cwd, ['-c', 'core.quotePath=false', 'diff', '--numstat', ARBOL_VACIO, base, '--', '.', ...sinLockfiles])
    .split('\n')
    .map((l) => l.split('\t'))
    .filter((c) => c.length >= 3 && /^\d+$/.test(c[0]))
    .map(([n, , ruta]) => ({ ruta, lineas: Number(n) }))
}

/** Las líneas del MAPA del árbol `base`; `MAPA: s/d (sin git)` sin árbol o si git falla. */
export function mapaDe(cwd, base) {
  if (base) {
    try {
      return mapa(filasDe(cwd, base))
    } catch {}
  }
  return ['MAPA: s/d (sin git)']
}

/**
 * Lee y parsea un JSON guardado que puede empezar con BOM: PowerShell 5.1 deja el BOM U+FEFF al escribir en UTF-8 y
 * `JSON.parse` falla con él.
 */
const leerSinBom = (archivo) => JSON.parse(fs.readFileSync(archivo, 'utf8').replace(/^\uFEFF/, ''))

/**
 * Las líneas de VERIFICAR, de `.claude/qcc-implementador.json` (respaldo `.claude/implementador.json`); sin ellos, los
 * pasos deducidos de `package.json` con `deducir` si los hay, y si no, el mensaje que remite a CLAUDE.md o AGENTS.md.
 * Lo que no se dedujo o se omitió sale en una línea `SIN DEDUCIR (package.json): <motivos>`, y un `package.json` que
 * no se puede leer o parsear sale como `SIN DEDUCIR (package.json): roto (<motivo>)` junto a la línea de CLAUDE.md.
 * Un archivo que no es JSON o con un paso sin `cmd` o con `rutas` que no es una lista sale como `roto (<motivo>)`.
 */
export function verificacionDe(raiz) {
  for (const nombre of ['qcc-implementador.json', 'implementador.json']) {
    const archivo = path.join(raiz, '.claude', nombre)
    if (!fs.existsSync(archivo)) continue
    let pasos
    try {
      pasos = leerSinBom(archivo).verificar
    } catch (e) {
      return [`VERIFICAR: .claude/${nombre} roto (${e.message}): los del CLAUDE.md o AGENTS.md`]
    }
    if (!Array.isArray(pasos) || !pasos.length) return [`VERIFICAR: .claude/${nombre} sin pasos en «verificar»`]
    if (!pasos.every((p) => typeof p?.cmd === 'string' && p.cmd.trim() && (p.rutas == null || Array.isArray(p.rutas)))) return [`VERIFICAR: .claude/${nombre} roto (cada paso lleva «cmd», y «rutas» es una lista): los del CLAUDE.md o AGENTS.md`]
    return [`VERIFICAR (.claude/${nombre}):`, ...pasos.map((p) => `- ${p.nombre ?? 'paso'}: \`${p.cmd}\`${p.rutas?.length ? ` · solo si toca ${p.rutas.join(', ')}` : ''}${p.paralelo ? ' · paralelo' : ''}`)]
  }
  const mensaje = 'VERIFICAR: sin .claude/qcc-implementador.json: los del CLAUDE.md o AGENTS.md'
  const pkg = path.join(raiz, 'package.json')
  if (!fs.existsSync(pkg)) return [mensaje]
  let pkgLeido
  try {
    pkgLeido = leerSinBom(pkg)
  } catch (e) {
    const motivo = String(e.message).replace(/`/g, '').replace(/\s+/g, ' ')
    return [mensaje, `SIN DEDUCIR (package.json): roto (${motivo})`]
  }
  let archivos
  try {
    archivos = fs.readdirSync(raiz)
  } catch {
    return [mensaje]
  }
  const r = deducir(pkgLeido, archivos)
  const lineas = lineasDeducidas(r)
  if (lineas.length) return [...lineas, ...lineaOmitidos(r)]
  return [mensaje, ...lineaOmitidos(r)]
}

/** La línea REGLAS: el archivo único para todos, o los de la carpeta por rol (sesión, explorador, revisor). */
export function reglasDe(raiz) {
  for (const base of ['qcc-implementador', 'implementador']) {
    if (fs.existsSync(path.join(raiz, '.claude', `${base}.md`))) return `REGLAS: .claude/${base}.md (para todos)`
    const carpeta = path.join(raiz, '.claude', base)
    if (!fs.existsSync(carpeta)) continue
    const de = (...nombres) => nombres.filter((n) => fs.existsSync(path.join(carpeta, n))).map((n) => `.claude/${base}/${n}`).join(', ') || 'ninguna'
    return `REGLAS: sesión ${de('planificar.md', 'ejecutor.md')} · explorador ${de('buscar.md')} · revisor ${de('revisor.md')}`
  }
  return 'REGLAS: ninguna'
}

/**
 * El índice de memoria (`memory/MEMORY.md`): el del proyecto del `cwd` si existe y, si no, el de la carpeta de la sesión
 * (`carpetaDeSesion`); `null` si ninguno.
 */
export function memoriaDe(cwd) {
  for (const carpeta of [carpetaProyecto(cwd), carpetaDeSesion(cwd, sesionId())]) {
    const archivo = path.join(carpeta, 'memory', 'MEMORY.md')
    if (fs.existsSync(archivo)) return archivo
  }
  return null
}

const leerJsonl = (archivo) => {
  try {
    return fs.readFileSync(archivo, 'utf8').split('\n').filter(Boolean).flatMap((l) => {
      try {
        const v = JSON.parse(l)
        if (v === null || typeof v !== 'object') return []
        if (Array.isArray(v.message?.content)) v.message.content = v.message.content.filter((x) => x && typeof x === 'object')
        return [v]
      } catch {
        return []
      }
    })
  } catch {
    return []
  }
}

/**
 * El comando que abre la corrida, escrito: `/impl-n:n` o `/auditar-n:n` (`normal`) y `/impl-o:o` o `/auditar-o:o`
 * (`opencode`). La letra del plugin y la del modo coinciden.
 */
const RE_COMANDO = /<command-name>\/((?:impl|auditar)-([no]):\2)<\/command-name>/

/** La skill de `RE_COMANDO` lanzada con la herramienta Skill, con `/` opcional delante. */
const RE_SKILL = /^\/?(?:impl|auditar)-([no]):\1$/

/** El `modo` de la fila según la skill; las `n` son `normal`. */
const MODOS = { 'impl-o:o': 'opencode', 'auditar-o:o': 'opencode' }

/** El flujo de una skill reconocida: `auditar` para `auditar-*` e `impl` para `impl-*`. */
const flujoDe = (skill) => (skill.startsWith('auditar-') ? 'auditar' : 'impl')

/**
 * Las aperturas de la corrida en el transcript, `[{ t, skill, flujo, args }]`: el comando escrito al principio del mensaje o,
 * si va en medio, la herramienta Skill con la que la sesión lo lanza.
 */
function invocacionesDe(eventos) {
  return eventos.flatMap((e) => {
    const c = e.message?.content
    if (e.type === 'user' && typeof c === 'string') {
      const m = c.match(RE_COMANDO)
      return m ? [{ t: e.timestamp, skill: m[1], flujo: flujoDe(m[1]), args: c.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1] ?? '' }] : []
    }
    if (e.type !== 'assistant' || !Array.isArray(c)) return []
    return c
      .filter((b) => b.type === 'tool_use' && b.name === 'Skill' && typeof b.input?.skill === 'string' && RE_SKILL.test(b.input.skill))
      .map((b) => {
        const skill = b.input.skill.replace(/^\//, '')
        return { t: e.timestamp, skill, flujo: flujoDe(skill), args: typeof b.input.args === 'string' ? b.input.args : '' }
      })
  })
}

/** La apertura de la corrida que empezó en `desde` (ISO): la última de `invocacionesDe` hasta un minuto después. */
const comandoDe = (eventos, desde) => {
  const tope = new Date(Date.parse(desde) + 60_000).toISOString()
  return invocacionesDe(eventos).filter((i) => i.t <= tope).at(-1)
}

/** Las opciones con que empieza un `/auditar-o:o`, en cualquier orden. */
const RE_OPCIONES_O = /^(?:(?:-p|--todo|--a-la-vez\s+\d+)(?:\s+|$)){1,3}/

/**
 * El pedido de una corrida de auditar: los argumentos sin el `-p` inicial o, en `/auditar-o:o`, sin sus opciones
 * (`RE_OPCIONES_O`); `todo el repo` si no queda ninguno.
 */
function pedidoDeAuditar(comando) {
  const opciones = comando?.skill === 'auditar-o:o' ? RE_OPCIONES_O : /^-p(\s+|$)/
  return (comando?.args ?? '').trim().replace(opciones, '') || 'todo el repo'
}

/** Si el `/auditar-o:o` de la corrida en curso lleva `--todo` entre sus opciones. */
function pideTodo(ini) {
  const comando = comandoDe(leerJsonl(transcriptDe(ini)), ini.t)
  return (comando?.args ?? '').trim().match(RE_OPCIONES_O)?.[0].split(/\s+/).includes('--todo') ?? false
}

/** La lectura inicial de la corrida en curso; `undefined` sin ella, ilegible o sin `cwd` o `t` válidos. */
function leerInicio() {
  try {
    const v = JSON.parse(fs.readFileSync(rutaInicio(), 'utf8'))
    if (typeof v?.cwd === 'string' && typeof v.t === 'string' && Number.isFinite(Date.parse(v.t))) return v
  } catch {}
}

/** El transcript de la sesión de la corrida que empezó con la lectura inicial `ini`. */
const transcriptDe = (ini) => path.join(carpetaDeSesion(ini.cwd, sesionId()), `${sesionId()}.jsonl`)

/**
 * El pedido literal de la corrida en curso, para `trabajar.mjs` y el informe de /auditar: los argumentos de su comando en
 * el transcript, sin el `-p` inicial; en auditar sin texto, `todo el repo`. `''` sin lectura inicial, sin transcript o sin
 * comando.
 */
export function pedidoDe() {
  try {
    const ini = leerInicio()
    const comando = comandoDe(leerJsonl(transcriptDe(ini)), ini.t)
    if (comando?.flujo === 'auditar') return pedidoDeAuditar(comando)
    return (comando?.args ?? '').trim().replace(/^-p(\s+|$)/, '')
  } catch {
    return ''
  }
}

/**
 * Tokens, pedidos y `modelos` (los pedidos por `message.model`) de los mensajes de `mensajesDe` entre `desde` y `hasta`
 * (ISO).
 */
function tokensDe(eventos, desde, hasta) {
  const r = { pedidos: 0, modelos: {}, tokens: { entrada: 0, leidos: 0, escritos: 0, salida: 0 } }
  for (const m of mensajesDe(eventos, desde, hasta)) {
    r.pedidos++
    if (m.model) r.modelos[m.model] = (r.modelos[m.model] ?? 0) + 1
    r.tokens.entrada += num(m.usage.input_tokens)
    r.tokens.leidos += num(m.usage.cache_read_input_tokens)
    r.tokens.escritos += num(m.usage.cache_creation_input_tokens)
    r.tokens.salida += num(m.usage.output_tokens)
  }
  return r
}

/** Los subagentes de `sesion` que empezaron entre `desde` y `hasta` (ISO), en orden: `[{ t0, tipo, eventos }]`. */
function agentesDe(sesion, desde, hasta) {
  const carpeta = path.join(sesion.replace(/\.jsonl$/, ''), 'subagents')
  const agentes = []
  try {
    for (const f of fs.readdirSync(carpeta).filter((x) => x.endsWith('.jsonl'))) {
      const ruta = path.join(carpeta, f)
      // Sin cambios desde `desde`, su agente empezó antes: no hace falta leerlo.
      if (fs.statSync(ruta, { throwIfNoEntry: false })?.mtimeMs < Date.parse(desde)) continue
      const eventos = leerJsonl(ruta)
      const t0 = eventos.find((e) => e.timestamp)?.timestamp
      if (!(t0 >= desde && t0 <= hasta)) continue
      let tipo = ''
      try {
        const leido = JSON.parse(fs.readFileSync(path.join(carpeta, f.replace(/\.jsonl$/, '.meta.json')), 'utf8')).agentType
        tipo = typeof leido === 'string' ? leido : ''
      } catch {}
      agentes.push({ t0, tipo, eventos })
    }
  } catch {}
  return agentes.sort((a, b) => (a.t0 < b.t0 ? -1 : 1))
}

/**
 * Los roles de la fila, por el `agentType` de cada subagente; cualquier otro va en `otros`. Vale el primero que calza:
 * `inspector-flujos` va antes de `inspector`.
 */
const ROLES = ['explorador', 'revisor', 'asesor', 'trabajador', 'inspector-flujos', 'inspector', 'verificador']

/** Los bloques de texto del asistente, en orden. */
const textosDe = (eventos) =>
  eventos
    .filter((e) => e.type === 'assistant')
    .flatMap((e) => (Array.isArray(e.message?.content) ? e.message.content : []))
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)

/**
 * La respuesta que empieza en `re`: desde su primera coincidencia en el último bloque de texto que la trae (lo que ese
 * bloque cite después no cuenta) hasta el final, con los bloques que le siguen. `undefined` sin ninguna.
 */
function respuestaDe(eventos, re) {
  const textos = textosDe(eventos)
  const i = textos.findLastIndex((t) => re.test(t))
  return i < 0 ? undefined : [textos[i].slice(textos[i].search(re)), ...textos.slice(i + 1)].join('\n').trim()
}

/** Los dos títulos del bloque de un inspector: valen solo como línea entera, porque una sospecha puede citarlos. */
export const RE_SOSPECHAS = /^[#* \t]*SOSPECHAS[*: \t]*(ningun[ao]\.?)?[ \t]*$/m
const RE_NO_MIRADO = /^[#* \t]*NO MIRADO[*: \t]*(?:(?:nada|ningun[ao])\.?)?[ \t]*$/m

/** El bloque SOSPECHAS de una respuesta que empieza en él, sin su NO MIRADO. */
const bloqueSospechas = (texto) => texto.split(RE_NO_MIRADO)[0].trim()

const RE_VINETA = /^(?:[-*•–]|\d+[.)])\s+/

/** Una línea que puede abrir una cerca de código: el texto previo, si lo hay, y la marca. */
const RE_ABRE = /^((?:(?!```|~~~).)*)(`{3,}|~{3,})[^`]*$/
/** Una línea, sin espacios a los lados, que es solo la marca de una cerca, con su lenguaje o sin él. */
const RE_MARCA = /^(`{3,}|~{3,})[\w+#-]*$/
/** Una línea con la forma de una sospecha, `ruta:línea · tipo`. */
const RE_SOSPECHA = /^\s*(?:(?:[-*•–]|\d+[.)])\s+)?\S+:\d\S*\s+·/

/**
 * Las líneas con texto de una lista, `{ l, codigo }`: `codigo` marca las de una cerca cerrada que sigue a otra línea y no
 * trae sospechas. Una cerca sin cerrar, o que envuelve la lista, solo pierde las líneas que son una marca.
 */
function lineasDe(texto) {
  const conTexto = (x) => /[\p{L}\d]/u.test(x)
  const todas = texto.split('\n')
  const lineas = []
  for (let i = 0; i < todas.length; i++) {
    const l = todas[i]
    const [, antes, marca] = l.match(RE_ABRE) ?? [l, l]
    const fin = marca ? todas.findIndex((x, j) => j > i && x.trim().match(RE_MARCA)?.[1].startsWith(marca)) : -1
    const dentro = todas.slice(i + 1, Math.max(fin, 0))
    const cerrada = fin > 0 && (lineas.length > 0 || conTexto(antes)) && !conTexto(todas[fin]) && !dentro.some((x) => RE_SOSPECHA.test(x))
    const enUnaLinea = /^\s*```.*```\s*$/.test(l)
    if (conTexto(l) && !RE_MARCA.test(l.trim())) lineas.push({ l, codigo: lineas.length > 0 && (enUnaLinea || (cerrada && !conTexto(antes))) })
    if (!cerrada) continue
    lineas.push(...dentro.filter((x) => x.trim()).map((x) => ({ l: x, codigo: true })))
    i = fin
  }
  return lineas
}

const AREA = '(?: (?:del|de la|de esta|de mi|en el|en la|en este|en esta|en mi) área)?'
const SIN_LEER = `(?:(?: de los)? archivos?)?${AREA}(?: qued[oó])? (?:(?:sin|por) (?:leer|mirar|revisar|abrir)|pendiente(?: de leer)?|fuera)${AREA}`
const LEI_TODO = '(?:le[ií] todo|todo le[ií]do)'
/** Una entrada que, entera, dice que no hay nada (`nada.`, `ninguna sospecha`, `nada quedó sin leer`). */
const RE_NADA = new RegExp(`^[^\\p{L}\\d]*(?:no qued[oó] )?(?:nada|ning[uú]n[ao]?)(?:${SIN_LEER}| más| que reportar|(?: sospechas?)?(?: en (?:el|la|este|esta|mi) área)?)(?:[^\\p{L}\\d]+${LEI_TODO})?[^\\p{L}\\d]*$`, 'iu')

/**
 * Las entradas de una lista, sin su viñeta o número y con cualquier formato, para no perder ninguna: cada línea sin
 * sangría es una, y las que siguen con sangría o en una cerca de código se le suman tras « · » (si todas llevan sangría,
 * cada una es una entrada). No cuentan los separadores ni una que solo dice que no hay nada; ante la duda, cuenta.
 */
function entradasDe(texto = '') {
  const lineas = lineasDe(texto)
  const anidadas = lineas.some(({ l, codigo }) => !codigo && /^\S/.test(l))
  const entradas = []
  for (const { l, codigo } of lineas) {
    const limpia = codigo ? l.trim() : l.trim().replace(RE_VINETA, '')
    if (codigo || (anidadas && /^\s/.test(l) && entradas.length)) entradas.push(`${entradas.pop()} · ${limpia}`)
    else entradas.push(limpia)
  }
  return entradas.filter((e) => !RE_NADA.test(e))
}

const RE_TITULO_NO_MIRADO = /^[#* \t]*NO MIRADO\**[ \t]*(?:[:—–-]\**[ \t]*|$)/m

/**
 * De la respuesta de un inspector, cuántas `sospechas` da y lo que dejó en `noMirado`, una entrada por línea. Aquí el
 * título NO MIRADO puede llevar su contenido en la misma línea, tras `:` o una raya.
 */
export function partirInspeccion(respuesta) {
  const texto = respuesta.slice(Math.max(0, respuesta.search(RE_SOSPECHAS))).replace(RE_SOSPECHAS, '')
  const [sospechas, noMirado] = texto.split(RE_TITULO_NO_MIRADO)
  return { sospechas: entradasDe(sospechas).length, noMirado: entradasDe(noMirado) }
}

const RE_CONTEOS = /^\**CONTEOS:/m
const RE_VEREDICTO = /^[\s*#]*VEREDICTO:\**\s*(APROBADO|RECHAZADO)/m

/** `{ consejo, faltas }` de un asesor: SIGUE, CAMBIA o `sin consejo`, y las líneas entre `FALTA:` y `NO REVISADO:`. */
function consejoDe(eventos) {
  const texto = respuestaDe(eventos, /^CONSEJO:/m) ?? ''
  const faltas = texto.match(/^FALTA:([\s\S]*?)(?=^NO REVISADO:|(?![\s\S]))/m)?.[1] ?? ''
  return {
    consejo: texto.match(/^CONSEJO:\s*(SIGUE|CAMBIA)/)?.[1] ?? 'sin consejo',
    faltas: faltas.split('\n').filter((l) => l.trim() && !/^\W*(ninguna|nada)\.?\s*$/i.test(l)).length,
  }
}

/** `{ confirmados, sinConfirmar, descartados }` de la línea `CONTEOS:` de un verificador; `undefined` sin ella. */
function hallazgosDe(eventos) {
  const m = respuestaDe(eventos, RE_CONTEOS)?.match(/^\**CONTEOS:\**\s*(\d+) confirmados? · (\d+) sin confirmar · (\d+) descartad[oa]s?/)
  return m ? { confirmados: Number(m[1]), sinConfirmar: Number(m[2]), descartados: Number(m[3]) } : undefined
}

/**
 * Consumo de la corrida en el transcript `sesion` y sus subagentes, entre `desde` y `hasta`: `roles` (sesión, los de
 * `ROLES` y otros, cada uno con agentes, pedidos, tokens y `modelos`, los pedidos por
 * modelo, que falta si no se conoce ninguno), los `veredictos` del revisor en orden, el `asesor` (`consejoDe` del último,
 * `undefined` sin ninguno), los `hallazgos` (`hallazgosDe` del último verificador que los da, `undefined` sin ninguno),
 * `escalados` (los frentes distintos de los trabajadores, por la línea `FRENTE: <n>` de su primer mensaje; uno
 * sin ella cuenta solo), el `pedido` (los argumentos del último comando de impl o auditar, escrito o lanzado con Skill,
 * hasta un minuto después de `desde`), su `modo` (`normal`, `opencode` con `/impl-o:o` y `/auditar-o:o`, `s/d` sin comando), su `flujo`
 * (`impl` o `auditar`; `impl` sin comando), los minutos de `espera` de
 * AskUserQuestion y los `colgado` de comandos vencidos por timeout.
 */
export function consumoDe(sesion, desde, hasta) {
  const principal = leerJsonl(sesion)
  const roles = { sesion: { agentes: 0, ...tokensDe(principal, desde, hasta) } }
  const veredictos = []
  let asesor
  let hallazgos
  const frentes = new Set()
  for (const [i, { tipo, eventos }] of agentesDe(sesion, desde, hasta).entries()) {
    const rol = ROLES.find((r) => tipo.includes(r)) ?? 'otros'
    const t = tokensDe(eventos, desde, hasta)
    const acc = (roles[rol] ??= { agentes: 0, pedidos: 0, modelos: {}, tokens: { entrada: 0, leidos: 0, escritos: 0, salida: 0 } })
    acc.agentes++
    acc.pedidos += t.pedidos
    for (const [modelo, n] of Object.entries(t.modelos)) acc.modelos[modelo] = (acc.modelos[modelo] ?? 0) + n
    for (const k of Object.keys(acc.tokens)) acc.tokens[k] += t.tokens[k]
    if (rol === 'trabajador') {
      // Cada corrección de un frente escalado es otro trabajador con el mismo `FRENTE:`.
      const c = eventos.find((e) => e.type === 'user')?.message?.content
      const texto = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b) => b.type === 'text').map((b) => b.text).join('\n') : ''
      frentes.add(texto.match(/^FRENTE:\s*(\w+)/m)?.[1] ?? `sin-frente-${i}`)
    }
    if (rol === 'revisor') veredictos.push(respuestaDe(eventos, RE_VEREDICTO)?.match(RE_VEREDICTO)?.[1] ?? 'sin veredicto')
    if (rol === 'asesor') asesor = consejoDe(eventos)
    if (rol === 'verificador') hallazgos = hallazgosDe(eventos) ?? hallazgos
  }
  for (const r of Object.values(roles)) if (!Object.keys(r.modelos).length) delete r.modelos
  const comando = comandoDe(principal, desde)
  const pedido = comando ? (comando.flujo === 'auditar' ? pedidoDeAuditar(comando) : comando.args.trim()) : ''
  const modo = comando ? (MODOS[comando.skill] ?? 'normal') : 's/d'
  const espera = esperaDe(principal, desde, hasta).espera
  const colgado = colgadosDe(principal, desde, hasta)
  return { roles, veredictos, asesor, hallazgos, escalados: frentes.size, pedido, modo, flujo: comando?.flujo ?? 'impl', espera, colgado }
}

/** La versión de los plugins `impl-*` y `auditar-*`: la de su entrada en el marketplace del repo. */
function version() {
  try {
    // shortcut: lee el marketplace de la carpeta de arriba, así que da 's/d' si Claude Code corre la copia de la caché (`~/.claude/plugins/cache/qcc/impl-n/<versión>`, p. ej. instalado desde git); si pasa, guardar la versión dentro de qcc-flujos.
    const { plugins } = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../../.claude-plugin/marketplace.json', import.meta.url)), 'utf8'))
    return plugins.find((p) => p.source === './qcc-flujos').version
  } catch {
    return 's/d'
  }
}

/** Borra una ruta si `sirve` lo dice; si falla, sigue con las demás. */
function borrar(ruta, sirve = () => true) {
  try {
    if (sirve()) fs.rmSync(ruta, { force: true })
  } catch {}
}

/** Borra en `dir` lo que empieza por `prefijo` y tiene más de `VIDA_INICIO_MS`. */
function limpiarViejas(dir, prefijo = '', ahora = Date.now()) {
  try {
    for (const f of fs.readdirSync(dir)) {
      if (!f.startsWith(prefijo)) continue
      const archivo = path.join(dir, f)
      // En Windows copyFileSync conserva el mtime del índice; una copia en uso se mide por su <ms> del nombre.
      const creada = Number(f.startsWith(PREFIJO_INDICE) ? /-(\d+)(\.lock)?$/.exec(f)?.[1] : 0) || 0
      borrar(archivo, () => ahora - Math.max(fs.statSync(archivo).mtimeMs, creada) > VIDA_INICIO_MS)
    }
  } catch {}
}

/**
 * Imprime LÍMITES, BASE, MAPA, VERIFICAR, REGLAS, MEMORIA y los DESCARTES con `--descartes`, y anota la lectura inicial.
 * Si no puede escribirla, la borra para que `--fin` no lea una vieja y agrega `LECTURA: no (<motivo>)` al final.
 */
function inicio(argv) {
  const cwd = process.cwd()
  let raiz = cwd
  try {
    raiz = git(cwd, ['rev-parse', '--show-toplevel'])
  } catch {}
  const lectura = leer()
  const estado = estadoArbol(cwd)
  const base = estado.arbol ?? null
  limpiarViejas(dirInicio())
  limpiarViejas(os.tmpdir(), PREFIJO_INDICE)
  // El estado de opencode que dejó una corrida cortada de esta sesión no es de esta corrida.
  limpiarEstadoOpencode()
  let error
  try {
    fs.mkdirSync(dirInicio(), { recursive: true })
    fs.writeFileSync(rutaInicio(), JSON.stringify({ t: lectura.t, lectura, base, cwd, raiz, cuenta: configDe() }))
  } catch (e) {
    error = e.message
    borrar(rutaInicio())
  }
  const memoria = memoriaDe(cwd)
  console.log([
    lineaLimites(lectura),
    `BASE: ${base ?? `s/d (${estado.motivo})`}`,
    ...mapaDe(raiz, base),
    ...verificacionDe(raiz),
    reglasDe(raiz),
    `MEMORIA: ${memoria ?? 'ninguna'}`,
    ...(argv.includes('--descartes') ? [lineaDescartes(raiz, base)] : []),
    ...(error !== undefined ? [`LECTURA: no (${error})`] : []),
  ].join('\n'))
}

/**
 * Lo que dejó `trabajar.mjs` en esta sesión: `estados`, los de cada frente y rol (los `.json` que se dejan leer), y
 * `archivos`, todos los suyos.
 */
function estadosOpencode() {
  const prefijo = path.basename(prefijoOpencode())
  let archivos = []
  try {
    archivos = fs.readdirSync(dirInicio()).filter((f) => f.startsWith(prefijo)).map((f) => path.join(dirInicio(), f))
  } catch {}
  const estados = []
  for (const archivo of archivos) {
    if (archivo.endsWith('.json')) {
      try {
        const e = JSON.parse(fs.readFileSync(archivo, 'utf8'))
        if (e && typeof e === 'object' && !Array.isArray(e)) estados.push(e)
      } catch {}
    }
  }
  return { estados, archivos }
}

/**
 * Devuelve `{ datos, archivos }`: lo que gastaron los frentes y los roles de `trabajar.mjs` en esta sesión,
 * `{ agentes, pedidos, tokens, costo }`, o `undefined` sin estado (`/impl-n:n` y `/auditar-n:n`); y los archivos de estado,
 * que `fin` borra tras anotar la fila. Además `roles` (por rol, agentes, pedidos, tokens y costo), por el `rol` de cada
 * estado (`frente`, `explorador` o `inspector`).
 */
function opencodeDe() {
  const { estados, archivos } = estadosOpencode()
  if (!estados.length) return { datos: undefined, archivos }
  const r = { agentes: 0, pedidos: 0, tokens: { entrada: 0, leidos: 0, escritos: 0, salida: 0 }, costo: 0 }
  const roles = Object.create(null)
  for (const e of estados) {
    r.agentes++
    r.pedidos += num(e.pedidos)
    for (const k of Object.keys(r.tokens)) r.tokens[k] += num(e.tokens?.[k])
    r.costo += num(e.costo)
    if (typeof e.rol === 'string' && e.rol) {
      const acc = (roles[e.rol] ??= { agentes: 0, pedidos: 0, tokens: { entrada: 0, leidos: 0, escritos: 0, salida: 0 }, costo: 0 })
      acc.agentes += 1
      acc.pedidos += num(e.pedidos)
      for (const k of Object.keys(acc.tokens)) acc.tokens[k] += num(e.tokens?.[k])
      acc.costo += num(e.costo)
    }
  }
  const redondeo = (costo) => Math.round(costo * 1e6) / 1e6
  r.costo = redondeo(r.costo)
  for (const acc of Object.values(roles)) acc.costo = redondeo(acc.costo)
  if (Object.keys(roles).length) r.roles = roles
  return { datos: r, archivos }
}

/** Borra los archivos de estado de opencode de esta sesión que dejó una corrida cortada. */
function limpiarEstadoOpencode() {
  const prefijo = path.basename(prefijoOpencode())
  try {
    for (const f of fs.readdirSync(dirInicio())) {
      if (f.startsWith(prefijo)) borrar(path.join(dirInicio(), f))
    }
  } catch {}
}

/**
 * Las fallas del flujo en una línea, para la fila: sin viñetas, sin las líneas que dicen que no hubo («ninguna») y unidas
 * por « · ». `undefined`, que la fila no lleva, si no queda ninguna.
 */
export function fallasEnLinea(texto = '') {
  const lineas = texto.split(/\r?\n/).map((l) => l.replace(/^\s*[-*]\s+/, '').trim())
  return lineas.filter((l) => l && !/^(ninguna|ninguno|nada)\.?$/i.test(l)).join(' · ') || undefined
}

function fin(argv) {
  const i = argv.indexOf('--resultado')
  const resultado = i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : 's/d'
  const ini = leerInicio()
  const { datos: opencode, archivos: archivosOpencode } = opencodeDe()
  const estado = [rutaInicio(), ...(resultado.startsWith('DETENIDO') ? [] : [rutaSospechas()]), rutaDescartes(), ...archivosOpencode]
  const lectura = leer()
  const cuenta = ini?.cuenta ?? configDe()
  const limites = resumen(ini?.lectura, lectura)
  let partes
  if (ini) {
    try {
      partes = partesDe(limites, costosDeCuenta(cuenta, transcriptDe(ini), ini.t, lectura.t))
    } catch {}
  }
  const motivo = lectura.sinDato ?? (ini?.lectura?.sinDato && `al empezar, ${ini.lectura.sinDato}`)
  const sufijo = !ini ? ' (sin lectura inicial)' : !/\d %/.test(limites) && motivo ? ` (${motivo})` : ''
  console.log(`LÍMITES: ${partes ? lineaParte(limites, partes) : limites}${sufijo}`)
  if (!ini) {
    for (const f of estado) borrar(f)
    return
  }
  try {
    const sesion = transcriptDe(ini)
    const { roles, veredictos, asesor, hallazgos, escalados, pedido, modo, flujo, espera, colgado } = consumoDe(sesion, ini.t, lectura.t)
    // En /impl-o:o los trabajadores Opus salen solo de la escalada: cuenta los frentes distintos que escalaron.
    if (opencode) roles.opencode = { ...opencode, ...(flujo === 'impl' ? { escalados } : {}) }
    const fila = {
      v: 1,
      t: lectura.t,
      inicio: ini.t,
      minutos: Math.round((Date.parse(lectura.t) - Date.parse(ini.t)) / 600) / 100,
      ...(espera > 0 ? { espera } : {}),
      ...(colgado > 0 ? { colgado } : {}),
      raiz: ini.raiz,
      version: version(),
      sesion,
      pedido,
      modo,
      // El esfuerzo de la sesión: Claude Code lo pasa a los comandos de Bash en CLAUDE_EFFORT.
      esfuerzo: process.env.CLAUDE_EFFORT || 's/d',
      resultado,
      // Con `-p` (en los cuatro flujos), por stdin: como argumento, Git Bash reescribe
      // como ruta lo que empieza con `/` o trae `=/`.
      fallas: argv.includes('--fallas') ? fallasEnLinea(fs.readFileSync(0, 'utf8')) : undefined,
      limites,
      ...(partes ? { parte: partes } : {}),
      cuenta,
      // Segundos del snapshot en cada lectura, para ver de dónde salen los `s/d` (falta sin snapshot o roto).
      edad: { inicio: ini.lectura?.edad, fin: lectura.edad },
      roles,
      veredictos,
      asesor,
      hallazgos,
    }
    fs.mkdirSync(rutaRegistros(), { recursive: true })
    anexar(path.join(rutaRegistros(), flujo === 'auditar' ? 'auditar.jsonl' : 'impl.jsonl'), JSON.stringify(fila) + '\n')
    if (resultado.startsWith('COMPLETO')) {
      try {
        guardarVistos(ini)
      } catch (e) {
        console.log(`VISTOS: no (${e.message})`)
      }
    }
    for (const f of estado) borrar(f)
  } catch (e) {
    console.log(`REGISTRO: no (${e.message})`)
  }
}

/** El nombre de la carpeta del proyecto: la raíz del repo git o, fuera de uno, la del directorio actual. */
function nombreProyecto() {
  const cwd = process.cwd()
  try {
    return path.basename(git(cwd, ['rev-parse', '--show-toplevel']))
  } catch {
    return path.basename(cwd)
  }
}

/** La carpeta de los informes de /auditar del proyecto, `auditorias/<proyecto>/` junto a los registros. */
const dirInformes = () => path.resolve(path.dirname(rutaRegistros()), 'auditorias', nombreProyecto())
const rutaRegistroDescartes = () => path.join(dirInformes(), 'descartes.jsonl')

/** `Map` de la ruta de cada archivo del árbol `base` a su blob. */
const blobsDe = (cwd, base) => new Map(git(cwd, ['ls-tree', '-r', '-z', '--full-tree', base]).split('\0').filter(Boolean).map((l) => {
  const tab = l.indexOf('\t')
  return [l.slice(tab + 1), l.slice(0, tab).split(' ')[2]]
}))

/**
 * Un descarte del verificador, `ruta:línea — motivo`, como `{ texto, archivos }`: el texto con las rutas relativas a
 * `raiz` y el blob de cada archivo que cita, también en el motivo (el test o el llamador que lo justifica). Una ruta
 * abreviada vale si calza con un solo archivo. `undefined` si no nombra ninguno antes del motivo, o si una cita
 * `ruta:línea` no está en `blobs`: no se podría saber si cambió.
 */
export function descarteDe(linea, raiz, blobs) {
  const base = `${raiz.replace(/\\/g, '/').replace(/\/+$/, '')}/`
  const texto = linea.replace(/\\/g, '/').replace(new RegExp(base.replace(/[.*+?^${}()|[\]]/g, '\\$&'), 'gi'), '')
  const archivos = {}
  const corte = texto.indexOf(' — ')
  let propios = 0
  // Con línea, cualquier nombre (`Dockerfile:1`); sin ella, solo uno con extensión.
  for (const m of texto.matchAll(/([^\s`'"«»(),;:]+):\d|[^\s`'"«»(),;:]*\.\w+/g)) {
    const cita = (m[1] ?? m[0]).replace(/^\.\//, '')
    const calzan = blobs.has(cita) ? [cita] : [...blobs.keys()].filter((r) => r.endsWith(`/${cita}`))
    if (calzan.length === 1) {
      archivos[calzan[0]] = blobs.get(calzan[0])
      if (corte < 0 || m.index < corte) propios++
    } else if (m[1]) return undefined
  }
  return propios ? { texto, archivos } : undefined
}

/**
 * Suma a `descartes.jsonl` los descartes de la `respuesta` del verificador, menos los de motivo «fuera del pedido», que en
 * otra auditoría pueden ser del pedido.
 */
function guardarDescartes(respuesta, { raiz, base }) {
  if (!base) return
  const blobs = blobsDe(raiz, base)
  const seccion = respuesta.split(/^## Descartadas.*$/m)[1]?.split(/^## /m)[0] ?? ''
  const filas = [...seccion.matchAll(/^- (.+)$/gm)]
    .filter(([, l]) => !/(fuera|ajen[oa]s?) (del|al) pedido/i.test(l))
    .flatMap(([, l]) => descarteDe(l.trim(), raiz, blobs) ?? [])
  if (filas.length) anexar(rutaRegistroDescartes(), filas.map((f) => JSON.stringify(f) + '\n').join(''))
}

/**
 * Escribe en `rutaDescartes` los descartes del proyecto cuyos archivos citados tienen en `base` el mismo contenido y
 * devuelve la línea `DESCARTES:`. Comparar el blob separa también dos repos con el mismo nombre de carpeta.
 */
function lineaDescartes(raiz, base) {
  try {
    const filas = base ? leerJsonl(rutaRegistroDescartes()) : []
    const blobs = filas.length ? blobsDe(raiz, base) : undefined
    const vigentes = new Set(filas
      .filter((f) => typeof f?.texto === 'string' && f.archivos && typeof f.archivos === 'object' && Object.keys(f.archivos).length)
      .filter((f) => Object.entries(f.archivos).every(([r, b]) => blobs.get(r) === b))
      .map((f) => f.texto))
    if (vigentes.size) {
      fs.writeFileSync(rutaDescartes(), [...vigentes].map((t) => `- ${t}\n`).join(''))
      return `DESCARTES: ${rutaDescartes()} (${vigentes.size})`
    }
    fs.rmSync(rutaDescartes(), { force: true })
  } catch {}
  return 'DESCARTES: ninguno'
}

/** Los subagentes de la corrida en curso cuyo tipo nombra `rol`; `[]` sin lectura inicial. */
function agentesEnCurso(rol) {
  const ini = leerInicio()
  return ini ? agentesDe(transcriptDe(ini), ini.t, new Date().toISOString()).filter((a) => a.tipo.includes(rol)) : []
}

/**
 * Junta en `rutaSospechas` el bloque SOSPECHAS de cada inspector de la corrida, sin su NO MIRADO, para que el verificador
 * lo lea: los subagentes de Claude y, en `/auditar-o:o`, los de opencode, por la `respuesta` de su estado. Sin ningún
 * bloque borra el archivo viejo y los dos casos sin archivo imprimen `SOSPECHAS EN: s/d (<motivo>)`.
 */
function sospechas() {
  const inspectores = [
    ...agentesEnCurso('inspector').map(({ eventos }) => respuestaDe(eventos, RE_SOSPECHAS)),
    ...estadosOpencode().estados.filter((e) => e.rol === 'inspector').map((e) => (typeof e.respuesta === 'string' && RE_SOSPECHAS.test(e.respuesta) ? e.respuesta.slice(e.respuesta.search(RE_SOSPECHAS)) : undefined)),
  ]
  const bloques = inspectores.filter(Boolean).map(bloqueSospechas)
  const archivo = rutaSospechas()
  if (!bloques.length) {
    borrar(archivo)
    console.log('SOSPECHAS EN: s/d (ningún inspector con el bloque SOSPECHAS)')
    return
  }
  try {
    fs.writeFileSync(archivo, bloques.join('\n\n') + '\n')
  } catch (e) {
    console.log(`SOSPECHAS EN: s/d (${e.message})`)
    return
  }
  console.log(`SOSPECHAS EN: ${archivo}\nBLOQUES: ${bloques.length} de ${inspectores.length} inspectores`)
}

/** Si `ruta` está en `carpeta`, con los nombres del MAPA: `docs/` es todo lo de adentro y `src/*`, solo sus archivos sueltos. */
function estaEn(ruta, carpeta) {
  const c = carpeta.replace(/\\/g, '/').replace(/^\.\//, '')
  if (c.endsWith('*')) return ruta.startsWith(c.slice(0, -1)) && !ruta.slice(c.length - 1).includes('/')
  const dir = c.replace(/\/+$/, '')
  return !dir || dir === '.' || ruta === dir || ruta.startsWith(`${dir}/`)
}

/**
 * Lo que `--cambios` deja fuera si `--con` no lo nombra; un archivo es de la primera clase que calza. Un SVG va con los
 * estilos: los inspectores de opencode no los leen.
 */
const CLASES = {
  tests: /(?:^|\/)(?:tests?|__tests__|e2e)\/|[._](?:test|spec)\.(?!json|ya?ml)\w+$|(?:^|\/)test_[^/]*\.py$/i,
  documentos: /\.(?:mdx?|markdown|rst|adoc|txt)$/i,
  estilos: /\.(?:css|scss|sass|less|svg)$/i,
  especificaciones: /\.(?:json[c5]?|ya?ml)$/i,
}
const claseDe = (ruta) => Object.keys(CLASES).find((c) => CLASES[c].test(ruta))

/** Lo que miró cada auditoría de `/auditar-o:o`, `{ pedido, archivos: { <ruta>: <blob> } }` por línea. */
const rutaVistos = () => path.join(dirInformes(), 'vistos.jsonl')

/**
 * Imprime `CAMBIOS:`, `FUERA:` y el MAPA de los archivos que ninguna auditoría del mismo pedido literal miró con su
 * contenido actual, y deja ese alcance en la lectura inicial. Con `--todo` en el comando, o sin pedido en el transcript,
 * van todos. Comparar el blob, como en los descartes, vale con cambios sin commit y separa dos repos con el mismo nombre.
 */
function cambios(argv) {
  const i = argv.indexOf('--con')
  const con = i < 0 ? [] : (argv[i + 1] ?? '').split(',')
  if (con.some((c) => !Object.hasOwn(CLASES, c))) {
    console.error(`--con lleva clases separadas por comas: ${Object.keys(CLASES).join(', ')}`)
    process.exitCode = 2
    return
  }
  const ini = leerInicio()
  if (!ini?.base) {
    console.log(`CAMBIOS: s/d (${ini ? 'sin git' : 'sin lectura inicial'})`)
    return
  }
  try {
    const pedido = pedidoDe()
    const todo = pideTodo(ini)
    const blobs = blobsDe(ini.raiz, ini.base)
    const vistos = new Set(!pedido || todo ? [] : leerJsonl(rutaVistos())
      .filter((v) => v.pedido === pedido && v.archivos && typeof v.archivos === 'object')
      .flatMap((v) => Object.entries(v.archivos).map(([r, b]) => `${b} ${r}`)))
    const fuera = {}
    const candidatas = filasDe(ini.raiz, ini.base).filter((f) => {
      if (!(f.lineas > 0)) return false
      const clase = claseDe(f.ruta)
      if (!clase || con.includes(clase)) return true
      fuera[clase] = (fuera[clase] ?? 0) + 1
      return false
    })
    const filas = candidatas.filter((f) => !vistos.has(`${blobs.get(f.ruta)} ${f.ruta}`))
    fs.writeFileSync(rutaInicio(), JSON.stringify({ ...ini, alcance: { pedido, archivos: filas.map((f) => f.ruta) } }))
    const motivo = !pedido ? 'sin el pedido en el transcript: van todos'
      : todo ? '--todo: van todos'
      : !vistos.size ? 'ninguna auditoría anterior de este pedido: van todos'
      : `${candidatas.length - filas.length} sin cambios desde que otra auditoría de este pedido los miró`
    console.log([
      `CAMBIOS: ${filas.length || 'ninguno'} de ${candidatas.length} archivos (${motivo})`,
      `FUERA: ${Object.entries(fuera).map(([c, n]) => `${c} ${n}`).join(' · ') || 'nada'}`,
      ...(filas.length ? mapa(filas) : []),
    ].join('\n'))
  } catch (e) {
    console.log(`CAMBIOS: s/d (${motivoGit(e)})`)
  }
}

/**
 * De `hechas` (las áreas terminadas de la cola), las rutas de `filas` que un inspector miró enteras. Ante la duda, no
 * miradas: no cuenta un área sin respuesta, con una parte del `ÁREA` que no es una ruta, una carpeta (`src/`, `src/*`) o
 * un rango (`ruta:1-900`) de `filas`, o con cualquier línea en NO MIRADO, que es texto libre y no se interpreta. Un
 * archivo cuenta si lo miró otra área que cuenta y, repartido en rangos, si los de las áreas que cuentan lo cubren.
 */
export function miradosDe(hechas, filas) {
  const enteros = new Set()
  const rangos = new Map()
  for (const { area, motivo, noMirado } of hechas) {
    if (motivo || typeof area !== 'string' || !Array.isArray(noMirado) || noMirado.length) continue
    const partes = area.split(',').map((p) => p.trim()).filter(Boolean).map((p) => {
      const [, ruta, desde, hasta] = p.match(/^(.+):(\d+)-(\d+)$/) ?? [, p]
      return { rutas: filas.filter((f) => (desde ? f.ruta === ruta : estaEn(f.ruta, ruta))).map((f) => f.ruta), desde: Number(desde), hasta: Number(hasta) }
    })
    if (partes.some((p) => !p.rutas.length)) continue
    for (const { rutas, desde, hasta } of partes) {
      for (const r of rutas) {
        if (Number.isNaN(desde)) enteros.add(r)
        else rangos.set(r, [...(rangos.get(r) ?? []), [desde, hasta]])
      }
    }
  }
  for (const { ruta, lineas } of filas) {
    let fin = 0
    for (const [desde, hasta] of (rangos.get(ruta) ?? []).sort(([a], [b]) => a - b)) if (desde <= fin + 1) fin = Math.max(fin, hasta)
    if (fin >= lineas) enteros.add(ruta)
  }
  return [...enteros]
}

/**
 * Suma a `vistos.jsonl` lo que la cola de la corrida miró del alcance de `--cambios`; sin él o sin pedido, nada. Una
 * respuesta sin su título NO MIRADO está cortada o fuera de formato, así que su área no cuenta.
 */
function guardarVistos({ raiz, base, alcance }) {
  const estado = `${prefijoOpencode()}cola.estado`
  if (!alcance?.pedido || !fs.existsSync(estado)) return
  const { hechas } = JSON.parse(fs.readFileSync(estado, 'utf8'))
  const suyos = new Set(alcance.archivos)
  const enteras = new Set(estadosOpencode().estados.filter((e) => e.rol === 'inspector' && RE_TITULO_NO_MIRADO.test(e.respuesta ?? '')).map((e) => e.frente))
  const mirados = miradosDe(hechas.filter((h) => enteras.has(h.id)), filasDe(raiz, base)).filter((r) => suyos.has(r))
  if (!mirados.length) return
  const blobs = blobsDe(raiz, base)
  fs.mkdirSync(dirInformes(), { recursive: true })
  anexar(rutaVistos(), JSON.stringify({ pedido: alcance.pedido, archivos: Object.fromEntries(mirados.map((r) => [r, blobs.get(r)])) }) + '\n')
}

/**
 * Imprime `<líneas> <ruta>` de los archivos de texto de la `BASE` de la corrida o, tras `--cambios`, de su alcance, solo los
 * de `carpetas` si las hay.
 */
function archivos(carpetas) {
  const ini = leerInicio()
  if (!ini?.base) {
    console.log(`ARCHIVOS: s/d (${ini ? 'sin git' : 'sin lectura inicial'})`)
    return
  }
  let filas
  try {
    filas = filasDe(ini.raiz, ini.base)
  } catch {
    console.log(`ARCHIVOS: s/d (git falló con ${ini.base})`)
    return
  }
  const alcance = ini.alcance && new Set(ini.alcance.archivos)
  filas = filas.filter((f) => f.lineas > 0 && (!alcance || alcance.has(f.ruta)) && (!carpetas.length || carpetas.some((c) => estaEn(f.ruta, c))))
  console.log(filas.length ? filas.map((f) => `${f.lineas} ${f.ruta}`).join('\n') : 'ARCHIVOS: ninguno')
}

/**
 * El informe de /auditar, `auditorias/<proyecto>/<AAAA-MM-DD_HHMM>_<sesión>.md` junto a los registros y fuera del
 * repo, con la fecha y la hora locales y los 8 primeros caracteres del id de la sesión, para que dos auditorías del mismo
 * minuto no se pisen. Imprime su ruta y, con `--areas`, lo escribe con el pedido, la respuesta del último verificador de la
 * corrida que trae `CONTEOS:` y las áreas no miradas de stdin; si no puede, imprime `SIN ESCRIBIR: <motivo>`. Con el
 * informe escrito guarda sus descartes (`guardarDescartes`); si no puede, `DESCARTES: no (<motivo>)`. Sin `--areas` no
 * crea nada.
 */
function informe(argv) {
  const ahora = new Date()
  const dos = (n) => String(n).padStart(2, '0')
  const fecha = `${ahora.getFullYear()}-${dos(ahora.getMonth() + 1)}-${dos(ahora.getDate())}_${dos(ahora.getHours())}${dos(ahora.getMinutes())}`
  const ruta = path.join(dirInformes(), `${fecha}_${sesionId().slice(0, 8)}.md`)
  console.log(`INFORME: ${ruta}`)
  if (!argv.includes('--areas')) return
  let respuesta
  try {
    respuesta = agentesEnCurso('verificador').map(({ eventos }) => respuestaDe(eventos, RE_CONTEOS)).findLast(Boolean)
    if (!respuesta) throw new Error('ningún verificador con CONTEOS')
    const areas = fs.readFileSync(0, 'utf8').trim() || '- ninguna'
    fs.mkdirSync(path.dirname(ruta), { recursive: true })
    fs.writeFileSync(ruta, `# Auditoría de ${nombreProyecto()} · ${fecha}\n\nPedido: ${pedidoDe() || 's/d'}\n\n${respuesta}\n\n## Áreas no miradas\n${areas}\n`)
  } catch (e) {
    console.log(`SIN ESCRIBIR: ${e.message}`)
    return
  }
  try {
    guardarDescartes(respuesta, leerInicio())
  } catch (e) {
    console.log(`DESCARTES: no (${e.message})`)
  }
}

function main(argv) {
  const opcion = argv[0]
  // El árbol de `--diff`: el primer argumento hex antes de `--`, en cualquier posición.
  const rutas = argv.indexOf('--')
  const arbol = argv.findIndex((a, i) => i > 0 && (rutas < 0 || i < rutas) && /^[0-9a-f]{7,64}$/.test(a))
  if (opcion === '--inicio') inicio(argv)
  else if (opcion === '--fin') fin(argv.slice(1))
  else if (opcion === '--cambios') cambios(argv)
  else if (opcion === '--archivos') archivos(argv.slice(1))
  else if (opcion === '--sospechas') sospechas()
  else if (opcion === '--informe') informe(argv)
  else if (opcion === '--arbol') {
    const estado = estadoArbol()
    console.log(estado.arbol ?? `s/d (${estado.motivo})`)
  } else if (opcion === '--diff' && arbol > 0) {
    const estado = estadoArbol()
    if (!estado.arbol) {
      console.error(estado.motivo)
      process.exitCode = 1
      return
    }
    const ahora = estado.arbol
    try {
      process.stdout.write(execFileSync('git', ['diff', argv[arbol], ahora, ...argv.slice(1).filter((_, i) => i + 1 !== arbol)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }))
    } catch (e) {
      console.error(`git diff falló con ${argv[arbol]}: ${motivoGit(e)}`)
      process.exitCode = 1
    }
  } else {
    console.error('uso: corrida.mjs --inicio [--descartes] | --arbol | --diff <árbol> [--stat] [-- <rutas>] | --fin [--resultado <r>] [--fallas < fallas] | --cambios [--con <clase,…>] | --archivos [carpetas] | --sospechas | --informe [--areas < áreas]')
    if (opcion === '--diff') console.error('--diff: falta el árbol: el hash de BASE o el que da --arbol, antes de «--»')
    process.exitCode = 2
  }
}

if (esPrincipal(import.meta.url)) main(process.argv.slice(2))
