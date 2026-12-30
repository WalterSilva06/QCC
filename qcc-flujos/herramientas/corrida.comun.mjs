// Lo común de los tests de corrida.mjs: repos temporales, la corrida del script y sus datos.
import { after } from 'node:test'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const SCRIPT = fileURLToPath(new URL('./corrida.mjs', import.meta.url))
/** Las entradas de `./qcc-flujos` del marketplace del repo, en su orden. */
export const IMPL = JSON.parse(fs.readFileSync(new URL('../../.claude-plugin/marketplace.json', import.meta.url), 'utf8')).plugins.filter((p) => p.source === './qcc-flujos')
export const RESET_5H = '2026-11-14T05:00:00.000Z'
export const RESET_SEM = '2026-11-16T09:00:00.000Z'
export const lectura = (t, pct5, pctSem, reset5 = RESET_5H, resetSem = RESET_SEM) => ({ t, five_hour: { pct: pct5, resetsAt: reset5 }, seven_day: { pct: pctSem, resetsAt: resetSem } })

/**
 * Lanza `corrida.mjs` sin bloquear el proceso de tests y resuelve con su salida y su código cuando cierra.
 * `errores` guarda stderr aparte para los mensajes de los asserts; stdin se cierra siempre para que `--informe --areas` no espere.
 */
export function lanzar(args, { cwd, env, entrada } = {}) {
  return new Promise((resolve, reject) => {
    const hijo = spawn(process.execPath, [SCRIPT, ...args], { cwd, env, windowsHide: true })
    let salida = ''
    let errores = ''
    hijo.stdout.setEncoding('utf8')
    hijo.stderr.setEncoding('utf8')
    hijo.stdout.on('data', (d) => { salida += d })
    hijo.stderr.on('data', (d) => { errores += d })
    hijo.stdin.on('error', () => {})
    hijo.stdin.end(entrada ?? '')
    hijo.on('error', reject)
    hijo.on('close', (codigo) => resolve({ salida, codigo, errores }))
  })
}
/** Las carpetas de `temporal`: se borran al terminar el archivo. */
const temporales = []
export const temporal = (nombre) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `qcc-impl-${nombre}-`))
  temporales.push(dir)
  return dir
}
after(() => {
  for (const dir of temporales) fs.rmSync(dir, { recursive: true, force: true })
})
export const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()

/** Un repo con `a.txt` en el commit y `suelto.txt` sin seguimiento. */
export function repo() {
  const dir = temporal('repo')
  git(dir, 'init', '-q')
  fs.writeFileSync(path.join(dir, 'a.txt'), 'uno\n')
  git(dir, 'add', 'a.txt')
  git(dir, 'commit', '-qm', 'inicio')
  fs.writeFileSync(path.join(dir, 'suelto.txt'), 'previo\n')
  return dir
}

/** Escribe en `sub` un subagente de `tipo` que responde `textos`, un bloque por mensaje. */
export function subagente(sub, id, tipo, t, ...textos) {
  fs.mkdirSync(sub, { recursive: true })
  fs.writeFileSync(path.join(sub, `agent-${id}.meta.json`), JSON.stringify({ agentType: tipo }))
  fs.writeFileSync(path.join(sub, `agent-${id}.jsonl`), textos.map((text, i) => JSON.stringify({ type: 'assistant', timestamp: t, message: { id: `${id}-${i}`, model: 'claude-opus-5-6', content: [{ type: 'text', text }], usage: { output_tokens: 1 } } })).join('\n'))
}

/**
 * Una corrida de /auditar-n:n (o de `plugin`) empezada en un repo temporal: `correr` lanza `corrida.mjs` y `agente` suma un
 * subagente.
 */
export function auditoria(nombre, args = '-p los permisos', plugin = 'auditar-n') {
  const dir = repo()
  const carpeta = temporal(nombre)
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const tmp = path.join(carpeta, 'tmp')
  const env = { ...process.env, QCC_LIMITES: path.join(carpeta, 'sin-snapshot.json'), QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-a', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const correr = (opciones, input = '') => spawnSync(process.execPath, [SCRIPT, ...opciones], { cwd: dir, env, encoding: 'utf8', input }).stdout.trim()
  const sub = path.join(proyecto, 'sesion-a', 'subagents')
  const agente = (id, rol, ...textos) => subagente(sub, id, `${plugin}:qcc-${rol}`, new Date().toISOString(), ...textos)
  subagente(sub, 'previo', 'auditar-n:qcc-inspector', '2026-11-14T01:00:00Z', 'SOSPECHAS\n- previa.js:1 · bug — x — y')
  const iniciar = () => {
    correr(['--inicio'])
    fs.writeFileSync(path.join(proyecto, 'sesion-a.jsonl'), JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { content: `<command-name>/${plugin}:${plugin.at(-1)}</command-name>\n<command-args>${args}</command-args>` } }))
  }
  return { dir, carpeta, tmp, iniciar, correr, agente }
}
