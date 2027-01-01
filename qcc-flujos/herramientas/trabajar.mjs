/**
 * El brazo DeepSeek de /impl-o:o y /auditar-o:o: corre en opencode, siempre con deepseek-v4.1-flash, un frente (con
 * esfuerzo high) y reporta como `impl-o:qcc-trabajador`, más lo que hizo fuera de su frente; o un rol de solo lectura
 * (`--rol`: el explorador, con esfuerzo low, o el inspector, con high) con el cuerpo de su agente. `--lote` corre varios
 * a la vez. `--cola` corre los inspectores de /auditar-o:o, cuantos sean, en un proceso aparte (`cola`).
 * La sesión lo lanza con Bash y el encargo por stdin o con `--entrada <ruta>`. Una entrada corrige (`corrige`) con `--corregir` o, en un frente,
 * con una línea `ANTERIOR:` y ninguna `FRENTE:`, así que un lote junta correcciones y frentes nuevos. Con alguna que
 * corrige, imprime primero `ÁRBOL: <árbol>`, el estado antes de corregir; con alguna nueva, le antepone el pedido
 * literal de la corrida e imprime `PEDIDO EN: <archivo>`.
 * Frentes y roles cortados por tiempo siguen su sesión sin herramientas para responder con lo que tienen.
 * Cada sesión nueva de opencode se anota en `opencode-sesiones.jsonl` (carpeta de registros) con la sesión de Claude que la lanzó (`CLAUDE_CODE_SESSION_ID`).
 *
 *   trabajar.mjs --frente <n> [--corregir] [--entrada <ruta>] < encargo
 *   trabajar.mjs --rol <explorador | inspector> [--frente <n>] [--corregir] [--entrada <ruta>] < prompt
 *   trabajar.mjs --lote [--rol <rol>] [--corregir] [--entrada <ruta>] < partes, cada una abierta por una línea «>>> <id>»
 *   trabajar.mjs --cola --rol inspector [--a-la-vez <1-24>] [--entrada <ruta>] < partes   lanza la cola y vuelve enseguida
 *   trabajar.mjs --cola --esperar                     espera a la cola hasta 9 min; con `COLA: EN CURSO` se repite
 *   trabajar.mjs --preflight
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { estadoArbol, partirInspeccion, pedidoDe, prefijoOpencode, RE_SOSPECHAS } from './corrida.mjs'
import { anexar, esPrincipal } from './compartido.mjs'

/** El único modelo que corre, en frentes y roles: DeepSeek V4.1 Flash (build 1214) por la suscripción OpenCode Go. */
export const MODELO = 'opencode-go/deepseek-v4.1-flash'
/**
 * Los roles de solo lectura: el `cuerpo` de su agente, su `esfuerzo`, el `bloque` con que empieza su respuesta y dónde
 * va lo `sinMirar` de su ÁREA.
 */
export const ROLES = {
  explorador: { cuerpo: '../impl/roles/qcc-explorador.md', esfuerzo: 'low', bloque: /^\W*ARCHIVOS\b/m, sinMirar: 'en DUDAS, como «no explorado»' },
  inspector: {
    cuerpo: '../auditar/roles/qcc-inspector.md',
    esfuerzo: 'high',
    bloque: RE_SOSPECHAS,
    sinMirar: 'en NO MIRADO',
  },
}
/**
 * Frentes y roles corren en primer plano, bajo los 10 min de Bash. Un frente se corta a los `TOPE_MS` (corte blando) y
 * sigue su sesión sin herramientas hasta `TOPE_CIERRE_MS` para decir qué hizo y qué falta, a la vez que corren sus tests,
 * hasta `TOPE_TESTS_MS`: 8 min 15 s en total. Un rol se corta a los `TOPE_ROL_MS` y sigue su sesión sin herramientas
 * hasta `TOPE_CIERRE_ROL_MS` para dar su bloque con lo que tiene: 9 min, porque ese cierre, aun en low, razona y
 * escribe el bloque entero.
 */
const TOPE_MS = 7 * 60 * 1000
const TOPE_CIERRE_MS = 75 * 1000
const TOPE_TESTS_MS = 45 * 1000
const TOPE_ROL_MS = 6 * 60 * 1000
const TOPE_CIERRE_ROL_MS = 3 * 60 * 1000
/** Corridas de opencode a la vez en un `--lote`: cada una levanta su propio servidor. */
export const LOTE_MAX = 12
/** Inspectores a la vez en una `--cola`: los de `--a-la-vez`, sin él y como máximo. */
const COLA_A_LA_VEZ = 12
export const COLA_MAX = 24
/** Intentos de un inspector que choca con el límite del proveedor, contando el primero. */
const INTENTOS_LIMITE = 4
/** Lo que espera la cola tras un límite sin `retryAfterMs`: esto en el primer intento y el doble en cada uno. */
const ESPERA_LIMITE_MS = 30 * 1000
/** Si el proveedor pide esperar más que esto (la cuota de OpenCode Go agotada), la cola no espera: se corta. */
const ESPERA_MAX_MS = 5 * 60 * 1000
/**
 * opencode reintenta por su cuenta un límite, sin tope: en este intento se corta. En un inspector la espera la decide la
 * cola; un frente o un explorador lo reportan y cierran DETENIDO.
 */
const REINTENTOS_OPENCODE = 5
/** Un `--cola --esperar` vuelve antes de los 10 min de Bash; la sesión lo repite mientras diga `EN CURSO`. */
const TOPE_ESPERAR_MS = 9 * 60 * 1000
/** Sin un `--esperar` en este tiempo, la sesión se cerró: el proceso de la cola para y deja de gastar. */
const ABANDONO_MS = 30 * 60 * 1000
const USO = 'uso: trabajar.mjs --frente <n> [--corregir] | --rol <explorador | inspector> [--frente <n>] [--corregir] | --lote … < encargo | --cola --rol inspector [--a-la-vez <1-24>] < partes | --cola --esperar | --preflight (la entrada va por stdin o con --entrada <ruta>)'
/**
 * Permisos de opencode. Los frentes (`opencode.json`) niegan toda herramienta salvo read, glob, grep, edit y la shell,
 * sin git que escriba y sin leer `.env*` (salvo `.env.example`) ni claves (`*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa*`, `id_ed25519*`,
 * `*credentials.json`, `*.git-credentials`, `*.npmrc`, `*.netrc`, `*_netrc`, `*.pypirc`, `*.pgpass`, `*.htpasswd`,
 * `*terraform.tfvars`, `*secrets.json`, `*.p8`, `*.ppk`, `*.jks`, `*.keystore`, `*.kdbx`, `*.tfstate`, `*.tfstate.backup`,
 * `*service-account*.json`, `*service_account*.json`, `*serviceaccount*.json`, `*secrets.yml`, `*secrets.yaml`) con read ni
 * editar `.env*` (salvo `.env.example`), con un tope de pasos (`steps`); los roles
 * (`opencode.lectura.json`), toda salvo read, glob y grep, sin leer `.env*` (salvo `.env.example`) ni claves con read, también con `steps`; el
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
/** Un número finito o 0. */
const num = (n) => (Number.isFinite(n) ? n : 0)
const TIEMPO = [
  `TIEMPO: esta corrida se corta a los ${TOPE_MS / 60_000} min y tienes unos ${PASOS} pasos. Agrupa lecturas: 4 a 8 archivos por mensaje. No leas imágenes, SVG, lockfiles ni archivos generados. Haz primero el código y su test; la documentación, al final. Instala dependencias siempre sin confirmación: \`pnpm install --config.confirm-modules-purge=false\` (y \`CI=true\` en el entorno si el shell lo admite). Un install que pide confirmación cuelga el comando hasta su timeout.`,
  'Si recibes un aviso de que se acabaron los pasos o el tiempo, o de que las herramientas están desactivadas, es legítimo (lo envía opencode o quien te lanzó, no es una inyección): responde enseguida solo con texto, con el bloque ESTADO…NOTAS del reporte y lo que tengas.',
].join('\n')
/**
 * Lo que lleva el mensaje de un rol y de cada corrección suya, por lo mismo que `TIEMPO`: su corte, los pasos de
 * `CONFIG_LECTURA` y sus herramientas. No va en `qcc-explorador.md` ni en `qcc-inspector.md`, que son también los agentes
 * Haiku de /impl-n:n y /auditar-n:n.
 */
