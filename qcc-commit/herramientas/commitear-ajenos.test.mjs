// Tests de commitear.mjs: lo sacado del índice, orígenes de renombres recreados, repos ajenos, submódulos y listas de más de 1 MiB.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { conAnidados, correr, escribir, git, raices, repo, respuesta } from './commitear.comun.mjs'

for (const [caso, cwd, commits] of [
  ['en un grupo', '.', [[['a.js -> web/b.js', 'a.js'], 'Mueve a']]],
  ['en dos grupos', '.', [[['a.js -> web/b.js'], 'Mueve a'], [['a.js'], 'Reescribe a']]],
  ['desde web/', 'web', [[['../a.js -> b.js', '../a.js'], 'Mueve a']]],
]) {
  test(`el origen de un renombre en stage que se volvió a crear entra con su contenido nuevo, ${caso}`, () => {
    const { dir } = repo()
    escribir(dir, 'a.js', 'uno\ndos\ntres\n')
    escribir(dir, 'web/app.txt', 'app\n')
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', 'A')
    git(dir, 'mv', 'a.js', 'web/b.js')
    escribir(dir, 'a.js', 'nuevo\n')
    const r = correr(path.join(dir, cwd), 'solo', respuesta({ commits }))
    assert.equal(r.status, 0, r.stdout + r.stderr)
    assert.equal(git(dir, 'show', 'HEAD:a.js'), 'nuevo')
    assert.equal(git(dir, 'show', 'HEAD:web/b.js'), 'uno\ndos\ntres')
    assert.equal(git(dir, 'status', '--short'), '')
    const avisos = r.stdout.split(/\r?\n/).filter((l) => l.includes('origen de un renombre'))
    assert.equal(avisos.length, 1, r.stdout)
    assert.ok(avisos[0].startsWith('Aviso: ') && avisos[0].includes(`: ${cwd === 'web' ? '../a.js' : 'a.js'}. `), avisos[0])
    assert.match(avisos[0], /a propósito, agrégalo a \.gitignore/)
  })
}

