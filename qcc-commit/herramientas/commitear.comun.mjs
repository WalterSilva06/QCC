// Lo común de los tests de commitear.mjs: repos temporales con remoto bare, la corrida del script y la respuesta del agente.
import test from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const SCRIPT = fileURLToPath(new URL('./commitear.mjs', import.meta.url))
export const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
export const remotoTiene = (remoto, rama) => spawnSync('git', ['--git-dir', remoto, 'rev-parse', '--verify', '-q', rama], { encoding: 'utf8' }).stdout.trim()
export const raices = []
test.after(() => {
  for (const raiz of raices) fs.rmSync(raiz, { recursive: true, force: true })
})
// Los registros van a un temporal: los tests no escriben en ~/.claude/flujos/registros. Todo proceso hijo hereda
// FLUJOS_REGISTROS, también los que no pasan por correr().
export const REGISTROS = fs.mkdtempSync(path.join(os.tmpdir(), 'qcc-commit-registros-'))
raices.push(REGISTROS)
process.env.FLUJOS_REGISTROS = REGISTROS
// Los remotos son carpetas temporales: los push de los tests corren aunque el entorno bloquee los protocolos de git.
process.env.GIT_ALLOW_PROTOCOL = 'file'
export const correr = (dir, modo, respuesta, extra = [], registros = REGISTROS) =>
  spawnSync(process.execPath, [SCRIPT, '--modo', modo, ...extra], { cwd: dir, input: respuesta, encoding: 'utf8', env: { ...process.env, FLUJOS_REGISTROS: registros } })

/** Escribe un archivo del repo, con sus carpetas. */
export function escribir(dir, ruta, texto) {
  fs.mkdirSync(path.dirname(path.join(dir, ruta)), { recursive: true })
  fs.writeFileSync(path.join(dir, ruta), texto)
}

/** Repo temporal en `main` con un remoto bare como origin y ningún commit. */
export function repoSinCommits() {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'qcc-commitear-'))
  raices.push(raiz)
  const dir = path.join(raiz, 'repo')
  const remoto = path.join(raiz, 'remoto.git')
  fs.mkdirSync(dir)
  git(raiz, 'init', '-q', '--bare', remoto)
  git(dir, 'init', '-q', '-b', 'main')
  for (const [clave, valor] of [['user.email', 't@t'], ['user.name', 't'], ['core.autocrlf', 'false'], ['commit.gpgsign', 'false']]) git(dir, 'config', clave, valor)
  git(dir, 'remote', 'add', 'origin', remoto)
  return { dir, remoto }
}

/** Repo temporal en `main` con un commit inicial y un remoto bare como origin. */
export function repo() {
  const r = repoSinCommits()
  escribir(r.dir, 'base.txt', 'base\n')
  git(r.dir, 'add', '-A')
  git(r.dir, 'commit', '-q', '-m', 'Base')
  return r
}

/**
 * Repo con cuatro carpetas: `anidado/` (ignorada, repo propio con su remoto y un cambio), `quieto/` (ignorada, repo sin
 * cambios), `vacia/` (ignorada, sin `.git`) y `suelto/` (repo propio con un cambio, sin ignorar).
 */
export function conAnidados() {
  const padre = repo()
  escribir(padre.dir, '.gitignore', 'anidado/\nquieto/\nvacia/\n')
  git(padre.dir, 'add', '-A')
  git(padre.dir, 'commit', '-q', '-m', 'Ignora')
  const anidados = {}
  for (const nombre of ['anidado', 'quieto', 'suelto']) {
    const hijo = repo()
    anidados[nombre] = { dir: path.join(padre.dir, nombre), remoto: hijo.remoto }
    fs.renameSync(hijo.dir, anidados[nombre].dir)
  }
  escribir(anidados.anidado.dir, 'base.txt', 'cambiada\n')
  escribir(anidados.suelto.dir, 'base.txt', 'cambiada\n')
  escribir(padre.dir, 'vacia/x.txt', 'x\n')
  return { ...padre, ...anidados }
}

/** Arma una respuesta del agente con sus bloques COMMIT. */
export function respuesta({ commits, excluidos = [], rama }) {
  const lineas = [`ALCANCE: todo (${commits.length} grupos)`, ...(rama ? [`RAMA: ${rama}`] : [])]
  commits.forEach(([archivos, resumen, vinetas = []], i) => {
    lineas.push(`COMMIT ${i + 1}`, 'ARCHIVOS:', ...archivos.map((a) => `- ${a}`), `RESUMEN: ${resumen}`, 'DESCRIPCIÓN:', ...(vinetas.length ? vinetas.map((v) => `- ${v}`) : ['ninguna']))
  })
  lineas.push('EXCLUIDOS:', ...(excluidos.length ? excluidos.map((e) => `- ${e}`) : ['ninguno']), 'NOTA: ninguna')
  return lineas.join('\n')
}
