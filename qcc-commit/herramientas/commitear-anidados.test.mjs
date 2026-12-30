// Tests de commitear.mjs: los repos anidados (--anidados y --repo).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { SCRIPT, conAnidados, correr, escribir, git, raices, remotoTiene, repo, respuesta } from './commitear.comun.mjs'

test('--anidados lista solo los repos anidados ignorados con cambios; sin ninguno, «ninguno»', () => {
  const { dir } = conAnidados()
  const r = spawnSync(process.execPath, [SCRIPT, '--anidados'], { cwd: dir, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, 'anidado\n')
  assert.equal(spawnSync(process.execPath, [SCRIPT, '--anidados'], { cwd: repo().dir, encoding: 'utf8' }).stdout, 'ninguno\n')
})

test('--anidados lista un repo con solo archivos nuevos aunque status.showUntrackedFiles=no', () => {
  const { dir, quieto } = conAnidados()
  escribir(quieto.dir, 'nuevo.txt', 'n\n')
  git(quieto.dir, 'config', 'status.showUntrackedFiles', 'no')
  const r = spawnSync(process.execPath, [SCRIPT, '--anidados'], { cwd: dir, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, 'anidado\nquieto\n')
})

test('--anidados lista un repo con el índice dañado y «sin cambios» en él sale con 1', () => {
  const { dir, quieto } = conAnidados()
  fs.writeFileSync(path.join(quieto.dir, '.git', 'index'), 'basura')
  const lista = spawnSync(process.execPath, [SCRIPT, '--anidados'], { cwd: dir, encoding: 'utf8' })
  assert.equal(lista.status, 0, lista.stderr)
  assert.ok(lista.stdout.split('\n').includes('quieto'), lista.stdout)
  const r = correr(dir, 'solo', 'ALCANCE: sin cambios', ['--repo', 'quieto'])
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stdout, /^`git status` falló: /m)
  assert.match(r.stdout, /fatal:/)
})

test('sin cambios con solo un repo ajeno sin seguir en el padre sale con 0', () => {
  const { dir } = conAnidados()
  assert.equal(git(dir, 'status', '--short', '-uall', '--no-branch'), '?? suelto/')
  const r = correr(dir, 'solo', 'ALCANCE: sin cambios')
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.stdout.trim(), 'sin cambios')
})

test('--repo commitea y sube en el repo anidado, sin tocar el actual, y la fila de commit.jsonl lleva su raíz', () => {
  const { dir, anidado } = conAnidados()
  escribir(dir, 'padre.txt', 'p\n')
  const headPadre = git(dir, 'rev-parse', 'HEAD')
  const registros = fs.mkdtempSync(path.join(os.tmpdir(), 'qcc-commit-registros-'))
  raices.push(registros)
  const r = correr(dir, 'push', respuesta({ commits: [[['base.txt'], 'Cambia la base']] }), ['--repo', 'anidado'], registros)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(anidado.dir, 'log', '-1', '--format=%B'), 'Cambia la base')
  assert.equal(git(anidado.dir, 'status', '--short'), '')
  assert.equal(remotoTiene(anidado.remoto, 'main'), git(anidado.dir, 'rev-parse', 'HEAD'))
  assert.match(r.stdout, /^Rama: main · push: hecho$/m)
  assert.equal(git(dir, 'rev-parse', 'HEAD'), headPadre)
  assert.match(git(dir, 'status', '--short'), /^\?\? padre\.txt$/m)
  const fila = JSON.parse(fs.readFileSync(path.join(registros, 'commit.jsonl'), 'utf8').trim())
  assert.equal(fila.raiz, git(anidado.dir, 'rev-parse', '--show-toplevel'))
})

test('--repo a lo que no es un repo anidado sale con 2 sin tocar git', () => {
  const { dir, suelto } = conAnidados()
  const r0 = respuesta({ commits: [[['base.txt'], 'Cambia la base']] })
  for (const ruta of ['vacia', 'suelto', '..', 'no-existe', '']) {
    const r = correr(dir, 'push', r0, ['--repo', ruta])
    assert.equal(r.status, 2, ruta)
    assert.match(r.stderr, /no es un repo git anidado/, ruta)
  }
  const sinValor = correr(dir, 'push', r0, ['--repo'])
  assert.equal(sinValor.status, 2)
  assert.equal(git(suelto.dir, 'status', '--short'), 'M base.txt')
})

