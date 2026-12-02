/**
 * El trabajador de /impl:o: corre un frente en opencode con deepseek-v4.1-flash y reporta como `impl:qcc-trabajador`,
 * más lo que hizo fuera de su frente. La sesión lo lanza con Bash en segundo plano y el encargo por stdin.
 *
 *   trabajar.mjs --frente <n> [--corregir] < encargo
 *   trabajar.mjs --preflight
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { prefijoOpencode } from './corrida.mjs'

export const MODELO = 'deepseek/deepseek-flash'
const TOPE_MS = 15 * 60 * 1000
/** Permisos de opencode: sin web, sin git que escriba y sin leer `.env*`. Solo se aplica con `--standalone`. */
const CONFIG = fileURLToPath(new URL('./opencode.json', import.meta.url))
const AGENTE = fileURLToPath(new URL('../agents/qcc-trabajador.md', import.meta.url))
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
  /^node\b.*\s(-e|--eval|-p|--print)(\s|=|$)/,
  /^(Set-Content|Add-Content|Out-File|New-Item|Remove-Item|Move-Item|Copy-Item)\b/i,
]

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

/** Un comando que escribe en git, toca `.env*` (en cualquier parte) o crea o modifica archivos. */
export const prohibido = (cmd) => {
  if (!cmd) return false
  const { limpio, textos } = sinComillas(cmd)
  const tramos = limpio.split(/\|\|?|&&?|;|\n|\(/).map((t) => t.trim().replace(PREFIJOS, ''))
  return /(^|[^\w.-])\.env/.test(cmd) || redirige(limpio) || tramos.some((t) => PROHIBIDOS.some((re) => re.test(t)) || prohibido(envuelto(t, textos)))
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
 * de cada `step_finish`. Los `toolCalls` de `execute` cuentan como herramientas sueltas.
 */
export function analizar(salida, archivos = [], cwd = process.cwd()) {
  const r = { sesion: '', texto: '', editados: [], fuera: [], prohibidos: [], pedidos: 0, tokens: { entrada: 0, leidos: 0, escritos: 0, salida: 0 }, costo: 0 }
  const propios = new Set(archivos.map((a) => clave(a, cwd)))
  const vistos = new Set()
  const revisar = (uso) => {
    const herramienta = uso.tool ?? uso.name ?? ''
    const input = uso.state?.input ?? uso.input ?? {}
    if (SHELL.test(herramienta) && typeof input.command === 'string' && prohibido(input.command)) r.prohibidos.push(input.command.replace(/\s+/g, ' ').trim().slice(0, 200))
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
  const lista = (xs) => (xs.length ? xs.map((x) => `\n- ${x}`).join('') : ' nada')
  const t = r.tokens
  return [
    base,
    `SESIÓN: ${r.sesion || 's/d'}`,
    `TOKENS: entrada ${t.entrada} · leídos ${t.leidos} · escritos ${t.escritos} · salida ${t.salida} · costo ${Math.round(r.costo * 1e6) / 1e6}`,
    `FUERA DE FRENTE:${lista(r.fuera)}`,
    `COMANDOS PROHIBIDOS:${lista(r.prohibidos)}`,
  ].join('\n')
}

const cita = (a) => (/^[\w./:=@#-]+$/.test(a) ? a : `"${a}"`)

/**
 * Corre `opencode` con `args` y junta su salida; pasado `TOPE_MS` lo mata con sus hijos. Va por la shell porque en
 * Windows `opencode` es un shim `.cmd`: por eso el mensaje viaja en un archivo (`--file`) y no como argumento.
 */
function opencode(args, ms = TOPE_MS) {
  return new Promise((resolve) => {
    const windows = process.platform === 'win32'
    const hijo = spawn(['opencode', ...args.map(cita)].join(' '), { shell: true, detached: !windows, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, OPENCODE_CONFIG: CONFIG } })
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

/**
 * Corre el frente de `--frente <n>` con el encargo de `entrada` y devuelve el reporte. Con `--corregir`, `entrada` lleva
 * `ANTERIOR` (y `ARCHIVOS` nuevos, que se suman) y continúa la sesión de opencode del frente. El estado del frente
 * (sesión, archivos, correcciones, pedidos, tokens, costo) queda en `<sesión>.opencode-<n>.json`, junto a la lectura
 * inicial de `corrida.mjs`, que lo suma en `--fin`.
 */
export async function trabajar(argv, entrada, ejecutar = opencode) {
  const frente = argv[argv.indexOf('--frente') + 1]
  if (!argv.includes('--frente') || !/^\w+$/.test(frente ?? '')) throw new Error('uso: trabajar.mjs --frente <n> [--corregir] < encargo | trabajar.mjs --preflight')
  const corregir = argv.includes('--corregir')
  const ruta = prefijoOpencode() + frente
  const estado = leerJson(`${ruta}.json`)
  if (corregir && !estado?.sesion) throw new Error(`sin sesión de opencode del frente ${frente}: lánzalo sin --corregir`)
  const archivos = [...new Set([...(estado?.archivos ?? []), ...archivosDe(entrada)])]
  const cuerpo = fs.readFileSync(AGENTE, 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim()
  fs.mkdirSync(path.dirname(ruta), { recursive: true })
  fs.writeFileSync(`${ruta}.md`, corregir ? entrada : `${cuerpo}\n\n${entrada}`)
  const args = ['run', '--standalone', '--auto', '--archived', '--format', 'json', '--model', MODELO]
  if (corregir) args.push('--session', estado.sesion)
  args.push('--file', `${ruta}.md`, 'Sigue las instrucciones del archivo adjunto.')
  const { salida, error, codigo, vencida } = await ejecutar(args)
  const r = analizar(salida, archivos)
  const motivo = vencida ? `se pasó de ${TOPE_MS / 60_000} min y se cortó` : !r.texto && codigo ? `opencode salió con código ${codigo}${error ? `: ${error}` : ''}` : ''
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
  return reporte(r, motivo)
}

/** `OPENCODE: <versión> · <modelo>` si opencode corre y lista `MODELO`; si no, `OPENCODE: no (<motivo>)`. */
export function preflight(correr = (arg) => spawnSync(`opencode ${arg}`, { shell: true, encoding: 'utf8', timeout: 60_000, windowsHide: true })) {
  const v = correr('--version')
  if (v.status !== 0) return `OPENCODE: no (opencode --version no corrió${v.error ? `: ${v.error.message}` : ''})`
  const m = correr('models')
  if (!String(m.stdout ?? '').split(/\r?\n/).some((l) => l.trim() === MODELO)) return `OPENCODE: no (opencode models no lista ${MODELO})`
  return `OPENCODE: ${v.stdout.trim()} · ${MODELO}`
}

async function main(argv) {
  if (argv[0] === '--preflight') {
    console.log(preflight())
    return
  }
  try {
    console.log(await trabajar(argv, fs.readFileSync(0, 'utf8')))
  } catch (e) {
    console.error(e.message)
    process.exitCode = 2
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv.slice(2))
