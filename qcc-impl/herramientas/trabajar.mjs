/**
 * El brazo DeepSeek de /impl:o: corre en opencode, siempre con deepseek-v4.1-flash, un frente y reporta como
 * `impl:qcc-trabajador`, más lo que hizo fuera de su frente; o un rol de solo lectura (`--rol`: el explorador, el asesor
 * o la revisión previa) con el cuerpo de su agente. `--lote` corre varios a la vez.
 * La sesión lo lanza con Bash y el encargo por stdin.
 *
 *   trabajar.mjs --frente <n> [--corregir] < encargo
 *   trabajar.mjs --rol <explorador|asesor|revisor> [--frente <n>] [--corregir] < prompt
 *   trabajar.mjs --lote [--rol <rol>] [--corregir] < partes, cada una abierta por una línea «>>> <id>»
 *   trabajar.mjs --preflight
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { prefijoOpencode } from './corrida.mjs'

/** El único modelo de DeepSeek que corre /impl:o, en frentes y roles: la API de DeepSeek no tiene permiso para pro. */
export const MODELO = 'deepseek/deepseek-flash'
/** Los roles de solo lectura. */
const ROLES = ['explorador', 'asesor', 'revisor']
const TOPE_MS = 15 * 60 * 1000
/** Un rol corre en primer plano: su tope queda bajo los 10 min de Bash. */
const TOPE_ROL_MS = 8 * 60 * 1000
/** Corridas de opencode a la vez en un `--lote`: cada una levanta su propio servidor. */
export const LOTE_MAX = 12
const USO = 'uso: trabajar.mjs --frente <n> [--corregir] | --rol <explorador|asesor|revisor> [--frente <n>] [--corregir] | --lote … < encargo | --preflight'
/**
 * Permisos de opencode: sin web, sin git que escriba y sin leer `.env*`; los roles, además, sin editar y con la shell
 * solo para git de lectura y `node`. Solo se aplican con `--standalone`.
 */
const CONFIG = fileURLToPath(new URL('./opencode.json', import.meta.url))
const CONFIG_LECTURA = fileURLToPath(new URL('./opencode.lectura.json', import.meta.url))
const agente = (nombre) => fileURLToPath(new URL(`../agents/qcc-${nombre}.md`, import.meta.url))
const EDITAN = /^(write|edit|multiedit|patch|apply_patch)$/
const SHELL = /^(bash|shell)$/
/**
 * Comandos de shell que escriben en git o crean o modifican archivos, mirados al principio de cada tramo del comando
 * (tras `|`, `;`, `&&`, `||`, `&`, `(` o un salto de línea, sin los `PREFIJOS`), para que una ruta o un texto con
 * esas palabras no cuente.
 */
const PROHIBIDOS = [
  /^git\b(?:\s+-{1,2}[\w-]+(?:[= ]\S+)?)*\s+(commit|add|push|reset|checkout|stash|restore|clean|rm|mv)\b/,
  /^(rm|mv|cp|touch|tee|python\d*(\.\d+)?)(\s|$)/,
  /^sed\b.*\s(-i|--in-place)/,
  /^(Set-Content|Add-Content|Out-File|New-Item|Remove-Item|Move-Item|Copy-Item)\b/i,
]

/** `node -e` y `node -p`: prohibidos en un frente; en un rol de solo lectura son los repros con valores del revisor. */
const NODE_EVAL = /^node\b.*\s(-e|--eval|-p|--print)(\s|=|$)/

/** Lo que corre delante de un comando sin cambiar cuál es: `VAR=x`, `env`, `sudo`, `nohup`, `timeout <n>` y `xargs`. */
const PREFIJOS = /^(\w+=\S*\s+|env\s+|sudo\s+|nohup\s+|timeout\s+(-\S+\s+)*\S+\s+|xargs\s+(-\S+\s+)*)+/

/**
 * El comando con cada texto entre comillas cambiado por `"<n>"`, su índice en `textos`: lo de adentro no es un comando
 * ni una redirección, salvo el que corre otra shell (`envuelto`).
 */
const sinComillas = (cmd) => {
  const textos = []
  return { limpio: cmd.replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, (m) => `"${textos.push(m) - 1}"`), textos }
}

/**
 * El texto que un tramo le pasa a otra shell (`bash -c`, `bash -lc`, `pwsh -ExecutionPolicy Bypass -Command`, `cmd /c`),
 * sin sus comillas ni sus `\` de escape, para revisarlo como comando.
 */
