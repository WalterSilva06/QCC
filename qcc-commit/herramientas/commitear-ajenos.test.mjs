// Tests de commitear.mjs: lo sacado del índice, orígenes de renombres recreados y renombres de mayúsculas.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { correr, escribir, git, repo, respuesta } from './commitear.comun.mjs'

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

