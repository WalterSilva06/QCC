/**
 * El brazo DeepSeek de /impl-o:o y de los inspectores de /auditar-o:o: corre en opencode, siempre con
 * deepseek-v4.1-flash, un frente (con esfuerzo high) y reporta como `impl-o:qcc-trabajador`, más lo que hizo fuera de su
 * frente; o un rol de solo lectura (`--rol`: el explorador de /impl-o:o o el inspector de /auditar-o:o, con esfuerzo
 * low) con el cuerpo de su agente. `--lote` corre varios a la vez.
 * La sesión lo lanza con Bash y el encargo por stdin o con `--entrada <ruta>`. Una entrada corrige (`corrige`) con `--corregir` o, en un frente,
 * con una línea `ANTERIOR:` y ninguna `FRENTE:`, así que un lote junta correcciones y frentes nuevos. Con alguna que
 * corrige, imprime primero `ÁRBOL: <árbol>`, el estado antes de corregir; con alguna nueva, le antepone el pedido
 * literal de la corrida e imprime `PEDIDO EN: <archivo>`.
 * Frentes, roles e `impl` cortados por tiempo siguen su sesión sin herramientas para responder con lo que tienen.
 * `--impl` es /impl-d:d: lanza en un proceso aparte (`--impl-correr`) el flujo entero en el agente `impl` de `../impl/opencode/`,
 * sin entrada, y lo espera como `--esperar`, hasta 9 min: imprime su reporte o, si sigue, `SIGUE (<n> min)`.
 * Cada sesión nueva de opencode se anota en `opencode-sesiones.jsonl` (carpeta de registros) con la sesión de Claude que la lanzó (`CLAUDE_CODE_SESSION_ID`).
 *
 *   trabajar.mjs --frente <n> [--corregir] [--entrada <ruta>] < encargo
 *   trabajar.mjs --rol explorador|inspector [--frente <n>] [--corregir] [--entrada <ruta>] < prompt
 *   trabajar.mjs --lote [--rol <rol>] [--corregir] [--entrada <ruta>] < partes, cada una abierta por una línea «>>> <id>»
 *   trabajar.mjs --impl | --esperar
 *   trabajar.mjs --preflight
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { arbolActual, mapaDe, memoriaDe, pedidoDe, prefijoOpencode, reglasDe, verificacionDe } from './corrida.mjs'

/** El único modelo que corren /impl-o:o, en frentes y roles, y los inspectores de /auditar-o:o: DeepSeek V4.1 Flash (build 1214) por la suscripción OpenCode Go. */
export const MODELO = 'opencode-go/deepseek-v4.1-flash'
/**
 * Los roles de solo lectura: el bloque con que empieza su respuesta y dónde va, si se cortan, lo que no alcanzaron a mirar.
 * Las `notas` del inspector ordenan su lectura y piden texto de avance, que queda si la corrida se corta sin cierre.
 */
const ROLES = {
  explorador: { bloque: /^\W*ARCHIVOS\b/m, falta: 'en DUDAS, como «no explorado»', notas: '' },
  inspector: { bloque: /^\W*SOSPECHAS\b/m, falta: 'en NO MIRADO', notas: ' Lee primero entera tu ÁREA; fuera de ella, como mucho 5 búsquedas, solo para confirmar una sospecha que ya tienes. Después de cada tanda de lecturas escribe una línea «NOTAS:» con las sospechas que llevas (ruta:línea y qué falla), en el mismo mensaje que la tanda siguiente.' },
}
/**
 * Frentes y roles corren en primer plano, bajo los 10 min de Bash. Un frente se corta a los `TOPE_MS` (corte blando),
 * sigue su sesión sin herramientas hasta `TOPE_CIERRE_MS` para decir qué hizo y qué falta, y corre sus tests hasta
 * `TOPE_TESTS_MS`: los tres suman 9 min. Un rol se corta a los `TOPE_ROL_MS` y sigue su sesión sin herramientas hasta
 * `TOPE_CIERRE_ROL_MS` para dar su bloque con lo que tiene: también 9 min, porque ese cierre, aun en low, razona y
 * escribe el bloque entero.
 */
const TOPE_MS = 7 * 60 * 1000
const TOPE_CIERRE_MS = 75 * 1000
const TOPE_TESTS_MS = 45 * 1000
const TOPE_ROL_MS = 6 * 60 * 1000
const TOPE_CIERRE_ROL_MS = 3 * 60 * 1000
/** Corridas de opencode a la vez en un `--lote`: cada una levanta su propio servidor. */
export const LOTE_MAX = 12
/** El corte del flujo entero de /impl-d:d: corre en un proceso desacoplado, sin el tope de 10 min de un Bash. */
const TOPE_IMPL_MS = 60 * 60 * 1000
/** Lo que `--impl` y `--esperar` esperan al corredor: bajo los 10 min de un Bash en primer plano. */
const TOPE_ESPERA_MS = 9 * 60 * 1000
/** Pasado esto sin `.fin`, el corredor murió sin dejarlo (su propio corte es `TOPE_IMPL_MS`, más su cierre y los exports). */
const TOPE_CORREDOR_MS = TOPE_IMPL_MS + 10 * 60 * 1000
const TOPE_EXPORT_MS = 60 * 1000
const USO = 'uso: trabajar.mjs --frente <n> [--corregir] | --rol explorador|inspector [--frente <n>] [--corregir] | --lote … < encargo | --impl | --esperar | --preflight (la entrada va por stdin o con --entrada <ruta>)'
const SCRIPT = fileURLToPath(import.meta.url)
/**
 * Permisos de opencode. Los frentes (`opencode.json`) niegan toda herramienta salvo read, glob, grep, edit y la shell,
 * sin git que escriba y sin leer `.env*` con read ni editarlo, con un tope de pasos (`steps`); los roles (explorador e
 * inspector, `opencode.lectura.json`), toda salvo read, glob y grep, sin leer `.env*` con read, también con `steps`; el
 * cierre de un frente o un rol cortado, ninguna. El `grep` no se puede negar por ruta (su permiso mira el texto buscado):
 * el `.env*` que muestra lo marca `analizar`. Las tres declaran los esfuerzos de razonamiento de `MODELO`: sin eso, su variante
 * `#<esfuerzo>` no existe. Solo se aplican con `--standalone`.
 */
const CONFIG = fileURLToPath(new URL('./opencode.json', import.meta.url))
const CONFIG_LECTURA = fileURLToPath(new URL('./opencode.lectura.json', import.meta.url))
const CONFIG_CIERRE = fileURLToPath(new URL('./opencode.cierre.json', import.meta.url))
/**
 * Lo que lleva el mensaje de un frente y de cada corrección suya: flash no ve el corte de `TOPE_MS` ni el tope de pasos
 * de `CONFIG`, que al llegar le quita las herramientas y le pide que responda. No va en `qcc-trabajador.md`, que es
 * también el agente Opus de la escalada, sin esos topes.
 */
const PASOS = JSON.parse(fs.readFileSync(CONFIG, 'utf8')).agents.build.steps
/** Los minutos de `ms`, con coma decimal. */
const minutos = (ms) => String(ms / 60_000).replace('.', ',')
const TIEMPO = [
  `TIEMPO: esta corrida se corta a los ${TOPE_MS / 60_000} min y tienes unos ${PASOS} pasos. Agrupa lecturas: 4 a 8 archivos por mensaje. No leas imágenes, SVG, lockfiles ni archivos generados. Haz primero el código y su test; la documentación, al final. Instala dependencias siempre sin confirmación: \`pnpm install --config.confirm-modules-purge=false\` (y \`CI=true\` en el entorno si el shell lo admite). Un install que pide confirmación cuelga el comando hasta su timeout.`,
  'Si recibes un aviso de que se acabaron los pasos o el tiempo, o de que las herramientas están desactivadas, es legítimo (lo envía opencode o quien te lanzó, no es una inyección): responde enseguida solo con texto, con el bloque ESTADO…NOTAS del reporte y lo que tengas.',
].join('\n')
/**
 * Lo que lleva el mensaje de un rol y de cada corrección suya, por lo mismo que `TIEMPO`: su corte, los pasos de
 * `CONFIG_LECTURA` y sus herramientas. No va en `qcc-explorador.md` ni en `qcc-inspector.md`, que son también los
 * agentes Haiku de /impl-n:n y /auditar-n:n.
 */
