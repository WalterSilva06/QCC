#!/usr/bin/env node
// Hace los commits de /commit a partir de la respuesta del agente qcc-generador-commit.
// Uso: node commitear.mjs --modo <push|solo|rama> [--anidados] [--repo <ruta>] [--archivo <ruta>]   (sin --archivo, la respuesta va por stdin)
//      node commitear.mjs --anidados   (imprime los repos git anidados con cambios o cuyo `git status` falla, uno por línea, o «ninguno»)
// Con --repo, todo corre en ese repo anidado (una carpeta con su propio `.git` ignorada o dentro de una ignorada, ver
// reposAnidados en solo-git.mjs).
// Con --anidados junto a --modo, la salida termina avisando los repos anidados que quedan con cambios o cuyo `git status`
// falla, uno por línea, para que el agente siga con ellos.
// Con un merge, cherry-pick, revert o rebase a medias, o archivos en conflicto, no toca git: el reset lo cancelaría.
// Si no, crea la rama (modo rama), saca todo de stage, agrega y commitea cada grupo con su mensaje exacto (lo sacado
// del índice con git rm --cached vuelve a salir en su grupo, también desde una subcarpeta; el origen de un renombre
// que se volvió a crear con otro contenido entra con ese contenido y un aviso, salvo que sea un secreto o esté ignorado
// por git, que quedan sin versionar; y un archivo agregado al stage que no está en disco no frena la corrida), antes de
// cada commit comprueba que en stage no haya archivos ajenos al grupo (si un hook u otro proceso los agregó, sale con 1 y
// los nombra) y, tras commitear, revisa que el commit no lleve un secreto ni un EXCLUIDO (si un hook pre-commit los agregó,
// sale con 1 sin más commits ni push, nombra las rutas y dice cómo deshacerlo), corta en
// el primer fallo (sin ningún commit hecho, el stage y la rama vuelven a como estaban), revisa lo que quedó sin commit, hace el push
// (salvo modo solo), imprime el cierre —que, si el push falla, avisa que los commits quedaron en local y da el comando para subirlos— y anota la corrida en registros/commit.jsonl. Antes de tocar el índice toma la marca `qcc-commit.json` en el `.git` del repo: otra corrida simultánea sale con 1 sin tocar git; si la anterior se cortó, la siguiente avisa del stage que quedó en la marca (con el comando para devolverlo si HEAD no cambió) y la borra al terminar. Nunca agrega rutas de EXCLUIDOS, archivos con nombre de secreto, un .npmrc con un
// token literal (esSecreto) ni otro repo git sin ignorar que no esté en `.gitmodules`, ni atribuciones, en las viñetas ni en el resumen. Sale con 0 si todo salió bien, 1 si falló
// un paso de git, `git status` al comprobar «sin cambios», al comprobar una respuesta solo con EXCLUIDOS o al revisar lo que quedó sin commit, una entrada de EXCLUIDOS no existe o un commit lleva un secreto o un EXCLUIDO, hay otro /commit corriendo en el repo o se perdió el stage por una corrida cortada con HEAD sin cambios, y 2 si el uso o la respuesta no sirven (también si el agente dice
// «sin cambios» y quedan archivos sin commit, o si la respuesta trae solo EXCLUIDOS y quedan archivos sin commit; en esos casos no toca git ni el stage ni los archivos).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { esNombreSecreto, esPrincipal, esRepoAnidado, normalizarRuta, reposAnidados } from './solo-git.mjs'