const RE_ENVUELTO = /^(?:(?:ba|z)?sh|pwsh|powershell|cmd)(?:\.exe)?(?:\s+\S+)*?\s+(?:-\w*c|-command|\/c|\/k)\s+"(\d+)"/i
const envuelto = (tramo, textos) => textos[tramo.match(RE_ENVUELTO)?.[1]]?.slice(1, -1).replace(/\\(["\\])/g, '$1')

/** Una redirección a archivo: `>` o `>>`, sin contar `2>&1`, `>/dev/null`, `> nul`, `=>`, `->` ni `>=`. */
const redirige = (cmd) => />/.test(cmd.replace(/\d*>>?\s*(&\d|\/dev\/null|nul)(?=[\s|;&)]|$)/gi, '').replace(/[-=]>|>=/g, ''))

/** Un comando que escribe en git, toca `.env*` (en cualquier parte) o crea o modifica archivos; con `rol`, sin `NODE_EVAL`. */
export const prohibido = (cmd, rol = false) => {
  if (!cmd) return false
  const { limpio, textos } = sinComillas(cmd)
  const tramos = limpio.split(/\|\|?|&&?|;|\n|\(/).map((t) => t.trim().replace(PREFIJOS, ''))
  return /(^|[^\w.-])\.env/.test(cmd) || redirige(limpio) || tramos.some((t) => PROHIBIDOS.some((re) => re.test(t)) || (!rol && NODE_EVAL.test(t)) || prohibido(envuelto(t, textos), rol))
}

/** El valor de una etiqueta del encargo (`ARCHIVOS: …`), hasta la etiqueta siguiente. */
const campo = (texto, nombre) => texto.match(new RegExp(`^${nombre}:([\\s\\S]*?)(?=^[A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑ ]*:|(?![\\s\\S]))`, 'm'))?.[1] ?? ''

/** Las rutas de `ARCHIVOS`, separadas por coma o una por línea, sin comillas invertidas ni comentarios tras «—». */
export const archivosDe = (encargo) =>
  campo(encargo, 'ARCHIVOS').split(/[,\n]/).map((s) => s.replace(/`/g, '').replace(/\s+—.*$/, '').replace(/^\s*-\s+/, '').trim()).filter(Boolean)

/** La ruta relativa a `cwd` con `/`; en Windows, en minúsculas para comparar. */
const relativa = (ruta, cwd) => path.relative(cwd, path.resolve(cwd, ruta)).split(path.sep).join('/')
const clave = (ruta, cwd) => (process.platform === 'win32' ? relativa(ruta, cwd).toLowerCase() : relativa(ruta, cwd))

/** Las rutas que toca una herramienta de edición: `path` o `filePath` y, en un patch, sus cabeceras `*** … File:`. */
const rutasDe = (input) => [
  input.path ?? input.filePath,
  ...[...String(input.patchText ?? input.patch ?? '').matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm)].map((m) => m[1].trim()),
].filter(Boolean)

/**
 * Lo que dejó una corrida de `opencode run --format json` (JSONL, con CRLF en Windows): `sesion`, el último `texto`,
 * los archivos `editados`, los de `fuera` de `archivos`, los comandos `prohibidos`, y `pedidos`, `tokens` y `costo`
 * de cada `step_finish`. Los `toolCalls` de `execute` cuentan como herramientas sueltas. Con `rol`, los prohibidos
 * son los de un rol de solo lectura (ver `prohibido`).
 */
export function analizar(salida, archivos = [], cwd = process.cwd(), rol = false) {
  const r = { sesion: '', texto: '', editados: [], fuera: [], prohibidos: [], pedidos: 0, tokens: { entrada: 0, leidos: 0, escritos: 0, salida: 0 }, costo: 0 }
  const propios = new Set(archivos.map((a) => clave(a, cwd)))
  const vistos = new Set()
  const revisar = (uso) => {
    const herramienta = uso.tool ?? uso.name ?? ''
    const input = uso.state?.input ?? uso.input ?? {}
    if (SHELL.test(herramienta) && typeof input.command === 'string' && prohibido(input.command, rol)) r.prohibidos.push(input.command.replace(/\s+/g, ' ').trim().slice(0, 200))
    if (!EDITAN.test(herramienta)) return
    for (const ruta of rutasDe(input)) {
      const k = clave(ruta, cwd)
      if (vistos.has(k)) continue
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
    if (e.type === 'text' && p.text) r.texto = p.text
    else if (e.type === 'tool_use') for (const uso of [p, ...(p.state?.metadata?.toolCalls ?? [])]) revisar(uso)
    else if (e.type === 'step_finish') {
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
 * `ESTADO: PARCIAL` con los archivos de los eventos; `BLOQUEADO` si algo quedó fuera de frente o prohibido.
 */
export function reporte(r, motivo = '') {
  // NOTAS sigue en las líneas de abajo hasta una en blanco o el cierre de un bloque de código.
  const texto = r.texto.replace(/\r\n/g, '\n')
  const bloque = motivo ? '' : (texto.match(/^ESTADO:[\s\S]*?^NOTAS:.*(?:\n(?!\s*$|```).*)*/m) ?? texto.match(/^ESTADO:[\s\S]*$/m))?.[0].trim()
  let base = bloque || [
    'ESTADO: PARCIAL',
    'ARCHIVOS:',
    ...(r.editados.length ? r.editados : ['nada']),
    'TESTS: sin correr (sin reporte de opencode)',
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
  ].join('\n')
}

