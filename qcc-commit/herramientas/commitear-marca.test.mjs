// Tests de commitear.mjs: la marca de corrida en curso y el timeout que SKILL.md pide.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { REGISTROS, SCRIPT, correr, escribir, git, repo, respuesta } from './commitear.comun.mjs'

test('una marca con el pid de este test bloquea otra corrida sin tocar git', () => {
  const { dir } = repo()
  escribir(dir, 'a.txt', 'a\n')
  const marca = path.join(dir, '.git', 'qcc-commit.json')
  fs.writeFileSync(marca, JSON.stringify({ pid: process.pid }))
  const antes = git(dir, 'ls-files', '-s')
  const head = git(dir, 'rev-parse', 'HEAD')
  const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt'], 'Agrega a']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head)
  assert.equal(git(dir, 'ls-files', '-s'), antes)
  assert.ok(fs.existsSync(marca))
  assert.match(r.stdout, /otro \/commit está corriendo/)
})

test('una marca reciente con JSON ilegible bloquea otra corrida y se conserva', () => {
  const { dir } = repo()
  escribir(dir, 'a.txt', 'a\n')
  const marca = path.join(dir, '.git', 'qcc-commit.json')
  fs.writeFileSync(marca, '{')
  const head = git(dir, 'rev-parse', 'HEAD')
  const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt'], 'Agrega a']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stdout, /otro \/commit está corriendo/)
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head)
  assert.equal(fs.readFileSync(marca, 'utf8'), '{')
})

test('una marca viva con más de dos horas no bloquea', () => {
  const { dir } = repo()
  escribir(dir, 'a.txt', 'a\n')
  const marca = path.join(dir, '.git', 'qcc-commit.json')
  fs.writeFileSync(marca, JSON.stringify({ pid: process.pid }))
  const vieja = new Date(Date.now() - 2 * 60 * 60 * 1000)
  fs.utimesSync(marca, vieja, vieja)
  const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt'], 'Agrega a']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'log', '-1', '--format=%s'), 'Agrega a')
})

test('una marca con un pid muerto y sin stage commitea y desaparece', () => {
  const { dir } = repo()
  escribir(dir, 'a.txt', 'a\n')
  const muerto = spawnSync(process.execPath, ['-e', '']).pid
  const marca = path.join(dir, '.git', 'qcc-commit.json')
  fs.writeFileSync(marca, JSON.stringify({ pid: muerto }))
  const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt'], 'Agrega a']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'log', '-1', '--format=%s'), 'Agrega a')
  assert.ok(!fs.existsSync(marca))
})

test('un corte a mitad del commit deja la marca para recuperar el stage en la corrida siguiente', () => {
  const { dir } = repo()
  escribir(dir, '.env', 'CLAVE=ficticia\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'Env')
  git(dir, 'rm', '-q', '--cached', '--', '.env')
  escribir(dir, 'a.txt', 'a\n')
  const head = git(dir, 'rev-parse', 'HEAD')
  const node = process.execPath.replace(/\\/g, '/')
  escribir(dir, '.git/matar.cjs', [
    "const fs = require('node:fs')",
    "const { pid } = JSON.parse(fs.readFileSync('.git/qcc-commit.json', 'utf8'))",
    "process.kill(pid, 'SIGKILL')",
    'process.exit(1)',
    '',
  ].join('\n'))
  const hook = path.join(dir, '.git', 'hooks', 'pre-commit')
  escribir(dir, '.git/hooks/pre-commit', `#!/bin/sh\n"${node}" .git/matar.cjs\nexit 1\n`)
  fs.chmodSync(hook, 0o755)
  const pedido = respuesta({ commits: [[['.env', 'a.txt'], 'Saca env y agrega a']] })
  const r = correr(dir, 'solo', pedido)
  assert.notEqual(r.status, 0)
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head)
  const marca = path.join(dir, '.git', 'qcc-commit.json')
  assert.ok(fs.existsSync(marca))
  const guardada = JSON.parse(fs.readFileSync(marca, 'utf8'))
  assert.match(guardada.stage, /^[0-9a-f]{40,64}$/)
  fs.rmSync(hook)
  const r2 = correr(dir, 'solo', pedido)
  assert.equal(r2.status, 1, r2.stdout + r2.stderr)
  assert.ok(r2.stdout.includes(`git read-tree -m -i ${guardada.stage}`), r2.stdout)
  git(dir, 'read-tree', '-m', '-i', guardada.stage)
  assert.equal(git(dir, 'ls-files', '.env'), '')
  const r3 = correr(dir, 'solo', pedido)
  assert.equal(r3.status, 0, r3.stdout + r3.stderr)
  assert.equal(git(dir, 'rev-parse', 'HEAD~1'), head)
  assert.match(git(dir, 'show', '--name-only', '--format='), /a\.txt/)
})

