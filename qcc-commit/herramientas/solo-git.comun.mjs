// Ayudas comunes de los tests de la guardia solo-git.
import test from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const RUTA = fileURLToPath(new URL('./solo-git.mjs', import.meta.url))

export const CWD = 'D:\\GitHub-Personal\\repo'

export const COMMITEAR = fileURLToPath(new URL('./commitear.mjs', import.meta.url))
export const RESPUESTA = 'ALCANCE: todo (1 archivos)\nCOMMIT 1\nARCHIVOS:\n- a.md\nRESUMEN: Usa `x`, $HOME, $(y) y {a,b}; a | b && c > f\nDESCRIPCIÓN:\nninguna\nEXCLUIDOS:\nninguno\nNOTA: ninguna'

/** La llamada de /commit a commitear.mjs, con lo que cada test cambia. */
export function llamada(cuerpo, { ruta = COMMITEAR, modo = 'push', delimitador = "<<'RESPUESTA'" } = {}) {
  return `node "${ruta}" --modo ${modo} ${delimitador}\n${cuerpo}\nRESPUESTA`
}

export const AGENTE = 'commit:qcc-generador-commit'

/** Corre la guardia como hook real y devuelve el resultado. */
export function correr(input) {
  return spawnSync(process.execPath, [RUTA], { input, encoding: 'utf8' })
}

export const SESIONES = fs.mkdtempSync(path.join(os.tmpdir(), 'qcc-solo-git-sesiones-'))
test.after(() => fs.rmSync(SESIONES, { recursive: true, force: true }))
const SKILL = fs.readFileSync(new URL('../skills/commit/SKILL.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n').replace(/^---\n[^]*?\n---\n/, '')
let sesiones = 0

/** Escribe el transcript de un fork de /commit con esos argumentos y devuelve los campos del evento que llevan a él. */
export function conArgumentos(argumentos) {
  const sesion = path.join(SESIONES, `s${++sesiones}`)
  fs.mkdirSync(path.join(sesion, 'subagents'), { recursive: true })
  const content = `Base directory for this skill: x\n${SKILL.replace('$ARGUMENTS', () => argumentos)}`
  fs.writeFileSync(path.join(sesion, 'subagents', 'agent-a1.jsonl'), `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n{"type":"assistant"}\n`)
  return { transcript_path: `${sesion}.jsonl`, agent_id: 'a1' }
}

/** Decisión de la guardia para una llamada con ese modo y los argumentos del usuario; undefined si pasa sin salida. */
export function decision(argumentos, modo, cwd = CWD) {
  const { stdout } = correr(JSON.stringify({ agent_type: AGENTE, tool_name: 'Bash', cwd, ...conArgumentos(argumentos), tool_input: { command: llamada(RESPUESTA, { modo }) } }))
  return stdout && JSON.parse(stdout).hookSpecificOutput
}

/**
 * Repo temporal con `anidado/` (ignorada, repo propio que ignora su `sub/`, otro repo), `vacia/` (ignorada, sin `.git`),
 * `otros/` (ignorada, sin `.git`, con los repos `mi repo`, `x$y,z` y `node_modules/dep`), `node_modules/dep` (repo, en el
 * `node_modules/*` ignorado), `pkg/foo/dist/r` (repo, en un `dist/` ignorado), `enlace` (junction ignorado al propio repo)
 * y `suelto/` (repo propio, sin ignorar). Devuelve su raíz.
 */
function conAnidado() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qcc-solo-git-'))
  test.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'ignore' })
  git(dir, 'init', '-q')
  // `node_modules/*` hace que git liste `node_modules/dep/`, y `dist/` lista `pkg/`, `pkg/foo/` y `pkg/foo/dist/`.
  fs.writeFileSync(path.join(dir, '.gitignore'), 'anidado/\nvacia/\notros/\nnode_modules/*\nenlace\ndist/\n')
  for (const nombre of ['anidado', 'suelto', 'anidado/sub', 'otros/mi repo', 'otros/x$y,z', 'otros/node_modules/dep', 'node_modules/dep', 'pkg/foo/dist/r']) {
    fs.mkdirSync(path.join(dir, nombre), { recursive: true })
    git(path.join(dir, nombre), 'init', '-q')
  }
  fs.writeFileSync(path.join(dir, 'anidado', '.gitignore'), 'sub/\n')
  // Un junction ignorado que apunta al propio repo: recorrerlo no terminaría nunca de anidar.
  fs.symlinkSync(dir, path.join(dir, 'enlace'), 'junction')
  fs.mkdirSync(path.join(dir, 'vacia'))
  fs.writeFileSync(path.join(dir, 'vacia', 'x.txt'), 'x\n')
  return dir
}

export const PADRE = conAnidado()