const lista = (xs) => (xs.length ? xs.map((x) => `\n- ${x}`).join('') : ' nada')
const lineaTokens = ({ tokens: t, costo }) => `TOKENS: entrada ${t.entrada} · leídos ${t.leidos} · escritos ${t.escritos} · salida ${t.salida} · costo ${Math.round(costo * 1e6) / 1e6}`

/**
 * El reporte de un rol de solo lectura: su última respuesta tal cual o, sin ella o con `motivo`, `SIN RESPUESTA`; más
 * `TOKENS` y, si los hubo, lo que `EDITÓ` y los `COMANDOS PROHIBIDOS`.
 */
export function reporteRol(r, motivo = '') {
  const texto = r.texto.replace(/\r\n/g, '\n').trim()
  return [
    !motivo && texto ? texto : `SIN RESPUESTA: ${motivo || 'opencode no devolvió texto'}`,
    lineaTokens(r),
    ...(r.editados.length ? [`EDITÓ:${lista(r.editados)}`] : []),
    ...(r.prohibidos.length ? [`COMANDOS PROHIBIDOS:${lista(r.prohibidos)}`] : []),
  ].join('\n')
}

const cita = (a) => (/^[\w./:=@#-]+$/.test(a) ? a : `"${a}"`)

/**
 * Corre `opencode` con `args` y junta su salida; pasado `TOPE_MS` lo mata con sus hijos. Va por la shell porque en
 * Windows `opencode` es un shim `.cmd`: por eso el mensaje viaja en un archivo (`--file`) y no como argumento.
 */
function opencode(args, ms = TOPE_MS, config = CONFIG) {
  return new Promise((resolve) => {
    const windows = process.platform === 'win32'
    const hijo = spawn(['opencode', ...args.map(cita)].join(' '), { shell: true, detached: !windows, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, OPENCODE_CONFIG: config } })
    let salida = ''
    let error = ''
    let vencida = false
    hijo.stdout.setEncoding('utf8').on('data', (d) => (salida += d))
    hijo.stderr.setEncoding('utf8').on('data', (d) => (error += d))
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
      resolve({ salida, error: error.trim().split(/\r?\n/).at(-1) ?? '', codigo, vencida })
    })
  })
}

const leerJson = (archivo) => {
  try {
    return JSON.parse(fs.readFileSync(archivo, 'utf8'))
  } catch {
    return undefined
  }
}

const valor = (argv, flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] ?? '' : '')

/**
 * Corre en `MODELO` el frente de `--frente <n>` con el encargo de `entrada` y devuelve el reporte.
 * Con `--rol`, corre ese rol de solo lectura con su prompt en `entrada`, con id `<rol><n>`. Con `--corregir`, `entrada`
 * lleva lo nuevo (`ANTERIOR` y `ARCHIVOS` nuevos, que se suman, o la revisión siguiente) y continúa su sesión de
 * opencode. El estado de cada id (sesión, archivos, correcciones, pedidos, tokens, costo) queda en
 * `<sesión>.opencode-<id>.json`, junto a la lectura inicial de `corrida.mjs`, que lo suma en `--fin`.
 */