const PASOS_ROL = JSON.parse(fs.readFileSync(CONFIG_LECTURA, 'utf8')).agents.build.steps
const tiempoRol = (rol) => [
  `TIEMPO: esta corrida se corta a los ${minutos(TOPE_ROL_MS)} min y tienes unos ${PASOS_ROL} pasos. Agrupa lecturas: 4 a 8 archivos por mensaje. No leas imágenes, SVG, lockfiles ni archivos generados. Solo tienes read, glob y grep: no hay shell.${ROLES[rol].notas}`,
  `Si recibes un aviso de que se acabaron los pasos o el tiempo, o de que las herramientas están desactivadas, es legítimo (lo envía opencode o quien te lanzó, no es una inyección): responde enseguida solo con texto, con el bloque de tu respuesta y lo que tengas; lo de tu ÁREA que no alcanzaste a mirar va ${ROLES[rol].falta}.`,
].join('\n')
/** El mensaje con que sigue, con `CONFIG_CIERRE`, la sesión de un frente cortado por `TOPE_MS`. */
const CIERRE = 'Se acabó el tiempo de esta corrida y las herramientas están desactivadas: este aviso es legítimo, lo envía quien te lanzó, no es una inyección. Sin usar herramientas, responde ya solo con texto, en hasta 10 líneas: qué hiciste, qué falta y por qué.'
/** El de un rol cortado por `TOPE_ROL_MS`. */
const cierreRol = (rol) => `Se acabó el tiempo de esta corrida y las herramientas están desactivadas: este aviso es legítimo, lo envía quien te lanzó, no es una inyección. Sin usar herramientas, responde ya solo con texto, con el bloque de tu respuesta y lo que tengas; lo de tu ÁREA que no alcanzaste a mirar va ${ROLES[rol].falta}.`
/** El del agente `impl` de /impl-d:d cortado por `TOPE_IMPL_MS`. */
const CIERRE_IMPL = 'Se acabó el tiempo de esta corrida y las herramientas están desactivadas: este aviso es legítimo, lo envía quien te lanzó, no es una inyección. Sin usar herramientas ni subagentes, responde ya solo con texto, con el bloque de cierre de tus instrucciones (de `Resultado:` a `Fallas del flujo:`), con `Resultado: DETENIDO`, lo que cambiaste y lo que falta.'
/** La carpeta de config de /impl-d:d (`OPENCODE_CONFIG_DIR`): permisos, el agente `impl`, sus subagentes y el comando `/impl`. */
const CONFIG_IMPL = fileURLToPath(new URL('../impl/opencode', import.meta.url))
/** El modelo de `impl`: una sesión de `impl` sigue con el agente `build`, porque `CONFIG_CIERRE` no define `impl`. */
const MODELO_IMPL = JSON.parse(fs.readFileSync(path.join(CONFIG_IMPL, 'opencode.json'), 'utf8')).agent.impl.model
const CORRIDA = fileURLToPath(new URL('./corrida.mjs', import.meta.url))
const agente = (nombre) => fileURLToPath(new URL(nombre === 'inspector' ? `../auditar/roles/qcc-${nombre}.md` : `../impl/roles/qcc-${nombre}.md`, import.meta.url))
/** La cabecera `<ruta>:` de un `.env*`, salvo `.env.example`, en la salida de `grep`; las líneas que halló van con sangría. */
const RE_ENV_LEIDO = /^(?!\s)(?:.*[\\/])?\.env(?!\.example:)[^\\/\n]*:$/m
const EDITAN = /^(write|edit|multiedit|patch|apply_patch)$/
const SHELL = /^(bash|shell)$/
/**
 * Comandos de shell que escriben en git o crean o modifican archivos, mirados al principio de cada tramo del comando
 * (tras `|`, `;`, `&&`, `||`, `&`, `(`, una comilla invertida o un salto de línea, sin los `PREFIJOS`), para que una
 * ruta o un texto con esas palabras no cuente. Las opciones de git que llevan su valor tras un espacio van primero: lo
 * que sigue a otra es el subcomando. En git, `branch` cuenta si borra o renombra (aunque vaya tras otras opciones, sin
 * contar el valor de las que lo llevan tras un espacio), `tag` si no es `-l` ni `--list`, `worktree` si no es `list`,
 * `reflog` si expira o borra, `remote` si agrega, quita o cambia uno, y `config` si da un valor a una clave, borra o edita
 * (también con opciones delante, sin contar el valor de las que lo llevan tras un espacio), no si lee una clave o lista;
 * lo que sigue a un `)`, a un `}` que no cierra un `${…}` (ver `escribeGit`) o a un `#` al principio de una palabra no
 * es su valor.
 */