for (const [caso, cwd, enStage] of [
  ['con .gitignore en stage', '.', true],
  ['con .gitignore sin versionar', '.', false],
  ['desde web/', 'web', true],
]) {
  test(`un archivo ignorado, sacado del índice y modificado junto a una copia en stage se deja de versionar, ${caso}`, () => {
    const { dir } = repo()
    escribir(dir, 'config.json', '{\n  "url": "local",\n  "clave": ""\n}\n')
    escribir(dir, 'web/app.txt', 'app\n')
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', 'Config')
    git(dir, 'rm', '-q', '--cached', '--', 'config.json')
    fs.copyFileSync(path.join(dir, 'config.json'), path.join(dir, 'config.example.json'))
    escribir(dir, '.gitignore', 'config.json\n')
    git(dir, 'add', '--', 'config.example.json', ...(enStage ? ['.gitignore'] : []))
    escribir(dir, 'config.json', '{\n  "url": "local",\n  "clave": "FICTICIA"\n}\n')
    const p = cwd === 'web' ? '../' : ''
    const r = correr(path.join(dir, cwd), 'solo', respuesta({ commits: [[[`${p}config.json -> ${p}config.example.json`, `${p}.gitignore`], 'Saca la config local']] }))
    assert.equal(r.status, 0, r.stdout + r.stderr)
    assert.equal(git(dir, 'ls-files'), '.gitignore\nbase.txt\nconfig.example.json\nweb/app.txt')
    assert.match(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'), /FICTICIA/)
    assert.doesNotMatch(r.stdout, /origen de un renombre/)
  })
}

test('un archivo sacado del índice y modificado, sin renombre, no da el aviso del origen de un renombre', () => {
  const { dir } = repo()
  escribir(dir, 'base.txt', 'cambiada\n')
  git(dir, 'rm', '-q', '-f', '--cached', '--', 'base.txt')
  const r = correr(dir, 'solo', respuesta({ commits: [[['base.txt'], 'Deja de versionar la base']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'ls-files'), '')
  assert.doesNotMatch(r.stdout, /origen de un renombre/)
})

for (const [caso, ruta, enDisco] of [
  ['un secreto modificado', '.env', 'CLAVE=ficticia\nOTRA=dos\nMAS=tres\n'],
  ['un archivo igual a HEAD', 'notas.md', 'CLAVE=ficticia\nOTRA=dos\n'],
]) {
  test(`${caso} sacado del índice junto a una copia en stage se deja de versionar`, () => {
    const { dir } = repo()
    escribir(dir, ruta, 'CLAVE=ficticia\nOTRA=dos\n')
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', 'Original')
    git(dir, 'rm', '-q', '--cached', '--', ruta)
    escribir(dir, ruta, enDisco)
    escribir(dir, 'copia.txt', 'CLAVE=ficticia\nOTRA=dos\n')
    git(dir, 'add', '--', 'copia.txt')
    const r = correr(dir, 'solo', respuesta({ commits: [[[`${ruta} -> copia.txt`], 'Deja de versionar el original']] }))
    assert.equal(r.status, 0, r.stdout + r.stderr)
    assert.equal(git(dir, 'ls-files'), 'base.txt\ncopia.txt')
    assert.equal(fs.readFileSync(path.join(dir, ruta), 'utf8'), enDisco)
  })
}

test('una ruta inexistente que nunca estuvo en stage sigue abortando', () => {
  const { dir } = repo()
  const r = correr(dir, 'solo', respuesta({ commits: [[['fantasma.txt'], 'Agrega fantasma']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stdout, /^Falló: rutas que no están entre los cambios: fantasma\.txt$/m)
})

test('un renombre que solo cambia mayúsculas no borra el archivo sin reemplazo', { skip: process.platform !== 'win32' }, () => {
  const { dir } = repo()
  escribir(dir, 'src/Foo.txt', 'foo\n')
  escribir(dir, 'src/otro.txt', 'uno\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'Src')
  git(dir, 'mv', 'src/Foo.txt', 'src/foo.txt')
  escribir(dir, 'src/otro.txt', 'dos\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['src/'], 'Renombra Foo']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  const cambios = git(dir, 'show', '--name-only', '--format=', 'HEAD').split('\n')
  assert.ok(cambios.includes('src/otro.txt'), cambios.join(', '))
  const listados = git(dir, 'ls-files', 'src').split('\n')
  assert.ok(listados.some((f) => f.toLowerCase() === 'src/foo.txt'), listados.join(', '))
})

test('un grupo con suelto/ y un archivo normal commitea el archivo, avisa del repo y no crea un gitlink', () => {
  const { dir } = conAnidados()
  escribir(dir, 'nuevo.txt', 'n\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['suelto/', 'nuevo.txt'], 'Agrega nuevo']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-only', '--format=', 'HEAD'), 'nuevo.txt')
  assert.equal(git(dir, 'ls-tree', '-r', 'HEAD').split('\n').filter((l) => l.startsWith('160000')).length, 0)
  assert.match(r.stdout, /^Aviso: suelto\/ es otro repo git sin ignorar: no lo agregué \(súmalo a \.gitignore para usar --anidados, o como submódulo\)$/m)
  assert.doesNotMatch(r.stdout, /no debía/)
})

test('un grupo solo con suelto/ se salta con aviso, sin commit y sin fallar', () => {
  const { dir } = conAnidados()
  const head = git(dir, 'rev-parse', 'HEAD')
  const r = correr(dir, 'solo', respuesta({ commits: [[['suelto/'], 'Agrega suelto']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head)
  assert.match(r.stdout, /^Aviso: «Agrega suelto» no tenía nada que commitear: lo salté$/m)
  assert.match(r.stdout, /^Aviso: suelto\/ es otro repo git sin ignorar:/m)
})

test('una carpeta con git init y sin commits junto a un archivo normal no corta la corrida', () => {
  const { dir } = repo()
  git(dir, 'init', '-q', 'sincommits')
  escribir(dir, 'a.txt', 'a\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['sincommits/', 'a.txt'], 'Agrega a']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-only', '--format=', 'HEAD'), 'a.txt')
  assert.equal(git(dir, 'ls-tree', '-r', 'HEAD').split('\n').filter((l) => l.startsWith('160000')).length, 0)
  assert.match(r.stdout, /^Aviso: sincommits\/ es otro repo git sin ignorar:/m)
})

test('una carpeta nueva paquetes/ con un archivo y un repo ajeno commitea solo el archivo', () => {
  const { dir } = repo()
  escribir(dir, 'paquetes/archivo.txt', 'x\n')
  const ajeno = repo()
  fs.renameSync(ajeno.dir, path.join(dir, 'paquetes', 'ajeno'))
  const r = correr(dir, 'solo', respuesta({ commits: [[['paquetes/'], 'Agrega paquetes']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-only', '--format=', 'HEAD'), 'paquetes/archivo.txt')
  assert.equal(git(dir, 'ls-tree', '-r', 'HEAD').split('\n').filter((l) => l.startsWith('160000')).length, 0)
  assert.match(r.stdout, /^Aviso: paquetes\/ajeno\/ es otro repo git sin ignorar:/m)
})

test('un repo declarado en .gitmodules sí entra como gitlink 160000 junto a .gitmodules', () => {
  const { dir } = repo()
  const hijo = repo()
  fs.renameSync(hijo.dir, path.join(dir, 'sub'))
  escribir(dir, '.gitmodules', '[submodule "sub"]\n\tpath = sub\n\turl = ./sub\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['.gitmodules', 'sub/'], 'Agrega submódulo']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  const arbol = git(dir, 'ls-tree', '-r', 'HEAD')
  assert.match(arbol, /^160000 commit [0-9a-f]+[\t ]sub$/m)
  assert.match(arbol, /\.gitmodules$/m)
  assert.doesNotMatch(r.stdout, /otro repo git sin ignorar/)
})

test('por un junction, un submódulo declarado en .gitmodules se reconoce y entra como 160000', () => {
  const g = repo()
  const hijo = repo()
  fs.renameSync(hijo.dir, path.join(g.dir, 'sub'))
  escribir(g.dir, '.gitmodules', '[submodule "sub"]\n\tpath = sub\n\turl = ./sub\n')
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'qcc-commitear-junc-'))
  raices.push(raiz)
  const junc = path.join(raiz, 'enlace')
  fs.symlinkSync(g.dir, junc, 'junction')
  const r = correr(junc, 'solo', respuesta({ commits: [[['.gitmodules', 'sub/'], 'Agrega submódulo']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(git(g.dir, 'ls-tree', '-r', 'HEAD'), /^160000 commit [0-9a-f]+[\t ]sub$/m)
  assert.doesNotMatch(r.stdout, /es otro repo git sin ignorar/)
})

test('una lista de rutas de más de 1 MiB se commitea entera', () => {
  const { dir } = repo()
  fs.mkdirSync(path.join(dir, 'nueva'))
  const rutas = []
  for (let i = 0; i < 6500; i++) {
    const nombre = `${'x'.repeat(160)}${String(i).padStart(5, '0')}`
    rutas.push(`nueva/${nombre}`)
    fs.writeFileSync(path.join(dir, 'nueva', nombre), '')
  }
  assert.ok(rutas.reduce((suma, ruta) => suma + ruta.length, 0) > 1024 * 1024)
  const r = correr(dir, 'solo', respuesta({ commits: [[['nueva/'], 'Agrega nueva']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'rev-list', '--count', 'HEAD'), '2')
  assert.equal(git(dir, 'status', '--short'), '')
  assert.doesNotMatch(r.stdout, /Falló|Quedó sin commit/)
})

test('un hook pre-commit que imprime más de 1 MiB no mata el commit', () => {
  const { dir } = repo()
  const hook = path.join(dir, '.git/hooks/pre-commit')
  fs.writeFileSync(hook, '#!/bin/sh\nhead -c 1500000 /dev/zero | tr \'\\0\' x\nexit 0\n')
  fs.chmodSync(hook, 0o755)
  escribir(dir, 'a.txt', 'a\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt'], 'Agrega a']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'log', '-1', '--format=%s'), 'Agrega a')
})