const MODOS = ['push', 'solo', 'rama']
const USO = 'Uso: node commitear.mjs --modo <push|solo|rama> [--anidados] [--repo <ruta>] [--archivo <ruta>] (sin --archivo, la respuesta va por stdin), o node commitear.mjs --anidados'
const TOPE_VINETA = 72
const ATRIBUCION = /co-authored-by|generated with \[?claude|claude\.ai\/code|claude-session/i
const RAMA_VALIDA = /^\w[\w./-]*$/
const NINGUNA = /^ningun[ao]\.?$/i
// shortcut: un pid reutilizado por otro proceso bloquea como mucho una hora.
const MARCA_VIEJA_MS = 60 * 60 * 1000
/** Los registros compartidos entre cuentas, los mismos de /impl (`FLUJOS_REGISTROS` lo cambia). */
const rutaRegistros = () => process.env.FLUJOS_REGISTROS || path.join(os.homedir(), '.claude', 'flujos', 'registros')

/**
 * Lee la respuesta del agente: si no hay cambios, la rama, los commits, los excluidos y la nota.
 * Tolera cercos de código, CRLF y «ninguna»/«ninguno» en la misma línea o en la siguiente, el primer valor de una
 * lista en la misma línea que su clave y, en DESCRIPCIÓN y EXCLUIDOS, líneas sin «- ».
 * La lista de EXCLUIDOS solo la cierra una clave con «:» o `COMMIT <n>`: otra línea es una entrada, aunque empiece como una clave.
 * @param {string} texto
 * @returns {{ sinCambios: boolean, rama: string | null, commits: { archivos: string[], resumen: string, vinetas: string[] }[], excluidos: string[], nota: string | null }}
 */
export function leerRespuesta(texto) {
  const r = { sinCambios: false, rama: null, commits: [], excluidos: [], nota: null }
  let lista = null
  let clave = ''
  for (const crudo of texto.split(/\r?\n/)) {
    const linea = crudo.trim()
    if (linea === '' || linea.startsWith('```')) continue
    const m = linea.match(/^(ALCANCE|RAMA|COMMIT|ARCHIVOS|RESUMEN|DESCRIPCI[ÓO]N|EXCLUIDOS|NOTA)\b:?\s*(.*)$/)
    // En EXCLUIDOS, `NOTA interna.md` es una ruta: tomarla por clave commitearía lo excluido.
    if (!m || (clave === 'EXCLUIDOS' && linea[m[1].length] !== ':' && !/^COMMIT\s+\d+$/.test(linea))) {
      if (clave === 'NOTA') r.nota = `${r.nota ?? ''} ${linea}`.trim()
      else if (lista && linea.startsWith('- ')) lista.push(linea.slice(2).trim())
      // Una viñeta partida en dos líneas: la continuación se une a la anterior.
      // Sin viñeta previa, la línea abre una (el agente no puso «- »).
      else if (lista && clave.startsWith('DESCRIPCI') && !NINGUNA.test(linea)) {
        if (lista.length) lista[lista.length - 1] += ` ${linea}`
        else lista.push(linea)
      }
      else if (lista && clave === 'EXCLUIDOS' && !NINGUNA.test(linea)) lista.push(linea)
      continue
    }
    clave = m[1]
    const resto = m[2].trim()
    const actual = r.commits.at(-1)
    lista = null
    if (clave === 'ALCANCE') r.sinCambios = /sin cambios/i.test(resto)
    else if (clave === 'RAMA') r.rama = resto.split(/\s+/)[0] || null
    else if (clave === 'COMMIT') r.commits.push({ archivos: [], resumen: '', vinetas: [] })
    else if (clave === 'ARCHIVOS') lista = actual?.archivos ?? null
    else if (clave === 'RESUMEN' && actual) actual.resumen = resto
    else if (clave === 'EXCLUIDOS') lista = r.excluidos
    else if (clave === 'NOTA') r.nota = resto
    else if (clave.startsWith('DESCRIPCI')) lista = actual?.vinetas ?? null
    // El primer valor en la misma línea que su clave: `DESCRIPCIÓN: - Primera`, `ARCHIVOS: a.js`.
    if (lista && resto && !NINGUNA.test(resto)) lista.push(resto.replace(/^- +/, ''))
  }
  return r
}

/**
 * El mensaje de un commit: resumen y, si hay viñetas, una línea en blanco y las viñetas.
 * @param {{ resumen: string, vinetas: string[] }} commit
 * @returns {string}
 */
export function mensajeDe(commit) {
  if (!commit.vinetas.length) return `${commit.resumen}\n`
  return `${commit.resumen}\n\n${commit.vinetas.map((v) => `- ${v}`).join('\n')}\n`
}

/** Un token literal en un `.npmrc`: ni vacío ni una variable (`${NPM_TOKEN}`, con o sin comillas). */
const TOKEN_NPM = /_(?:authToken|auth|password)[ \t]*=[ \t]*(?!["']?\$\{)\S/

/** Si la ruta es un `.npmrc` que trae un token literal. Si no está en disco (un borrado), no. */
function esNpmrcConToken(ruta) {
  if (path.posix.basename(ruta).toLowerCase() !== '.npmrc') return false
  try {
    return TOKEN_NPM.test(fs.readFileSync(ruta, 'utf8'))
  } catch {
    return false
  }
}

/** Si el contenido de la ruta no se commitea por ser un secreto: por su nombre o, en un `.npmrc`, por su contenido. */
const esSecreto = (ruta) => esNombreSecreto(ruta) || esNpmrcConToken(ruta)

const absoluta = (ruta) => normalizarRuta(path.resolve(ruta))

/**
 * Si la ruta está en `excluidos` o dentro de una de sus entradas. Cada entrada vale como archivo y como carpeta, con o sin barra final,
 * y se compara por la ruta a la que apunta, no por cómo está escrita.
 * @param {string} ruta
 * @param {string[]} excluidos
 * @returns {boolean}
 */
const estaExcluida = (ruta, excluidos) => {
  const r = absoluta(ruta)
  return excluidos.some((e) => {
    const base = absoluta(e)
    return r === base || r.startsWith(base + '/')
  })
}

/**
 * Si una entrada de EXCLUIDOS, sola o con una nota final ` (…)`, nombra un secreto que ya queda fuera por su nombre. Una ruta con
 * otros signos o una entrada que menciona una plantilla de `.env` puede referirse a un archivo que entraría al commit: no cuenta.
 * @param {string} entrada
 * @returns {boolean}
 */
function esSecretoExcluido(entrada) {
  const ruta = entrada.replace(/\s+\([^()]*\)$/, '')
  return /^[\p{L}\p{N}._/-]+$/u.test(ruta) && esNombreSecreto(ruta) && !/\.env\.(?:example|sample|template)/i.test(entrada)
}

/**
 * Corre git sin shell. Con el tope por defecto de Node (1 MiB), una lista larga de rutas o un hook que imprime mucho mataría a git a mitad del paso.
 * @param {string[]} args
 * @param {string} [input]
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {{ ok: boolean, status: number | null, stdout: string, salida: string }}
 */
function git(args, input, env) {
  const r = spawnSync('git', args, { encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024, env })
  const salida = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() || (r.error?.message ?? '')
  return { ok: r.status === 0, status: r.status, stdout: r.stdout ?? '', salida }
}

/** Opciones que hacen que git lea las rutas de stdin, una por NUL: no hay tope de línea de comandos. */
const RUTAS_POR_STDIN = ['--pathspec-from-file=-', '--pathspec-file-nul']

/** Las rutas separadas por NUL, como las lee `RUTAS_POR_STDIN`. */
const porNul = (rutas) => rutas.map((ruta) => `${ruta}\0`).join('')

/** Rutas por llamada a `git ls-files`, que no lee rutas de stdin: en tandas no pasa del tope de línea de comandos de Windows. */
const TANDA = 100

/**
 * Las rutas de `git ls-files -z` (versionadas; con `nuevos`, nuevas no ignoradas; con `ignorados`, nuevas ignoradas) que
 * caen en `rutas`, sin repetir.
 */
function listar(rutas, nuevos, ignorados = false) {
  const extra = ignorados ? ['-o', '-i', '--exclude-standard'] : nuevos ? ['-o', '--exclude-standard'] : []
  const todas = new Set()
  for (let i = 0; i < rutas.length; i += TANDA) {
    const r = git(['--literal-pathspecs', 'ls-files', '-z', ...extra, '--', ...rutas.slice(i, i + TANDA)])
    if (!r.ok) throw new Error(r.salida)
    for (const f of r.stdout.split('\0')) if (f) todas.add(f)
  }
  return [...todas]
}

/**
 * Pasa rutas relativas a la raíz del repo a relativas al cwd.
 * @param {string[]} rutas
 * @returns {string[]}
 */
function relativas(rutas) {
  // Sin trim(): el nombre de una carpeta puede llevar espacios.
  const prefijo = git(['rev-parse', '--show-prefix']).stdout.replace(/\r?\n$/, '')
  return prefijo ? rutas.map((f) => path.posix.relative(prefijo, f)) : rutas
}

/**
 * Las rutas en stage de todo el repo que pasan `--diff-filter`, relativas al cwd. Un renombre sale como borrado y
 * agregado; con `-M` en `renombres`, no sale en ninguno de los dos.
 * @param {string} filtro
 * @param {'--no-renames' | '-M'} [renombres]
 * @returns {string[]}
 */
function enStage(filtro, renombres = '--no-renames') {
  const rutas = git(['diff', '--cached', '--name-only', '--no-relative', renombres, `--diff-filter=${filtro}`, '-z']).stdout.split('\0').filter(Boolean)
  return relativas(rutas)
}

/** Lo que git deja a medias y un `git reset` cancelaría, por su marca en `.git`. */
const EN_CURSO = { MERGE_HEAD: 'merge', CHERRY_PICK_HEAD: 'cherry-pick', REVERT_HEAD: 'revert', 'rebase-merge': 'rebase', 'rebase-apply': 'rebase o am' }

/** Qué operación de git está a medias (o «archivos en conflicto»), o null si ninguna. */
function operacionEnCurso() {
  const marcas = Object.keys(EN_CURSO)
  const rutas = git(['rev-parse', ...marcas.flatMap((m) => ['--git-path', m])]).stdout.split(/\r?\n/)
  const marca = marcas.find((m, i) => rutas[i] && fs.existsSync(rutas[i]))
  if (marca) return `${EN_CURSO[marca]} en curso`
  return git(['ls-files', '-u']).stdout.trim() ? 'archivos en conflicto' : null
}

/** El error de otra corrida viva en el repo, con la ruta de su marca. */
const errorCorridaViva = (ruta) => `otro /commit está corriendo en este repo: espera a que termine y corre /commit de nuevo (no toqué git). Si no hay ninguno, borra ${ruta}`

/**
 * Toma la marca de corrida del repo, `qcc-commit.json` en su `.git`. Si hay otra corrida viva o una operación a medias,
 * o si la corrida anterior se cortó con stage perdido, devuelve el error o el aviso sin tocar git.
 * @returns {{ ruta: string | null, error?: string, aviso?: string }}
 */
function tomarMarca() {
  const r = git(['rev-parse', '--git-path', 'qcc-commit.json'])
  // Sin trim(): la ruta puede llevar espacios; solo se quita el salto final.
  const salida = r.stdout.replace(/\r?\n$/, '')
  if (!r.ok || !salida) return { ruta: null }
  const ruta = path.resolve(process.cwd(), salida)
  const crear = () => {
    try {
      fs.writeFileSync(ruta, JSON.stringify({ pid: process.pid }), { flag: 'wx' })
      return null
    } catch (e) {
      if (e.code === 'EEXIST') return errorCorridaViva(ruta)
      return `no pude crear ${ruta}: ${e.message}`
    }
  }
  const borrar = () => {
    try {
      fs.rmSync(ruta, { force: true })
    } catch {}
  }
  try {
    fs.writeFileSync(ruta, JSON.stringify({ pid: process.pid }), { flag: 'wx' })
    return { ruta }
  } catch (e) {
    if (e.code !== 'EEXIST') return { ruta, error: `no pude crear ${ruta}: ${e.message}` }
  }
  let marca = null
  try {
    marca = JSON.parse(fs.readFileSync(ruta, 'utf8'))
  } catch {
    marca = null
  }
  let edad
  try {
    edad = Date.now() - fs.statSync(ruta).mtimeMs
  } catch (e) {
    if (e.code !== 'ENOENT') return { ruta, error: `no pude leer ${ruta}: ${e.message}` }
    const error = crear()
    if (error) return { ruta, error }
    return { ruta }
  }
  const pid = marca && typeof marca === 'object' ? marca.pid : null
  let vivo = false
  if (marca && typeof marca === 'object' && typeof pid === 'number') {
    try {
      process.kill(pid, 0)
      vivo = true
    } catch (e) {
      vivo = e.code === 'EPERM'
    }
  }
  const viva = edad < MARCA_VIEJA_MS && (!marca || typeof marca !== 'object' || vivo)
  if (viva) return { ruta, error: errorCorridaViva(ruta) }
  const enCurso = operacionEnCurso()
  if (enCurso) return { ruta, error: `${enCurso}: termínalo o cancélalo y corre /commit de nuevo (no toqué git)` }
  const HEX = /^[0-9a-f]{40,64}$/
  const stage = marca && typeof marca.stage === 'string' && HEX.test(marca.stage) ? marca.stage : null
  const headGuardado = marca && typeof marca.head === 'string' && HEX.test(marca.head) ? marca.head : null
  const rev = git(['rev-parse', '--verify', '-q', 'HEAD'])
  const headActual = rev.ok ? rev.stdout.trim() : null
  let perdido = false
  if (stage && git(['cat-file', '-e', stage]).ok) {
    const arbol = git(['write-tree'])
    if (!arbol.ok) return { ruta, error: `la corrida anterior de /commit se cortó y no pude comparar tu stage (${arbol.salida}): resuélvelo y corre /commit de nuevo (no toqué git)` }
    if (arbol.stdout.trim() !== stage) {
      if (headGuardado) perdido = git(['diff', '--quiet', headGuardado, stage]).status === 1
      else perdido = git(['ls-tree', stage]).stdout.trim() !== ''
    }
  }
  const ramaActual = git(['symbolic-ref', '-q', 'HEAD']).stdout.trim()
  const ramaGuardada = marca && typeof marca.rama === 'string' && marca.rama ? marca.rama : null
  const sufijoRama = ramaGuardada && ramaGuardada !== ramaActual ? `; esa corrida partió de la rama ${ramaGuardada.replace(/^refs\/heads\//, '')}` : ''
  if (perdido && headActual === headGuardado) {
    borrar()
    return { ruta, error: `la corrida anterior de /commit se cortó y tu stage se perdió: devuélvelo en ${process.cwd()} con git read-tree -m -i ${stage} y corre /commit de nuevo; si no lo necesitas, corre /commit otra vez (no toqué git)${sufijoRama}` }
  }
  if (perdido) {
    borrar()
    const error = crear()
    if (error) return { ruta, error }
    const ver = headGuardado ? `git diff ${headGuardado} ${stage}` : `git ls-tree -r ${stage}`
    return { ruta, aviso: `la corrida anterior de /commit se cortó y HEAD ya cambió: lo que tenías en stage se ve con ${ver}${sufijoRama}` }
  }
  borrar()
  const error = crear()
  if (error) return { ruta, error }
  return { ruta }
}

/**
 * Las rutas de los submódulos declarados en `.gitmodules` del repo, relativas al cwd y con `/`.
 * @returns {string[]}
 */
function submodulos() {
  const raiz = git(['rev-parse', '--show-toplevel']).stdout.trim()
  if (!raiz) return []
  const r = git(['config', '-z', '-f', path.join(raiz, '.gitmodules'), '--get-regexp', '\\.path$'])
  if (!r.ok) return []
  const cwd = fs.realpathSync.native(process.cwd())
  const real = fs.realpathSync.native(raiz)
  return r.stdout.split('\0').filter(Boolean).map((entrada) => {
    const valor = entrada.slice(entrada.indexOf('\n') + 1)
    return path.relative(cwd, path.resolve(real, valor)).split(path.sep).join('/')
  })
}

/**
 * Abre las rutas de un grupo en archivos versionados y nuevos, sin los excluidos ni los que tienen nombre de secreto. Un
 * renombre en stage llega como `viejo -> nuevo`, igual que en `git status`, y se abre en sus dos rutas salvo que la ruta
 * entera exista en disco. Una carpeta vieja junto a su carpeta nueva (`viejo/` y `nuevo/`) abre todo lo borrado y todo lo
 * agregado, que git muestra como renombres. Los nuevos que son otro repo git sin ignorar (terminan en `/`) y no están en
 * `.gitmodules` salen en `repos`, no en `nuevos`. Un secreto borrado o sacado del índice (`sinSeguir`) sí entra: su
 * commit no agrega contenido, lo deja de versionar. Una ruta agregada al índice que no está en disco (`yaBorrados`), o
 * una carpeta que contiene alguna, no cuenta en `faltan`. Los `forzados` (ignorados que estaban en stage con `git add -f`)
 * entran en `nuevos` si caen en una ruta pedida, salvo que sean un secreto o estén excluidos.
 * @param {string[]} archivos
 * @param {string[]} excluidos
 * @param {string[]} sinSeguir
 * @param {string[]} yaBorrados
 * @param {string[]} forzados
 * @returns {{ versionados: string[], nuevos: string[], repos: string[], sacados: string[], faltan: string[] }}
 */
function abrir(archivos, excluidos, sinSeguir, yaBorrados, forzados) {
  const rutas = archivos.flatMap((a) => (fs.existsSync(a) ? [a] : a.split(' -> ')))
  const fuera = (f) => (esSecreto(f) && fs.existsSync(f) && !sinSeguir.includes(f)) || estaExcluida(f, excluidos)
  const sacados = rutas.filter(fuera)
  const pedidas = rutas.filter((a) => !sacados.includes(a))
  if (!pedidas.length) return { versionados: [], nuevos: [], repos: [], sacados, faltan: [] }
  const cae = (f, a) => f === a || f.startsWith(a.endsWith('/') ? a : a + '/')
  const todos = { versionados: listar(pedidas, false), nuevos: [...new Set([...listar(pedidas, true), ...forzados.filter((f) => pedidas.some((a) => cae(f, a)))])] }
  const declarados = new Set(submodulos())
  const repos = todos.nuevos.filter((f) => f.endsWith('/') && !declarados.has(f.slice(0, -1)) && !fuera(f))
  const nuevos = todos.nuevos.filter((f) => !fuera(f) && !repos.includes(f))
  // Un secreto que no está en disco ni versionado no frena la corrida: no hay nada que commitear. Un repo separado cuenta como encontrado.
  const faltan = pedidas.filter((a) => !esSecreto(a) && !todos.versionados.some((f) => cae(f, a)) && !todos.nuevos.some((f) => cae(f, a)) && !yaBorrados.some((f) => cae(f, a)))
  for (const f of [...todos.versionados, ...todos.nuevos]) if (fuera(f) && !sacados.includes(f)) sacados.push(f)
  return { versionados: todos.versionados.filter((f) => !fuera(f)), nuevos, repos, sacados, faltan }
}

/**
 * Lee `git status --short -uall` sin colores ni línea de rama y con rutas relativas al cwd: ok y salida de git, y las
 * rutas sin el código de estado ni comillas (de un renombre, la nueva; con `sinRenombres`, sus dos lados por separado).
 * @param {boolean} [sinRenombres]
 * @returns {{ ok: boolean, salida: string, rutas: string[] }}
 */
function leerPendientes(sinRenombres = false) {
  const r = git(['-c', 'core.quotePath=false', '-c', 'color.status=false', '-c', 'status.relativePaths=true', 'status', '--short', '-uall', '--no-branch', ...(sinRenombres ? ['--no-renames'] : [])])
  const rutas = r.stdout.split('\n').filter(Boolean).map((l) => l.slice(3).split(' -> ').at(-1).replace(/^"(.*)"$/, (_, s) => s.replace(/\\(["\\])/g, '$1')))
  return { ok: r.ok, salida: r.salida, rutas }
}

/** Las rutas de `git status --short -uall`, sin el código de estado ni comillas (de un renombre, la nueva). */
function pendientes() {
  return leerPendientes().rutas
}

/**
 * Hace los commits de la respuesta y arma el cierre.
 * @param {ReturnType<typeof leerRespuesta>} respuesta
 * @param {string} modo
 * @returns {{ texto: string, codigo: number, commits?: number, push?: string, error?: string | null, excluidos?: string[] }}
 */
export function commitear(respuesta, modo) {
  if (respuesta.sinCambios) {
    const estado = leerPendientes(true)
    if (!estado.ok) return { texto: `\`git status\` falló: ${estado.salida}`, codigo: 1 }
    const restantes = estado.rutas.filter((f) => !esSecreto(f) && !f.endsWith('/'))
    if (restantes.length) return { texto: `Respuesta del agente «sin cambios», pero hay archivos sin commit: ${restantes.join(', ')}. Corre /commit de nuevo.`, codigo: 2 }
    return { texto: 'sin cambios', codigo: 0 }
  }
  const lineas = []
  const avisos = []
  const excluidos = respuesta.excluidos.flatMap((e) => (fs.existsSync(e) ? [e] : e.split(' -> ')))
  const nota = respuesta.nota && !NINGUNA.test(respuesta.nota) ? `Nota: ${respuesta.nota}` : null
  if (!respuesta.commits.length && !excluidos.length) return { texto: 'Respuesta del agente vacía o sin bloques COMMIT ni EXCLUIDOS: sin commit', codigo: 2 }
  if (!respuesta.commits.length) {
    const soloLineas = [`Sin commit (posibles secretos): ${respuesta.excluidos.join(', ')}`, 'sin commit', ...(nota ? [nota] : [])]
    const estado = leerPendientes(true)
    if (!estado.ok) return { texto: `\`git status\` falló: ${estado.salida}`, codigo: 1 }
    const restantes = estado.rutas.filter((f) => !esSecreto(f) && !f.endsWith('/') && !estaExcluida(f, excluidos))
    if (restantes.length) return { texto: [`Respuesta del agente solo con EXCLUIDOS, pero hay archivos sin commit: ${restantes.join(', ')}. Corre /commit de nuevo.`, ...soloLineas].join('\n'), codigo: 2, excluidos: respuesta.excluidos }
    return { texto: soloLineas.join('\n'), codigo: 0, excluidos: respuesta.excluidos }
  }
  for (const c of respuesta.commits) {
    // El resumen se corta donde empieza la atribución, sin el separador que la precedía: «Agrega x (generated with Claude)».
    const enResumen = c.resumen.match(ATRIBUCION)
    if (enResumen) {
      c.resumen = c.resumen.slice(0, enResumen.index).replace(/[\s([{:;,·|\-–—\p{Extended_Pictographic}️]+$/u, '')
      avisos.push(`quité la atribución del resumen «${c.resumen}»`)
    }
    const atribuciones = c.vinetas.filter((v) => ATRIBUCION.test(v))
    if (atribuciones.length) avisos.push(`quité de «${c.resumen}» ${atribuciones.length} viñeta(s) con atribución`)
    c.vinetas = c.vinetas.filter((v) => !ATRIBUCION.test(v))
    for (const v of c.vinetas) if ([...`- ${v}`].length > TOPE_VINETA) avisos.push(`viñeta de ${[...`- ${v}`].length} caracteres (tope ${TOPE_VINETA}) en «${c.resumen}»`)
  }
  // Después de quitar las atribuciones: un resumen que era solo atribución queda vacío.
  const malos = respuesta.commits.findIndex((c) => !c.resumen || !c.archivos.length)
  if (malos >= 0) return { texto: `Respuesta del agente sin ARCHIVOS o sin RESUMEN en el COMMIT ${malos + 1}: sin commit`, codigo: 2 }
  if (modo === 'rama' && !RAMA_VALIDA.test(respuesta.rama ?? '')) return { texto: `Respuesta del agente sin una RAMA válida (${respuesta.rama ?? 'ninguna'}): sin commit`, codigo: 2 }

  const marca = tomarMarca()
  if (marca.error) return { texto: `sin commit\nFalló: ${marca.error}`, codigo: 1, commits: 0, push: 'no', error: marca.error }
  if (marca.aviso) avisos.push(marca.aviso)

  const hechos = []
  let error = null
  let push = 'no'
  const fallo = (paso, salida) => {
    error = `${paso}: ${salida}`
    return false
  }
  // Lo sacado del índice con `git rm --cached` (borrado en stage y todavía en disco): el reset lo vuelve a versionar.
  // Con core.ignorecase, un renombre que solo cambia mayúsculas deja el nombre viejo «en disco»: no es algo sacado del índice.
  const agregados = enStage('A')
  const ignoraMayusculas = git(['config', '--type=bool', '--default=false', 'core.ignorecase']).stdout.trim() === 'true'
  const renombrados = new Set(ignoraMayusculas ? agregados.map((f) => f.toLowerCase()) : [])
  let sinSeguir = enStage('D').filter((f) => fs.existsSync(f) && !renombrados.has(f.toLowerCase()))
  // Git también empareja como renombre un secreto sacado del índice y una copia suya en stage: el secreto sigue sacado.
  const borradosSinRenombre = enStage('D', '-M')
  const origenes = sinSeguir.filter((f) => !borradosSinRenombre.includes(f) && !esSecreto(f))
  // Lo agregado al índice que no está en disco desaparece con el reset.
  const yaBorrados = agregados.filter((f) => !fs.existsSync(f))
  const recreadosHechos = new Set()
  // Los repos git ajenos que quedaron fuera de los grupos: se avisan una vez y no se cuentan como «no debía».
  const reposSeparados = new Set()
  // Los ignorados que estaban en stage con `git add -f`: el reset los saca y hay que volver a agregarlos.
  let forzados = []
  let stagePrevio = null
  // La rama que creó esta corrida y de dónde partió (ref completa; vacía con HEAD suelto).
  let ramaNueva = null
  const correr = () => {
    const enCurso = operacionEnCurso()
    if (enCurso) return fallo(enCurso, 'termínalo o cancélalo y corre /commit de nuevo (no toqué git)')
    const arbol = git(['write-tree'])
    if (!arbol.ok) return fallo('git write-tree', arbol.salida)
    stagePrevio = arbol.stdout.trim()
    // Sin commits todavía, HEAD no existe: el índice vacío es el equivalente a resetear contra un árbol vacío.
    const rev = git(['rev-parse', '--verify', '-q', 'HEAD'])
    const conHead = rev.ok
    const head = conHead ? rev.stdout.trim() : null
    if (marca.ruta) {
      // La rama de partida, antes de que el modo rama cree la nueva.
      const rama = git(['symbolic-ref', '-q', 'HEAD']).stdout.trim() || null
      try {
        fs.writeFileSync(marca.ruta, JSON.stringify({ pid: process.pid, stage: stagePrevio, head, rama }))
      } catch (e) {
        return fallo('guardar el stage', e.message)
      }
    }
    const reset = conHead ? git(['reset', '-q']) : git(['read-tree', '--empty'])
    if (!reset.ok) return fallo(conHead ? 'git reset -q' : 'git read-tree --empty', reset.salida)
    // Tras el reset el índice es HEAD: el origen de un renombre que difiere de él se volvió a crear, y su contenido se commitea.
    // Uno ignorado se sacó a propósito y sigue sacado (`--no-index`: el reset lo dejó versionado; sale con 0 solo si está ignorado).
    // check-ignore rechaza --literal-pathspecs: con `./` delante, un nombre que empieza con «:» se lee tal cual.
    const recreados = origenes.filter((f) => git(['--literal-pathspecs', 'diff', '--name-only', '--', f]).stdout && !git(['check-ignore', '-q', '--no-index', '--', `./${f}`]).ok)
    sinSeguir = sinSeguir.filter((f) => !recreados.includes(f))
    // Después del reset: un archivo nuevo que estaba en stage ya no figura como versionado.
    let grupos
    try {
      const ignorados = new Set(listar(agregados.filter((f) => fs.existsSync(f)), false, true))
      forzados = agregados.filter((f) => ignorados.has(f))
      grupos = respuesta.commits.map((c) => ({ ...c, ...abrir(c.archivos, excluidos, sinSeguir, yaBorrados, forzados) }))
    } catch (e) {
      return fallo('git ls-files', e.message)
    }
    const faltan = grupos.flatMap((g) => g.faltan)
    if (faltan.length) return fallo('rutas que no están entre los cambios', faltan.join(', '))
    const cambios = [...pendientes(), ...yaBorrados]
    const sinUso = excluidos.filter((e) => !(NINGUNA.test(e) || esSecretoExcluido(e) || fs.existsSync(e) || cambios.some((f) => estaExcluida(f, [e]))))
    if (sinUso.length) return fallo('rutas de EXCLUIDOS que no existen', sinUso.join(', '))
    for (const g of grupos) for (const r of g.repos) {
      if (reposSeparados.has(r)) continue
      reposSeparados.add(r)
      avisos.push(`${r} es otro repo git sin ignorar: no lo agregué (súmalo a .gitignore para usar --anidados, o como submódulo)`)
    }
    if (modo === 'rama') {
      const previa = git(['symbolic-ref', '-q', 'HEAD']).stdout.trim()
      const primero = git(['switch', '-c', respuesta.rama])
      const nombre = primero.ok ? respuesta.rama : `${respuesta.rama}-2`
      if (!primero.ok && !git(['switch', '-c', nombre]).ok) return fallo(`git switch -c ${respuesta.rama}`, primero.salida)
      ramaNueva = { nombre, previa, conHead }
    }
    const clave = (f) => {
      const base = f.replace(/\/$/, '')
      return ignoraMayusculas ? base.toLowerCase() : base
    }
    for (const g of grupos) {
      for (const s of g.sacados) if (!excluidos.includes(s)) excluidos.push(s)
      const quitar = g.versionados.filter((f) => sinSeguir.includes(f))
      // Lo que se deja de versionar no pasa por `add`: puede ser un secreto, y su contenido no entra ni al stage.
      const cambiados = g.versionados.filter((f) => !quitar.includes(f))
      if (cambiados.length) {
        const r = git(['--literal-pathspecs', 'add', '-u', ...RUTAS_POR_STDIN], porNul(cambiados))
        if (!r.ok) return fallo(`git add -u («${g.resumen}»)`, r.salida)
      }
      if (quitar.length) {
        // No `git rm --cached`: desde una subcarpeta rechaza --pathspec-from-file.
        const r = git(['update-index', '--force-remove', '-z', '--stdin'], porNul(quitar))
        if (!r.ok) return fallo(`git update-index --force-remove («${g.resumen}»)`, r.salida)
      }
      if (g.nuevos.length) {
        const forzar = g.nuevos.some((f) => forzados.includes(f)) ? ['-f'] : []
        const r = git(['--literal-pathspecs', 'add', '-A', ...forzar, ...RUTAS_POR_STDIN], porNul(g.nuevos))
        if (!r.ok) return fallo(`git add -A («${g.resumen}»)`, r.salida)
      }
      if (git(['diff', '--cached', '--quiet']).ok) {
        avisos.push(`«${g.resumen}» no tenía nada que commitear: lo salté`)
        continue
      }
      // Filtro ACMT sin D a propósito: al reemplazar un archivo por una carpeta, git borra solo la ruta vieja del índice, y un borrado no publica contenido.
      const propios = new Set([...cambiados, ...g.nuevos].map(clave))
      const ajenos = enStage('ACMT').filter((f) => !propios.has(clave(f)))
      if (ajenos.length) return fallo(`archivos ajenos en stage («${g.resumen}»)`, `${ajenos.join(', ')}: los agregó un hook u otro proceso durante la corrida; sácalos con git restore --staged y corre /commit de nuevo`)
      const r = git(['commit', '-q', '-F', '-'], mensajeDe(g))
      if (!r.ok) return fallo(`git commit («${g.resumen}»)`, r.salida)
      hechos.push({ hash: git(['rev-parse', '--short', 'HEAD']).stdout.trim(), resumen: g.resumen, vinetas: g.vinetas })
      // Con un índice que no existe, diff-tree lee el árbol del commit: si un post-commit dañó el índice, no falla aquí y no tapa el aviso de git status.
      const enIndice = path.join(os.tmpdir(), `qcc-sin-indice-${process.pid}`, 'index')
      const tocados = git(['diff-tree', '--root', '--no-commit-id', '-r', '--name-only', '--no-relative', '--no-renames', '--diff-filter=ACMT', '-z', 'HEAD'], undefined, { ...process.env, GIT_INDEX_FILE: enIndice })
      if (!tocados.ok) return fallo('git diff-tree', tocados.salida)
      const colados = relativas(tocados.stdout.split('\0').filter(Boolean)).filter((f) => esSecreto(f) || (!propios.has(clave(f)) && estaExcluida(f, excluidos)))
      if (colados.length) {
        const rutas = colados.map((r) => `'${r.replaceAll("'", "'\\''")}'`).join(' ')
        // En PowerShell también cierran una cadena de comillas simples las tipográficas U+2018, U+2019, U+201A y U+201B.
        const paraBash = colados.some((r) => /['\u2018\u2019\u201A\u201B]/.test(r)) ? '. Los comandos van citados para bash: en PowerShell esa cita no vale si la ruta trae comilla simple o tipográfica' : ''
        const deshacer = git(['rev-parse', '--verify', '-q', 'HEAD~1']).ok
          ? `git reset --soft HEAD~1 y git restore --staged -- ${rutas}`
          : `git update-ref -d HEAD y git rm --cached -- ${rutas}`
        return fallo(`secretos o excluidos en el commit («${g.resumen}»)`, `${colados.join(', ')}: los agregó un hook pre-commit al commit; no hice push; no corras /commit ni git push antes de deshacerlo: lo subirían. Deshazlo en ${process.cwd()} con ${deshacer}${paraBash}`)
      }
      for (const f of cambiados) if (recreados.includes(f)) recreadosHechos.add(f)
    }
    return true
  }

  const bien = correr()
  if (recreadosHechos.size) avisos.push(`commiteé con su contenido actual el origen de un renombre que sigue en disco: ${[...recreadosHechos].join(', ')}. Si lo habías sacado del índice a propósito, agrégalo a .gitignore y sácalo otra vez con git rm --cached`)
  if (!bien) {
    // Sin ningún commit hecho, el stage vuelve a como estaba. Con `-m -i` conserva skip-worktree y assume-unchanged.
    if (stagePrevio && !hechos.length) {
      const r = git(['read-tree', '-m', '-i', stagePrevio])
      if (!r.ok) avisos.push(`no pude devolver el stage (git read-tree -m -i ${stagePrevio}): ${r.salida}`)
    }
    const quedaron = git(['-c', 'core.quotePath=false', 'diff', '--cached', '--name-only']).stdout.trim().split('\n').filter(Boolean)
    if (quedaron.length) avisos.push(`quedaron en stage: ${quedaron.join(', ')}`)
  } else if (hechos.length && modo !== 'solo') {
    const r = git(['push', '-u', 'origin', 'HEAD'])
    push = r.ok ? 'hecho' : 'falló'
    if (!r.ok) {
      error = `git push -u origin HEAD: ${r.salida}`
      const sinRemoto = !git(['remote', 'get-url', 'origin']).ok
      const actual = git(['branch', '--show-current']).stdout.trim()
      const pasos = sinRemoto && !actual
        ? 'agrega el remoto con git remote add origin <url>; HEAD no está en una rama: corre git switch -c <rama> y git push -u origin HEAD'
        : sinRemoto
          ? 'agrega el remoto con git remote add origin <url> y corre git push -u origin HEAD'
          : !actual
            ? 'HEAD no está en una rama: corre git switch -c <rama> y git push -u origin HEAD'
            : `resuelve el fallo y corre git push -u origin HEAD; si el remoto tiene commits que no tienes, antes git pull --rebase origin ${actual}`
      avisos.push(`los commits quedaron en local y repetir /commit no los sube: ${pasos}`)
    }
  }
  try {
    const siguen = listar(sinSeguir, false).filter((f) => sinSeguir.includes(f))
    if (siguen.length) avisos.push(`siguen versionados, aunque estaban sacados del índice: ${siguen.join(', ')}`)
  } catch {
    avisos.push(`no se pudo comprobar si siguen versionados los sacados del índice: ${sinSeguir.join(', ')}`)
  }
  if (bien || hechos.length) {
    try {
      const versionados = listar(forzados, false)
      const perdidos = forzados.filter((f) => !versionados.includes(f))
      if (perdidos.length) avisos.push(`estaban en stage con git add -f y quedaron sin versionar: ${perdidos.join(', ')}`)
    } catch {
      avisos.push(`no se pudo comprobar si quedaron sin versionar los agregados con git add -f: ${forzados.join(', ')}`)
    }
  }
  // Sin commits, la rama nueva no tiene nada: se vuelve a la de partida y se borra con -d (si tuviera commits, git se niega).
  if (ramaNueva && !hechos.length) {
    let r = ramaNueva.previa ? git(['symbolic-ref', 'HEAD', ramaNueva.previa]) : git(['switch', '-q', '--detach'])
    if (r.ok && ramaNueva.conHead) r = git(['branch', '-q', '-d', ramaNueva.nombre])
    if (!r.ok) avisos.push(`quedó la rama ${ramaNueva.nombre}, sin commits de esta corrida: ${r.salida}`)
  }

  const final = leerPendientes()
  if (!final.ok) {
    const motivo = `git status al revisar lo que quedó: ${final.salida}`
    if (error === null) error = motivo
    else avisos.push(motivo)
  }
  const resto = final.rutas.filter((f) => !sinSeguir.includes(f))
  const secretos = resto.filter((f) => esSecreto(f) || estaExcluida(f, excluidos))
  const noDebia = resto.filter((f) => !secretos.includes(f) && !reposSeparados.has(f))
  if (marca.ruta) {
    try {
      fs.rmSync(marca.ruta, { force: true })
    } catch (e) {
      avisos.push(`no pude borrar la marca de la corrida (${marca.ruta}): ${e.message}`)
    }
  }
  if (hechos.length) {
    lineas.push('```')
    hechos.forEach((h, i) => lineas.push(...(i ? [''] : []), `${h.hash} ${h.resumen}`, ...h.vinetas.map((v) => `- ${v}`)))
    lineas.push('```', `Rama: ${git(['branch', '--show-current']).stdout.trim() || '(sin rama)'} · push: ${push}`)
  } else lineas.push('sin commit')
  if (error) lineas.push(`Falló: ${error}`)
  if (secretos.length) lineas.push(`Sin commit (posibles secretos): ${secretos.join(', ')}`)
  if (noDebia.length && error) lineas.push(`Quedó sin commit: ${noDebia.join(', ')}`)
  else if (noDebia.length) lineas.push(`Quedó sin commit (no debía): ${noDebia.join(', ')}. Corre /commit de nuevo.`)
  for (const a of avisos) lineas.push(`Aviso: ${a}`)
  if (nota) lineas.push(nota)
  return { texto: lineas.join('\n'), codigo: error ? 1 : 0, commits: hechos.length, push, error, excluidos: secretos }
}

/** La versión del plugin, de su `plugin.json`. */
function version() {
  try {
    return JSON.parse(fs.readFileSync(new URL('../.claude-plugin/plugin.json', import.meta.url), 'utf8')).version ?? 's/d'
  } catch {
    return 's/d'
  }
}

/**
 * Anota la corrida en `commit.jsonl` de los registros. Si no puede, devuelve el aviso: el resultado no cambia.
 * @param {string} modo
 * @param {ReturnType<typeof commitear>} r
 * @returns {string | null}
 */
function anotar(modo, r) {
  try {
    const fila = {
      v: 1,
      t: new Date().toISOString(),
      raiz: git(['rev-parse', '--show-toplevel']).stdout.trim() || process.cwd(),
      version: version(),
      sesion: process.env.CLAUDE_CODE_SESSION_ID || null,
      modo,
      codigo: r.codigo,
      commits: r.commits ?? 0,
      push: r.push ?? 'no',
      // Sin commits por una respuesta que no sirve, el error es la primera línea del cierre.
      error: r.error ?? (r.codigo ? r.texto.split('\n')[0] : null),
      excluidos: r.excluidos ?? [],
    }
    fs.mkdirSync(rutaRegistros(), { recursive: true })
    fs.appendFileSync(path.join(rutaRegistros(), 'commit.jsonl'), JSON.stringify(fila) + '\n')
    return null
  } catch (e) {
    return `Aviso: no anoté la corrida en commit.jsonl (${e.message})`
  }
}

/** Repos git anidados del cwd con cambios sin commit o cuyo `git status` falla. */
function anidadosConCambios() {
  return reposAnidados(process.cwd()).filter((d) => {
    const r = git(['-C', d, 'status', '--porcelain', '-unormal'])
    return !r.ok || r.stdout.trim()
  })
}

async function main() {
  const args = process.argv.slice(2)
  const valor = (nombre) => {
    const i = args.indexOf(nombre)
    return i >= 0 ? args[i + 1] : undefined
  }
  if (args.length === 1 && args[0] === '--anidados') {
    const conCambios = anidadosConCambios()
    process.stdout.write(`${conCambios.join('\n') || 'ninguno'}\n`)
    return
  }
  const modo = valor('--modo')
  const archivo = valor('--archivo')
  const repo = valor('--repo')
  const anidados = args.includes('--anidados')
  if (anidados && args.includes('--repo')) {
    process.stderr.write(`--anidados y --repo no van juntos\n${USO}\n`)
    process.exitCode = 2
    return
  }
  if (!MODOS.includes(modo) || (args.includes('--archivo') && !archivo) || (!archivo && process.stdin.isTTY)) {
    process.stderr.write(`${USO}\n`)
    process.exitCode = 2
    return
  }
  if (args.includes('--repo') && !esRepoAnidado(repo, process.cwd())) {
    process.stderr.write(`--repo ${repo ?? ''}: no es un repo git anidado (una carpeta con su propio .git, ignorada o dentro de una ignorada)\n${USO}\n`)
    process.exitCode = 2
    return
  }
  let texto = ''
  if (archivo) {
    try {
      texto = fs.readFileSync(archivo, 'utf8')
    } catch (e) {
      process.stderr.write(`No pude leer ${archivo}: ${e.message}\n${USO}\n`)
      process.exitCode = 2
      return
    }
  } else for await (const trozo of process.stdin) texto += trozo
  // El archivo se lee antes: su ruta es relativa al cwd de la llamada, no al repo anidado.
  if (repo) process.chdir(repo)
  const r = commitear(leerRespuesta(texto), modo)
  const aviso = anotar(modo, r)
  const pendientes = anidados ? anidadosConCambios() : []
  const cierre = [
    r.texto,
    aviso,
    // Una ruta por línea: una coma en la ruta no la parte.
    pendientes.length
      ? [`Anidados pendientes: uno por línea, abajo. Sigue con cada uno: lee ese repo y llama commitear.mjs --modo ${modo} --repo '<ruta>' con su respuesta. No cierres antes.`, ...pendientes.map((d) => `- ${d}`)].join('\n')
      : null,
  ].filter(Boolean)
  process.stdout.write(`${cierre.join('\n')}\n`)
  process.exitCode = r.codigo
}

if (esPrincipal(import.meta.url)) await main()