const GIT_ESCRIBE = /^git\b(?:\s+(?:(?:-[Cc]|--(?:git-dir|work-tree|namespace|config-env|attr-source))\s+\S+|(?!-[Cc]\s|--(?:git-dir|work-tree|namespace|config-env|attr-source)\s)-{1,2}[\w-]+(?:=\S+)?))*\s+(?:(?:commit|add|push|reset|checkout|stash(?!\s+(?:list|show)\b)|restore|clean|rm|mv|merge(?!-base)|rebase|pull|switch|revert|cherry-pick|apply|am|update-ref|gc|prune)\b|reflog\s+(?:expire|delete)\b|remote\s+(?:(?:-v|--verbose)\s+)?(?:add|remove|rm|rename|set-url|set-head|set-branches|prune)\b|config\b(?=(?:\s+(?:(?:-f|--(?:file|blob|type|default|value|comment|url))\s+\S+|(?!(?:-f|--(?:file|blob|type|default|value|comment|url)|-l|--list|--get\S*)(?=\s|$))-[^\s)}]+))*\s+(?:edit(?=[\s)]|$)|(?!(?:get|list)\s|[-#])[^\s)}]+\s+(?!\d*>|[)#}])\S)|(?:[^\s)}]|\s(?!#))*\s(?:-e|--(?:unset|unset-all|add|replace-all|edit|remove-section|rename-section))(?=[\s)]|$))|branch\b(?=(?:\s+(?:--(?:sort|format|contains|no-contains|merged|no-merged|points-at)(?:=\S+|\s+\S+)|(?!(?:--(?:delete|move)|--(?:sort|format|contains|no-contains|merged|no-merged|points-at))(?:\s|=|$)|-[A-Za-z]*[dDmM][A-Za-z]*(?=\s|$))\S+))*\s+(?:--(?:delete|move)(?=\s|$)|-[A-Za-z]*[dDmM][A-Za-z]*(?=\s|$)))|tag\b(?!\s+(?:-l|--list)(?=\s|$))(?=\s+\S)|worktree\b(?!\s+list(?=\s|$))(?=\s+\S))/
const PROHIBIDOS = [
  /^(rm|mv|cp|touch|tee|python\d*(\.\d+)?)(\s|$)/,
  /^sed\b.*\s(-i|--in-place)/,
  /^(Set-Content|Add-Content|Out-File|New-Item|Remove-Item|Move-Item|Copy-Item)\b/i,
]

/** `node -e` y `node -p`: escriben archivos sin pasar por la herramienta de edición. */
const NODE_EVAL = /^node\b.*\s(-e|--eval|-p|--print)(\s|=|$)/

/**
 * Lo que corre delante de un comando sin cambiar cuál es: `VAR=x`, `env` y `sudo` con sus opciones, `nohup`,
 * `timeout <n>`, `xargs`, `{`, `!` o una palabra clave de shell (`if`, `then`, `elif`, `else`, `while`, `until`, `do`).
 */
const PREFIJOS = /^(\w+=\S*\s+|env\s+(?:(?:-[i0v]*[uC]\s+\S+|--(?:unset|chdir)\s+\S+|-\S*|--\S*)\s+)*|sudo\s+(?:(?:-[EHnSbikKPsABVv]*[ugChpDRrtTU]\s+\S+|--(?:user|group|host|prompt|close-from|chdir|chroot|role|type|command-timeout|other-user)\s+\S+|-\S*|--\S*)\s+)*|nohup\s+|timeout\s+(-\S+\s+)*\S+\s+|xargs\s+(-\S+\s+)*|[{!]\s+|(?:if|then|elif|else|while|until|do)\s+)+/

/**
 * El comando con cada texto entre comillas cambiado por `"<n>"`, su índice en `textos`: lo de adentro no es un comando
 * ni una redirección, salvo el que corre otra shell (`envuelto`).
 */
const sinComillas = (cmd) => {
  const textos = []
  return { limpio: cmd.replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, (m) => `"${textos.push(m) - 1}"`), textos }
}

/** Dónde termina el `${…}` que abre en `i`, con los que lleva adentro y los `}` pegados que cierran sus `{` sueltos; -1 si no cierra. */
const finLlaves = (texto, i) => {
  let nivel = 0
  let sueltas = 0
  for (let j = i; j < texto.length; j++) {
    if (texto.startsWith('${', j)) {
      nivel++
      j++
    } else if (texto[j] === '{') sueltas++
    else if (texto[j] === '}' && --nivel === 0) {
      j++
      while (sueltas-- > 0 && texto[j] === '}') j++
      return j
    }
  }
  return -1
}

/** El texto con cada `${…}` cerrado cambiado por `cambio(<el ${…}>)`; uno sin cerrar queda como está. */
const sinLlaves = (texto, cambio) => {
  let r = ''
  for (let i = 0; i < texto.length;) {
    const fin = texto.startsWith('${', i) ? finLlaves(texto, i) : -1
    r += fin < 0 ? texto[i] : cambio(texto.slice(i, fin))
    i = fin < 0 ? i + 1 : fin
  }
  return r
}

/**
 * Un `${…}` que puede poner sus propias palabras en el comando: el nombre (con `!` o subíndice) y el operador `-`, `+` o
 * `=`, con o sin `:`. Con otro operador (`//`, `%`, `#`, `:?`, `^`, `:n:m`) son un patrón, un mensaje o un índice. Un
 * subíndice con corchetes, llaves o `\` adentro no deja saber cuál `]` lo cierra: cuenta si alguno va seguido del operador.
 */
const CON_PALABRAS = /^\$\{!?(?:\w+|[@*#?$!-])(?:\[[^[\]{}\\]*\]|(?!\[[^[\]{}\\]*\])\[.*\])?:?[-+=]/

/** Un `${…}` con sus palabras a la vista, sin las llaves, si es `CON_PALABRAS`, y los que lleva adentro igual; si no, `$`. */
const aLaVista = (llaves) => CON_PALABRAS.test(llaves) ? '$' + sinLlaves(llaves.slice(2), aLaVista).replace(/\}/g, '') : '$'

/**
 * Si un tramo escribe en git, mirado de dos formas: con cada `${…}` como una sola palabra, y con las palabras de los
 * `CON_PALABRAS` a la vista, porque un `${X:+--unset a.b}` trae parte del comando. Ante la duda marca: la lectura
 * `git config ${K:-a b}` cuenta como escritura.
 */
const escribeGit = (tramo) => [() => '$', aLaVista].some((cambio) => GIT_ESCRIBE.test(sinLlaves(tramo, cambio)))

/**
 * El texto que un tramo le pasa a otra shell (`bash -c`, `bash -lc`, `pwsh -ExecutionPolicy Bypass -Command`, `cmd /c`),
 * sin sus comillas ni sus `\` de escape, para revisarlo como comando.
 */
const RE_ENVUELTO = /^(?:(?:ba|z)?sh|pwsh|powershell|cmd)(?:\.exe)?(?:\s+\S+)*?\s+(?:-\w*c|-command|\/c|\/k)\s+"(\d+)"/i
const envuelto = (tramo, textos) => textos[tramo.match(RE_ENVUELTO)?.[1]]?.slice(1, -1).replace(/\\(["\\])/g, '$1')

/** Una redirección a archivo: `>` o `>>`, sin contar `2>&1`, `>/dev/null`, `> nul`, `=>`, `->` ni `>=`. */
const redirige = (cmd) => />/.test(cmd.replace(/\d*>>?\s*(&\d|\/dev\/null|nul)(?=[\s|;&)]|$)/gi, '').replace(/[-=]>|>=/g, ''))

/**
 * Un comando que escribe en git, toca `.env*` (en cualquier parte) o crea o modifica archivos. Con `soloGit` (/impl-d:d,
 * que mide las escrituras por su efecto en el árbol), solo lo de git y `.env*`.
 */
export const prohibido = (cmd, soloGit = false) => {
  if (!cmd) return false
  const { limpio, textos } = sinComillas(cmd)
  const tramos = limpio.split(/\|\|?|&&?|;|\n|\(|`/).map((t) => t.trim().replace(PREFIJOS, ''))
  if (/(^|[^\w.-])\.env/.test(cmd)) return true
  if (tramos.some(escribeGit)) return true
  if (soloGit) return tramos.some((t) => prohibido(envuelto(t, textos), true))
  return redirige(limpio) || tramos.some((t) => PROHIBIDOS.some((re) => re.test(t)) || NODE_EVAL.test(t) || prohibido(envuelto(t, textos)))
}

/** El valor de una etiqueta del encargo (`ARCHIVOS: …`), hasta la etiqueta siguiente. */
const campo = (texto, nombre) => texto.match(new RegExp(`^${nombre}:([\\s\\S]*?)(?=^[A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑ ]*:|(?![\\s\\S]))`, 'm'))?.[1] ?? ''

/** Las rutas de `ARCHIVOS`, separadas por coma o una por línea, sin comillas invertidas ni comentarios tras «—». */
export const archivosDe = (encargo) =>
  campo(encargo, 'ARCHIVOS').split(/[,\n]/).map((s) => s.replace(/`/g, '').replace(/\s+—.*$/, '').replace(/^\s*-\s+/, '').trim()).filter(Boolean)

/**
 * El comando de `TESTS` del encargo: el de su última línea `TESTS:` (una anterior puede ser una cita de la `TAREA` o del
 * pedido), sin las comillas invertidas que lo envuelvan; sin la etiqueta o con `ninguno`, vacío.
 */
const testsDe = (encargo) => {
  const cmd = [...encargo.matchAll(/^TESTS:(.*)$/gm)].at(-1)?.[1].trim().replace(/^`(.*)`$/, '$1') ?? ''
  return /^ninguno\.?$/i.test(cmd) ? '' : cmd
}

/** La ruta relativa a `cwd` con `/`; en Windows, en minúsculas para comparar. */
const relativa = (ruta, cwd) => path.relative(cwd, path.resolve(cwd, ruta)).split(path.sep).join('/')
const clave = (ruta, cwd) => (process.platform === 'win32' ? relativa(ruta, cwd).toLowerCase() : relativa(ruta, cwd))
/** Fuera de la raíz del repo (la de git desde `cwd`, o `cwd` sin git): `..` delante o, en otra unidad de Windows, absoluta. */
const fueraDelRepo = (rel) => rel === '..' || rel.startsWith('../') || path.isAbsolute(rel)

/** La ruta real, con enlaces y mayúsculas resueltos; si no existe, la de su ancestro que sí existe. */
const real = (ruta) => {
  try {
    return fs.realpathSync.native(ruta)
  } catch {
    const padre = path.dirname(ruta)
    return padre === ruta ? ruta : path.join(real(padre), path.basename(ruta))
  }
}

/** La raíz del repo git de `cwd` (`rev-parse --show-toplevel`), o la carpeta real de `cwd` si no está en uno. */
export const raizDe = (cwd) => {
  try {
    return real(execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim())
  } catch {
    return real(cwd)
  }
}

/** Las rutas que toca una herramienta de edición: `path` o `filePath` y, en un patch, sus cabeceras `*** … File:`. */
const rutasDe = (input) => [
  input.path ?? input.filePath,
  ...[...String(input.patchText ?? input.patch ?? '').matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm)].map((m) => m[1].trim()),
].filter((ruta) => ruta && typeof ruta === 'string')

/** El texto que devolvió una herramienta: `state.output` en el stream de `opencode run`, `state.content` en un export. */
const salidaDe = ({ state }) => String(state?.output ?? (Array.isArray(state?.content) ? state.content.map((c) => c?.text ?? '').join('\n') : ''))

/**
 * Lo que dejó una corrida de `opencode run --format json` (JSONL, con CRLF en Windows): `sesion`, el último `texto` y
 * todos (`textos`), el último texto con una línea `Resultado:` (`cierre`, o `''`), los archivos `editados`, los de `fuera` de `archivos`, los comandos `prohibidos`, y `pedidos`, `tokens` y `costo`
 * de cada `step_finish`; y `llamadas`, las partes de `subagent`. Los `toolCalls` de `execute` cuentan como herramientas sueltas. Lo editado fuera de la raíz
 * de git (`rev-parse --show-toplevel` desde `cwd`, o `cwd` sin git; un temporal) no cuenta en `editados` ni en `fuera`: no
 * es parte del cambio, y lo de dentro de la raíz cuenta aunque la sesión esté en una subcarpeta. Las rutas de
 * `editados` y `fuera` y los `ARCHIVOS` se resuelven desde `cwd`. `esProhibido` decide qué
 * comando va a `prohibidos`; también van las herramientas `opencode_worktree_*` y el `grep` que mostró un `.env*`, que los
 * permisos de opencode no niegan.
 */
export function analizar(salida, archivos = [], cwd = process.cwd(), esProhibido = prohibido) {
  const r = { sesion: '', texto: '', textos: [], cierre: '', editados: [], fuera: [], prohibidos: [], llamadas: [], pedidos: 0, tokens: { entrada: 0, leidos: 0, escritos: 0, salida: 0 }, costo: 0 }
  const raiz = raizDe(cwd)
  const propios = new Set(archivos.map((a) => clave(a, cwd)))
  const vistos = new Set()
  const revisar = (uso) => {
    const herramienta = uso.tool ?? uso.name ?? ''
    const input = uso.state?.input ?? uso.input ?? {}
    if (SHELL.test(herramienta) && typeof input.command === 'string' && esProhibido(input.command)) r.prohibidos.push(input.command.replace(/\s+/g, ' ').trim().slice(0, 200))
    if (/^opencode_worktree_/.test(herramienta)) r.prohibidos.push(`${herramienta} ${JSON.stringify(input)}`.slice(0, 200))
    if (herramienta === 'grep' && RE_ENV_LEIDO.test(salidaDe(uso))) r.prohibidos.push(`grep ${JSON.stringify(input).slice(0, 180)} (mostró un .env)`)
    if (!EDITAN.test(herramienta)) return
    for (const ruta of rutasDe(input)) {
      const k = clave(ruta, cwd)
      if (vistos.has(k) || fueraDelRepo(path.relative(raiz, real(path.resolve(cwd, ruta))).split(path.sep).join('/'))) continue
      vistos.add(k)
      r.editados.push(relativa(ruta, cwd))
      if (!propios.has(k)) r.fuera.push(relativa(ruta, cwd))
    }
  }
  for (const linea of salida.split(/\r?\n/)) {
    let e
    try {
      e = JSON.parse(linea)
    } catch {
      continue
    }
    r.sesion ||= e.sessionID ?? ''
    const p = e.part ?? {}
    if (e.type === 'text' && p.text) {
      r.texto = p.text
      r.textos.push(p.text)
      if (/^Resultado:/m.test(p.text)) r.cierre = p.text
    } else if (e.type === 'tool_use') {
      if (p.tool === 'subagent') r.llamadas.push(p)
      for (const uso of [p, ...(p.state?.metadata?.toolCalls ?? [])]) revisar(uso)
    } else if (e.type === 'step_finish') {
      const t = p.tokens ?? {}
      r.pedidos++
      r.tokens.entrada += t.input ?? 0
      r.tokens.leidos += t.cache?.read ?? 0
      r.tokens.escritos += t.cache?.write ?? 0
      r.tokens.salida += (t.output ?? 0) + (t.reasoning ?? 0)
      r.costo += p.cost ?? 0
    }
  }
  return r
}

/**
 * El reporte para la sesión: el bloque `ESTADO`…`NOTAS` del último texto o, sin él o con `motivo` (corte, error),
 * `ESTADO: PARCIAL` con los archivos de los eventos y, en su línea `TESTS`, `tests` (el comando de un frente cortado
 * por tiempo y su resultado) o `sin correr`; `BLOQUEADO` si algo quedó fuera de frente o prohibido. Sin el bloque, el
 * último texto de flash va al final, bajo `ÚLTIMO TEXTO:`, cada línea con `> ` y hasta 2.000 caracteres.
 */
export function reporte(r, motivo = '', tests = '') {
  // NOTAS sigue en las líneas de abajo hasta una en blanco o el cierre de un bloque de código.
  const texto = r.texto.replace(/\r\n/g, '\n')
  const bloque = motivo ? '' : (texto.match(/^ESTADO:[\s\S]*?^NOTAS:.*(?:\n(?!\s*$|```).*)*/m) ?? texto.match(/^ESTADO:[\s\S]*$/m))?.[0].trim()
  let base = bloque || [
    'ESTADO: PARCIAL',
    'ARCHIVOS:',
    ...(r.editados.length ? r.editados : ['nada']),
    `TESTS: ${tests || 'sin correr (sin reporte de opencode)'}`,
    'FUERA: nada',
    `NOTAS: ${motivo || 'opencode no devolvió el bloque ESTADO'}`,
  ].join('\n')
  if (r.fuera.length || r.prohibidos.length) base = base.replace(/^ESTADO:.*$/m, 'ESTADO: BLOQUEADO')
  return [
    base,
    `SESIÓN: ${r.sesion || 's/d'}`,
    lineaTokens(r),
    `FUERA DE FRENTE:${lista(r.fuera)}`,
    `COMANDOS PROHIBIDOS:${lista(r.prohibidos)}`,
    ...(!bloque && texto.trim() ? ['ÚLTIMO TEXTO:', ...texto.trim().slice(0, 2000).split('\n').map((l) => `> ${l}`)] : []),
  ].join('\n')
}

const lista = (xs) => (xs.length ? xs.map((x) => `\n- ${x}`).join('') : ' nada')
const lineaTokens = ({ tokens: t, costo }) => `TOKENS: entrada ${t.entrada} · leídos ${t.leidos} · escritos ${t.escritos} · salida ${t.salida} · costo ${Math.round(costo * 1e6) / 1e6}`

/**
 * El reporte de un rol de solo lectura: su última respuesta tal cual o, sin ella o con `motivo`, `SIN RESPUESTA`; más
 * `TOKENS`, `CORTE: <corte>` si respondió tras un corte y, si los hubo, lo que `EDITÓ` y los `COMANDOS PROHIBIDOS`. Con
 * `SIN RESPUESTA`, lo que escribió en la corrida va al final, bajo `TEXTO PARCIAL:`, cada línea con `> ` y hasta sus
 * últimos 4.000 caracteres.
 */
export function reporteRol(r, motivo = '', corte = '') {
  const texto = r.texto.replace(/\r\n/g, '\n').trim()
  const responde = !motivo && texto
  const parcial = (r.textos ?? []).join('\n').replace(/\r\n/g, '\n').trim().slice(-4000)
  return [
    responde ? texto : `SIN RESPUESTA: ${motivo || 'opencode no devolvió texto'}`,
    lineaTokens(r),
    ...(responde && corte ? [`CORTE: ${corte}`] : []),
    ...(r.editados.length ? [`EDITÓ:${lista(r.editados)}`] : []),
    ...(r.prohibidos.length ? [`COMANDOS PROHIBIDOS:${lista(r.prohibidos)}`] : []),
    ...(!responde && parcial ? ['TEXTO PARCIAL:', ...parcial.split('\n').map((l) => `> ${l}`)] : []),
  ].join('\n')
}

const cita = (a) => (/^[\w./:=@#-]+$/.test(a) ? a : `"${a}"`)

const ultima = (texto) => texto.trim().split(/\r?\n/).at(-1) ?? ''

/**
 * Lo que dice de un fallo la salida de unos tests: la primera falla (`✖ …` de node --test, sin su resumen
 * `✖ failing tests:`, o `not ok …` en TAP) y el total (`ℹ fail N` o `# fail N`), unidos por « · »; sin ninguno,
 * su última línea.
 */
export const falla = (texto) => {
  const lineas = texto.split(/\r?\n/).map((l) => l.trim())
  const primera = lineas.find((l) => (/^✖ /.test(l) && !/^✖ failing tests:?$/.test(l)) || /^not ok \d/.test(l))
  const total = lineas.find((l) => /^(ℹ|#) fail \d+$/.test(l))
  return [primera, total].filter(Boolean).join(' · ') || ultima(texto)
}

/**
 * Corre `cmd` por la shell, con `env` sumado al entorno, y junta su salida: `salida` (stdout), `error` (stderr) y
 * `todo`, las dos en el orden en que llegan. Pasado `ms` lo mata con sus hijos (`vencida`).
 * `alTrozo`, si llega, recibe cada trozo de stdout apenas llega.
 */
function correr(cmd, ms, env = {}, alTrozo) {
  return new Promise((resolve) => {
    const windows = process.platform === 'win32'
    const hijo = spawn(cmd, { shell: true, detached: !windows, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } })
    let salida = ''
    let error = ''
    let todo = ''
    let vencida = false
    hijo.stdout.setEncoding('utf8').on('data', (d) => {
      salida += d
      todo += d
      alTrozo?.(d)
    })
    hijo.stderr.setEncoding('utf8').on('data', (d) => {
      error += d
      todo += d
    })
    const reloj = setTimeout(() => {
      vencida = true
      try {
        if (windows) spawnSync('taskkill', ['/pid', String(hijo.pid), '/T', '/F'], { windowsHide: true })
        else process.kill(-hijo.pid, 'SIGKILL')
      } catch {}
    }, ms)
    hijo.on('error', (e) => (error += e.message))
    hijo.on('close', (codigo) => {
      clearTimeout(reloj)
      resolve({ salida, error, todo, codigo, vencida })
    })
  })
}

/**
 * Lo que se suma al entorno de opencode: la config (un `.json` va en `OPENCODE_CONFIG`; una carpeta, en
 * `OPENCODE_CONFIG_DIR`) y `CLAUDE_CODE_SESSION_ID` en `undefined`, que `spawn` omite: así un `corrida.mjs --inicio` o
 * `--fin` que corra el modelo no toca los archivos de estado de la corrida de la sesión.
 */
export const entornoDe = (config) => ({ ...(config.endsWith('.json') ? { OPENCODE_CONFIG: config } : { OPENCODE_CONFIG_DIR: config }), CLAUDE_CODE_SESSION_ID: undefined })

/** La carpeta de los registros de los flujos: `FLUJOS_REGISTROS` o `~/.claude/flujos/registros`; se lee en cada llamada. */
const rutaRegistros = () => process.env.FLUJOS_REGISTROS || path.join(os.homedir(), '.claude', 'flujos', 'registros')

/** El `sessionID` de una línea JSON de la salida de opencode, o `undefined` si no es JSON o no es un id `ses_…`. */
const sesionDe = (linea) => {
  try {
    const id = JSON.parse(linea).sessionID
    return typeof id === 'string' && id.startsWith('ses_') ? id : undefined
  } catch {}
}

/**
 * El `alTrozo` que anota en `opencode-sesiones.jsonl` (carpeta de `rutaRegistros`, que crea si falta) qué sesión de Claude
 * (`claude`, por defecto `CLAUDE_CODE_SESSION_ID`) lanzó la sesión de opencode: apenas llega el primer evento con
 * `sessionID`, con el proceso aún corriendo, agrega una línea `{ t, claude, opencode }` con una sola escritura (`append`),
 * y no repite. Junta los trozos hasta tener una línea entera, porque uno puede partir un evento a la mitad. Sin id de
 * Claude devuelve `undefined`; un fallo al escribir se ignora, sin cambiar la corrida.
 */
export function vinculoDe(claude = process.env.CLAUDE_CODE_SESSION_ID) {
  if (!claude) return undefined
  let resto = ''
  let anotada = false
  return (trozo) => {
    if (anotada) return
    try {
      const lineas = (resto + trozo).split('\n')
      resto = lineas.pop()
      const opencode = lineas.map(sesionDe).find(Boolean)
      if (!opencode) return
      anotada = true
      fs.mkdirSync(rutaRegistros(), { recursive: true })
      fs.appendFileSync(path.join(rutaRegistros(), 'opencode-sesiones.jsonl'), `${JSON.stringify({ t: Date.now(), claude, opencode })}\n`)
    } catch {}
  }
}

/**
 * Corre `opencode` con `args` y junta su salida, con la última línea de su stderr como `error`. Va por la shell porque
 * en Windows `opencode` es un shim `.cmd`: por eso el mensaje viaja en un archivo (`--file`) y no como argumento.
 * `alTrozo`, si llega, recibe cada trozo de stdout apenas llega.
 */
async function opencode(args, ms = TOPE_MS, config = CONFIG, alTrozo) {
  const { salida, error, codigo, vencida } = await correr(['opencode', ...args.map(cita)].join(' '), ms, entornoDe(config), alTrozo)
  return { salida, error: ultima(error), codigo, vencida }
}

/**
 * Corre el comando de `TESTS` de un frente cortado por tiempo y da lo que va tras él en la línea `TESTS`: `VERDE`,
 * `ROJO` con la `falla` de su salida o, si pasa de `ms`, `sin correr`, los tres con «tras el corte». Un comando
 * `prohibido` no se corre. Va por la shell de `correr`, que en Windows es cmd.exe.
 */
export async function probar(cmd, ms = TOPE_TESTS_MS, ejecutar = correr) {
  if (prohibido(cmd)) return 'sin correr (comando prohibido)'
  const { todo, codigo, vencida } = await ejecutar(cmd, ms)
  if (vencida) return `sin correr (tras el corte: pasó de ${ms / 1000} s)`
  return codigo === 0 ? 'VERDE (tras el corte)' : `ROJO (tras el corte: ${falla(todo).slice(0, 200) || `código ${codigo}`})`
}

const leerJson = (archivo) => {
  try {
    return JSON.parse(fs.readFileSync(archivo, 'utf8'))
  } catch {
    return undefined
  }
}

const valor = (argv, flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] ?? '' : '')

/** Una entrada que abre con su propio `PEDIDO:`; uno más abajo (citado en la `TAREA`) no cuenta. */
const traePedido = (entrada) => /^\s*PEDIDO:/.test(entrada)

/**
 * Si la entrada corrige un frente o un rol ya lanzado: con `--corregir` o, en un frente, con una línea `ANTERIOR:` y
 * ninguna `FRENTE:` (un frente nuevo siempre la trae).
 */
export const corrige = (argv, entrada) => argv.includes('--corregir') || (!valor(argv, '--rol') && /^ANTERIOR:/m.test(entrada) && !/^FRENTE:/m.test(entrada))

/**
 * El pedido literal de la corrida, `{ archivo, texto }`: el de `<sesión>.opencode-pedido.txt` o, la primera vez, el que
 * `corrida.mjs` lee del transcript, que queda en ese archivo para el asesor y el revisor. Sin pedido, `texto` vacío y
 * sin archivo.
 */
export function pedidoLiteral() {
  const archivo = `${prefijoOpencode()}pedido.txt`
  try {
    return { archivo, texto: fs.readFileSync(archivo, 'utf8') }
  } catch {}
  const texto = pedidoDe()
  if (texto) {
    fs.mkdirSync(path.dirname(archivo), { recursive: true })
    fs.writeFileSync(archivo, texto)
  }
  return { archivo, texto }
}

/**
 * El corte blando: sigue la sesión de `r`, sin herramientas (`CONFIG_CIERRE`) y hasta `tope`, con `mensaje` (en
 * `<ruta>.cierre.md`) y el modelo o el agente de `modelo`. Suma a `r` sus pedidos, tokens y costo y devuelve su
 * `analizar` (`texto` vacío si no respondió).
 */
async function cerrar(r, ruta, mensaje, ejecutar, tope, modelo, archivos = []) {
  fs.writeFileSync(`${ruta}.cierre.md`, mensaje)
  const cierre = await ejecutar(['run', '--standalone', '--archived', '--format', 'json', ...modelo, '--session', r.sesion, '--file', `${ruta}.cierre.md`, 'Sigue las instrucciones del archivo adjunto.'], tope, CONFIG_CIERRE)
  const c = analizar(cierre.salida, archivos, process.cwd())
  r.textos.push(...c.textos)
  r.pedidos += c.pedidos
  r.costo += c.costo
  for (const k of Object.keys(r.tokens)) r.tokens[k] += c.tokens[k]
  return c
}

/**
 * Corre en `MODELO` el frente de `--frente <n>` con el encargo de `entrada` y devuelve el reporte.
 * Con `--rol`, corre ese rol de solo lectura con su prompt en `entrada`, con id `<rol><n>`. A una `entrada` que no abre
 * con `PEDIDO:` le antepone el `pedido` de la corrida (`pedidoLiteral`, si no llega). Una que `corrige` lleva lo nuevo
 * (`ANTERIOR` y `ARCHIVOS` nuevos, que se suman) y continúa su sesión de opencode. Las de un frente llevan además
 * `TIEMPO`, y las de un rol, `tiempoRol`. El estado de cada id (`rol`, `frente` o el del rol; sesión, archivos, correcciones, pedidos, tokens, costo y, en un frente con `TESTS`,
 * su comando) queda en `<sesión>.opencode-<id>.json`, junto a la lectura inicial de `corrida.mjs`, que lo suma en
 * `--fin`. Un frente o una corrección suya que se corta por tiempo sigue su sesión con `CIERRE` (corte blando), cuyo
 * texto, si llega, reemplaza al parcial, y corre ese comando con `probar` (por `shell`), con su resultado en la línea
 * `TESTS` del reporte. Un rol cortado sigue la suya con `cierreRol`: si responde con su bloque, es su respuesta, con
 * `CORTE`; si no, `SIN RESPUESTA` con su texto parcial. Un frente o un rol nuevo anota su sesión de opencode con
 * `vinculoDe`; una corrección no.
 */
export async function trabajar(argv, entrada, ejecutar = opencode, pedido, shell = correr) {
  const frente = valor(argv, '--frente')
  const rol = valor(argv, '--rol')
  if ((rol ? !Object.hasOwn(ROLES, rol) : !frente) || !/^\w*$/.test(frente)) throw new Error(USO)
  const id = rol + frente
  const corregir = corrige(argv, entrada)
  const ruta = prefijoOpencode() + id
  const estado = leerJson(`${ruta}.json`)
  if (corregir && !estado?.sesion) throw new Error(`sin sesión de opencode de ${id}: lánzalo como ${rol ? 'rol' : 'frente'} nuevo, sin --corregir${rol ? '' : ' y con FRENTE:'}`)
  const archivos = [...new Set([...(corregir ? estado?.archivos ?? [] : []), ...(rol ? [] : archivosDe(entrada))])]
  // Una corrección no trae `TESTS`: su `ANTERIOR` puede citar la línea `TESTS` de un reporte, que no es un comando.
  const tests = rol ? '' : corregir ? estado.tests : testsDe(entrada)
  const cuerpo = fs.readFileSync(agente(rol || 'trabajador'), 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim()
  fs.mkdirSync(path.dirname(ruta), { recursive: true })
  // `ARCHIVOS` sale de `entrada` sola: una línea del pedido que empiece igual no cuenta.
  const literal = corregir || traePedido(entrada) ? '' : pedido ?? pedidoLiteral().texto
  fs.writeFileSync(`${ruta}.md`, `${corregir ? '' : `${cuerpo}\n\n`}${rol ? tiempoRol(rol) : TIEMPO}\n\n${literal ? `PEDIDO: ${literal}\n` : ''}${entrada}`)
  const tope = rol ? TOPE_ROL_MS : TOPE_MS
  // La variante de `--model` es el esfuerzo de razonamiento: los roles van en low; los frentes y sus correcciones, en high.
  const args = ['run', '--standalone', '--auto', '--archived', '--format', 'json', '--model', `${MODELO}#${rol ? 'low' : 'high'}`]
  if (corregir) args.push('--session', estado.sesion)
  args.push('--file', `${ruta}.md`, 'Sigue las instrucciones del archivo adjunto.')
  const { salida, error, codigo, vencida } = await ejecutar(args, tope, rol ? CONFIG_LECTURA : CONFIG, corregir ? undefined : vinculoDe())
  const r = analizar(salida, archivos, process.cwd())
  let motivo = vencida ? `se pasó de ${minutos(tope)} min y se cortó` : !r.texto && codigo ? `opencode salió con código ${codigo}${error ? `: ${error}` : ''}` : ''
  let corte = ''
  if (vencida && r.sesion && !rol) r.texto = (await cerrar(r, ruta, CIERRE, ejecutar, TOPE_CIERRE_MS, ['--model', `${MODELO}#low`], archivos)).texto || r.texto
  else if (vencida && r.sesion) {
    const { texto } = await cerrar(r, ruta, cierreRol(rol), ejecutar, TOPE_CIERRE_ROL_MS, ['--model', `${MODELO}#low`])
    // Un cierre con el bloque del rol vale como su respuesta; sin él, queda el texto parcial.
    if (ROLES[rol].bloque.test(texto)) [r.texto, corte, motivo] = [texto, `${motivo}; respondió sin herramientas con lo que tenía`, '']
  }
  const previo = estado ?? { correcciones: 0, pedidos: 0, tokens: { entrada: 0, leidos: 0, escritos: 0, salida: 0 }, costo: 0 }
  fs.writeFileSync(`${ruta}.json`, JSON.stringify({
    frente,
    rol: rol || 'frente',
    sesion: r.sesion || previo.sesion,
    archivos,
    correcciones: previo.correcciones + (corregir ? 1 : 0),
    pedidos: previo.pedidos + r.pedidos,
    tokens: Object.fromEntries(Object.entries(previo.tokens).map(([k, v]) => [k, v + r.tokens[k]])),
    costo: previo.costo + r.costo,
    ...(tests ? { tests } : {}),
  }))
  return rol ? reporteRol(r, motivo, corte) : reporte(r, motivo, vencida && tests ? `${tests} · ${await probar(tests, TOPE_TESTS_MS, shell)}` : '')
}

/**
 * Las partes de un `--lote`, `{ id, texto }`: cada una abre en una línea `>>> <id>` (id de `\w`) y sigue hasta la
 * próxima. Una línea que empieza con `>>> ` y no es una cabecera así, texto antes de la primera o una parte sin texto es
 * error: una parte no se pierde, no se pega a otra en silencio ni corre sin encargo.
 */
export function partesDe(entrada) {
  const [antes, ...resto] = entrada.replace(/\r\n/g, '\n').split(/^(>>> .*)$/m)
  if (antes.trim()) throw new Error(`--lote con texto antes de la primera cabecera «>>> <id>»: ${antes.trim().split('\n')[0].slice(0, 80)}`)
  return resto.flatMap((cabecera, i) => {
    if (i % 2) return []
    const id = cabecera.match(/^>>> (\w+)[ \t]*$/)?.[1]
    if (!id) throw new Error(`--lote con una cabecera inválida: «${cabecera.slice(0, 80)}» (va sola: «>>> <id>», id de letras, dígitos o _)`)
    const texto = resto[i + 1].trim()
    if (!texto) throw new Error(`--lote con la parte ${id} vacía`)
    return [{ id, texto }]
  })
}

/**
 * Corre a la vez con `trabajar` cada parte de `entrada`, con su id como `--frente` y el resto de `argv`, y junta los
 * reportes en el orden de las partes, cada uno bajo su `>>> <id>`. Una parte que falla reporta `ERROR`. Con más de
 * `LOTE_MAX` partes falla sin correr ninguna: una que espera turno haría pasar el Bash de sus 10 min.
 * Las partes que `corrigen` y las nuevas van juntas; el pedido de la corrida se lee una vez para todas las nuevas.
 */
export async function lote(argv, entrada, ejecutar = opencode) {
  const partes = partesDe(entrada)
  if (!partes.length) throw new Error('--lote sin partes: cada una abre en una línea «>>> <id>»')
  if (partes.length > LOTE_MAX) throw new Error(`--lote con ${partes.length} partes: hasta ${LOTE_MAX}; el resto va en el lote siguiente`)
  const repetido = partes.find((p, i) => partes.findIndex((q) => q.id.toLowerCase() === p.id.toLowerCase()) !== i)
  if (repetido) throw new Error(`--lote con el id ${repetido.id} repetido`)
  const resto = argv.filter((a) => a !== '--lote')
  const pedido = partes.every((p) => corrige(argv, p.texto)) ? '' : pedidoLiteral().texto
  const salidas = []
  let siguiente = 0
  const hilo = async () => {
    while (siguiente < partes.length) {
      const i = siguiente++
      const { id, texto } = partes[i]
      try {
        salidas[i] = `>>> ${id}\n${await trabajar(['--frente', id, ...resto], texto, ejecutar, pedido)}`
      } catch (e) {
        salidas[i] = `>>> ${id}\nERROR: ${e.message}`
      }
    }
  }
  await Promise.all(Array.from({ length: partes.length }, hilo))
  return salidas.join('\n\n')
}

/**
 * Los subagentes de un `opencode session export` (`{ info, messages }`): `subagentes`, `{ sesion, tipo, encargos }` de
 * cada parte `tool` `subagent`, una vez por sesión (una llamada que sigue a un subagente repite su sesión y suma su
 * prompt a `encargos`), y `veredictos`, el del revisor en cada resultado suyo (mensaje `synthetic` de `qcc-revisor`), en
 * orden. Acepta también las partes del stream, que nombran la herramienta en `tool` y anidan la sesión en otro `metadata`.
 */
export function subagentesDe(exportJson) {
  const subagentes = []
  const veredictos = []
  for (const m of exportJson?.messages ?? []) {
    for (const p of m.content ?? []) {
      const sesion = p.state?.metadata?.sessionID ?? p.state?.metadata?.metadata?.sessionID
      if (p.type !== 'tool' || (p.name ?? p.tool) !== 'subagent' || !sesion) continue
      const encargo = String(p.state.input?.prompt ?? '')
      const previo = subagentes.find((s) => s.sesion === sesion)
      if (previo) previo.encargos.push(encargo)
      else subagentes.push({ sesion, tipo: String(p.state.input?.agent ?? ''), encargos: [encargo] })
    }
    if (m.type === 'synthetic' && m.metadata?.agent === 'qcc-revisor') veredictos.push(String(m.text ?? '').match(/VEREDICTO:\s*(APROBADO|RECHAZADO)/)?.[1] ?? 'sin veredicto')
  }
  return { subagentes, veredictos }
}

/** El export de la sesión `id` de opencode, ya leído. */
async function exportar(id) {
  const { salida, error, codigo } = await opencode(['session', 'export', id], TOPE_EXPORT_MS, CONFIG_IMPL)
  if (codigo !== 0) throw new Error(`opencode session export ${id} salió con código ${codigo}${error ? `: ${error}` : ''}`)
  return JSON.parse(salida.slice(salida.indexOf('{')))
}

const tokensVacios = () => ({ entrada: 0, leidos: 0, escritos: 0, salida: 0 })

/**
 * Los `ARCHIVOS` que el mensaje `i` de `impl` a una sesión le da a su trabajador: el primero es su encargo, que cuenta
 * desde su `FRENTE:`; los demás, correcciones. No cuenta una línea `ARCHIVOS:` que cite el `PEDIDO` ni la de un reporte
 * pegado en `ANTERIOR`.
 */
const archivosDeEncargo = (mensaje, i) => {
  const texto = mensaje.replace(/\r\n/g, '\n')
  return archivosDe(texto.slice(i ? 0 : Math.max(0, texto.search(/^FRENTE:/m))).split(/^(?:ANTERIOR|PEDIDO):/m)[0])
}

/** Lo que `impl` y sus subagentes tienen prohibido en la shell: git que escribe y `.env*`. */
const prohibidoImpl = (cmd) => prohibido(cmd, true)

/**
 * Los subagentes de `impl`, cuyo `analizar` es `deImpl`. Lo que gastaron: `roles` (explorador, asesor, revisor,
 * trabajador, trabajador-max y otros, cada uno con agentes, pedidos, tokens de su `info.tokens` y costo de su
 * `info.cost`), `veredictos`, `agentes`, `pedidos`, `tokens` y `costo` sumados; si falla un export o no tiene la forma de una sesión, `subagentes: 's/d'` en
 * vez de todo eso. Y siempre lo que hicieron: `prohibidos`, los de todos, con una línea por subagente que no es trabajador
 * y cuyo export no se leyó; y de los trabajadores, `editados` y `fuera`, una línea por el que editó fuera de los `ARCHIVOS`
 * de sus encargos o cuyo export no se leyó. Sin el export de `impl`, los subagentes salen de su stream.
 */
async function hijasDe(deImpl, exportarSesion, cwd) {
  const hechos = { editados: [], prohibidos: [], fuera: [] }
  const exportes = new Map()
  const leerExport = async (id) => {
    try {
      const leido = await exportarSesion(id)
      if (Array.isArray(leido?.messages)) exportes.set(id, leido)
    } catch {}
  }
  if (deImpl.sesion) await leerExport(deImpl.sesion)
  let deExport
  try {
    if (exportes.has(deImpl.sesion)) deExport = subagentesDe(exportes.get(deImpl.sesion))
  } catch {
    exportes.delete(deImpl.sesion)
  }
  const { subagentes, veredictos } = deExport ?? subagentesDe({ messages: [{ content: deImpl.llamadas }] })
  for (let i = 0; i < subagentes.length; i += LOTE_MAX) await Promise.all(subagentes.slice(i, i + LOTE_MAX).map((s) => leerExport(s.sesion)))
  const r = { roles: {}, veredictos, agentes: 0, pedidos: 0, tokens: tokensVacios(), costo: 0 }
  for (const { sesion: id, tipo, encargos } of subagentes) {
    const rol = tipo.match(/explorador|asesor|revisor|trabajador(?:-max)?/)?.[0] ?? 'otros'
    const trabajador = rol.startsWith('trabajador')
    const quien = `${encargos[0].match(/^FRENTE:[ \t]*(\S.*)$/m)?.[1].trim() ?? id} (${rol})`
    let pedidos
    let suyo
    try {
      const { messages } = exportes.get(id)
      pedidos = messages.filter((m) => m.type === 'assistant').length
      const usos = messages.flatMap((m) => m.content ?? []).filter((p) => p.type === 'tool')
      suyo = analizar(usos.map((part) => JSON.stringify({ type: 'tool_use', part })).join('\n'), encargos.flatMap(archivosDeEncargo), cwd, prohibidoImpl)
    } catch {
      exportes.delete(id)
      if (trabajador) hechos.fuera.push(`${quien}: s/d (no se leyó su export: sus comandos quedan sin revisar y sus ediciones, sin verificar, pueden salir en EDITÓ SIN HERRAMIENTA)`)
      else hechos.prohibidos.push(`${quien}: s/d (no se leyó su export: lo que corrió queda sin revisar)`)
      continue
    }
    hechos.prohibidos.push(...suyo.prohibidos)
    if (trabajador) {
      hechos.editados.push(...suyo.editados)
      if (suyo.fuera.length) hechos.fuera.push(`${quien}: ${suyo.fuera.join(', ')}`)
    }
    const { info } = exportes.get(id)
    const t = info?.tokens ?? {}
    const tokens = { entrada: t.input ?? 0, leidos: t.cache?.read ?? 0, escritos: t.cache?.write ?? 0, salida: (t.output ?? 0) + (t.reasoning ?? 0) }
    const acc = (r.roles[rol] ??= { agentes: 0, pedidos: 0, tokens: tokensVacios(), costo: 0 })
    acc.agentes++
    acc.pedidos += pedidos
    r.agentes++
    r.pedidos += pedidos
    for (const k of Object.keys(tokens)) {
      acc.tokens[k] += tokens[k]
      r.tokens[k] += tokens[k]
    }
    acc.costo += info?.cost ?? 0
    r.costo += info?.cost ?? 0
  }
  return { ...hechos, ...(exportes.has(deImpl.sesion) && subagentes.every((s) => exportes.has(s.sesion)) ? r : { subagentes: 's/d' }) }
}

/**
 * Los archivos que cambiaron desde el árbol `base` hasta el estado actual de la raíz de git de `cwd` sin estar en
 * `editados`: los que se escribieron sin una herramienta de edición. Compara con el diff de toda la raíz y devuelve
 * cada ruta relativa a `cwd`. Sin git, ninguno.
 */
function sinHerramienta(base, editados, cwd) {
  try {
    const raiz = raizDe(cwd)
    const ahora = arbolActual(raiz)
    if (!base || !ahora) return []
    const propios = new Set(editados.map((a) => clave(real(path.resolve(cwd, a)), raiz)))
    return execFileSync('git', ['-c', 'core.quotePath=false', 'diff', '--name-only', base, ahora], { cwd: raiz, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split(/\r?\n/).filter((f) => f && !propios.has(clave(path.join(raiz, f), raiz)))
      .map((f) => relativa(path.join(raiz, f), cwd))
  } catch {
    return []
  }
}

/**
 * La sección `Fallas del flujo:` del bloque de cierre de `impl`, sin su etiqueta: hasta otra etiqueta del bloque, una
 * línea en blanco o el cierre de un bloque de código. Si la etiqueta se repite (una por falla), todas, una tras otra.
 * Sin ella, `''`.
 */
export const fallasDe = (cierre) => [...cierre.replace(/\r\n/g, '\n').matchAll(/^Fallas del flujo:(.*(?:\n(?!\s*$|```|(?:Resultado|Cambios|Verificación|Revisión|Frentes|Riesgos pendientes|Decisiones sin preguntar|Queda para ti|Fallas del flujo):).*)*)/gm)].map((m) => m[1].trim()).filter(Boolean).join('\n')

/**
 * /impl-d:d: corre el flujo entero en el agente `impl` de `CONFIG_IMPL` con el `pedido` de la corrida (`pedidoLiteral`, si
 * no llega) más lo que /impl-n:n recibe al empezar: `DIFF` (desde el árbol actual), `MAPA`, `VERIFICAR`, `REGLAS` y `MEMORIA`.
 * Después lee con `exportarSesion` (`opencode session export`) sus subagentes, lo que gastaron y lo que hicieron los
 * trabajadores (`hijasDe`): sus ediciones cuentan como hechas con herramienta. Su estado (con
 * `agentes`, `pedidos`, `tokens` y `costo` de `impl` y sus subagentes, `roles` y `veredictos`, o `subagentes: 's/d'`, y las
 * `fallas` de su cierre, si trae) queda en `<sesión>.opencode-impl.json`, que `corrida.mjs --fin` suma en
 * `roles.opencode`, con las `fallas` aparte, en la fila. Devuelve su último texto con
 * `Resultado:` (el bloque de cierre; sin él, su última respuesta) como un rol: con `TOKENS` de todos y, si los hubo, lo que `EDITÓ`, los `COMANDOS PROHIBIDOS`
 * de `impl` y sus subagentes (solo git que escribe y `.env*`, también el que mostró un `grep`), lo que cada trabajador editó `FUERA DE FRENTE` y lo que `EDITÓ SIN HERRAMIENTA`. Si se corta en `TOPE_IMPL_MS` sin haber cerrado,
 * sigue su sesión con `CIERRE_IMPL` en el agente `build` (corte blando): su bloque, con `Resultado: DETENIDO`, es el
 * cierre, con `CORTE`; sin él, `SIN RESPUESTA` con su texto parcial. Anota la sesión del agente `impl` con `vinculoDe`;
 * el cierre de un corte (`cerrar`) sigue esa sesión y no la repite.
 */
export async function impl(ejecutar = opencode, pedido, exportarSesion = exportar) {
  const literal = pedido ?? pedidoLiteral().texto
  if (!literal) throw new Error('sin el pedido de la corrida (no está en el transcript)')
  const cwd = process.cwd()
  let raiz = cwd
  try {
    raiz = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {}
  const base = arbolActual(cwd)
  const ruta = `${prefijoOpencode()}impl`
  fs.mkdirSync(path.dirname(ruta), { recursive: true })
  fs.writeFileSync(`${ruta}.md`, [
    `PEDIDO: ${literal}`,
    `DIFF: ${base ? `node "${CORRIDA.split(path.sep).join('/')}" --diff ${base}` : 'git diff HEAD'}`,
    ...mapaDe(raiz, base),
    ...verificacionDe(raiz),
    reglasDe(raiz),
    `MEMORIA: ${memoriaDe(cwd) ?? 'ninguna'}`,
  ].join('\n'))
  const args = ['run', '--standalone', '--auto', '--archived', '--format', 'json', '--agent', 'impl', '--file', `${ruta}.md`, 'Sigue las instrucciones del archivo adjunto.']
  const { salida, error, codigo, vencida } = await ejecutar(args, TOPE_IMPL_MS, CONFIG_IMPL, vinculoDe())
  const r = analizar(salida, [], cwd, prohibidoImpl)
  const corte = vencida ? `se pasó de ${minutos(TOPE_IMPL_MS)} min y se cortó` : ''
  if (corte && r.sesion && !r.cierre) {
    const { cierre } = await cerrar(r, ruta, CIERRE_IMPL, ejecutar, TOPE_CIERRE_ROL_MS, ['--agent', 'build', '--model', MODELO_IMPL])
    // Lo que diga de su resultado, el corte lo deja en DETENIDO.
    r.cierre = cierre.replace(/^Resultado:.*$/m, `Resultado: DETENIDO (${corte})`)
  }
  const motivo = r.cierre ? '' : corte || (!r.texto && codigo ? `opencode salió con código ${codigo}${error ? `: ${error}` : ''}` : '')
  const hijas = await hijasDe(r, exportarSesion, cwd)
  r.editados = [...new Set([...r.editados, ...hijas.editados])]
  r.prohibidos.push(...hijas.prohibidos)
  const total = {
    agentes: 1 + (hijas.agentes ?? 0),
    pedidos: r.pedidos + (hijas.pedidos ?? 0),
    tokens: Object.fromEntries(Object.entries(r.tokens).map(([k, v]) => [k, v + (hijas.tokens?.[k] ?? 0)])),
    costo: r.costo + (hijas.costo ?? 0),
  }
  const extra = hijas.subagentes ? { subagentes: hijas.subagentes } : { roles: hijas.roles, veredictos: hijas.veredictos }
  const fallas = fallasDe(r.cierre)
  fs.writeFileSync(`${ruta}.json`, JSON.stringify({ frente: 'impl', sesion: r.sesion, archivos: r.editados, correcciones: 0, ...total, ...extra, ...(fallas ? { fallas } : {}) }))
  const escritos = sinHerramienta(base, r.editados, cwd)
  // Un subagente que vuelve después del cierre abre otra respuesta: el bloque es el último `Resultado:`.
  return [
    reporteRol({ ...r, ...total, texto: r.cierre || r.texto }, motivo, r.cierre && corte),
    ...(hijas.fuera.length ? [`FUERA DE FRENTE:${lista(hijas.fuera)}`] : []),
    ...(escritos.length ? [`EDITÓ SIN HERRAMIENTA:${lista(escritos)}`] : []),
  ].join('\n')
}

/**
 * `--impl`: lanza `--impl-correr` en un proceso desacoplado, que sigue vivo cuando termina el Bash que lo lanzó y hereda
 * el entorno (con `CLAUDE_CODE_SESSION_ID`). Su salida va a `<prefijo>impl.salida` y, al terminar, deja su código en
 * `<prefijo>impl.fin`. Con un corredor vivo de la sesión (`.salida` sin `.fin`) no lanza otro y devuelve `false`.
 */
export function lanzar(spawnear = spawn) {
  const ruta = `${prefijoOpencode()}impl`
  if (fs.existsSync(`${ruta}.salida`) && !fs.existsSync(`${ruta}.fin`)) return false
  if (!pedidoLiteral().texto) throw new Error('sin el pedido de la corrida (no está en el transcript)')
  fs.mkdirSync(path.dirname(ruta), { recursive: true })
  fs.rmSync(`${ruta}.fin`, { force: true })
  const fd = fs.openSync(`${ruta}.salida`, 'w')
  try {
    spawnear(process.execPath, [SCRIPT, '--impl-correr'], { detached: true, windowsHide: true, stdio: ['ignore', fd, fd] }).unref()
  } finally {
    fs.closeSync(fd)
  }
  return true
}

/**
 * `--esperar`: espera hasta `tope` a que el corredor deje `<prefijo>impl.fin` y devuelve `{ texto, codigo }`: su salida
 * y su código; si no terminó, `SIGUE (<n> min)` (los minutos desde que se lanzó) con 0; si pasó de `TOPE_CORREDOR_MS`
 * sin `.fin`, `SIN RESPUESTA` con 1. Sin corredor de la sesión, falla.
 */
export async function esperar({ tope = TOPE_ESPERA_MS, paso = 2000, ahora = Date.now, dormir = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const ruta = `${prefijoOpencode()}impl`
  if (!fs.existsSync(`${ruta}.salida`)) throw new Error('sin corrida de /impl-d:d en esta sesión: lánzala con --impl')
  const desde = ahora()
  // `lanzar` la vacía al lanzar y el corredor escribe en ella solo al terminar: su mtime es la hora del lanzamiento.
  const lanzado = fs.statSync(`${ruta}.salida`).mtimeMs
  while (!fs.existsSync(`${ruta}.fin`)) {
    if (ahora() - lanzado > TOPE_CORREDOR_MS) return { texto: `SIN RESPUESTA: el corredor no terminó en ${TOPE_CORREDOR_MS / 60_000} min`, codigo: 1 }
    if (ahora() - desde >= tope) return { texto: `SIGUE (${Math.round((ahora() - lanzado) / 60_000)} min)`, codigo: 0 }
    await dormir(paso)
  }
  return { texto: fs.readFileSync(`${ruta}.salida`, 'utf8').trim(), codigo: Number(fs.readFileSync(`${ruta}.fin`, 'utf8').trim()) || 0 }
}

/** `--impl-correr`: corre `impl` con su salida en la de este proceso y deja el código en `<prefijo>impl.fin`, también si falla. */
async function correrImpl() {
  let codigo = 0
  try {
    console.log(await impl())
  } catch (e) {
    console.error(e.message)
    codigo = 2
  } finally {
    fs.writeFileSync(`${prefijoOpencode()}impl.fin`, String(codigo))
  }
}

/** `OPENCODE: <versión> · <modelo>` si opencode corre y lista `MODELO`; si no, `OPENCODE: no (<motivo>)`. */
export function preflight(correr = (arg) => spawnSync(`opencode ${arg}`, { shell: true, encoding: 'utf8', timeout: 60_000, windowsHide: true })) {
  const v = correr('--version')
  if (v.status !== 0) return `OPENCODE: no (opencode --version no corrió${v.error ? `: ${v.error.message}` : ''})`
  const modelos = String(correr('models').stdout ?? '').split(/\r?\n/).map((l) => l.trim())
  if (!modelos.includes(MODELO)) return `OPENCODE: no (opencode models no lista ${MODELO})`
  return `OPENCODE: ${v.stdout.trim()} · ${MODELO}`
}

async function main(argv) {
  if (argv[0] === '--preflight') {
    console.log(preflight())
    return
  }
  if (argv[0] === '--impl-correr') {
    await correrImpl()
    return
  }
  try {
    if (argv[0] === '--impl' || argv[0] === '--esperar') {
      if (argv[0] === '--impl') lanzar()
      const { texto, codigo } = await esperar()
      console.log(texto)
      process.exitCode = codigo
      return
    }
    const rutaEntrada = valor(argv, '--entrada')
    let entrada
    if (argv.includes('--entrada')) {
      if (!rutaEntrada) throw new Error('--entrada: falta la ruta')
      try {
        entrada = fs.readFileSync(rutaEntrada, 'utf8')
      } catch {
        throw new Error(`--entrada: no se pudo leer ${rutaEntrada}`)
      }
    } else {
      entrada = fs.readFileSync(0, 'utf8')
    }
    const textos = argv.includes('--lote') ? partesDe(entrada).map((p) => p.texto) : [entrada]
    const nuevas = textos.filter((t) => !corrige(argv, t))
    if (nuevas.length < textos.length) console.log(`ÁRBOL: ${arbolActual() ?? 's/d (no es un repo git)'}`)
    if (nuevas.length) {
      const { archivo, texto } = pedidoLiteral()
      if (texto) console.log(`PEDIDO EN: ${archivo}`)
      else if (!nuevas.every(traePedido)) throw new Error('sin el pedido de la corrida (no está en el transcript): escribe «PEDIDO: <literal>» en cada parte nueva, como primera línea')
    }
    console.log(await (argv.includes('--lote') ? lote : trabajar)(argv, entrada))
  } catch (e) {
    console.error(e.message)
    process.exitCode = 2
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv.slice(2))