test('--modo solo --anidados cierra con la línea de anidados pendientes y la llamada para cada uno', () => {
  const { dir, anidado } = conAnidados()
  escribir(dir, 'padre.txt', 'p\n')
  const ruta = path.relative(dir, anidado.dir)
  const r = correr(dir, 'solo', respuesta({ commits: [[['padre.txt'], 'Agrega padre']] }), ['--anidados'])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.ok(r.stdout.endsWith(`\nAnidados pendientes: uno por línea, abajo. Sigue con cada uno: lee ese repo y llama commitear.mjs --modo solo --repo '<ruta>' con su respuesta. No cierres antes.\n- ${ruta}\n`), r.stdout)
  assert.equal(git(dir, 'log', '-1', '--format=%B'), 'Agrega padre')
})

test('--anidados y --repo alcanzan un repo dentro de una carpeta ignorada, con coma y espacio en la ruta', () => {
  const { dir } = conAnidados()
  const ruta = 'vacia/dentro, con coma'
  fs.renameSync(repo().dir, path.join(dir, ruta))
  escribir(path.join(dir, ruta), 'base.txt', 'cambiada\n')
  assert.equal(spawnSync(process.execPath, [SCRIPT, '--anidados'], { cwd: dir, encoding: 'utf8' }).stdout, `anidado\n${ruta}\n`)
  escribir(dir, 'padre.txt', 'p\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['padre.txt'], 'Agrega padre']] }), ['--anidados'])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.ok(r.stdout.endsWith(`No cierres antes.\n- anidado\n- ${ruta}\n`), r.stdout)
  const enRepo = correr(dir, 'solo', respuesta({ commits: [[['base.txt'], 'Cambia la base']] }), ['--repo', ruta])
  assert.equal(enRepo.status, 0, enRepo.stdout + enRepo.stderr)
  assert.equal(git(path.join(dir, ruta), 'log', '-1', '--format=%s'), 'Cambia la base')
  assert.equal(git(path.join(dir, ruta), 'status', '--short'), '')
})

test('por un junction (o symlink) a su carpeta, commitear.mjs corre igual', () => {
  const { dir } = conAnidados()
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'qcc-commitear-enlace-'))
  raices.push(raiz)
  const enlace = path.join(raiz, 'herramientas')
  fs.symlinkSync(path.dirname(SCRIPT), enlace, 'junction')
  const r = spawnSync(process.execPath, [path.join(enlace, 'commitear.mjs'), '--anidados'], { cwd: dir, encoding: 'utf8' })
  assert.equal(r.stdout, 'anidado\n', r.stderr)
})

test('sin --anidados, el cierre no nombra anidados pendientes', () => {
  const { dir } = conAnidados()
  escribir(dir, 'padre.txt', 'p\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['padre.txt'], 'Agrega padre']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.doesNotMatch(r.stdout, /Anidados pendientes/)
})

test('--modo solo --anidados sin anidados con cambios no agrega la línea', () => {
  const { dir, anidado } = conAnidados()
  git(anidado.dir, 'add', '-A')
  git(anidado.dir, 'commit', '-q', '-m', 'Limpia')
  escribir(dir, 'padre.txt', 'p\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['padre.txt'], 'Agrega padre']] }), ['--anidados'])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.doesNotMatch(r.stdout, /Anidados pendientes/)
})

test('--anidados junto a --repo sale con 2 sin commitear en ningún repo', () => {
  const { dir, anidado } = conAnidados()
  escribir(dir, 'padre.txt', 'p\n')
  const headPadre = git(dir, 'rev-parse', 'HEAD')
  const headAnidado = git(anidado.dir, 'rev-parse', 'HEAD')
  const r = correr(dir, 'solo', respuesta({ commits: [[['base.txt'], 'Cambia la base']] }), ['--anidados', '--repo', 'anidado'])
  assert.equal(r.status, 2)
  assert.match(r.stderr, /^--anidados y --repo no van juntos\nUso: /)
  assert.equal(git(dir, 'rev-parse', 'HEAD'), headPadre)
  assert.equal(git(anidado.dir, 'rev-parse', 'HEAD'), headAnidado)
  assert.match(git(dir, 'status', '--short'), /^\?\? padre\.txt$/m)
  assert.equal(git(anidado.dir, 'status', '--short'), 'M base.txt')
})
