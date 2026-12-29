// Tests de commitear.mjs: renombres, borrados, carpetas, submódulos y rutas raras o en listas largas.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { conAnidados, correr, escribir, git, raices, remotoTiene, repo, repoSinCommits, respuesta } from './commitear.comun.mjs'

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