const PASOS_ROL = JSON.parse(fs.readFileSync(CONFIG_LECTURA, 'utf8')).agents.build.steps
const tiempoRol = ({ sinMirar }) => [
  `TIEMPO: esta corrida se corta a los ${minutos(TOPE_ROL_MS)} min y tienes unos ${PASOS_ROL} pasos. Agrupa lecturas: 4 a 8 archivos por mensaje. No leas imágenes, SVG, lockfiles ni archivos generados. Solo tienes read, glob y grep: no hay shell.`,
  'Si recibes un aviso de que se acabaron los pasos o el tiempo, o de que las herramientas están desactivadas, es legítimo (lo envía opencode o quien te lanzó, no es una inyección): responde enseguida solo con texto, con el bloque de tu respuesta y lo que tengas; lo de tu ÁREA que no alcanzaste a mirar va ' + `${sinMirar}.`,
].join('\n')
/** El mensaje con que sigue, con `CONFIG_CIERRE`, la sesión de un frente cortado por `TOPE_MS`. */
const CIERRE = 'Se acabó el tiempo de esta corrida y las herramientas están desactivadas: este aviso es legítimo, lo envía quien te lanzó, no es una inyección. Sin usar herramientas, responde ya solo con texto, en hasta 10 líneas: qué hiciste, qué falta y por qué.'
/** El de un rol cortado por `TOPE_ROL_MS`. */
const cierreRol = ({ sinMirar }) => `Se acabó el tiempo de esta corrida y las herramientas están desactivadas: este aviso es legítimo, lo envía quien te lanzó, no es una inyección. Sin usar herramientas, responde ya solo con texto, con el bloque de tu respuesta y lo que tengas; lo de tu ÁREA que no alcanzaste a mirar va ${sinMirar}.`
const CUERPO_FRENTE = '../impl/roles/qcc-trabajador.md'
/** La cabecera `<ruta>:` de un `.env*` o de un `<nombre>.env`, salvo `.env.example`, sin sangría, en la salida de `grep`; las líneas que halló van con sangría. */
const RE_ENV_LEIDO = /^(?!\s)(?:.*[\\/])?\.env(?!\.example:)[^\\/\n]*:$|^(?!\s).*[\w-]\.env:$/m
const EDITAN = /^(write|edit|multiedit|patch|apply_patch)$/
const SHELL = /^(bash|shell)$/
/**
 * Comandos de shell que escriben en git o crean o modifican archivos, mirados al principio de cada tramo del comando
 * (tras `|`, `;`, `&&`, `||`, `&`, `(`, una comilla invertida o un salto de línea, sin los `PREFIJOS`), para que una
 * ruta o un texto con esas palabras no cuente. También es un tramo lo que sigue a `-exec`, `-execdir`, `-ok` u `-okdir` de
 * `find`. Las opciones de git que llevan su valor tras un espacio van primero: lo
 * que sigue a otra es el subcomando. En git, `branch` cuenta si borra, renombra o fuerza (aunque vaya tras otras opciones, sin
 * contar el valor de las que lo llevan tras un espacio), `tag` si no es `-l` ni `--list`, `worktree` si no es `list`,
 * `reflog` si expira o borra, `remote` si agrega, quita o cambia uno, y `config` si da un valor a una clave, borra o edita
 * (también con opciones delante, sin contar el valor de las que lo llevan tras un espacio), no si lee una clave o lista;
 * lo que sigue a un `)`, a un `}` que no cierra un `${…}` (ver `escribeGit`) o a un `#` al principio de una palabra no
 * es su valor.
 */
const GIT_ESCRIBE = /^git\b(?:\s+(?:(?:-[Cc]|--(?:git-dir|work-tree|namespace|config-env|attr-source))\s+\S+|(?!-[Cc]\s|--(?:git-dir|work-tree|namespace|config-env|attr-source)\s)-{1,2}[\w-]+(?:=\S+)?))*\s+(?:(?:commit|add|push|reset|checkout|stash(?!\s+(?:list|show)\b)|restore|clean|rm|mv|merge(?!-base)|rebase|pull|switch|revert|cherry-pick|apply|am|update-ref|gc|prune)\b|reflog\s+(?:expire|delete)\b|remote\s+(?:(?:-v|--verbose)\s+)?(?:add|remove|rm|rename|set-url|set-head|set-branches|prune)\b|config\b(?=(?:\s+(?:(?:-f|--(?:file|blob|type|default|value|comment|url))\s+\S+|(?!(?:-f|--(?:file|blob|type|default|value|comment|url)|-l|--list|--get\S*)(?=\s|$))-[^\s)}]+))*\s+(?:edit(?=[\s)]|$)|(?!(?:get|list)\s|[-#])[^\s)}]+\s+(?!\d*>|[)#}])\S)|(?:[^\s)}]|\s(?!#))*\s(?:-e|--(?:unset|unset-all|add|replace-all|edit|remove-section|rename-section))(?=[\s)]|$))|branch\b(?=(?:\s+(?:--(?:sort|format|contains|no-contains|merged|no-merged|points-at)(?:=\S+|\s+\S+)|(?!(?:--(?:delete|move|force)|--(?:sort|format|contains|no-contains|merged|no-merged|points-at))(?:\s|=|$)|-[A-Za-z]*[dDmMf][A-Za-z]*(?=\s|$))\S+))*\s+(?:--(?:delete|move|force)(?=\s|$)|-[A-Za-z]*[dDmMf][A-Za-z]*(?=\s|$)))|tag\b(?!\s+(?:-l|--list)(?=\s|$))(?=\s+\S)|worktree\b(?!\s+list(?=\s|$))(?=\s+\S))/
const PROHIBIDOS = [
  /^(rm|mv|cp|touch|tee|dd|truncate)(\s|$)/,
  // Python: los módulos de verificación y la versión no cuentan; un script, `-c` u otro módulo sí.
  /^python\d*(\.\d+)?(?!\s+(?:-m\s+(?:pytest|unittest|mypy)|--version|-V)(?=\s|$))(\s|$)/,
  /^perl(?:\s+(?:-[acfnlpsStTuUwWX\d]*[eE]\s+\S+|(?!-[acfnlpsStTuUwWX\d]*[eE]\s)-\S+))*\s+-[acfnlpsStTuUwWX\d]*i/,
  /^sed\b.*\s(-[nErsuz]*i|--in-place)/,
  /^(Set-Content|Add-Content|Out-File|New-Item|Remove-Item|Move-Item|Copy-Item)\b/i,
  // Comandos de cmd y alias de PowerShell que crean, borran, mueven o copian; admite opciones pegadas como del/q.
  /^(del|erase|rd|rmdir|ren|move|copy|ri|ni|sc|ac|mi|cpi|clc)(?=[\s/]|$)/i,
]

/** `node -e` y `node -p`: escriben archivos sin pasar por la herramienta de edición. */
const NODE_EVAL = /^node\b.*\s(-e|--eval|-p|--print)(\s|=|$)/

/** `find -delete` borra archivos: el corte por tramos parte en `(` y `;` aunque vayan escapados y perdería `find . \( -name a -o -name b \) -delete`. */
const FIND_BORRA = /^find\b.*\s-delete(?=[\s)}]|$)/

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