test('con una marca muerta y un commit posterior, avisa de HEAD ya cambiado sin proponer read-tree', () => {
  const { dir } = repo()
  escribir(dir, 'a.txt', 'a\n')
  git(dir, 'add', 'a.txt')
  const stage = git(dir, 'write-tree')
  const head = git(dir, 'rev-parse', 'HEAD')
  git(dir, 'reset', '-q')
  escribir(dir, 'b.txt', 'b\n')
  git(dir, 'add', 'b.txt')
  git(dir, 'commit', '-q', '-m', 'b')
  const muerto = spawnSync(process.execPath, ['-e', '']).pid
  const marca = path.join(dir, '.git', 'qcc-commit.json')
  fs.writeFileSync(marca, JSON.stringify({ pid: muerto, stage, head }))
  escribir(dir, 'c.txt', 'c\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['c.txt'], 'Agrega c']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(r.stdout, /HEAD ya cambió/)
  assert.ok(r.stdout.includes(`git diff ${head} ${stage}`), r.stdout)
  assert.doesNotMatch(r.stdout, /read-tree/)
})

test('no queda marca tras una corrida buena ni tras una que falla por una ruta inexistente', () => {
  const { dir } = repo()
  const marca = path.join(dir, '.git', 'qcc-commit.json')
  escribir(dir, 'a.txt', 'a\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt'], 'Agrega a']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.ok(!fs.existsSync(marca))
  escribir(dir, 'b.txt', 'b\n')
  const r2 = correr(dir, 'solo', respuesta({ commits: [[['no-existe.txt'], 'Falla']] }))
  assert.equal(r2.status, 1, r2.stdout + r2.stderr)
  assert.ok(!fs.existsSync(marca))
})

test('SKILL.md pide timeout: 600000 en la llamada a commitear.mjs', () => {
  const texto = fs.readFileSync(new URL('../skills/commit/SKILL.md', import.meta.url), 'utf8')
  assert.ok(texto.includes('timeout: 600000'))
})

test('si write-tree falla con una marca muerta con stage, conserva la marca y da el error', () => {
  const { dir } = repo()
  escribir(dir, 'a.txt', 'a\n')
  git(dir, 'add', 'a.txt')
  const stage = git(dir, 'write-tree')
  const head = git(dir, 'rev-parse', 'HEAD')
  const muerto = spawnSync(process.execPath, ['-e', '']).pid
  const marca = path.join(dir, '.git', 'qcc-commit.json')
  const contenido = JSON.stringify({ pid: muerto, stage, head })
  fs.writeFileSync(marca, contenido)
  fs.writeFileSync(path.join(dir, '.git', 'index.lock'), '')
  const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt'], 'Agrega a']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.ok(r.stdout.includes('no pude comparar tu stage'), r.stdout)
  assert.equal(fs.readFileSync(marca, 'utf8'), contenido)
})

test('si la otra corrida borra su marca antes de statSync, crea la propia y sigue', () => {
  const { dir } = repo()
  escribir(dir, 'a.txt', 'a\n')
  const marca = path.join(dir, '.git', 'qcc-commit.json')
  fs.writeFileSync(marca, JSON.stringify({ pid: process.pid }))
  const preload = path.join(dir, '.git', 'borrar-marca.cjs')
  fs.writeFileSync(preload, [
    "const fs = require('node:fs')",
    'const original = fs.statSync',
    'fs.statSync = function (ruta, ...args) {',
    "  if (typeof ruta === 'string' && ruta.endsWith('qcc-commit.json')) fs.rmSync(ruta, { force: true })",
    '  return original.call(this, ruta, ...args)',
    '}',
    "require('node:module').syncBuiltinESMExports()",
    '',
  ].join('\n'))
  const r = spawnSync(process.execPath, [SCRIPT, '--modo', 'solo'], {
    cwd: dir,
    input: respuesta({ commits: [[['a.txt'], 'Agrega a']] }),
    encoding: 'utf8',
    env: { ...process.env, FLUJOS_REGISTROS: REGISTROS, NODE_OPTIONS: `--require "${preload.replace(/\\/g, '/')}"` },
  })
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.ok(!fs.existsSync(marca))
})

test('una marca muerta con stage y una operación a medias sale con 1 y deja la marca igual', () => {
  const { dir } = repo()
  escribir(dir, 'a.txt', 'a\n')
  git(dir, 'add', 'a.txt')
  const stage = git(dir, 'write-tree')
  const head = git(dir, 'rev-parse', 'HEAD')
  git(dir, 'reset', '-q')
  const muerto = spawnSync(process.execPath, ['-e', '']).pid
  const marca = path.join(dir, '.git', 'qcc-commit.json')
  const contenido = JSON.stringify({ pid: muerto, stage, head })
  fs.writeFileSync(marca, contenido)
  fs.writeFileSync(path.join(dir, '.git', 'MERGE_HEAD'), `${head}\n`)
  const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt'], 'Agrega a']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stdout, /^Falló: merge en curso: termínalo o cancélalo y corre \/commit de nuevo \(no toqué git\)$/m)
  assert.equal(fs.readFileSync(marca, 'utf8'), contenido)
})