export async function trabajar(argv, entrada, ejecutar = opencode) {
  const frente = valor(argv, '--frente')
  const rol = valor(argv, '--rol')
  if ((rol ? !ROLES.includes(rol) : !frente) || !/^\w*$/.test(frente)) throw new Error(USO)
  const id = rol + frente
  const corregir = argv.includes('--corregir')
  const ruta = prefijoOpencode() + id
  const estado = leerJson(`${ruta}.json`)
  if (corregir && !estado?.sesion) throw new Error(`sin sesión de opencode de ${id}: lánzalo sin --corregir`)
  const archivos = [...new Set([...(estado?.archivos ?? []), ...(rol ? [] : archivosDe(entrada))])]
  const cuerpo = fs.readFileSync(agente(rol || 'trabajador'), 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim()
  fs.mkdirSync(path.dirname(ruta), { recursive: true })
  fs.writeFileSync(`${ruta}.md`, corregir ? entrada : `${cuerpo}\n\n${entrada}`)
  const tope = rol ? TOPE_ROL_MS : TOPE_MS
  const args = ['run', '--standalone', '--auto', '--archived', '--format', 'json', '--model', MODELO]
  if (corregir) args.push('--session', estado.sesion)
  args.push('--file', `${ruta}.md`, 'Sigue las instrucciones del archivo adjunto.')
  const { salida, error, codigo, vencida } = await ejecutar(args, tope, rol ? CONFIG_LECTURA : CONFIG)
  const r = analizar(salida, archivos, process.cwd(), Boolean(rol))
  const motivo = vencida ? `se pasó de ${tope / 60_000} min y se cortó` : !r.texto && codigo ? `opencode salió con código ${codigo}${error ? `: ${error}` : ''}` : ''
  const previo = estado ?? { correcciones: 0, pedidos: 0, tokens: { entrada: 0, leidos: 0, escritos: 0, salida: 0 }, costo: 0 }
  fs.writeFileSync(`${ruta}.json`, JSON.stringify({
    frente,
    sesion: r.sesion || previo.sesion,
    archivos,
    correcciones: previo.correcciones + (corregir ? 1 : 0),
    pedidos: previo.pedidos + r.pedidos,
    tokens: Object.fromEntries(Object.entries(previo.tokens).map(([k, v]) => [k, v + r.tokens[k]])),
    costo: previo.costo + r.costo,
  }))
  return rol ? reporteRol(r, motivo) : reporte(r, motivo)
}

/**
 * Las partes de un `--lote`, `{ id, texto }`: cada una abre en una línea `>>> <id>` (id de `\w`) y sigue hasta la
 * próxima. Una línea que empieza con `>>> ` y no es una cabecera así, o texto antes de la primera, es error: una parte
 * no se pierde ni se pega a otra en silencio.
 */
export function partesDe(entrada) {
  const [antes, ...resto] = entrada.replace(/\r\n/g, '\n').split(/^(>>> .*)$/m)
  if (antes.trim()) throw new Error(`--lote con texto antes de la primera cabecera «>>> <id>»: ${antes.trim().split('\n')[0].slice(0, 80)}`)
  return resto.flatMap((cabecera, i) => {
    if (i % 2) return []
    const id = cabecera.match(/^>>> (\w+)[ \t]*$/)?.[1]
    if (!id) throw new Error(`--lote con una cabecera inválida: «${cabecera.slice(0, 80)}» (va sola: «>>> <id>», id de letras, dígitos o _)`)
    return [{ id, texto: resto[i + 1].trim() }]
  })
}

/**
 * Corre con `trabajar` cada parte de `entrada`, con su id como `--frente` y el resto de `argv`, hasta `LOTE_MAX` a la vez,
 * y junta los reportes en el orden de las partes, cada uno bajo su `>>> <id>`. Una parte que falla reporta `ERROR`.
 */
export async function lote(argv, entrada, ejecutar = opencode) {
  const partes = partesDe(entrada)
  if (!partes.length) throw new Error('--lote sin partes: cada una abre en una línea «>>> <id>»')
  const repetido = partes.find((p, i) => partes.findIndex((q) => q.id === p.id) !== i)
  if (repetido) throw new Error(`--lote con el id ${repetido.id} repetido`)
  const resto = argv.filter((a) => a !== '--lote')
  const salidas = []
  let siguiente = 0
  const hilo = async () => {
    while (siguiente < partes.length) {
      const i = siguiente++
      const { id, texto } = partes[i]
      try {
        salidas[i] = `>>> ${id}\n${await trabajar([...resto, '--frente', id], texto, ejecutar)}`
      } catch (e) {
        salidas[i] = `>>> ${id}\nERROR: ${e.message}`
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(LOTE_MAX, partes.length) }, hilo))
  return salidas.join('\n\n')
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
  try {
    console.log(await (argv.includes('--lote') ? lote : trabajar)(argv, fs.readFileSync(0, 'utf8')))
  } catch (e) {
    console.error(e.message)
    process.exitCode = 2
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv.slice(2))
