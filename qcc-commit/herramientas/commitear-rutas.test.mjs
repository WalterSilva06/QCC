// Tests de commitear.mjs: renombres, borrados, carpetas y rutas raras o en listas largas.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { correr, escribir, git, remotoTiene, repo, repoSinCommits, respuesta } from './commitear.comun.mjs'

test('cientos de rutas sueltas en ARCHIVOS no pasan del tope de línea de comandos', () => {
  const { dir } = repo()
  const rutas = Array.from({ length: 700 }, (_, i) => `nuevos/archivo-${String(i).padStart(4, '0')}-con-nombre-largo-para-pasar-los-32767-caracteres.txt`)
  for (const f of rutas) escribir(dir, f, `${f}\n`)
  const r = correr(dir, 'solo', respuesta({ commits: [[rutas, 'Agrega los nuevos']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-only', '--format=').split('\n').length, 700)
  assert.equal(git(dir, 'status', '--short'), '')
})

test('solo commit: un archivo versionado dentro de una carpeta ignorada entra sin error y no hay push', () => {
  const { dir, remoto } = repo()
  escribir(dir, 'scripts/x.mjs', 'uno\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'Scripts')
  escribir(dir, '.gitignore', 'scripts\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'Ignora scripts')
  escribir(dir, 'scripts/x.mjs', 'dos\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['scripts/x.mjs'], 'Cambia x']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-only', '--format=', 'HEAD'), 'scripts/x.mjs')
  assert.equal(git(dir, 'status', '--short'), '')
  assert.match(r.stdout, /^Rama: main · push: no$/m)
  assert.doesNotMatch(r.stdout, /los commits quedaron en local/)
  assert.equal(remotoTiene(remoto, 'main'), '')
})

test('lo sacado del índice con git rm --cached sale en su commit y queda en disco; un borrado común, también', () => {
  const { dir } = repo()
  for (const f of ['notas.md', 'otra.md', 'borrado.txt']) escribir(dir, f, `${f}\n`)
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'Notas')
  escribir(dir, '.gitignore', 'notas.md\n')
  git(dir, 'rm', '-q', '--cached', '--', 'notas.md', 'otra.md')
  git(dir, 'rm', '-q', '--', 'borrado.txt')
  const r = correr(dir, 'solo', respuesta({ commits: [[['.gitignore', 'notas.md', 'otra.md', 'borrado.txt'], 'Deja de versionar las notas']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--no-renames', '--name-status', '--format=', 'HEAD'), 'A\t.gitignore\nD\tborrado.txt\nD\tnotas.md\nD\totra.md')
  assert.equal(git(dir, 'ls-files'), '.gitignore\nbase.txt')
  assert.deepEqual(['notas.md', 'otra.md', 'borrado.txt'].map((f) => fs.existsSync(path.join(dir, f))), [true, true, false])
  assert.doesNotMatch(r.stdout, /Quedó sin commit/)
})

test('un renombre en stage («viejo -> nuevo», como en git status) entra entero en su commit', () => {
  const { dir } = repo()
  escribir(dir, 'viejo.txt', 'texto\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'Viejo')
  git(dir, 'mv', 'viejo.txt', 'nuevo.txt')
  const r = correr(dir, 'solo', respuesta({ commits: [[['viejo.txt -> nuevo.txt'], 'Renombra viejo']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '-M', '--name-status', '--format=', 'HEAD'), 'R100\tviejo.txt\tnuevo.txt')
  assert.equal(git(dir, 'status', '--short'), '')
})

test('mudanza de una carpeta con cientos de archivos: un commit, todos renombres, sin stage y con git mv', () => {
  const nombre = (i) => `archivo-${String(i).padStart(4, '0')}-con-nombre-largo-para-pasar-los-32767-caracteres.txt`
  for (const enStage of [false, true]) {
    const { dir } = repo()
    for (let i = 0; i < 600; i++) escribir(dir, `viejo/${nombre(i)}`, `contenido ${i}\n`)
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', 'Viejo')
    if (enStage) git(dir, 'mv', 'viejo', 'nuevo')
    else fs.renameSync(path.join(dir, 'viejo'), path.join(dir, 'nuevo'))
    const r = correr(dir, 'solo', respuesta({ commits: [[['viejo/', 'nuevo/'], 'Mueve viejo a nuevo']] }))
    assert.equal(r.status, 0, `${enStage ? 'git mv' : 'sin stage'}: ${r.stdout}${r.stderr}`)
    const cambio = git(dir, 'show', '-M', '--name-status', '--format=', 'HEAD').split('\n')
    assert.equal(cambio.length, 600)
    assert.ok(cambio.every((l) => l.startsWith('R100\tviejo/')), cambio.find((l) => !l.startsWith('R100\tviejo/')))
    assert.equal(git(dir, 'status', '--short'), '')
    assert.equal(git(dir, 'rev-list', '--count', 'HEAD'), '3')
  }
})

test('repo sin commits: el commit raíz incluye el archivo en stage y el nuevo, también con RAMA', () => {
  const { dir } = repoSinCommits()
  escribir(dir, 'a.txt', 'a\n')
  escribir(dir, 'b.txt', 'b\n')
  git(dir, 'add', '--', 'b.txt')
  const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt', 'b.txt'], 'Agrega a y b']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-status', '--format=', 'HEAD'), 'A\ta.txt\nA\tb.txt')
  assert.equal(git(dir, 'status', '--short'), '')
  const conRama = repoSinCommits()
  escribir(conRama.dir, 'a.txt', 'a\n')
  const r2 = correr(conRama.dir, 'rama', respuesta({ rama: 'raiz', commits: [[['a.txt'], 'Agrega a']] }))
  assert.equal(r2.status, 0, r2.stdout + r2.stderr)
  assert.equal(git(conRama.dir, 'branch', '--show-current'), 'raiz')
  assert.equal(git(conRama.dir, 'show', '--name-status', '--format=', 'HEAD'), 'A\ta.txt')
  assert.equal(remotoTiene(conRama.remoto, 'raiz'), git(conRama.dir, 'rev-parse', 'HEAD'))
  assert.equal(git(conRama.dir, 'status', '--short'), '')
})

test('un archivo con comillas en el nombre se commitea y no queda sin commit', { skip: process.platform === 'win32' }, () => {
  const { dir } = repo()
  escribir(dir, 'a"b.txt', 'a\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['a"b.txt'], 'Agrega a']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, '-c', 'core.quotePath=false', 'show', '--name-only', '--format=', 'HEAD'), 'a"b.txt')
  assert.equal(git(dir, 'status', '--short'), '')
  assert.doesNotMatch(r.stdout, /Quedó sin commit/)
})

test('un archivo cuyo nombre lleva « -> » se commitea entero y no se parte en dos rutas', { skip: process.platform === 'win32' }, () => {
  const { dir } = repo()
  escribir(dir, 'a -> b.txt', 'x\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['a -> b.txt'], 'Agrega a -> b']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, '-c', 'core.quotePath=false', 'show', '--name-only', '--format=', 'HEAD'), 'a -> b.txt')
  assert.equal(git(dir, 'status', '--short'), '')
})

test('una carpeta sin barra final en ARCHIVOS incluye sus archivos; una ruta inexistente aborta', () => {
  const { dir } = repo()
  escribir(dir, 'docs/x.md', 'x\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['docs'], 'Agrega docs']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-only', '--format=', 'HEAD'), 'docs/x.md')
  assert.equal(git(dir, 'status', '--short'), '')
  const fallo = correr(dir, 'solo', respuesta({ commits: [[['no-existe'], 'Agrega otro']] }))
  assert.equal(fallo.status, 1, fallo.stdout + fallo.stderr)
  assert.match(fallo.stdout, /^Falló: rutas que no están entre los cambios: no-existe$/m)
})

test('una ruta con $ en ARCHIVOS se commitea sin pasar por un shell', () => {
  const { dir } = repo()
  escribir(dir, 'sucursales/$id.tsx', 'export default 1\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['sucursales/$id.tsx'], 'Agrega la sucursal dinámica']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, '-c', 'core.quotePath=false', 'show', '--name-only', '--format=', 'HEAD'), 'sucursales/$id.tsx')
  assert.equal(git(dir, 'status', '--short'), '')
})

test('corta en el primer fallo: no sigue con los demás commits ni con el push y dice qué quedó en stage', () => {
  const { dir, remoto } = repo()
  escribir(dir, '.git/hooks/pre-commit', '#!/bin/sh\ngit diff --cached --name-only | grep -q b.txt && exit 1\nexit 0\n')
  fs.chmodSync(path.join(dir, '.git/hooks/pre-commit'), 0o755)
  escribir(dir, 'a.txt', 'a\n')
  escribir(dir, 'b.txt', 'b\n')
  escribir(dir, 'c.txt', 'c\n')
  const r = correr(dir, 'push', respuesta({ commits: [[['a.txt'], 'Agrega a'], [['b.txt'], 'Agrega b'], [['c.txt'], 'Agrega c']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.equal(git(dir, 'log', '-1', '--format=%s'), 'Agrega a')
  assert.match(r.stdout, /^Rama: main · push: no$/m)
  assert.match(r.stdout, /^Falló: git commit \(«Agrega b»\)/m)
  assert.match(r.stdout, /^Aviso: quedaron en stage: b\.txt$/m)
  assert.match(r.stdout, /^Quedó sin commit: /m)
  assert.equal(remotoTiene(remoto, 'main'), '')
})

test('una ruta que no está entre los cambios frena antes del primer commit', () => {
  const { dir } = repo()
  escribir(dir, 'a.txt', 'a\n')
  const r = correr(dir, 'push', respuesta({ commits: [[['a.txt'], 'Agrega a'], [['no-existe.txt'], 'Agrega otro']] }))
  assert.equal(r.status, 1)
  assert.equal(git(dir, 'log', '-1', '--format=%s'), 'Base')
  assert.match(r.stdout, /^sin commit$/m)
  assert.match(r.stdout, /^Falló: rutas que no están entre los cambios: no-existe\.txt$/m)
})

test('un renombre en stage con el destino borrado del disco commitea el borrado sin abortar', () => {
  const { dir } = repo()
  escribir(dir, 'viejo.txt', 'texto\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'Viejo')
  git(dir, 'mv', 'viejo.txt', 'nuevo.txt')
  fs.rmSync(path.join(dir, 'nuevo.txt'))
  const r = correr(dir, 'solo', respuesta({ commits: [[['viejo.txt -> nuevo.txt'], 'Renombra viejo']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-status', '--format=', 'HEAD'), 'D\tviejo.txt')
})
