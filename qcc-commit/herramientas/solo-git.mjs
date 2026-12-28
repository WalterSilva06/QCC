#!/usr/bin/env node
// Guardia PreToolUse del agente qcc-generador-commit: solo deja pasar git status, diff, log y show simples, y su llamada a
// commitear.mjs con la respuesta en un heredoc (solo en Bash, en la forma exacta de esLlamadaACommitear).
// La única opción global permitida es `-c core.quotePath=false`, para ver las rutas con tildes sin escapar, y antes de ella
// `-C <ruta>` si <ruta> es un repo git anidado (una carpeta con su propio `.git`, ignorada o dentro de una ignorada, ver
// reposAnidados); entre comillas simples, la ruta puede llevar espacios, `"` o `$`.
// En Bash acepta además un `2>/dev/null` en cualquier posición, un `| head` (con o sin `-N` o `-n N`) como último tramo,
// los metacaracteres de shell entre comillas simples (`'app/(auth)/[id]/page.tsx'`) y un `cd <ruta> &&` (o `;`) inicial
// si <ruta> es el cwd del evento: ninguno cambia lo que corre git, y el resto se valida igual.
// Niega todo argumento que nombra un secreto o un `.npmrc` (nombraSecreto): `git diff HEAD -- .env`, `git show HEAD:.env`.
// Si el usuario escribió `--solo`, niega la llamada a commitear.mjs con otro modo, y con `--rama`, los que no son `rama`
// (motivoDeModo): el modo lo pasa el modelo. Con los flags del usuario legibles, si no incluyen `--anidados` se niega toda llamada con `--repo`.
// Hook del plugin (`hooks/hooks.json`): corre en cada Bash y PowerShell de la sesión, y solo vigila cuando el `agent_type`
// del evento es `commit:qcc-generador-commit` (los agentes de un plugin ignoran `hooks:` en su frontmatter). Con otro
// agente, o sin él (la sesión principal), no hace nada: si no, bloquearía todo Bash.
// Lee el evento por stdin y, si el comando no se permite, imprime un deny. No escribe registros.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const WIN = process.platform === 'win32'
const SUBCOMANDOS = ['status', 'diff', 'log', 'show']
const SIN_ESCAPAR = /^core\.quotepath=false$/i
// Saltos de línea, operadores de shell, llaves (bash las expande), comodines (globs) y `$` (bash lo expande): fuera de
// comillas simples se niegan, y dentro de ellas bash los deja literales.
const METACARACTERES = /[\n\r;&|<>`$(){}*?[]/
// Opciones largas que escriben archivos o ejecutan programas.
const LARGAS_PROHIBIDAS = ['--output', '--ext-diff', '--exec']
// El token `2>/dev/null` (solo en Bash) descarta la salida de error sin cambiar lo que corre git. Lo delimitan espacios
// o tabs, nunca saltos de línea; en PowerShell escribiría un archivo, así que se niega.
const SIN_STDERR = /(^|[ \t])2>\/dev\/null(?=[ \t]|$)/g
// El último tramo `| head` (con o sin `-N` o `-n N`) solo recorta la salida de un comando de lectura.
const HEAD_FINAL = /[ \t]*\|[ \t]*head(?:[ \t]+(?:-[0-9]+|-n[ \t]+[0-9]+))?[ \t]*$/
const CD = /^\s*cd\s+(?:'([^']*)'|"([^"]*)"|([^\s'"]+))\s*(?:&&|;)\s*/
// El único script que corre el agente: el commitear.mjs hermano de esta guardia (también por un symlink o un junction). La
// ruta va entre comillas dobles, sin `$` ni comilla invertida (bash las expande) y sin barra final (un `\"` escaparía la
// comilla). Con `--anidados` o `--repo <ruta>` (uno de los dos), la misma llamada para todos los repos anidados con cambios
// o para uno en particular; la ruta de `--repo` va entre comillas dobles, con las mismas reglas, o entre simples, donde
// bash no expande nada (sin `'` y sin barra final).
const LLAMADA = /^node "([^"$`]*[^"$`\\/])" --modo (?:push|solo|rama)(?: --anidados| --repo (?:"([^"$`]*[^"$`\\/])"|'([^']*[^'\\/])'))? <<'RESPUESTA'$/
// `git -C <ruta>` al principio del comando: la ruta entre comillas simples, dobles o sin comillas, seguida de un espacio.
const GIT_C = /^git\s+-C\s+(?:'([^']*)'|"([^"]*)"|([^\s'"]+))(?=\s|$)/
/** El modo de una llamada ya validada por LLAMADA */
const MODO = /^node "[^"]*" --modo (push|solo|rama)(?= )/
// La línea de argumentos de la skill y sus primeras palabras que son flags; lo que sigue es el por qué del cambio.
const FLAGS = /^\*\*Argumentos:\*\*\s*((?:--(?:solo|rama|anidados)\s+)*)/m
const COMMITEAR = rutaReal(fileURLToPath(new URL('./commitear.mjs', import.meta.url)))
/** Plantillas de `.env` que se versionan: van en su grupo como cualquier archivo. */
const PLANTILLAS_ENV = ['.env.example', '.env.sample', '.env.template', 'example.env', 'sample.env', 'template.env']
/** Nombres de secretos, los mismos que el agente pone en EXCLUIDOS: `.env*`, `*.env`, claves y credenciales. */
const SECRETO = /^(?:\.env.*|id_rsa.*|id_ed25519.*|credentials\.json|service[-_]?account.*\.json|[._]netrc|\.htpasswd|\.pgpass|\.pypirc|terraform\.tfvars|\.git-credentials|secrets\.(?:ya?ml|json)|.*\.(?:pem|key|p12|p8|pfx|keystore|jks|kdbx|ppk|tfstate|tfstate\.backup|env))$/

/**
 * Si la ruta tiene nombre de secreto (en cualquier carpeta y sin distinguir mayúsculas), salvo las plantillas de `.env`.
 * @param {string} ruta
 * @returns {boolean}
 */
export function esNombreSecreto(ruta) {
  const nombre = path.posix.basename(ruta.replace(/\/+$/, '')).toLowerCase()
  return SECRETO.test(nombre) && !PLANTILLAS_ENV.includes(nombre)
}

/**
 * Si un argumento de git nombra un secreto o un `.npmrc` (puede traer un token): una ruta, `<rev>:<ruta>`, un rango de
 * ellas (`HEAD:.env..HEAD:b`) o un pathspec con magia (`:(top).env`). Uno que excluye (`:!.env`, `:(exclude).env`) no lo muestra. Una barra invertida cuenta como
 * escape de bash y como separador de Windows.
 * @param {string} crudo el argumento, con sus comillas
 * @returns {boolean}
 */
function nombraSecreto(crudo) {
  const token = crudo.replace(/['"]/g, '')
  if (/^:(?:[!^]|\([^)]*\bexclude\b)/.test(token)) return false
  return [token.replace(/\\/g, ''), token.replace(/\\/g, '/')].flatMap((t) => [t, ...t.split(/\.{2,3}/)]).some((t) => {
    const ruta = t.replace(/^:\([^)]*\)/, '').split(':').at(-1)
    return esNombreSecreto(ruta) || /(?:^|\/)\.npmrc$/i.test(ruta)
  })
}

/**
 * Dice si un token (ya sin comillas ni barras) es una opción prohibida.
 * Cubre `--output`, `-o`, `--ext-diff`, `--exec`, sus formas con `=` y las abreviaturas que git acepta.
 * @param {string} token
 * @returns {boolean}
 */
function esOpcionProhibida(token) {
  if (token.startsWith('--')) {
    const nombre = token.split('=')[0]
    if (nombre.length < 3) return false
    if (nombre.startsWith('--output')) return true
    return LARGAS_PROHIBIDAS.some((larga) => larga.startsWith(nombre))
  }
  return token.startsWith('-o')
}

/**
 * Si `agentType` es el agente de commits: `commit:qcc-generador-commit`, o `qcc-generador-commit` sin plugin.
 * @param {unknown} agentType
 * @returns {boolean}
 */
export function esAgenteDeCommit(agentType) {
  return typeof agentType === 'string' && /^(?:commit:)?qcc-generador-commit$/.test(agentType.trim())
}

/**
 * Normaliza una ruta para compararla: barras `/`, sin barra final y, en Windows, `/d/x` como `d:/x` y en minúsculas.
 * @param {string} ruta
 * @param {boolean} [win]
 * @returns {string}
 */
export function normalizarRuta(ruta, win = WIN) {
  const r = ruta.replace(/\\/g, '/').replace(/\/+$/, '')
  return win ? r.replace(/^\/([a-zA-Z])(?=\/|$)/, '$1:').toLowerCase() : r
}

/**
 * La ruta normalizada con los symlinks y junctions resueltos; si no existe, solo normalizada.
 * @param {string} ruta
 * @returns {string}
 */
function rutaReal(ruta) {
  const r = normalizarRuta(ruta)
  try {
    return normalizarRuta(fs.realpathSync(r))
  } catch {
    return r
  }
}

/**
 * Si el módulo de `url` es el programa que corrió node, también si se entró por un symlink o un junction.
 * @param {string} url el `import.meta.url` del módulo
 * @returns {boolean}
 */
export function esPrincipal(url) {
  return Boolean(process.argv[1]) && rutaReal(path.resolve(process.argv[1])) === rutaReal(fileURLToPath(url))
}

// shortcut: dentro de una carpeta ignorada sin `.git` busca repos hasta 4 niveles y salta node_modules; si hace falta uno
// más hondo, subir el tope.
const PROFUNDIDAD = 4

/**
 * Los repos git anidados de `cwd`, relativos a `cwd`, con `/` y sin barra final: cada carpeta con su propio `.git` que
 * está ignorada por `.gitignore` o dentro de una ignorada, y los repos anidados de cada uno. Fuera de un repo git, ninguno.
 * @param {string} cwd
 * @returns {string[]}
 */
export function reposAnidados(cwd) {
  const r = spawnSync('git', ['ls-files', '-z', '-o', '-i', '--exclude-standard', '--directory'], { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 })
  if (r.status !== 0) return []
  const repos = []
  const visitar = (rel, nivel) => {
    if (rel.split('/').includes('node_modules')) return
    const abs = path.join(cwd, rel)
    // Un symlink o un junction con `.git` cuenta, pero no se recorre: puede apuntar a un repo que lo contiene.
    const enlace = fs.lstatSync(abs, { throwIfNoEntry: false })?.isSymbolicLink() ?? false
    if (fs.existsSync(path.join(abs, '.git'))) {
      repos.push(rel, ...(enlace ? [] : reposAnidados(abs).map((d) => `${rel}/${d}`)))
      return
    }
    if (enlace || nivel >= PROFUNDIDAD) return
    let entradas = []
    try {
      entradas = fs.readdirSync(abs, { withFileTypes: true })
    } catch {}
    for (const e of entradas) if (e.isDirectory()) visitar(`${rel}/${e.name}`, nivel + 1)
  }
  for (const d of r.stdout.split('\0')) if (d.endsWith('/')) visitar(d.slice(0, -1), 0)
  // git lista una carpeta y también sus hijas ignoradas: el mismo repo se encuentra desde las dos.
  return [...new Set(repos)]
}

/**
 * Si `ruta` (relativa a `cwd` o absoluta) es uno de los repos anidados de `cwd`.
 * @param {unknown} ruta
 * @param {unknown} cwd
 * @returns {boolean}
 */
export function esRepoAnidado(ruta, cwd) {
  if (typeof ruta !== 'string' || ruta === '' || typeof cwd !== 'string' || cwd === '') return false
  const buscada = normalizarRuta(path.resolve(cwd, ruta))
  return reposAnidados(cwd).some((d) => normalizarRuta(path.resolve(cwd, d)) === buscada)
}

/**
 * Si el comando es la llamada a `commitear.mjs` que se permite, solo en Bash: la primera línea
 * `node "<commitear.mjs hermano>" --modo <push|solo|rama> [--anidados | --repo "<repo anidado>" | --repo '<repo anidado>'] <<'RESPUESTA'`,
 * el cuerpo y `RESPUESTA` como última línea y la única así (se tolera un salto final). El delimitador entre comillas hace
 * que bash no expanda el cuerpo.
 * @param {string} comando
 * @param {unknown} cwd
 * @param {string} herramienta
 * @returns {boolean}
 */
function esLlamadaACommitear(comando, cwd, herramienta) {
  if (herramienta !== 'Bash' || comando.includes('\r')) return false
  const lineas = comando.replace(/\n$/, '').split('\n')
  const m = lineas[0].match(LLAMADA)
  if (!m || rutaReal(m[1]) !== COMMITEAR || lineas.indexOf('RESPUESTA') !== lineas.length - 1) return false
  const repo = m[2] ?? m[3]
  return repo === undefined || esRepoAnidado(repo, cwd)
}

/**
 * Si el comando tiene un metacaracter de shell que bash expandiría: fuera de comillas simples, o dentro de una que no
 * cierra. Dentro de las simples todo es literal; fuera, una barra invertida escapa el carácter siguiente y las simples
 * dentro de comillas dobles no abren un tramo literal.
 * @param {string} comando
 * @returns {boolean}
 */
function tieneMetacaracter(comando) {
  let simples = false
  let dobles = false
  for (let i = 0; i < comando.length; i++) {
    const c = comando[i]
    if (simples) {
      if (c === "'") simples = false
      continue
    }
    if (c === '\\') {
      // Fuera de comillas simples, `\` escapa el siguiente carácter; si escapa un salto de línea, bash une las líneas
      // y los tokens no verían lo unido, así que se niega.
      const siguiente = comando[i + 1]
      if (siguiente === '\n' || siguiente === '\r') return true
      i++
      continue
    }
    if (c === "'" && !dobles) {
      simples = true
      continue
    }
    if (c === '"') {
      dobles = !dobles
      continue
    }
    if (METACARACTERES.test(c)) return true
  }
  return simples
}

/**
 * Quita, solo en Bash, cada `2>/dev/null` y un `| head` final, y el `cd <ruta> &&` o `cd <ruta>;` inicial si <ruta> es `cwd`.
 * @param {string} comando
 * @param {unknown} cwd
 * @param {string} herramienta
 * @returns {string}
 */
function sinEnvoltura(comando, cwd, herramienta) {
  const resto = herramienta === 'Bash' ? comando.replace(SIN_STDERR, ' ').replace(HEAD_FINAL, ' ') : comando
  const cd = resto.match(CD)
  if (!cd || typeof cwd !== 'string' || cwd === '') return resto
  const ruta = cd[1] ?? cd[2] ?? cd[3]
  if (METACARACTERES.test(ruta) || normalizarRuta(ruta) !== normalizarRuta(cwd)) return resto
  return resto.slice(cd[0].length)
}

/**
 * Decide si un comando se permite.
 * @param {unknown} comando
 * @param {unknown} [cwd] el cwd del evento, para aceptar un `cd` a él y un `-C` a sus repos anidados
 * @param {string} [herramienta] `Bash` o `PowerShell`
 * @returns {string | null} null si se permite; si no, el motivo del rechazo
 */
export function motivoDe(comando, cwd, herramienta = 'Bash') {
  if (typeof comando !== 'string' || comando.trim() === '') return 'comando vacío o no es texto'
  if (esLlamadaACommitear(comando, cwd, herramienta)) return null
  comando = sinEnvoltura(comando, cwd, herramienta)
  if (herramienta === 'Bash' ? tieneMetacaracter(comando) : METACARACTERES.test(comando)) return 'el comando tiene saltos de línea o metacaracteres de shell'
  let resto = comando.trim()
  const c = resto.match(GIT_C)
  if (c) {
    const ruta = c[1] ?? c[2] ?? c[3]
    // Entre comillas simples todo es literal. Entre dobles, una `"` cerraría la ruta; sin comillas, una `'` o una `"` las
    // quitaría bash, y en Bash, fuera de las simples, también una barra invertida: git leería otra carpeta.
    const otra = c[1] === undefined && ((c[3] !== undefined && /['"]/.test(ruta)) || (herramienta === 'Bash' && ruta.includes('\\')))
    if (otra || !esRepoAnidado(ruta, cwd)) return `-C ${ruta} no es un repo git anidado (una carpeta con su propio .git, ignorada o dentro de una ignorada)`
    resto = `git${resto.slice(c[0].length)}`
  }
  const tokens = resto.split(/\s+/)
  if (tokens[0] !== 'git') return 'solo se permite el programa git'
  const sub = tokens[1] === '-c' && SIN_ESCAPAR.test(tokens[2] ?? '') ? 3 : 1
  if (!SUBCOMANDOS.includes(tokens[sub])) return 'solo se permiten los subcomandos status, diff, log y show, sin más opción antes del subcomando que -C <repo anidado> y -c core.quotePath=false'
  for (const crudo of tokens.slice(sub + 1)) {
    const token = crudo.replace(/['"\\]/g, '')
    if (esOpcionProhibida(token)) return `la opción ${token} no se permite`
    if (nombraSecreto(crudo)) return `${token} tiene nombre de secreto o es un .npmrc: no lo leas, tampoco con Read`
  }
  return null
}

/**
 * Los flags que el usuario escribió en /commit, de la primera línea del transcript del fork: la skill con sus argumentos ya
 * puestos, antes de que el modelo los interprete.
 * @param {{ transcript_path?: unknown, agent_id?: unknown }} evento
 * @returns {string[] | null} null si no se pueden leer
 */
function flagsDelUsuario(evento) {
  try {
    const transcript = path.join(evento.transcript_path.replace(/\.jsonl$/, ''), 'subagents', `agent-${evento.agent_id}.jsonl`)
    const { message } = JSON.parse(fs.readFileSync(transcript, 'utf8').split('\n', 1)[0])
    return message.content.match(FLAGS)[1].split(/\s+/).filter(Boolean)
  } catch {
    return null
  }
}

/**
 * Decide si el modo de una llamada permitida a `commitear.mjs` es el que pidió el usuario, y si la llamada con `--repo` a un
 * repo anidado corresponde a `--anidados`. Sin los argumentos a la vista, no se permite uno con push.
 * @param {{ tool_input?: { command?: unknown }, transcript_path?: unknown, agent_id?: unknown }} evento
 * @returns {string | null} null si se permite; si no, el motivo del rechazo
 */
function motivoDeModo(evento) {
  const coincidencia = evento.tool_input.command.match(MODO)
  const modo = coincidencia?.[1]
  if (!modo) return null
  const flags = flagsDelUsuario(evento)
  if (!flags) {
    if (modo === 'solo') return null
    return 'no pude leer los argumentos de /commit en el transcript del agente, así que no sé si el usuario pidió --solo. No se hizo ningún commit en este repo: no reintentes, termina y dilo'
  }
  const primera = evento.tool_input.command.split('\n', 1)[0]
  const resto = primera.slice(coincidencia.index + coincidencia[0].length)
  if (resto.includes(' --repo ') && !flags.includes('--anidados')) {
    return 'El usuario no escribió --anidados: no se commitea en repos anidados. No repitas esta llamada; cierra con la salida que ya tienes'
  }
  if (flags.includes('--solo')) {
    if (modo === 'solo') return null
    return 'el usuario pidió --solo, sin push. No se hizo ningún commit en este repo: repite la misma llamada, idéntica salvo --modo solo'
  }
  if (flags.includes('--rama') && modo !== 'rama') return 'el usuario pidió --rama, commits en una rama nueva. No se hizo ningún commit en este repo: repite la misma llamada con --modo rama y, si tu respuesta no la trae, una línea RAMA: <tipo>/<tema> después de ALCANCE'
  return null
}

async function main() {
  let crudo = ''
  for await (const trozo of process.stdin) crudo += trozo
  let evento
  try {
    evento = JSON.parse(crudo)
  } catch {
    return
  }
  if (!esAgenteDeCommit(evento?.agent_type)) return
  if (evento?.tool_name !== 'Bash' && evento?.tool_name !== 'PowerShell') return
  const motivo = motivoDe(evento.tool_input?.command, evento.cwd, evento.tool_name)
  const deModo = motivo ? null : motivoDeModo(evento)
  if (!motivo && !deModo) return
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: deModo ? `Guardia /commit: ${deModo}.` : `Guardia /commit: ${motivo}. Solo se permiten git status, diff, log y show simples, con -c core.quotePath=false como única opción global, salvo un -C <repo anidado> antes de ella; en Bash, además, un cd al cwd antes, un 2>/dev/null en cualquier posición, un | head como último tramo, cualquier metacaracter de shell entre comillas simples (por ejemplo 'app/(auth)/[id]/page.tsx') y la llamada a commitear.mjs de /commit, en su forma exacta con el heredoc <<'RESPUESTA'.`,
    },
  }))
}

if (esPrincipal(import.meta.url)) await main()
