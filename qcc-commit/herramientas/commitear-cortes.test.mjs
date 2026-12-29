// Tests de commitear.mjs: hooks de git, la marca de corrida en curso y lo que SKILL.md le pide.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { REGISTROS, SCRIPT, conAnidados, correr, escribir, git, remotoTiene, repo, repoSinCommits, respuesta } from './commitear.comun.mjs'

test('un post-commit que agrega .env al stage corta antes del segundo commit y no hace push', () => {
  const { dir, remoto } = repo()
  const hook = path.join(dir, '.git/hooks/post-commit')
  fs.writeFileSync(hook, '#!/bin/sh\ngit add .env\n')
  fs.chmodSync(hook, 0o755)
  escribir(dir, 'a.txt', 'a\n')
  escribir(dir, 'b.txt', 'b\n')
  escribir(dir, '.env', 'CLAVE=ficticia\n')
  const r = correr(dir, 'push', respuesta({ commits: [[['a.txt'], 'Agrega a'], [['b.txt'], 'Agrega b']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stdout, /archivos ajenos en stage/)
  assert.match(r.stdout, /\.env/)
  assert.equal(git(dir, 'rev-list', '--count', 'HEAD'), '2')
  assert.doesNotMatch(git(dir, 'ls-tree', '-r', '--name-only', 'HEAD'), /^\.env$/m)
  assert.equal(remotoTiene(remoto, 'main'), '')
})

test('un pre-commit que agrega generado.txt al stage lo deja en el primer commit sin frenar', () => {
  const { dir } = repo()
  const hook = path.join(dir, '.git/hooks/pre-commit')
  fs.writeFileSync(hook, '#!/bin/sh\ngit add generado.txt\n')
  fs.chmodSync(hook, 0o755)
  escribir(dir, 'a.txt', 'a\n')
  escribir(dir, 'b.txt', 'b\n')
  escribir(dir, 'generado.txt', 'g\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt'], 'Agrega a'], [['b.txt'], 'Agrega b']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(git(dir, 'show', '--name-only', '--format=', 'HEAD~1'), /^generado\.txt$/m)
})

test('si un post-commit daña el índice, el commit queda, el cierre avisa que no se pudo revisar lo que quedó y sale con 1', () => {
  const { dir } = repo()
  const hook = path.join(dir, '.git/hooks/post-commit')
  fs.writeFileSync(hook, '#!/bin/sh\necho basura > .git/index\n')
  fs.chmodSync(hook, 0o755)
  escribir(dir, 'a.txt', 'a\n')
  const registros = path.join(REGISTROS, 'post-commit-index')
  const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt'], 'Agrega a']] }), [], registros)
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stdout, /Agrega a/)
  assert.match(r.stdout, /Falló: git status al revisar lo que quedó/)
  assert.equal(git(dir, 'log', '-1', '--format=%s'), 'Agrega a')
  const fila = JSON.parse(fs.readFileSync(path.join(registros, 'commit.jsonl'), 'utf8').trim().split('\n').at(-1))
  assert.deepEqual({ codigo: fila.codigo, commits: fila.commits, push: fila.push }, { codigo: 1, commits: 1, push: 'no' })
  assert.match(fila.error, /^git status al revisar lo que quedó:/)
})

test('si un post-commit daña el índice con algo sacado del índice, avisa que no se pudo comprobar y no imprime traza', () => {
  const { dir } = repo()
  escribir(dir, '.env', 'CLAVE=ficticia\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'Env')
  git(dir, 'rm', '-q', '--cached', '--', '.env')
  const hook = path.join(dir, '.git/hooks/post-commit')
  fs.writeFileSync(hook, '#!/bin/sh\necho basura > .git/index\n')
  fs.chmodSync(hook, 0o755)
  escribir(dir, 'a.txt', 'a\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt', '.env'], 'Agrega a']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stdout, /Agrega a/)
  assert.match(r.stdout, /Falló: git status al revisar lo que quedó/)
  assert.match(r.stdout, /no se pudo comprobar si siguen versionados/)
  assert.doesNotMatch(r.stderr, /at .*commitear\.mjs/)
})