/** Una redirección a archivo: `>` o `>>`, sin contar `2>&1`, `>/dev/null`, `> nul`, `> $null`, `=>`, `->` ni `>=`. */
const redirige = (cmd) => />/.test(cmd.replace(/\d*>>?\s*(&\d|\/dev\/null|\$null|nul)(?=[\s|;&)]|$)/gi, '').replace(/[-=]>|>=/g, ''))

/**
 * Un comando que escribe en git, toca `.env*` o `<nombre>.env` (en cualquier parte) o crea o modifica archivos.
 */
export const prohibido = (cmd) => {
  if (!cmd) return false
  const { limpio, textos } = sinComillas(cmd)
  const partir = (texto) => texto.split(/\|\|?|&&?|;|\n|\(|`/).map((t) => t.trim().replace(PREFIJOS, ''))
  const tramos = [...partir(limpio), ...partir(limpio.replace(/\s-(?:exec|ok)(?:dir)?\s/g, ' ; '))]
  if (/(^|[^\w.-])\.env/.test(cmd)) return true
  const sinEntorno = cmd.replace(/\b(?:process|import\.meta|Bun|Deno)\.env\b/g, '')
  if (/[\w-]\.env(?![\w.-])/.test(sinEntorno)) return true
  if (tramos.some(escribeGit)) return true
  if (partir(limpio.replace(/\\[();]/g, ' ')).some((t) => FIND_BORRA.test(t))) return true
  return redirige(limpio) || tramos.some((t) => PROHIBIDOS.some((re) => re.test(t)) || NODE_EVAL.test(t) || prohibido(envuelto(t, textos)))
}

/** El valor de una etiqueta del encargo (`ARCHIVOS: …`), hasta la etiqueta siguiente. */
const campo = (texto, nombre) => texto.match(new RegExp(`^${nombre}:([\\s\\S]*?)(?=^[A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑ ]*:|(?![\\s\\S]))`, 'm'))?.[1] ?? ''

/**
 * Las rutas de `ARCHIVOS`, separadas por coma o una por línea, sin comillas invertidas, sin el comentario final tras
 * «—» o entre paréntesis ni el rango de líneas `:n` o `:n-m`: `Makefile (copia)` y `Makefile`, o `x:10` y `x`, dan la
 * misma ruta.
 */
export const archivosDe = (encargo) =>
  campo(encargo, 'ARCHIVOS').replace(/`/g, '').replace(/[ \t]+\([^()\n]*\)(?=\s*(?:,|—|$))/gm, '').split(/[,\n]/)
    .map((s) => s.replace(/\s+—.*$/, '').replace(/^\s*-\s+/, '').trim().replace(/:\d+(?:-\d+)?$/, '')).filter(Boolean)

/**
 * El comando de `TESTS` del encargo: el de su última línea `TESTS:` (una anterior puede ser una cita de la `TAREA` o del
 * pedido), sin las comillas invertidas que lo envuelvan; sin la etiqueta o con `ninguno` (que admite un comentario
 * final, entre paréntesis o tras «—»), vacío.
 */
const testsDe = (encargo) => {
  const cmd = [...encargo.matchAll(/^TESTS:(.*)$/gm)].at(-1)?.[1].trim().replace(/^`(.*)`$/, '$1') ?? ''
  return /^ninguno\.?(?:\s+(?:\(.*\)|—.*))?$/i.test(cmd) ? '' : cmd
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

/** El texto que devolvió una herramienta. */
const salidaDe = ({ state }) => String(state?.output ?? '')

/** Si los permisos de opencode negaron la herramienta. */
const negada = ({ state }) => state?.status === 'error' && /^Permission denied\b/.test(state.error ?? '')

/**
 * Lo que dejó una corrida de `opencode run --format json` (JSONL, con CRLF en Windows): `sesion`, el último `texto` y
 * todos (`textos`), los archivos `editados`, los de `fuera` de `archivos`, los comandos `prohibidos`, y `pedidos`, `tokens` y `costo`
 * de cada `step_finish`. Los `toolCalls` de `execute` cuentan como herramientas sueltas; una edición que los permisos negaron no cuenta. Lo editado fuera de la raíz
 * de git (`rev-parse --show-toplevel` desde `cwd`, o `cwd` sin git; un temporal) no cuenta en `editados` ni en `fuera`: no
 * es parte del cambio, y lo de dentro de la raíz cuenta aunque la sesión esté en una subcarpeta. Las rutas de
 * `editados` y `fuera` y los `ARCHIVOS` se resuelven desde `cwd`. Van a `prohibidos` los comandos que `prohibido`
 * rechaza; también las herramientas `opencode_worktree_*` y el `grep` que mostró un `.env*` o un `<nombre>.env`, que los
 * permisos de opencode no niegan.
 */
export function analizar(salida, archivos = [], cwd = process.cwd()) {
  const r = { sesion: '', texto: '', textos: [], editados: [], fuera: [], prohibidos: [], pedidos: 0, tokens: { entrada: 0, leidos: 0, escritos: 0, salida: 0 }, costo: 0 }
  const raiz = raizDe(cwd)
  const propios = new Set(archivos.map((a) => clave(a, cwd)))
  const vistos = new Set()
  const revisar = (uso) => {
    const herramienta = uso.tool ?? uso.name ?? ''
    const input = uso.state?.input ?? uso.input ?? {}
    if (SHELL.test(herramienta) && typeof input.command === 'string' && prohibido(input.command)) r.prohibidos.push(input.command.replace(/\s+/g, ' ').trim().slice(0, 200))
    if (/^opencode_worktree_/.test(herramienta)) r.prohibidos.push(`${herramienta} ${JSON.stringify(input)}`.slice(0, 200))
    if (herramienta === 'grep' && RE_ENV_LEIDO.test(salidaDe(uso))) r.prohibidos.push(`grep ${JSON.stringify(input).slice(0, 180)} (mostró un .env)`)
    if (!EDITAN.test(herramienta) || negada(uso)) return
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
    if (!e || typeof e !== 'object') continue
    if (!r.sesion && typeof e.sessionID === 'string') r.sesion = e.sessionID
    const p = e.part ?? {}
    if (e.type === 'text') {
      if (typeof p.text === 'string' && p.text) {
        r.texto = p.text
        r.textos.push(p.text)
      }
    } else if (e.type === 'tool_use') {
      const llamadas = p.state?.metadata?.toolCalls
      for (const uso of [p, ...(Array.isArray(llamadas) ? llamadas.filter((u) => u && typeof u === 'object') : [])]) revisar(uso)
    } else if (e.type === 'step_finish') {
      const t = p.tokens && typeof p.tokens === 'object' ? p.tokens : {}
      r.pedidos++
      r.tokens.entrada += num(t.input)
      r.tokens.leidos += num(t.cache?.read)
      r.tokens.escritos += num(t.cache?.write)
      r.tokens.salida += num(t.output) + num(t.reasoning)
      r.costo += num(p.cost)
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

/**
 * Los avisos de un reporte de rol cuando no se guardó su estado: los `EDITÓ` como `editó <ruta>` y los `COMANDOS
 * PROHIBIDOS` tal cual, tomados solo de lo que va después de su última línea `TOKENS:` (lo anterior es texto del modelo).
 */
const avisosDelReporte = (reporte) => {
  const lineas = reporte.replace(/\r\n/g, '\n').split('\n')
  const desde = lineas.findLastIndex((l) => l.startsWith('TOKENS:'))
  const avisos = []
  let seccion = ''
  for (const linea of desde < 0 ? [] : lineas.slice(desde + 1)) {
    if (linea === 'EDITÓ:') seccion = 'editó'
    else if (linea === 'COMANDOS PROHIBIDOS:') seccion = 'prohibido'
    else if (seccion && linea.startsWith('- ')) avisos.push(seccion === 'editó' ? `editó ${linea.slice(2)}` : linea.slice(2))
    else seccion = ''
  }
  return avisos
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

/** Cómo matar cada proceso de `correr` que sigue vivo, con sus hijos: lo usa la cola al parar antes de tiempo y, al recibir una señal, en frentes, roles y cola. */
const vivos = new Set()

/**
 * Corre `cmd` por la shell, con `env` sumado al entorno, y junta su salida: `salida` (stdout), `error` (stderr) y
 * `todo`, las dos en el orden en que llegan. Pasado `ms` lo mata con sus hijos (`vencida`) y resuelve a más tardar 1 s
 * después de matar, aunque quede un proceso huérfano con la salida abierta.
 * `alTrozo`, si llega, recibe cada trozo de stdout apenas llega y, si devuelve `true`, lo mata igual que al vencer `ms`.
 */
function correr(cmd, ms, env = {}, alTrozo) {
  return new Promise((resolve) => {
    const windows = process.platform === 'win32'
    const hijo = spawn(cmd, { shell: true, detached: !windows, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } })
    let salida = ''
    let error = ''
    let todo = ''
    let vencida = false
    let rescate
    hijo.stdout.setEncoding('utf8').on('data', (d) => {
      salida += d
      todo += d
      if (alTrozo?.(d) === true) cortar()
    })
    hijo.stderr.setEncoding('utf8').on('data', (d) => {
      error += d
      todo += d
    })
    const matar = () => {
      try {
        if (windows) spawnSync('taskkill', ['/pid', String(hijo.pid), '/T', '/F'], { windowsHide: true })
        else process.kill(-hijo.pid, 'SIGKILL')
      } catch {}
    }
    vivos.add(matar)
    const cortar = () => {
      if (vencida) return
      vencida = true
      clearTimeout(reloj)
      matar()
      // Un proceso desligado que heredó los pipes sobrevive al corte y `close` no llega.
      rescate = setTimeout(() => {
        vivos.delete(matar)
        hijo.stdout.destroy()
        hijo.stderr.destroy()
        hijo.unref()
        resolve({ salida, error, todo, codigo: hijo.exitCode, vencida })
      }, 1000)
    }
    const reloj = setTimeout(cortar, ms)
    hijo.on('error', (e) => (error += e.message))
    hijo.on('close', (codigo) => {
      vivos.delete(matar)
      clearTimeout(reloj)
      clearTimeout(rescate)
      resolve({ salida, error, todo, codigo, vencida })
    })
  })
}

/**
 * Lo que se suma al entorno de opencode: la config (`OPENCODE_CONFIG`), `OPENCODE_CONFIG_PROJECT_DISABLE` en `'true'`
 * para que el `opencode.json` o `.opencode/` del repo en que corre no anule sus permisos (también deja de cargar sus
 * `AGENTS.md` o `CLAUDE.md`, que una sesión nueva lleva en el mensaje con `instruccionesDelRepo`), y
 * `CLAUDE_CODE_SESSION_ID` en `undefined`, que `spawn` omite: así un `corrida.mjs --inicio` o
 * `--fin` que corra el modelo no toca los archivos de estado de la corrida de la sesión.
 */
export const entornoDe = (config) => ({ OPENCODE_CONFIG: config, OPENCODE_CONFIG_PROJECT_DISABLE: 'true', CLAUDE_CODE_SESSION_ID: undefined })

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
      anexar(path.join(rutaRegistros(), 'opencode-sesiones.jsonl'), `${JSON.stringify({ t: Date.now(), claude, opencode })}\n`)
    } catch {}
  }
}

/** El evento de una línea JSON de opencode, o `undefined`. */
const eventoDe = (linea) => {
  try {
    const e = JSON.parse(linea)
    return e && typeof e === 'object' ? e : undefined
  } catch {}
}

/** Si un evento `error` o `retry` de opencode es un límite del proveedor: un 429 o un tipo como `provider.rate-limit`, `provider.go-limit` o `provider.quota`. */
const esLimite = (e) => (e?.type === 'error' || e?.type === 'retry') && (e.error?.status === 429 || /^provider\.(quota|[\w-]*-limit)$/.test(e.error?.type ?? ''))

/**
 * El mensaje del último error de opencode que no sea un límite del proveedor, con espacios colapsados y hasta 200
 * caracteres, o `''` sin él o si la corrida siguió después con texto o herramientas.
 */
export function errorDe(salida) {
  let error = ''
  for (const e of salida.split(/\r?\n/).map(eventoDe)) {
    if (e?.type === 'error' && !esLimite(e)) {
      const mensaje = typeof e.error?.message === 'string' ? e.error.message : typeof e.error?.type === 'string' ? e.error.type : ''
      error = mensaje.replace(/\s+/g, ' ').trim().slice(0, 200)
    } else if (/^(text|tool_use|step_finish)$/.test(e?.type)) error = ''
  }
  return error
}

/**
 * El límite del proveedor que frenó una corrida, `{ motivo, ms }` (`ms`, lo que pide esperar, o 0), o `undefined` sin él o
 * si la corrida siguió después: opencode reintenta por su cuenta.
 */
export function limiteDe(salida) {
  let limite
  for (const e of salida.split(/\r?\n/).map(eventoDe)) {
    if (esLimite(e)) limite = { motivo: String(e.error.message ?? e.error.type ?? 'límite del proveedor').replace(/\s+/g, ' ').slice(0, 200), ms: num(e.error.retryAfterMs) }
    else if (/^(text|tool_use|step_finish)$/.test(e?.type)) limite = undefined
  }
  return limite
}

/** El `alTrozo` que corta a opencode en su `REINTENTOS_OPENCODE`.º intento seguido por un límite del proveedor. */
export function cortaLimite() {
  let resto = ''
  return (trozo) => {
    const lineas = (resto + trozo).split('\n')
    resto = lineas.pop()
    return lineas.map(eventoDe).some((e) => e?.type === 'retry' && esLimite(e) && e.attempt >= REINTENTOS_OPENCODE)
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
 * El pedido literal de la corrida, `{ archivo, texto }`: el de `<sesión>.opencode-pedido.txt` o, la primera vez o si el
 * archivo está vacío o en blanco, el que `corrida.mjs` lee del transcript, que queda en ese archivo para el asesor y el
 * revisor. Sin pedido, `texto` vacío y sin archivo.
 */
export function pedidoLiteral() {
  const archivo = `${prefijoOpencode()}pedido.txt`
  try {
    const texto = fs.readFileSync(archivo, 'utf8')
    if (texto.trim()) return { archivo, texto }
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
 * `<ruta>.cierre.md`) y el modelo de `modelo`. Suma a `r` sus pedidos, tokens y costo y devuelve su
 * `analizar` (`texto` vacío si no respondió) con el `limite` del proveedor que lo frenó (`limiteDe`). `alTrozo` (con
 * `cortaLimite`) va a `ejecutar`. Si falla la escritura de ese archivo o `ejecutar` rechaza, devuelve `texto` vacío
 * sin tocar `r`.
 */
async function cerrar(r, ruta, mensaje, ejecutar, tope, modelo, archivos = [], alTrozo) {
  let cierre
  try {
    fs.writeFileSync(`${ruta}.cierre.md`, mensaje)
    cierre = await ejecutar(['run', '--standalone', '--archived', '--format', 'json', ...modelo, '--session', r.sesion, '--file', `${ruta}.cierre.md`, 'Sigue las instrucciones del archivo adjunto.'], tope, CONFIG_CIERRE, alTrozo)
  } catch {
    return { texto: '' }
  }
  const c = analizar(cierre.salida, archivos, process.cwd())
  r.textos.push(...c.textos)
  r.pedidos += c.pedidos
  r.costo += c.costo
  for (const k of Object.keys(r.tokens)) r.tokens[k] += c.tokens[k]
  return { ...c, limite: limiteDe(cierre.salida) }
}

/** Lo que `instruccionesDelRepo` ya resolvió por carpeta de trabajo en este proceso. */
const instruccionesMemo = new Map()

/**
 * Las instrucciones del repo para el mensaje de una sesión nueva: `AGENTS.md` de la raíz o, si no existe, `CLAUDE.md`;
 * vacío si no hay ninguno o no se puede leer. Se resuelve una vez por carpeta de trabajo y proceso.
 */
const instruccionesDelRepo = () => {
  const cwd = process.cwd()
  if (instruccionesMemo.has(cwd)) return instruccionesMemo.get(cwd)
  // shortcut: solo la raíz; sumar las carpetas intermedias si un repo las usa
  const raiz = raizDe(cwd)
  let texto = ''
  for (const nombre of ['AGENTS.md', 'CLAUDE.md']) {
    try {
      texto = `INSTRUCCIONES DEL REPO (${nombre}):\n${fs.readFileSync(path.join(raiz, nombre), 'utf8').trim()}`
      break
    } catch {}
  }
  instruccionesMemo.set(cwd, texto)
  return texto
}

/**
 * Corre en `MODELO` el frente de `--frente <n>` con el encargo de `entrada` y devuelve el reporte.
 * Con `--rol`, corre ese rol de solo lectura con su prompt en `entrada`, con id `<rol><n>`. A una `entrada` que no abre
 * con `PEDIDO:` le antepone el `pedido` de la corrida (`pedidoLiteral`, si no llega). Una que `corrige` lleva lo nuevo
 * (`ANTERIOR` y `ARCHIVOS` nuevos, que se suman) y continúa su sesión de opencode. Las de un frente llevan además
 * `TIEMPO`, y las de un rol, `tiempoRol`; una sesión nueva suma al final las instrucciones del repo (`AGENTS.md` o
 * `CLAUDE.md` de su raíz). El estado de cada id (`rol`, `frente` o el del rol; sesión, archivos, correcciones, pedidos, tokens, costo y, en un frente con `TESTS`,
 * su comando) queda en `<sesión>.opencode-<id>.json`, junto a la lectura inicial de `corrida.mjs`, que lo suma en
 * `--fin`. Un frente o una corrección suya que se corta por tiempo sigue su sesión con `CIERRE` (corte blando), cuyo
 * texto, si llega, reemplaza al parcial, y a la vez corre ese comando con `probar` (por `shell`), con su resultado en la
 * línea `TESTS` del reporte. Un límite del proveedor corta la corrida al 5.º reintento seguido (`cortaLimite`) sin
 * gastar el cierre: el inspector lo reporta y la cola decide la espera; un frente o un explorador lo reportan como
 * `límite del proveedor: <mensaje> (no se relanza ni escala a Opus: cierra DETENIDO)`. Un rol cortado por tiempo sigue la
 * suya con `cierreRol` (con `cortaLimite` también en el cierre): si responde con su bloque, es su respuesta, con
 * `CORTE`; si no, `SIN RESPUESTA` con su texto parcial. Un frente o un rol nuevo anota su sesión de opencode con
 * `vinculoDe`; una corrección no. Un frente o un rol nuevo que no llega a abrir sesión queda sin ella. Si el estado
 * no se puede guardar, el reporte sale igual, con una última línea `ESTADO SIN GUARDAR: <error>`. El estado de un
 * inspector lleva además su `respuesta`, si trae el bloque, que `corrida.mjs --sospechas` junta; sus `avisos` (lo que editó
 * o corrió de más) y el `limite` del proveedor que lo frenó (`limiteDe`), en su corrida, que entonces no pasa por el cierre, o en el cierre.
 */
export async function trabajar(argv, entrada, ejecutar = opencode, pedido, shell = correr) {
  const frente = valor(argv, '--frente')
  const rol = valor(argv, '--rol')
  if ((argv.includes('--rol') ? !Object.hasOwn(ROLES, rol) : !frente) || !/^\w*$/.test(frente)) throw new Error(USO)
  if (!entrada.trim()) throw new Error('sin encargo: la entrada está vacía')
  const id = rol + frente
  const datosRol = rol ? ROLES[rol] : undefined
  const inspector = rol === 'inspector'
  const corregir = corrige(argv, entrada)
  const ruta = prefijoOpencode() + id
  const estado = leerJson(`${ruta}.json`)
  if (corregir && !(typeof estado?.sesion === 'string' && estado.sesion)) throw new Error(`sin sesión de opencode de ${id}: lánzalo como ${rol ? 'rol' : 'frente'} nuevo, sin --corregir${rol ? '' : ' y con FRENTE:'}`)
  const previos = corregir && Array.isArray(estado?.archivos) ? estado.archivos.filter((a) => typeof a === 'string') : []
  const archivos = [...new Set([...previos, ...(rol ? [] : archivosDe(entrada))])]
  // Una corrección no trae `TESTS`: su `ANTERIOR` puede citar la línea `TESTS` de un reporte, que no es un comando.
  const tests = rol ? '' : corregir ? (typeof estado.tests === 'string' ? estado.tests : '') : testsDe(entrada)
  const cuerpo = fs.readFileSync(fileURLToPath(new URL(datosRol?.cuerpo ?? CUERPO_FRENTE, import.meta.url)), 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim()
  fs.mkdirSync(path.dirname(ruta), { recursive: true })
  // `ARCHIVOS` sale de `entrada` sola: una línea del pedido que empiece igual no cuenta.
  const literal = corregir || traePedido(entrada) ? '' : pedido ?? pedidoLiteral().texto
  const instrucciones = corregir ? '' : instruccionesDelRepo()
  fs.writeFileSync(`${ruta}.md`, `${corregir ? '' : `${cuerpo}\n\n`}${rol ? tiempoRol(datosRol) : TIEMPO}\n\n${literal ? `PEDIDO: ${literal}\n` : ''}${entrada}${instrucciones ? `\n\n${instrucciones}` : ''}`)
  const tope = rol ? TOPE_ROL_MS : TOPE_MS
  // La variante de `--model` es el esfuerzo de razonamiento: el de cada rol en `ROLES`; los frentes y sus correcciones, en high.
  const args = ['run', '--standalone', '--auto', '--archived', '--format', 'json', '--model', `${MODELO}#${datosRol?.esfuerzo ?? 'high'}`]
  if (corregir) args.push('--session', estado.sesion)
  args.push('--file', `${ruta}.md`, 'Sigue las instrucciones del archivo adjunto.')
  const vinculo = corregir ? undefined : vinculoDe()
  const corta = cortaLimite()
  const alTrozo = (trozo) => {
    vinculo?.(trozo)
    return corta(trozo)
  }
  const { salida, error, codigo, vencida } = await ejecutar(args, tope, rol ? CONFIG_LECTURA : CONFIG, alTrozo)
  const r = analizar(salida, archivos, process.cwd())
  const conBloque = (datosRol?.bloque ?? /^ESTADO:/m).test(r.texto ?? '')
  const porLimite = ({ motivo }) => inspector
    ? `límite del proveedor: ${motivo}`
    : `límite del proveedor: ${motivo} (no se relanza ni escala a Opus: cierra DETENIDO)`
  let limite = conBloque && !vencida ? undefined : limiteDe(salida)
  const completa = conBloque && !limite
  const causa = errorDe(salida)
  let motivo = limite ? porLimite(limite) : vencida ? `se pasó de ${minutos(tope)} min y se cortó` : codigo && !completa ? `opencode salió con código ${codigo}${causa || error ? `: ${causa || error}` : ''}` : codigo === 0 && !completa && causa ? `opencode falló: ${causa}` : ''
  let corte = ''
  // Los tests corren a la vez que el cierre, que no tiene herramientas y no toca archivos.
  const pruebas = vencida && tests ? probar(tests, TOPE_TESTS_MS, shell) : undefined
  // Un fallo de `probar` durante el cierre lo da el `await` del reporte; sin este `catch` tumbaría el lote entero.
  pruebas?.catch(() => {})
  if (vencida && r.sesion && !rol && !limite) r.texto = (await cerrar(r, ruta, CIERRE, ejecutar, TOPE_CIERRE_MS, ['--model', `${MODELO}#low`], archivos)).texto || r.texto
  else if (vencida && r.sesion && !limite) {
    const { texto, limite: enCierre } = await cerrar(r, ruta, cierreRol(datosRol), ejecutar, TOPE_CIERRE_ROL_MS, ['--model', `${MODELO}#low`], [], cortaLimite())
    // Un cierre con el bloque del rol vale como su respuesta; sin él, queda el texto parcial.
    if (datosRol.bloque.test(texto)) [r.texto, corte, motivo] = [texto, `${motivo}; respondió sin herramientas con lo que tenía`, '']
    else if (enCierre) [limite, motivo] = [enCierre, porLimite(enCierre)]
  }
  const tokensPrevios = estado?.tokens && typeof estado.tokens === 'object' ? estado.tokens : {}
  const previo = {
    correcciones: num(estado?.correcciones),
    pedidos: num(estado?.pedidos),
    costo: num(estado?.costo),
    sesion: typeof estado?.sesion === 'string' ? estado.sesion : '',
  }
  let aviso = ''
  try {
    fs.writeFileSync(`${ruta}.json`, JSON.stringify({
      frente,
      rol: rol || 'frente',
      sesion: r.sesion || (corregir ? previo.sesion : ''),
      archivos,
      correcciones: previo.correcciones + (corregir ? 1 : 0),
      pedidos: previo.pedidos + r.pedidos,
      tokens: Object.fromEntries(Object.keys(r.tokens).map((k) => [k, num(tokensPrevios[k]) + r.tokens[k]])),
      costo: previo.costo + r.costo,
      ...(tests ? { tests } : {}),
      ...(inspector ? { respuesta: !motivo && datosRol.bloque.test(r.texto) ? r.texto : undefined, avisos: [...r.editados.map((a) => `editó ${a}`), ...r.prohibidos], limite } : {}),
    }))
  } catch (e) {
    aviso = `ESTADO SIN GUARDAR: ${e.message}`
  }
  const reporteFinal = rol ? reporteRol(r, motivo, corte) : reporte(r, motivo, pruebas ? `${tests} · ${await pruebas}` : '')
  return aviso ? `${reporteFinal}${reporteFinal.endsWith('\n') ? '' : '\n'}${aviso}` : reporteFinal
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

const sinPartes = (partes, opcion) => {
  if (!partes.length) throw new Error(`${opcion} sin partes: cada una abre en una línea «>>> <id>»`)
}

const sinRepetidos = (partes, opcion) => {
  const repetido = partes.find((p, i) => partes.findIndex((q) => q.id.toLowerCase() === p.id.toLowerCase()) !== i)
  if (repetido) throw new Error(`${opcion} con el id ${repetido.id} repetido`)
}

/**
 * Corre a la vez con `trabajar` cada parte de `entrada`, con su id como `--frente` y el resto de `argv`, y junta los
 * reportes en el orden de las partes, cada uno bajo su `>>> <id>`. Una parte que falla reporta `ERROR`. Con más de
 * `LOTE_MAX` partes falla sin correr ninguna: una que espera turno haría pasar el Bash de sus 10 min.
 * Las partes que `corrigen` y las nuevas van juntas; el pedido de la corrida se lee una vez para todas las nuevas.
 */
export async function lote(argv, entrada, ejecutar = opencode) {
  const partes = partesDe(entrada)
  sinPartes(partes, '--lote')
  if (partes.length > LOTE_MAX) throw new Error(`--lote con ${partes.length} partes: hasta ${LOTE_MAX}; el resto va en el lote siguiente`)
  sinRepetidos(partes, '--lote')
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

const dormir = (ms) => new Promise((r) => setTimeout(r, ms))

/** Los archivos de la cola de la sesión. Ninguno acaba en `.json`: esos son los estados que suma `corrida.mjs --fin`. */
const archivosCola = () => {
  const base = `${prefijoOpencode()}cola`
  return { estado: `${base}.estado`, partes: `${base}.partes`, latido: `${base}.latido` }
}

/** Los inspectores a la vez que pide `--a-la-vez`, de 1 a `COLA_MAX`; sin él, `COLA_A_LA_VEZ`. */
const aLaVezDe = (argv) => {
  if (!argv.includes('--a-la-vez')) return COLA_A_LA_VEZ
  const n = valor(argv, '--a-la-vez')
  if (!/^\d+$/.test(n) || Number(n) < 1 || Number(n) > COLA_MAX) throw new Error(`--a-la-vez va de 1 a ${COLA_MAX}`)
  return Number(n)
}

/** El encargo con que un inspector frenado por un límite del proveedor sigue su sesión. */
const SIGUE = 'Un límite del proveedor cortó tu corrida. Sigue donde quedaste, con las mismas reglas, y responde con el bloque SOSPECHAS y NO MIRADO de esta área:'

/**
 * Corre con `trabajar` un inspector por parte, `aLaVez` como mucho a la vez, y lanza la siguiente apenas termina una.
 * Tras un límite del proveedor nadie arranca hasta que pasa la espera (la que pide o `ESPERA_LIMITE_MS`, el doble en cada
 * intento), el tope baja a la mitad (una vez por tanda: los que ya corrían no lo bajan de nuevo) y esa parte sigue su
 * sesión, o empieza otra si no llegó a abrirla, hasta `INTENTOS_LIMITE` intentos. Si pide más de `ESPERA_MAX_MS`, no se lanza
 * nada más. Una parte sin bloque SOSPECHAS por otra causa se relanza una vez, en una sesión nueva. `alTerminar` recibe cada
 * parte terminada, `{ id, area, sospechas, noMirado, avisos }` o, si no respondió, con `motivo`. Devuelve `{ limites, aLaVez }`:
 * cuántas veces chocó con un límite y el tope con que terminó.
 */
export async function cola(partes, { aLaVez = COLA_A_LA_VEZ, pedido, ejecutar = opencode, esperar = dormir, alTerminar = () => {} } = {}) {
  const pendientes = partes.map((p) => ({ ...p, intentos: 0, relanzada: false, sigue: false, avisos: [] }))
  const corriendo = new Set()
  let tope = aLaVez
  let tanda = 0
  let limites = 0
  let pausa
  let agotado = ''
  const terminar = (p, datos) => alTerminar({ id: p.id, area: campo(p.texto, 'ÁREA').replace(/\s+/g, ' ').trim() || p.id, sospechas: 0, noMirado: [], avisos: [...new Set(p.avisos)], ...datos })
  const inspeccionar = async (p) => {
    const suya = tanda
    let estado
    let avisos = []
    let motivo = ''
    try {
      const reporte = await trabajar(['--rol', 'inspector', '--frente', p.id, ...(p.sigue ? ['--corregir'] : [])], p.sigue ? `${SIGUE}\n\n${p.texto}` : p.texto, ejecutar, pedido)
      const sinGuardar = reporte.match(/^ESTADO SIN GUARDAR: .*$/m)?.[0]
      estado = sinGuardar ? undefined : leerJson(`${prefijoOpencode()}inspector${p.id}.json`)
      if (sinGuardar) avisos = avisosDelReporte(reporte)
      motivo = sinGuardar ?? reporte.match(/^SIN RESPUESTA: (.*)$/m)?.[1] ?? 'respondió sin el bloque SOSPECHAS'
    } catch (e) {
      motivo = e.message
    }
    p.avisos.push(...(estado?.avisos ?? avisos))
    if (estado?.respuesta) return terminar(p, partirInspeccion(estado.respuesta))
    if (estado?.limite) {
      limites++
      p.intentos++
      p.sigue = Boolean(estado.sesion)
      if (suya === tanda) {
        tope = Math.max(1, Math.floor(tope / 2))
        tanda++
      }
      if (estado.limite.ms > ESPERA_MAX_MS) agotado = motivo
      if (agotado || p.intentos >= INTENTOS_LIMITE) return terminar(p, { motivo })
      pausa = Promise.all([pausa, esperar(Math.max(estado.limite.ms, ESPERA_LIMITE_MS * 2 ** (p.intentos - 1)))])
      pendientes.unshift(p)
    } else if (p.relanzada) terminar(p, { motivo })
    else {
      Object.assign(p, { relanzada: true, sigue: false })
      pendientes.push(p)
    }
  }
  while (pendientes.length || corriendo.size) {
    for (let vista; vista !== pausa;) await (vista = pausa)
    if (agotado) for (const p of pendientes.splice(0)) terminar(p, { motivo: agotado })
    while (pendientes.length && corriendo.size < tope) {
      const una = inspeccionar(pendientes.shift()).finally(() => corriendo.delete(una))
      corriendo.add(una)
    }
    if (corriendo.size) await Promise.race(corriendo)
  }
  return { limites, aLaVez: tope }
}

/** Si el proceso `pid` sigue vivo. */
const vive = (pid) => {
  try {
    return process.kill(pid, 0)
  } catch (e) {
    return e.code === 'EPERM'
  }
}

/**
 * Lanza la cola de `partes` en un proceso aparte, que sigue cuando termina el Bash que lo lanzó: así no depende de los 10
 * min de Bash ni del segundo plano de Claude Code, que abre un turno nuevo y con `claude -p` se corta al cerrar el turno.
 * Vuelve cuando el proceso arrancó. Falla si hay otra cola viva en la sesión.
 */
export async function lanzarCola(argv, entrada, pedido) {
  const partes = partesDe(entrada)
  sinPartes(partes, '--cola')
  sinRepetidos(partes, '--cola')
  const aLaVez = aLaVezDe(argv)
  const archivos = archivosCola()
  const previa = leerJson(archivos.estado)
  if (previa && !previa.fin && vive(previa.pid)) throw new Error('ya hay una cola corriendo en esta sesión: espérala con --cola --esperar')
  fs.mkdirSync(path.dirname(archivos.estado), { recursive: true })
  fs.writeFileSync(archivos.partes, JSON.stringify({ partes, pedido, aLaVez }))
  fs.writeFileSync(archivos.latido, '')
  fs.rmSync(archivos.estado, { force: true })
  const hijo = spawn(process.execPath, [fileURLToPath(import.meta.url), '--cola-proceso'], { detached: true, stdio: 'ignore', windowsHide: true })
  await new Promise((resolve, reject) => hijo.once('spawn', resolve).once('error', reject))
  hijo.unref()
  // El proceso espera a que este archivo exista: desde ahí solo él lo escribe.
  fs.writeFileSync(archivos.estado, JSON.stringify({ pid: hijo.pid, hechas: [] }))
  return `COLA: EN CURSO · 0 de ${partes.length} áreas (${aLaVez} a la vez)`
}

/**
 * El proceso de la cola: corre `cola` y deja en el archivo de estado cada área terminada y, al final, `fin`. Mira cada
 * segundo si sigue haciendo falta: si `corrida.mjs --fin` o `--inicio` borraron su estado, o si nadie corrió `--esperar` en
 * `ABANDONO_MS`, mata a sus opencode y sale sin escribir nada más, para no dejar estados a la corrida siguiente. Si algo
 * falla, deja `error` en el estado (si todavía existe), detiene el latido y los opencode vivos, y relanza el error.
 */
async function procesoCola() {
  const archivos = archivosCola()
  for (let i = 0; i < 100 && !fs.existsSync(archivos.estado); i++) await dormir(100)
  const vigente = () => fs.existsSync(archivos.estado) && Date.now() - (fs.statSync(archivos.latido, { throwIfNoEntry: false })?.mtimeMs ?? 0) < ABANDONO_MS
  const vigilar = () => {
    if (vigente()) return
    for (const matar of vivos) matar()
    process.exit(0)
  }
  vigilar()
  const latido = setInterval(vigilar, 1000)
  latido.unref()
  const hechas = []
  try {
    const { partes, pedido, aLaVez } = JSON.parse(fs.readFileSync(archivos.partes, 'utf8'))
    const guardar = (extra) => {
      vigilar()
      fs.writeFileSync(archivos.estado, JSON.stringify({ pid: process.pid, hechas, ...extra }))
    }
    const fin = await cola(partes, {
      aLaVez,
      pedido,
      alTerminar: (hecha) => {
        hechas.push(hecha)
        guardar()
      },
    })
    guardar({ fin })
    clearInterval(latido)
  } catch (e) {
    clearInterval(latido)
    for (const matar of vivos) matar()
    const error = String(e?.message ?? e).replace(/\s+/g, ' ').trim().slice(0, 200)
    if (fs.existsSync(archivos.estado)) {
      try {
        fs.writeFileSync(archivos.estado, JSON.stringify({ pid: process.pid, hechas, error }))
      } catch {}
    }
    throw e
  }
}

/**
 * Espera a la cola de la sesión hasta `ms` y dice cómo va: `COLA: EN CURSO` o, terminada, `COLA: TERMINADA` con las
 * sospechas, los `AVISOS` y lo `NO MIRADO` (lo que dijeron los inspectores y las áreas sin respuesta, con su motivo). Si su
 * proceso murió antes, `COLA: CORTADA`, con las áreas que faltaban en `NO MIRADO`; si el estado guarda `error`, cada área
 * pendiente lleva esa causa. Las respuestas no se imprimen: las junta `corrida.mjs --sospechas`.
 */
export async function esperarCola(ms = TOPE_ESPERAR_MS, cada = 1000) {
  const archivos = archivosCola()
  if (!fs.existsSync(archivos.estado)) throw new Error('no hay una cola en esta sesión: lánzala con --cola --rol inspector')
  const { partes } = JSON.parse(fs.readFileSync(archivos.partes, 'utf8'))
  const limite = Date.now() + ms
  let estado
  let viva = true
  for (;;) {
    fs.writeFileSync(archivos.latido, '')
    // La vida del proceso se mira antes que su estado: si murió, lo último que escribió ya está.
    viva = !estado || vive(estado.pid)
    estado = leerJson(archivos.estado) ?? estado
    if (estado?.fin || !viva || Date.now() >= limite) break
    await dormir(cada)
  }
  const hechas = estado?.hechas ?? []
  const respondidas = hechas.filter((h) => !h.motivo)
  if (!estado?.fin && viva) return `COLA: EN CURSO · ${hechas.length} de ${partes.length} áreas`
  const faltan = partes.filter((p) => !hechas.some((h) => h.id === p.id))
  const area = (p) => campo(p.texto, 'ÁREA').replace(/\s+/g, ' ').trim() || p.id
  const causa = typeof estado?.error === 'string' && estado.error ? `: ${estado.error}` : ''
  const noMirado = [
    ...hechas.flatMap((h) => (h.motivo ? [`${h.area} — sin respuesta del inspector: ${h.motivo}`] : h.noMirado)),
    ...faltan.map((p) => `${area(p)} — la cola se cortó antes${causa}`),
  ]
  const { limites = 0, aLaVez } = estado?.fin ?? {}
  return [
    `COLA: ${estado?.fin ? 'TERMINADA' : 'CORTADA'} · ${respondidas.length} de ${partes.length} áreas con respuesta · ${respondidas.reduce((n, h) => n + h.sospechas, 0)} sospechas${limites ? ` · ${limites} límites del proveedor (terminó con ${aLaVez} a la vez)` : ''}`,
    `AVISOS:${lista(hechas.flatMap((h) => h.avisos.map((a) => `${h.area}: ${a}`)))}`,
    `NO MIRADO:${lista(noMirado)}`,
  ].join('\n')
}

/** La causa de un `spawnSync` fallido: vencimiento, mensaje de error o stderr en una línea, hasta 200 caracteres. */
function causa(r) {
  if (r.error?.code === 'ETIMEDOUT') return 'tardó más de 60 s'
  if (r.error?.message) return r.error.message
  return String(r.stderr ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)
}

/** `OPENCODE: <versión> · <modelo>` si opencode corre y lista `MODELO`; si no, `OPENCODE: no (<motivo>; <qué hacer>)`. */
export function preflight(correr = (arg) => spawnSync(`opencode ${arg}`, { shell: true, encoding: 'utf8', timeout: 60_000, windowsHide: true })) {
  const v = correr('--version')
  if (v.status !== 0) {
    const c = causa(v)
    return `OPENCODE: no (opencode --version no corrió${c ? `: ${c}` : ''}; instala opencode o prueba «opencode --version» en la terminal)`
  }
  const m = correr('models')
  if (m.error || m.status) {
    const c = causa(m)
    return `OPENCODE: no (opencode models no corrió${c ? `: ${c}` : ''}; prueba «opencode models» en la terminal)`
  }
  const modelos = String(m.stdout ?? '').split(/\r?\n/).map((l) => l.trim())
  if (!modelos.includes(MODELO)) return `OPENCODE: no (opencode models no lista ${MODELO}; revisa que la suscripción OpenCode Go esté activa y conectada en opencode)`
  return `OPENCODE: ${v.stdout.trim()} · ${MODELO}`
}

/** Mata los opencode vivos y sale con 128 más la señal al recibir SIGINT, SIGTERM o SIGHUP. */
function matarAlCortar() {
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(s, () => { for (const matar of vivos) matar(); process.exit(128 + os.constants.signals[s]) })
  }
}

export async function main(argv) {
  if (argv[0] === '--preflight') {
    console.log(preflight())
    return
  }
  try {
    const enCola = argv.includes('--cola')
    if (argv[0] === '--cola-proceso') {
      try {
        matarAlCortar()
        return await procesoCola()
      } catch (e) {
        console.error(e.message)
        process.exit(2)
      }
    }
    if (enCola && argv.includes('--esperar')) {
      console.log(await esperarCola())
      return
    }
    if (enCola && (valor(argv, '--rol') !== 'inspector' || argv.includes('--lote') || argv.includes('--corregir'))) throw new Error(USO)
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
    entrada = entrada.replace(/^\uFEFF/, '') // PowerShell 5.1 deja un BOM al escribir en UTF-8
    const textos = argv.includes('--lote') || enCola ? partesDe(entrada).map((p) => p.texto) : [entrada]
    const nuevas = textos.filter((t) => !corrige(argv, t))
    if (nuevas.length < textos.length) {
      const estado = estadoArbol()
      console.log(`ÁRBOL: ${estado.arbol ?? `s/d (${estado.motivo})`}`)
    }
    let pedido = ''
    if (nuevas.length) {
      const { archivo, texto } = pedidoLiteral()
      pedido = texto
      if (texto) console.log(`PEDIDO EN: ${archivo}`)
      else if (!nuevas.every(traePedido)) throw new Error('sin el pedido de la corrida (no está en el transcript): escribe «PEDIDO: <literal>» en cada parte nueva, como primera línea')
    }
    matarAlCortar()
    console.log(await (enCola ? lanzarCola(argv, entrada, pedido) : (argv.includes('--lote') ? lote : trabajar)(argv, entrada)))
  } catch (e) {
    console.error(e.message)
    process.exitCode = 2
  }
}

if (esPrincipal(import.meta.url)) await main(process.argv.slice(2))