test('si un post-commit daña el índice con un agregado forzado, avisa que no se pudo comprobar y no imprime traza', () => {
  const { dir } = repo()
  escribir(dir, '.gitignore', 'dist/\n')
  git(dir, 'add', '.gitignore')
  git(dir, 'commit', '-q', '-m', 'Ignora dist')
  escribir(dir, 'dist/x.js', 'x\n')
  git(dir, 'add', '-f', '--', 'dist/x.js')
  const hook = path.join(dir, '.git/hooks/post-commit')
  fs.writeFileSync(hook, '#!/bin/sh\necho basura > .git/index\n')
  fs.chmodSync(hook, 0o755)
  const r = correr(dir, 'solo', respuesta({ commits: [[['dist/'], 'Agrega dist']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stdout, /Agrega dist/)
  assert.match(r.stdout, /Aviso: no se pudo comprobar si quedaron sin versionar los agregados con git add -f: dist\/x\.js/)
  assert.doesNotMatch(r.stderr, /at .*commitear\.mjs/)
})

test('un pre-commit que agrega .env al commit corta sin push y dice cómo deshacerlo', () => {
  const { dir, remoto } = repo()
  const hook = path.join(dir, '.git/hooks/pre-commit')
  fs.writeFileSync(hook, '#!/bin/sh\ngit add -f .env\n')
  fs.chmodSync(hook, 0o755)
  escribir(dir, 'a.txt', 'a\n')
  escribir(dir, '.env', 'CLAVE=ficticia\n')
  const r = correr(dir, 'push', respuesta({ commits: [[['a.txt'], 'Agrega a']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stdout, /\.env/)
  assert.match(r.stdout, /un hook/)
  assert.match(r.stdout, /git reset --soft HEAD~1/)
  assert.match(r.stdout, /git restore --staged -- '\.env'/)
  assert.doesNotMatch(r.stdout, /citados para bash/)
  assert.match(r.stdout, /no corras \/commit ni git push antes de deshacerlo: lo subirían/)
  assert.match(r.stdout, /push: no/)
  assert.equal(remotoTiene(remoto, 'main'), '')
})

test('un pre-commit que agrega un excluido al commit desde una subcarpeta corta sin push', () => {
  const { dir, remoto } = repo()
  const hook = path.join(dir, '.git/hooks/pre-commit')
  fs.writeFileSync(hook, '#!/bin/sh\ngit add -f privado.txt\n')
  fs.chmodSync(hook, 0o755)
  escribir(dir, 'privado.txt', 'p\n')
  escribir(dir, 'web/a.txt', 'a\n')
  const r = correr(path.join(dir, 'web'), 'push', respuesta({ commits: [[['a.txt'], 'Agrega a']], excluidos: ['../privado.txt'] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stdout, /\.\.\/privado\.txt/)
  assert.match(r.stdout, /push: no/)
  assert.equal(remotoTiene(remoto, 'main'), '')
})

test('un pre-commit que agrega .env al commit raíz corta sin push y da los comandos para un commit raíz', () => {
  const { dir, remoto } = repoSinCommits()
  const hook = path.join(dir, '.git/hooks/pre-commit')
  fs.writeFileSync(hook, '#!/bin/sh\ngit add -f .env\n')
  fs.chmodSync(hook, 0o755)
  escribir(dir, 'a.txt', 'a\n')
  escribir(dir, '.env', 'CLAVE=ficticia\n')
  const r = correr(dir, 'push', respuesta({ commits: [[['a.txt'], 'Agrega a']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stdout, /git update-ref -d HEAD/)
  assert.match(r.stdout, /git rm --cached -- '\.env'/)
  assert.match(r.stdout, /push: no/)
  assert.equal(remotoTiene(remoto, 'main'), '')
})

test('un pre-commit que agrega .env al primer commit corta antes del segundo', () => {
  const { dir } = repo()
  const hook = path.join(dir, '.git/hooks/pre-commit')
  fs.writeFileSync(hook, '#!/bin/sh\ngit add -f .env\n')
  fs.chmodSync(hook, 0o755)
  escribir(dir, 'a.txt', 'a\n')
  escribir(dir, 'b.txt', 'b\n')
  escribir(dir, '.env', 'CLAVE=ficticia\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt'], 'Agrega a'], [['b.txt'], 'Agrega b']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.equal(git(dir, 'rev-list', '--count', 'HEAD'), '2')
  assert.equal(git(dir, 'log', '-1', '--format=%s'), 'Agrega a')
})

test('un pre-commit que agrega un secreto con comilla simple al commit lo cita para bash y lo avisa', () => {
  const { dir } = repo()
  const hook = path.join(dir, '.git/hooks/pre-commit')
  fs.writeFileSync(hook, '#!/bin/sh\ngit add -f "o\'brien.pem"\n')
  fs.chmodSync(hook, 0o755)
  escribir(dir, 'a.txt', 'a\n')
  escribir(dir, "o'brien.pem", 'clave\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt'], 'Agrega a']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.ok(r.stdout.includes("git restore --staged -- 'o'\\''brien.pem'"), r.stdout)
  assert.match(r.stdout, /citados para bash/)
})

for (const c of ['\u2018', '\u2019', '\u201A', '\u201B']) {
  test(`un pre-commit que agrega un secreto con comilla tipográfica ${c} al commit lo avisa`, () => {
    const { dir } = repo()
    const hook = path.join(dir, '.git/hooks/pre-commit')
    fs.writeFileSync(hook, `#!/bin/sh\ngit add -f "a${c}b.pem"\n`)
    fs.chmodSync(hook, 0o755)
    escribir(dir, 'a.txt', 'a\n')
    escribir(dir, `a${c}b.pem`, 'clave\n')
    const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt'], 'Agrega a']] }))
    assert.equal(r.status, 1, r.stdout + r.stderr)
    assert.match(r.stdout, /citados para bash/)
  })
}

test('el comando para deshacer cita literal una ruta con comilla simple y $(…): correrlo la saca del stage sin ejecutar nada', () => {
  const { dir } = repo()
  const hook = path.join(dir, '.git/hooks/pre-commit')
  fs.writeFileSync(hook, '#!/bin/sh\ngit add -A -f\n')
  fs.chmodSync(hook, 0o755)
  const secreto = "o'b$(touch EJECUTADO).pem"
  escribir(dir, 'a.txt', 'a\n')
  escribir(dir, secreto, 'clave\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt'], 'Agrega a']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  const sacar = "git restore --staged -- 'o'\\''b$(touch EJECUTADO).pem'"
  assert.ok(r.stdout.includes(sacar), r.stdout)
  const sh = spawnSync('sh', { cwd: dir, encoding: 'utf8', input: `git reset --soft HEAD~1\n${sacar}\n` })
  if (sh.error?.code === 'ENOENT') return
  assert.equal(sh.status, 0, sh.stderr)
  assert.equal(fs.existsSync(path.join(dir, 'EJECUTADO')), false)
  assert.equal(git(dir, 'diff', '--cached', '--name-only'), 'a.txt')
})

test('sin hook, una carpeta con nombre de secreto pedida en ARCHIVOS no se toma como excluida', () => {
  const { dir } = repo()
  escribir(dir, 'a.txt', 'a\n')
  escribir(dir, 'prod.env/x.js', 'x\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt', 'prod.env/', 'prod.env/x.js'], 'Agrega a']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
})

test('con --repo, el corte por un secreto dice en qué repo correr los comandos para deshacerlo', () => {
  const { dir, anidado } = conAnidados()
  escribir(anidado.dir, '.env', 'CLAVE=ficticia\n')
  escribir(anidado.dir, 'a.txt', 'a\n')
  const hook = path.join(anidado.dir, '.git/hooks/pre-commit')
  fs.writeFileSync(hook, '#!/bin/sh\ngit add -f .env\n')
  fs.chmodSync(hook, 0o755)
  const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt'], 'Agrega a']] }), ['--repo', 'anidado'])
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.ok(r.stdout.includes(`Deshazlo en ${anidado.dir} con `), r.stdout)
})

test('Cambios de SKILL.md figura igual en allowed-tools y lleva -unormal', () => {
  const texto = fs.readFileSync(new URL('../skills/commit/SKILL.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  const match = texto.match(/^- Cambios: !`([^`]+)`$/m)
  assert.ok(match, 'no encontré la línea «Cambios» en SKILL.md')
  const comando = match[1]
  assert.ok(comando.includes('-unormal'), comando)
  const frontmatter = texto.split('---')[1]
  const allowed = frontmatter.slice(frontmatter.indexOf('allowed-tools:'))
  assert.ok(allowed.split('\n').some((l) => l.trim() === `- Bash(${comando})`), allowed)
})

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
