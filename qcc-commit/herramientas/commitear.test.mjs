// Tests de commitear.mjs: lectura de la respuesta del agente y corridas reales en un repo temporal con remoto bare.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { leerRespuesta, mensajeDe } from './commitear.mjs'

const SCRIPT = fileURLToPath(new URL('./commitear.mjs', import.meta.url))
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const remotoTiene = (remoto, rama) => spawnSync('git', ['--git-dir', remoto, 'rev-parse', '--verify', '-q', rama], { encoding: 'utf8' }).stdout.trim()
const raices = []
test.after(() => {
  for (const raiz of raices) fs.rmSync(raiz, { recursive: true, force: true })
})
// Los registros van a un temporal: los tests no escriben en ~/.claude/flujos/registros. Todo proceso hijo hereda
// FLUJOS_REGISTROS, también los que no pasan por correr().
const REGISTROS = fs.mkdtempSync(path.join(os.tmpdir(), 'qcc-commit-registros-'))
raices.push(REGISTROS)
process.env.FLUJOS_REGISTROS = REGISTROS
const correr = (dir, modo, respuesta, extra = [], registros = REGISTROS) =>
  spawnSync(process.execPath, [SCRIPT, '--modo', modo, ...extra], { cwd: dir, input: respuesta, encoding: 'utf8', env: { ...process.env, FLUJOS_REGISTROS: registros } })

/** Escribe un archivo del repo, con sus carpetas. */
function escribir(dir, ruta, texto) {
  fs.mkdirSync(path.dirname(path.join(dir, ruta)), { recursive: true })
  fs.writeFileSync(path.join(dir, ruta), texto)
}

/** Repo temporal en `main` con un remoto bare como origin y ningún commit. */
function repoSinCommits() {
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
function repo() {
  const r = repoSinCommits()
  escribir(r.dir, 'base.txt', 'base\n')
  git(r.dir, 'add', '-A')
  git(r.dir, 'commit', '-q', '-m', 'Base')
  return r
}

/** Arma una respuesta del agente con sus bloques COMMIT. */
function respuesta({ commits, excluidos = [], rama }) {
  const lineas = [`ALCANCE: todo (${commits.length} grupos)`, ...(rama ? [`RAMA: ${rama}`] : [])]
  commits.forEach(([archivos, resumen, vinetas = []], i) => {
    lineas.push(`COMMIT ${i + 1}`, 'ARCHIVOS:', ...archivos.map((a) => `- ${a}`), `RESUMEN: ${resumen}`, 'DESCRIPCIÓN:', ...(vinetas.length ? vinetas.map((v) => `- ${v}`) : ['ninguna']))
  })
  lineas.push('EXCLUIDOS:', ...(excluidos.length ? excluidos.map((e) => `- ${e}`) : ['ninguno']), 'NOTA: ninguna')
  return lineas.join('\n')
}

test('leerRespuesta lee commits, rama, excluidos y nota, con cercos, CRLF y «ninguna»', () => {
  const texto = ['```', 'ALCANCE: todo (4 archivos)', 'RAMA: feat/x', 'COMMIT 1', 'ARCHIVOS:', '- src/a.js', '- src/a.test.js', 'RESUMEN: Agrega a', 'DESCRIPCIÓN:', '- Primera', '- Segunda', 'COMMIT 2', 'ARCHIVOS:', '- docs/', 'RESUMEN: Documenta a', 'DESCRIPCIÓN: ninguna', 'EXCLUIDOS:', '- .env', 'NOTA: lockfile', 'sin leer', '```'].join('\r\n')
  assert.deepEqual(leerRespuesta(texto), {
    sinCambios: false,
    rama: 'feat/x',
    commits: [{ archivos: ['src/a.js', 'src/a.test.js'], resumen: 'Agrega a', vinetas: ['Primera', 'Segunda'] }, { archivos: ['docs/'], resumen: 'Documenta a', vinetas: [] }],
    excluidos: ['.env'],
    nota: 'lockfile sin leer',
  })
  assert.equal(leerRespuesta('ALCANCE: sin cambios').sinCambios, true)
  assert.deepEqual(leerRespuesta('COMMIT 1\nARCHIVOS:\n- a\nRESUMEN: X\nDESCRIPCIÓN:\nninguna\nEXCLUIDOS:\nninguno\nNOTA: ninguna').commits[0].vinetas, [])
  assert.equal(leerRespuesta('NOTA:\nninguna').nota, 'ninguna')
  assert.equal(leerRespuesta('NOTA:\nninguna').nota, leerRespuesta('NOTA: ninguna').nota)
  assert.deepEqual(leerRespuesta('COMMIT 1\nARCHIVOS:\n- a\nRESUMEN: X\nDESCRIPCIÓN:\n- Una viñeta que\n  sigue en otra línea\n- Otra').commits[0].vinetas, ['Una viñeta que sigue en otra línea', 'Otra'])
})

test('leerRespuesta: valores en la misma línea que su clave y líneas de DESCRIPCIÓN sin «- »', () => {
  const vinetas = (desc) => leerRespuesta(`COMMIT 1\nARCHIVOS:\n- a\nRESUMEN: X\n${desc}`).commits[0].vinetas
  assert.deepEqual(vinetas('DESCRIPCIÓN: - Primera\n- Segunda'), ['Primera', 'Segunda'])
  assert.deepEqual(vinetas('DESCRIPCIÓN: un párrafo\nque sigue'), ['un párrafo que sigue'])
  assert.deepEqual(vinetas('DESCRIPCIÓN:\nUn párrafo sin guion\n- Otra'), ['Un párrafo sin guion', 'Otra'])
  assert.deepEqual(vinetas('DESCRIPCIÓN: ninguna'), [])
  const r = leerRespuesta('COMMIT 1\nARCHIVOS: - a.js\n- b.js\nRESUMEN: X\nCOMMIT 2\nARCHIVOS: c.js\nRESUMEN: Y\nEXCLUIDOS: - .env\n- secretos/')
  assert.deepEqual(r.commits.map((c) => c.archivos), [['a.js', 'b.js'], ['c.js']])
  assert.deepEqual(r.excluidos, ['.env', 'secretos/'])
  assert.deepEqual(leerRespuesta('COMMIT 1\nARCHIVOS: ninguno\nEXCLUIDOS: ninguno').excluidos, [])
})

test('leerRespuesta: líneas de EXCLUIDOS sin «- », mezcladas, «ninguno» y NOTA posterior', () => {
  assert.deepEqual(leerRespuesta('ALCANCE: todo\nCOMMIT 1\nARCHIVOS:\n- a\nRESUMEN: X\nEXCLUIDOS:\nconfig/ajustes.json\nNOTA: ninguna').excluidos, ['config/ajustes.json'])
  assert.deepEqual(leerRespuesta('ALCANCE: todo\nCOMMIT 1\nARCHIVOS:\n- a\nRESUMEN: X\nEXCLUIDOS:\n- .env\nconfig/ajustes.json\nNOTA: ninguna').excluidos, ['.env', 'config/ajustes.json'])
  assert.deepEqual(leerRespuesta('ALCANCE: todo\nCOMMIT 1\nARCHIVOS:\n- a\nRESUMEN: X\nEXCLUIDOS:\nninguno\nNOTA: ninguna').excluidos, [])
  const r = leerRespuesta('ALCANCE: todo\nCOMMIT 1\nARCHIVOS:\n- a\nRESUMEN: X\nEXCLUIDOS:\nconfig/ajustes.json\nNOTA: lockfile')
  assert.deepEqual(r.excluidos, ['config/ajustes.json'])
  assert.equal(r.nota, 'lockfile')
  const parecidas = leerRespuesta('ALCANCE: todo\nCOMMIT 1\nARCHIVOS:\n- a\nRESUMEN: X\nEXCLUIDOS:\nNOTA.md\nRESUMEN.md')
  assert.deepEqual(parecidas.excluidos, ['NOTA.md', 'RESUMEN.md'])
  assert.equal(parecidas.nota, null)
})

test('leerRespuesta: en EXCLUIDOS solo cierra la lista una clave con «:» o «COMMIT <n>»', () => {
  const leer = (...lineas) => leerRespuesta(['COMMIT 1', 'ARCHIVOS:', '- a', 'RESUMEN: X', 'EXCLUIDOS:', ...lineas].join('\n'))
  const rutas = ['NOTA interna.md', 'RESUMEN final.md', 'NOTA.md', 'COMMIT 1 notas.md', 'NOTA', 'ARCHIVOS viejos/']
  const r = leer(...rutas, 'NOTA: lockfile')
  assert.deepEqual(r.excluidos, rutas)
  assert.equal(r.nota, 'lockfile')
  assert.deepEqual(r.commits, [{ archivos: ['a'], resumen: 'X', vinetas: [] }])
  const dos = leer('NOTA interna.md', 'COMMIT 2', 'ARCHIVOS:', '- b', 'RESUMEN: Y')
  assert.deepEqual(dos.excluidos, ['NOTA interna.md'])
  assert.deepEqual(dos.commits.map((c) => c.archivos), [['a'], ['b']])
  // Fuera de EXCLUIDOS, una clave vale sin «:».
  assert.equal(leerRespuesta('COMMIT 1\nRESUMEN Agrega a').commits[0].resumen, 'Agrega a')
})

for (const ruta of ['NOTA interna.md', 'RESUMEN final.md']) test(`una ruta de EXCLUIDOS sin guion que empieza como una clave queda sin commit: ${ruta}`, () => {
  const { dir } = repo()
  escribir(dir, 'config/a.txt', 'a\n')
  escribir(dir, ruta, 'privado\n')
  const r = correr(dir, 'solo', `ALCANCE: todo\nCOMMIT 1\nARCHIVOS:\n- config/\n- ${ruta}\nRESUMEN: Agrega config\nDESCRIPCIÓN:\nninguna\nEXCLUIDOS:\n${ruta}\nNOTA: ninguna`)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-only', '--format=%s', 'HEAD'), 'Agrega config\n\nconfig/a.txt')
  assert.ok(r.stdout.includes(`Sin commit (posibles secretos): ${ruta}`), r.stdout)
})

test('una ruta de EXCLUIDOS sin guion deja fuera ese archivo en una corrida real', () => {
  const { dir } = repo()
  escribir(dir, 'config/a.txt', 'a\n')
  escribir(dir, 'config/ajustes.json', '{}\n')
  const texto = 'ALCANCE: todo (1 grupos)\nCOMMIT 1\nARCHIVOS:\n- config/\nRESUMEN: Agrega config\nDESCRIPCIÓN:\nninguna\nEXCLUIDOS:\nconfig/ajustes.json\nNOTA: ninguna'
  const r = correr(dir, 'solo', texto)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-only', '--format=', 'HEAD'), 'config/a.txt')
  assert.match(r.stdout, /^Sin commit \(posibles secretos\): config\/ajustes\.json$/m)
})

test('una ruta de EXCLUIDOS sin guion sin bloques COMMIT sale con 0 y la nombra en el cierre', () => {
  const { dir } = repo()
  escribir(dir, '.env', 'CLAVE=secreto\n')
  const texto = 'ALCANCE: todo\nEXCLUIDOS:\n.env\nNOTA: ninguna'
  const r = correr(dir, 'solo', texto)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(r.stdout, /^Sin commit \(posibles secretos\): \.env$/m)
})

test('mensajeDe: resumen, línea en blanco y viñetas; solo el resumen sin viñetas', () => {
  assert.equal(mensajeDe({ resumen: 'Agrega a', vinetas: ['Uno', 'Dos'] }), 'Agrega a\n\n- Uno\n- Dos\n')
  assert.equal(mensajeDe({ resumen: 'Agrega a', vinetas: [] }), 'Agrega a\n')
})

test('commit + push: un commit por grupo con su mensaje exacto, sin el stage previo ni secretos, y push', () => {
  const { dir, remoto } = repo()
  escribir(dir, 'base.txt', 'cambiada\n')
  escribir(dir, 'src/a.js', 'a\n')
  escribir(dir, 'docs/guía.md', 'guía\n')
  escribir(dir, '.env', 'CLAVE=1\n')
  escribir(dir, '.env.local', 'CLAVE=2\n')
  escribir(dir, 'secretos/clave.pem', 'x\n')
  git(dir, 'add', '--', 'docs/guía.md')
  const r = correr(dir, 'push', respuesta({
    commits: [[['base.txt', 'src/a.js', '.env.local'], 'Agrega a', ['Primera', 'Segunda']], [['docs/'], 'Documenta la guía']],
    excluidos: ['.env', 'secretos/'],
  }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'log', '-1', '--format=%B', 'HEAD~1'), 'Agrega a\n\n- Primera\n- Segunda')
  assert.equal(git(dir, 'log', '-1', '--format=%B'), 'Documenta la guía')
  assert.equal(git(dir, '-c', 'core.quotePath=false', 'show', '--name-only', '--format=', 'HEAD~1'), 'base.txt\nsrc/a.js')
  assert.equal(git(dir, '-c', 'core.quotePath=false', 'show', '--name-only', '--format=', 'HEAD'), 'docs/guía.md')
  assert.equal(remotoTiene(remoto, 'main'), git(dir, 'rev-parse', 'HEAD'))
  const hash = git(dir, 'rev-parse', '--short', 'HEAD')
  assert.match(r.stdout, new RegExp(`^${hash} Documenta la guía$`, 'm'))
  assert.match(r.stdout, /^- Primera$/m)
  assert.match(r.stdout, /^Rama: main · push: hecho$/m)
  assert.doesNotMatch(r.stdout, /los commits quedaron en local/)
  assert.match(r.stdout, /^Sin commit \(posibles secretos\): \.env, \.env\.local, secretos\/clave\.pem$/m)
  assert.doesNotMatch(r.stdout, /Quedó sin commit/)
})

test('los archivos con nombre de secreto no entran aunque estén en ARCHIVOS, sueltos o dentro de una carpeta', () => {
  const { dir } = repo()
  const enConfig = ['credentials.json', 'secrets.yml', 'secrets.json', '.netrc', '.htpasswd', '.pgpass', '.pypirc', '.git-credentials', 'terraform.tfvars', 'a.jks', 'b.kdbx', 'terraform.tfstate', 'service-account.json', 'AuthKey.p8', 'servidor.ppk']
  const secretos = ['certs/server.pem', 'certs/SERVER.KEY', 'certs/tienda.p12', 'id_ed25519', '.ssh/id_rsa.pub', ...enConfig.map((f) => `config/${f}`)]
  for (const f of [...secretos, 'certs/LEEME.md']) escribir(dir, f, 'x\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['certs/', 'id_ed25519', '.ssh/', 'config/'], 'Agrega los certificados']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-only', '--format='), 'certs/LEEME.md')
  const linea = r.stdout.split('\n').find((l) => l.startsWith('Sin commit (posibles secretos): ')) ?? ''
  assert.deepEqual(linea.slice('Sin commit (posibles secretos): '.length).split(', ').sort(), [...secretos].sort())
  assert.doesNotMatch(r.stdout, /Quedó sin commit/)
})

test('un <nombre>.env no entra aunque esté en una carpeta de ARCHIVOS; su plantilla sí', () => {
  const { dir } = repo()
  escribir(dir, 'config/prod.env', 'CLAVE=real\n')
  escribir(dir, 'config/example.env', 'CLAVE=ejemplo\n')
  escribir(dir, 'config/a.txt', 'a\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['config/'], 'Agrega config']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-only', '--format='), 'config/a.txt\nconfig/example.env')
  assert.match(r.stdout, /^Sin commit \(posibles secretos\): config\/prod\.env$/m)
})

test('un .npmrc con un token literal no entra; con una variable, sin token o borrado, sí', () => {
  const { dir } = repo()
  const conToken = { 'a/.npmrc': '//registry.npmjs.org/:_authToken=ficticio\n', 'b/.npmrc': '_auth = "ficticio"\n', 'c/.npmrc': '//r.example/:_password=ficticio\n' }
  const sinToken = { 'd/.npmrc': '//registry.npmjs.org/:_authToken=${NPM_TOKEN}\n', 'e/.npmrc': '_authToken = "${NPM_TOKEN}"\n', 'f/.npmrc': '_authToken=\nalways-auth=true\n' }
  for (const [f, texto] of Object.entries({ ...conToken, ...sinToken })) escribir(dir, f, texto)
  const r = correr(dir, 'solo', respuesta({ commits: [[['a/', 'b/', 'c/.npmrc', 'd/', 'e/', 'f/'], 'Agrega los npmrc']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-only', '--format='), Object.keys(sinToken).join('\n'))
  const linea = r.stdout.split('\n').find((l) => l.startsWith('Sin commit (posibles secretos): ')) ?? ''
  assert.deepEqual(linea.slice('Sin commit (posibles secretos): '.length).split(', ').sort(), Object.keys(conToken))
  fs.rmSync(path.join(dir, 'd/.npmrc'))
  const borrado = correr(dir, 'solo', respuesta({ commits: [[['d/.npmrc'], 'Quita un npmrc']] }))
  assert.equal(borrado.status, 0, borrado.stdout + borrado.stderr)
  assert.equal(git(dir, 'show', '--name-status', '--format='), 'D\td/.npmrc')
})

test('un secreto versionado se deja de versionar o se borra en su commit; modificado, no entra', () => {
  const { dir } = repo()
  const sacados = ['.env', '.npmrc', 'terraform.tfstate']
  for (const f of [...sacados, 'certs/viejo.pem', 'b.jks', 'c.key']) escribir(dir, f, '_authToken=ficticio\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'Secretos')
  escribir(dir, '.gitignore', `${sacados.join('\n')}\n`)
  git(dir, 'rm', '-q', '--cached', '--', ...sacados)
  for (const f of ['certs/viejo.pem', 'b.jks']) fs.rmSync(path.join(dir, f))
  escribir(dir, 'c.key', 'cambiada\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['.gitignore', ...sacados, 'certs/', 'b.jks', 'c.key', 'no-existe.pem'], 'Deja de versionar los secretos']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--no-renames', '--name-status', '--format='), 'D\t.env\nA\t.gitignore\nD\t.npmrc\nD\tb.jks\nD\tcerts/viejo.pem\nD\tterraform.tfstate')
  assert.ok(sacados.every((f) => fs.existsSync(path.join(dir, f))))
  assert.match(r.stdout, /^Sin commit \(posibles secretos\): c\.key$/m)
  assert.doesNotMatch(r.stdout, /^Aviso/m)
})

test('avisa si lo sacado del índice queda versionado porque no iba en ningún commit', () => {
  const { dir } = repo()
  escribir(dir, '.env', 'CLAVE=ficticia\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'Env')
  git(dir, 'rm', '-q', '--cached', '--', '.env')
  escribir(dir, 'a.txt', 'a\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt'], 'Agrega a']], excluidos: ['.env'] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(r.stdout, /^Aviso: siguen versionados, aunque estaban sacados del índice: \.env$/m)
})

test('si un grupo posterior falla, avisa que lo sacado del índice sigue versionado', () => {
  const { dir } = repo()
  escribir(dir, '.env', 'CLAVE=ficticia\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'Env')
  git(dir, 'rm', '-q', '--cached', '--', '.env')
  fs.writeFileSync(path.join(dir, '.git/hooks/pre-commit'), '#!/bin/sh\ngit diff --cached --name-only | grep -q b.txt && exit 1\nexit 0\n')
  fs.chmodSync(path.join(dir, '.git/hooks/pre-commit'), 0o755)
  escribir(dir, 'a.txt', 'a\n')
  escribir(dir, 'b.txt', 'b\n')
  const antes = git(dir, 'rev-list', '--count', 'HEAD')
  const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt'], 'Agrega a'], [['b.txt'], 'Agrega b'], [['.env'], 'Saca env']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.equal(Number(git(dir, 'rev-list', '--count', 'HEAD')), Number(antes) + 1)
  assert.match(r.stdout, /^Falló: git commit \(«Agrega b»\)/m)
  assert.match(r.stdout, /^Aviso: siguen versionados, aunque estaban sacados del índice: \.env$/m)
})

test('si el primer grupo falla, el stage se restaura y no hay aviso de lo sacado del índice', () => {
  const { dir } = repo()
  escribir(dir, '.env', 'CLAVE=ficticia\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'Env')
  git(dir, 'rm', '-q', '--cached', '--', '.env')
  fs.writeFileSync(path.join(dir, '.git/hooks/pre-commit'), '#!/bin/sh\ngit diff --cached --name-only | grep -q b.txt && exit 1\nexit 0\n')
  fs.chmodSync(path.join(dir, '.git/hooks/pre-commit'), 0o755)
  escribir(dir, 'a.txt', 'a\n')
  escribir(dir, 'b.txt', 'b\n')
  const antes = git(dir, 'rev-list', '--count', 'HEAD')
  const r = correr(dir, 'solo', respuesta({ commits: [[['b.txt'], 'Agrega b'], [['a.txt'], 'Agrega a'], [['.env'], 'Saca env']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.equal(git(dir, 'rev-list', '--count', 'HEAD'), antes)
  assert.equal(git(dir, 'ls-files', '.env'), '')
  assert.doesNotMatch(r.stdout, /siguen versionados/)
})

test('al avisar lo que sigue versionado no cuenta archivos dentro de una carpeta sacada del índice', () => {
  const { dir } = repo()
  escribir(dir, 'foo', 'viejo\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'Foo')
  git(dir, 'rm', '-q', '--cached', '--', 'foo')
  fs.rmSync(path.join(dir, 'foo'))
  escribir(dir, 'foo/x.txt', 'x\n')
  git(dir, 'add', 'foo')
  fs.writeFileSync(path.join(dir, '.git/hooks/pre-commit'), '#!/bin/sh\ngit diff --cached --name-only | grep -q b.txt && exit 1\nexit 0\n')
  fs.chmodSync(path.join(dir, '.git/hooks/pre-commit'), 0o755)
  escribir(dir, 'a.txt', 'a\n')
  escribir(dir, 'b.txt', 'b\n')
  const antes = git(dir, 'rev-list', '--count', 'HEAD')
  const r = correr(dir, 'solo', respuesta({ commits: [[['b.txt'], 'Agrega b'], [['a.txt'], 'Agrega a']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.equal(git(dir, 'rev-list', '--count', 'HEAD'), antes)
  assert.doesNotMatch(r.stdout, /siguen versionados/)
})

test('si falla y no se puede comprobar qué sigue versionado, avisa sin tapar el error', () => {
  const { dir } = repo()
  escribir(dir, '.env', 'CLAVE=ficticia\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'Env')
  git(dir, 'rm', '-q', '--cached', '--', '.env')
  fs.writeFileSync(path.join(dir, '.git/hooks/pre-commit'), '#!/bin/sh\ngit diff --cached --name-only | grep -q b.txt && { echo basura > .git/index; exit 1; }\nexit 0\n')
  fs.chmodSync(path.join(dir, '.git/hooks/pre-commit'), 0o755)
  escribir(dir, 'a.txt', 'a\n')
  escribir(dir, 'b.txt', 'b\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt'], 'Agrega a'], [['b.txt'], 'Agrega b'], [['.env'], 'Saca env']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stdout, /^Falló: git commit \(«Agrega b»\)/m)
  assert.match(r.stdout, /^Aviso: no se pudo comprobar si siguen versionados los sacados del índice: \.env$/m)
})

test('quita la atribución del resumen; un resumen que es solo atribución sale con 2 sin tocar git', () => {
  const { dir } = repo()
  escribir(dir, 'a.txt', 'a\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt'], 'Agrega a (generated with Claude)']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'log', '-1', '--format=%B'), 'Agrega a')
  assert.match(r.stdout, /^Aviso: quité la atribución del resumen «Agrega a»$/m)
  escribir(dir, 'b.txt', 'b\n')
  const solo = correr(dir, 'solo', respuesta({ commits: [[['b.txt'], 'Co-Authored-By: Claude <noreply@anthropic.com>']] }))
  assert.equal(solo.status, 2, solo.stdout)
  assert.match(solo.stdout, /^Respuesta del agente sin ARCHIVOS o sin RESUMEN en el COMMIT 1: sin commit$/m)
  assert.equal(git(dir, 'log', '-1', '--format=%s'), 'Agrega a')
})

test('con un merge a medias o un archivo en conflicto no toca git: ni reset ni commit', () => {
  const { dir } = repo()
  git(dir, 'switch', '-q', '-c', 'otra')
  escribir(dir, 'base.txt', 'otra\n')
  git(dir, 'commit', '-qam', 'Otra')
  git(dir, 'switch', '-q', 'main')
  escribir(dir, 'base.txt', 'main\n')
  git(dir, 'commit', '-qam', 'Main')
  spawnSync('git', ['merge', 'otra'], { cwd: dir })
  const head = git(dir, 'rev-parse', 'HEAD')
  const r = correr(dir, 'push', respuesta({ commits: [[['base.txt'], 'Une otra']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stdout, /^Falló: merge en curso: termínalo o cancélalo/m)
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head)
  assert.ok(fs.existsSync(path.join(dir, '.git', 'MERGE_HEAD')))
  assert.match(git(dir, 'status', '--short'), /^UU base\.txt$/m)
  // Un stash pop en conflicto no deja MERGE_HEAD, pero sí el archivo sin resolver.
  git(dir, 'merge', '--abort')
  escribir(dir, 'base.txt', 'guardado\n')
  git(dir, 'stash', '-q')
  escribir(dir, 'base.txt', 'otro\n')
  git(dir, 'commit', '-qam', 'Otro')
  spawnSync('git', ['stash', 'pop'], { cwd: dir })
  const head2 = git(dir, 'rev-parse', 'HEAD')
  const r2 = correr(dir, 'solo', respuesta({ commits: [[['base.txt'], 'Recupera lo guardado']] }))
  assert.equal(r2.status, 1, r2.stdout + r2.stderr)
  assert.match(r2.stdout, /^Falló: archivos en conflicto: /m)
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head2)
  assert.match(git(dir, 'status', '--short'), /^UU base\.txt$/m)
})

test('con un cherry-pick, revert, rebase o am a medias sale con 1 y no toca el stage', () => {
  const { dir } = repo()
  escribir(dir, 'a.txt', 'a\n')
  git(dir, 'add', '--', 'a.txt')
  const head = git(dir, 'rev-parse', 'HEAD')
  for (const [marca, nombre] of [['CHERRY_PICK_HEAD', 'cherry-pick'], ['REVERT_HEAD', 'revert'], ['rebase-merge', 'rebase'], ['rebase-apply', 'rebase o am']]) {
    const ruta = path.join(dir, '.git', marca)
    if (marca.startsWith('rebase')) fs.mkdirSync(ruta)
    else fs.writeFileSync(ruta, `${head}\n`)
    const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt'], 'Agrega a']] }))
    assert.equal(r.status, 1, marca + r.stdout + r.stderr)
    assert.match(r.stdout, new RegExp(`^Falló: ${nombre} en curso: termínalo o cancélalo`, 'm'))
    assert.equal(git(dir, 'diff', '--cached', '--name-only'), 'a.txt', marca)
    assert.equal(git(dir, 'rev-parse', 'HEAD'), head, marca)
    assert.ok(fs.existsSync(ruta), marca)
    fs.rmSync(ruta, { recursive: true })
  }
})

test('un archivo repetido en dos COMMIT va en el primero; el segundo se salta con su aviso', () => {
  const { dir } = repo()
  escribir(dir, 'a.txt', 'a\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt'], 'Agrega a'], [['a.txt'], 'Repite a']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'log', '--format=%s'), 'Agrega a\nBase')
  assert.match(r.stdout, /^Aviso: «Repite a» no tenía nada que commitear: lo salté$/m)
})

test('si falla sin ningún commit hecho, el stage vuelve a como estaba, con sus flags de índice', () => {
  const { dir } = repo()
  for (const f of ['sacado.md', 'local.cfg', 'fijo.cfg']) escribir(dir, f, `${f}\n`)
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'Archivos')
  git(dir, 'update-index', '--skip-worktree', 'local.cfg')
  git(dir, 'update-index', '--assume-unchanged', 'fijo.cfg')
  escribir(dir, 'a.txt', 'en stage\n')
  git(dir, 'add', '--', 'a.txt')
  escribir(dir, 'a.txt', 'en disco\n')
  git(dir, 'rm', '-q', '--cached', '--', 'sacado.md')
  const estado = () => [git(dir, 'ls-files', '-s'), git(dir, 'ls-files', '-v'), git(dir, 'status', '--short')]
  const antes = estado()
  const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt', 'no-existe.txt'], 'Agrega a']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.deepEqual(estado(), antes)
  assert.match(r.stdout, /^Aviso: quedaron en stage: a\.txt, sacado\.md$/m)
  // También si lo que falla es el primer commit, con su grupo ya en stage.
  escribir(dir, '.git/hooks/pre-commit', '#!/bin/sh\nexit 1\n')
  fs.chmodSync(path.join(dir, '.git/hooks/pre-commit'), 0o755)
  const r2 = correr(dir, 'solo', respuesta({ commits: [[['a.txt'], 'Agrega a']] }))
  assert.equal(r2.status, 1, r2.stdout + r2.stderr)
  assert.deepEqual(estado(), antes)
})

test('en un repo sin commits, el stage también vuelve si falla', () => {
  const { dir } = repoSinCommits()
  escribir(dir, 'a.txt', 'a\n')
  git(dir, 'add', '--', 'a.txt')
  const r = correr(dir, 'solo', respuesta({ commits: [[['no-existe.txt'], 'Agrega otro']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.equal(git(dir, 'status', '--short'), 'A  a.txt')
})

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

test('un push fallido devuelve 1, dice que falló y deja el commit en local', () => {
  const { dir } = repo()
  git(dir, 'remote', 'set-url', 'origin', path.join(dir, 'no-existe.git'))
  escribir(dir, 'a.txt', 'a\n')
  const r = correr(dir, 'push', respuesta({ commits: [[['a.txt'], 'Agrega a']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stdout, /^Rama: main · push: falló$/m)
  assert.match(r.stdout, /^Falló: git push -u origin HEAD:/m)
  assert.match(r.stdout, /^Aviso: los commits quedaron en local.*resuelve el fallo y corre git push -u origin HEAD; si el remoto tiene commits que no tienes, antes git pull --rebase origin main$/m)
  assert.equal(git(dir, 'log', '-1', '--format=%s'), 'Agrega a')
})

test('un push fallido sin remoto avisa cómo agregarlo y subir', () => {
  const { dir } = repo()
  git(dir, 'remote', 'remove', 'origin')
  escribir(dir, 'a.txt', 'a\n')
  const r = correr(dir, 'push', respuesta({ commits: [[['a.txt'], 'Agrega a']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stdout, /^Aviso: los commits quedaron en local.*agrega el remoto con git remote add origin <url> y corre git push -u origin HEAD$/m)
  assert.doesNotMatch(r.stdout, /git switch -c <rama>/)
})

test('un push fallido con HEAD suelto avisa cómo crear la rama y subir', () => {
  const { dir } = repo()
  git(dir, 'switch', '-q', '--detach')
  escribir(dir, 'a.txt', 'a\n')
  const r = correr(dir, 'push', respuesta({ commits: [[['a.txt'], 'Agrega a']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stdout, /^Aviso: los commits quedaron en local.*HEAD no está en una rama: corre git switch -c <rama> y git push -u origin HEAD$/m)
  assert.doesNotMatch(r.stdout, /git remote add origin <url>/)
})

test('un push fallido sin remoto y con HEAD suelto avisa los tres pasos', () => {
  const { dir } = repo()
  git(dir, 'remote', 'remove', 'origin')
  git(dir, 'switch', '-q', '--detach')
  escribir(dir, 'a.txt', 'a\n')
  const r = correr(dir, 'push', respuesta({ commits: [[['a.txt'], 'Agrega a']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stdout, /^Aviso: los commits quedaron en local.*agrega el remoto con git remote add origin <url>; HEAD no está en una rama: corre git switch -c <rama> y git push -u origin HEAD$/m)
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

test('rama nueva: si el nombre existe usa -2, y sube la rama', () => {
  const { dir, remoto } = repo()
  git(dir, 'branch', 'feat/agrega-a')
  escribir(dir, 'a.txt', 'a\n')
  const r = correr(dir, 'rama', respuesta({ rama: 'feat/agrega-a', commits: [[['a.txt'], 'Agrega a']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'branch', '--show-current'), 'feat/agrega-a-2')
  assert.match(r.stdout, /^Rama: feat\/agrega-a-2 · push: hecho$/m)
  assert.equal(remotoTiene(remoto, 'feat/agrega-a-2'), git(dir, 'rev-parse', 'HEAD'))
})

test('rama nueva: si ya existen el nombre y su -2, corta sin commitear y sigue en la rama actual', () => {
  const { dir } = repo()
  git(dir, 'branch', 'feat/agrega-a')
  git(dir, 'branch', 'feat/agrega-a-2')
  escribir(dir, 'a.txt', 'a\n')
  const r = correr(dir, 'rama', respuesta({ rama: 'feat/agrega-a', commits: [[['a.txt'], 'Agrega a']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.equal(git(dir, 'branch', '--show-current'), 'main')
  assert.equal(git(dir, 'log', '-1', '--format=%s'), 'Base')
  assert.match(r.stdout, /^sin commit$/m)
  assert.match(r.stdout, /^Falló: git switch -c feat\/agrega-a:/m)
})

test('rama nueva: si el primer commit falla, vuelve a la rama de partida y borra la nueva; al repetir no acumula -2', () => {
  const { dir } = repo()
  const hook = path.join(dir, '.git/hooks/pre-commit')
  fs.writeFileSync(hook, '#!/bin/sh\nexit 1\n')
  fs.chmodSync(hook, 0o755)
  escribir(dir, 'a.txt', 'a\n')
  git(dir, 'add', '--', 'a.txt')
  const r = correr(dir, 'rama', respuesta({ rama: 'feat/x', commits: [[['a.txt'], 'Agrega a']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.equal(git(dir, 'branch', '--show-current'), 'main')
  assert.equal(git(dir, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/feat/x'), '')
  assert.equal(git(dir, 'diff', '--cached', '--name-only'), 'a.txt')
  fs.rmSync(hook)
  const r2 = correr(dir, 'rama', respuesta({ rama: 'feat/x', commits: [[['a.txt'], 'Agrega a']] }))
  assert.equal(r2.status, 0, r2.stdout + r2.stderr)
  assert.equal(git(dir, 'branch', '--show-current'), 'feat/x')
  assert.equal(git(dir, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/feat/x-2'), '')
})

test('rama nueva: si el primer commit falla con el nombre ya tomado, borra solo la -2 y conserva la original', () => {
  const { dir } = repo()
  git(dir, 'branch', 'feat/x')
  const hook = path.join(dir, '.git/hooks/pre-commit')
  fs.writeFileSync(hook, '#!/bin/sh\nexit 1\n')
  fs.chmodSync(hook, 0o755)
  escribir(dir, 'a.txt', 'a\n')
  git(dir, 'add', '--', 'a.txt')
  const r = correr(dir, 'rama', respuesta({ rama: 'feat/x', commits: [[['a.txt'], 'Agrega a']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.equal(git(dir, 'branch', '--show-current'), 'main')
  assert.equal(git(dir, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/feat/x'), 'feat/x')
  assert.equal(git(dir, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/feat/x-2'), '')
})

test('rama nueva: con HEAD suelto, si el primer commit falla, vuelve al mismo commit sin rama', () => {
  const { dir } = repo()
  const base = git(dir, 'rev-parse', 'HEAD')
  git(dir, 'checkout', '-q', '--detach')
  const hook = path.join(dir, '.git/hooks/pre-commit')
  fs.writeFileSync(hook, '#!/bin/sh\nexit 1\n')
  fs.chmodSync(hook, 0o755)
  escribir(dir, 'a.txt', 'a\n')
  git(dir, 'add', '--', 'a.txt')
  const r = correr(dir, 'rama', respuesta({ rama: 'feat/x', commits: [[['a.txt'], 'Agrega a']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.equal(git(dir, 'branch', '--show-current'), '')
  assert.equal(git(dir, 'rev-parse', 'HEAD'), base)
  assert.equal(git(dir, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/feat/x'), '')
  assert.equal(git(dir, 'diff', '--cached', '--name-only'), 'a.txt')
})

test('rama nueva en repo sin commits: si el primer commit falla, vuelve a main', () => {
  const { dir } = repoSinCommits()
  const hook = path.join(dir, '.git/hooks/pre-commit')
  fs.writeFileSync(hook, '#!/bin/sh\nexit 1\n')
  fs.chmodSync(hook, 0o755)
  escribir(dir, 'a.txt', 'a\n')
  git(dir, 'add', '--', 'a.txt')
  const r = correr(dir, 'rama', respuesta({ rama: 'feat/x', commits: [[['a.txt'], 'Agrega a']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.equal(git(dir, 'symbolic-ref', 'HEAD'), 'refs/heads/main')
})

test('rama nueva: si falla el segundo commit, conserva la rama nueva con el primer commit', () => {
  const { dir } = repo()
  const hook = path.join(dir, '.git/hooks/pre-commit')
  fs.writeFileSync(hook, '#!/bin/sh\ngit diff --cached --name-only | grep -q b.txt && exit 1\nexit 0\n')
  fs.chmodSync(hook, 0o755)
  escribir(dir, 'a.txt', 'a\n')
  escribir(dir, 'b.txt', 'b\n')
  const r = correr(dir, 'rama', respuesta({ rama: 'feat/x', commits: [[['a.txt'], 'Agrega a'], [['b.txt'], 'Agrega b']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.equal(git(dir, 'branch', '--show-current'), 'feat/x')
  assert.equal(git(dir, 'log', '-1', '--format=%s'), 'Agrega a')
})

test('rama nueva: si ningún grupo tiene nada que commitear, vuelve a la rama de partida y borra la nueva', () => {
  const { dir } = repo()
  const r = correr(dir, 'rama', respuesta({ rama: 'feat/x', commits: [[['base.txt'], 'Sin cambios']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'branch', '--show-current'), 'main')
  assert.equal(git(dir, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/feat/x'), '')
  assert.match(r.stdout, /^sin commit$/m)
  assert.match(r.stdout, /^Aviso: «Sin cambios» no tenía nada que commitear: lo salté$/m)
})

test('rama nueva: si no puede borrar la rama nueva, la conserva y lo avisa', () => {
  const { dir } = repo()
  const hook = path.join(dir, '.git/hooks/pre-commit')
  fs.writeFileSync(hook, '#!/bin/sh\nmkdir -p .git/refs/heads/feat\ntouch .git/refs/heads/feat/x.lock\nexit 1\n')
  fs.chmodSync(hook, 0o755)
  escribir(dir, 'a.txt', 'a\n')
  git(dir, 'add', '--', 'a.txt')
  const r = correr(dir, 'rama', respuesta({ rama: 'feat/x', commits: [[['a.txt'], 'Agrega a']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.equal(git(dir, 'branch', '--show-current'), 'main')
  assert.equal(git(dir, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/feat/x'), 'feat/x')
  assert.match(r.stdout, /^Aviso: quedó la rama feat\/x, sin commits de esta corrida: /m)
})

test('una respuesta inválida sale con 2 sin tocar git, ni el stage', () => {
  const { dir } = repo()
  escribir(dir, 'a.txt', 'a\n')
  git(dir, 'add', '--', 'a.txt')
  for (const texto of [respuesta({ rama: '-mala', commits: [[['a.txt'], 'Agrega a']] }), 'COMMIT 1\nARCHIVOS:\n- a.txt\nRESUMEN:']) {
    const r = correr(dir, 'rama', texto)
    assert.equal(r.status, 2, r.stdout)
    assert.equal(git(dir, 'diff', '--cached', '--name-only'), 'a.txt')
    assert.equal(git(dir, 'branch', '--show-current'), 'main')
  }
})

test('con --archivo: avisa lo que quedó sin commit, las viñetas largas y quita las atribuciones', () => {
  const { dir } = repo()
  escribir(dir, 'a.txt', 'a\n')
  escribir(dir, 'olvidado.txt', 'o\n')
  const archivo = path.join(dir, '..', 'respuesta.txt')
  const larga = 'Una viñeta que pasa holgadamente de los setenta y dos caracteres del tope'
  fs.writeFileSync(archivo, respuesta({ commits: [[['a.txt'], 'Agrega a', [larga, 'Co-Authored-By: Claude <noreply@anthropic.com>']]] }))
  const r = spawnSync(process.execPath, [SCRIPT, '--modo', 'solo', '--archivo', archivo], { cwd: dir, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'log', '-1', '--format=%B'), `Agrega a\n\n- ${larga}`)
  assert.match(r.stdout, /^Quedó sin commit \(no debía\): olvidado\.txt\. Corre \/commit de nuevo\.$/m)
  assert.match(r.stdout, /^Aviso: viñeta de \d+ caracteres \(tope 72\) en «Agrega a»$/m)
  assert.match(r.stdout, /^Aviso: quité de «Agrega a» 1 viñeta\(s\) con atribución$/m)
})

test('las plantillas de .env entran en su commit y cada corrida queda en commit.jsonl', () => {
  const { dir } = repo()
  escribir(dir, '.env.example', 'CLAVE=\n')
  escribir(dir, '.env.template', 'URL=\n')
  escribir(dir, 'web/.env.sample', 'PUERTO=\n')
  escribir(dir, '.env.local', 'CLAVE=2\n')
  const registros = path.join(REGISTROS, 'plantillas')
  const r = correr(dir, 'solo', respuesta({ commits: [[['.env.example', '.env.template', 'web/', '.env.local'], 'Agrega las plantillas']] }), [], registros)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-only', '--format='), '.env.example\n.env.template\nweb/.env.sample')
  assert.match(r.stdout, /^Sin commit \(posibles secretos\): \.env\.local$/m)
  assert.doesNotMatch(r.stdout, /Aviso: no anoté/)
  const vacia = correr(dir, 'push', '', [], registros)
  assert.equal(vacia.status, 2)
  const [fila, filaVacia] = fs.readFileSync(path.join(registros, 'commit.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.equal(path.basename(fila.raiz), 'repo')
  assert.match(fila.version, /^\d+\.\d+\.\d+$/)
  assert.ok('sesion' in fila && !Number.isNaN(Date.parse(fila.t)))
  assert.deepEqual({ v: fila.v, modo: fila.modo, codigo: fila.codigo, commits: fila.commits, push: fila.push, error: fila.error, excluidos: fila.excluidos }, { v: 1, modo: 'solo', codigo: 0, commits: 1, push: 'no', error: null, excluidos: ['.env.local'] })
  assert.deepEqual({ modo: filaVacia.modo, codigo: filaVacia.codigo, commits: filaVacia.commits, push: filaVacia.push }, { modo: 'push', codigo: 2, commits: 0, push: 'no' })
  assert.match(filaVacia.error, /^Respuesta del agente vacía/)
  // Sin poder escribir el registro (la ruta es un archivo), avisa y el resultado no cambia.
  const archivo = path.join(REGISTROS, 'no-es-carpeta')
  fs.writeFileSync(archivo, '')
  const sinRegistro = correr(dir, 'push', 'ALCANCE: sin cambios', [], archivo)
  assert.equal(sinRegistro.status, 0)
  assert.match(sinRegistro.stdout, /^sin cambios\nAviso: no anoté la corrida en commit\.jsonl \(.+\)\n$/)
})

test('sin cambios con un archivo modificado sale con 2, lo nombra y no commitea', () => {
  const { dir } = repo()
  escribir(dir, 'base.txt', 'cambiada\n')
  const head = git(dir, 'rev-parse', 'HEAD')
  const r = correr(dir, 'solo', 'ALCANCE: sin cambios')
  assert.equal(r.status, 2, r.stdout + r.stderr)
  assert.match(r.stdout, /^Respuesta del agente «sin cambios», pero hay archivos sin commit: base\.txt\. Corre \/commit de nuevo\.$/m)
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head)
  assert.equal(git(dir, 'status', '--short'), 'M base.txt')
})

test('sin cambios en un repo limpio sale con 0', () => {
  const { dir } = repo()
  const r = correr(dir, 'solo', 'ALCANCE: sin cambios')
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.stdout.trim(), 'sin cambios')
})

test('sin cambios con solo un secreto sin seguir sale con 0 y «sin cambios»', () => {
  const { dir } = repo()
  escribir(dir, '.env.local', 'CLAVE=2\n')
  const r = correr(dir, 'solo', 'ALCANCE: sin cambios')
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.stdout.trim(), 'sin cambios')
  assert.equal(git(dir, 'status', '--short'), '?? .env.local')
})

test('sin cambios nombra un archivo con tilde y espacio tal cual, sin comillas ni escapes', () => {
  const { dir } = repo()
  escribir(dir, 'año nuevo.txt', 'x\n')
  const r = correr(dir, 'solo', 'ALCANCE: sin cambios')
  assert.equal(r.status, 2, r.stdout + r.stderr)
  assert.match(r.stdout, /^Respuesta del agente «sin cambios», pero hay archivos sin commit: año nuevo\.txt\. Corre \/commit de nuevo\.$/m)
})

test('sin cambios en un repo limpio con status.branch=true sale con 0', () => {
  const { dir } = repo()
  git(dir, 'config', 'status.branch', 'true')
  const r = correr(dir, 'solo', 'ALCANCE: sin cambios')
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.stdout.trim(), 'sin cambios')
})

test('sin cambios con un renombre en stage nombra el archivo borrado y sale con 2', () => {
  const { dir } = repo()
  git(dir, 'mv', 'base.txt', 'prod.env')
  const head = git(dir, 'rev-parse', 'HEAD')
  const r = correr(dir, 'solo', 'ALCANCE: sin cambios')
  assert.equal(r.status, 2, r.stdout + r.stderr)
  assert.match(r.stdout, /^Respuesta del agente «sin cambios», pero hay archivos sin commit: base\.txt\. Corre \/commit de nuevo\.$/m)
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head)
  assert.equal(git(dir, 'status', '--short'), 'R  base.txt -> prod.env')
})

test('sin cambios con status.relativePaths=false reconoce el secreto de una subcarpeta', () => {
  const { dir } = repo()
  git(dir, 'config', 'status.relativePaths', 'false')
  escribir(dir, 'sub/.npmrc', '//registry.npmjs.org/:_authToken=abc\n')
  const r = correr(path.join(dir, 'sub'), 'solo', 'ALCANCE: sin cambios')
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.stdout.trim(), 'sin cambios')
})

test('solo EXCLUIDOS con un archivo modificado sin commit sale con 2, lo nombra y no toca HEAD ni el stage', () => {
  const { dir } = repo()
  escribir(dir, '.env', 'CLAVE=secreto\n')
  escribir(dir, 'src/a.ts', 'a\n')
  git(dir, 'add', 'src/a.ts')
  git(dir, 'commit', '-q', '-m', 'Agrega a')
  escribir(dir, 'src/a.ts', 'b\n')
  git(dir, 'add', '.env')
  const head = git(dir, 'rev-parse', 'HEAD')
  const stage = git(dir, 'diff', '--cached', '--name-status')
  const registros = path.join(REGISTROS, 'solo-excluidos-con-cambios')
  const r = correr(dir, 'solo', 'ALCANCE: todo (2 archivos)\nEXCLUIDOS:\n- .env\nNOTA: ninguna', [], registros)
  assert.equal(r.status, 2, r.stdout + r.stderr)
  assert.equal(r.stdout.trim(), 'Respuesta del agente solo con EXCLUIDOS, pero hay archivos sin commit: src/a.ts. Corre /commit de nuevo.\nSin commit (posibles secretos): .env\nsin commit')
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head)
  assert.equal(git(dir, 'diff', '--cached', '--name-status'), stage)
  const fila = JSON.parse(fs.readFileSync(path.join(registros, 'commit.jsonl'), 'utf8').trim())
  assert.equal(fila.codigo, 2)
  assert.deepEqual(fila.excluidos, ['.env'])
})

test('solo EXCLUIDOS con solo el secreto excluido sale con 0 y el cierre actual', () => {
  const { dir } = repo()
  escribir(dir, '.env', 'CLAVE=secreto\n')
  const r = correr(dir, 'solo', 'ALCANCE: todo (2 archivos)\nEXCLUIDOS:\n- .env\nNOTA: ninguna')
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.stdout, 'Sin commit (posibles secretos): .env\nsin commit\n')
})

test('solo EXCLUIDOS con una carpeta excluida y varios archivos nuevos sale con 0', () => {
  const { dir } = repo()
  escribir(dir, 'datos/a.txt', 'a\n')
  escribir(dir, 'datos/b.txt', 'b\n')
  escribir(dir, 'datos/sub/c.txt', 'c\n')
  const r = correr(dir, 'solo', 'ALCANCE: todo (2 archivos)\nEXCLUIDOS:\n- datos/\nNOTA: ninguna')
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.stdout.trim(), 'Sin commit (posibles secretos): datos/\nsin commit')
})

test('solo EXCLUIDOS con git status roto sale con 1', () => {
  const { dir } = repo()
  fs.writeFileSync(path.join(dir, '.git', 'index'), 'basura')
  const r = correr(dir, 'solo', 'ALCANCE: todo (2 archivos)\nEXCLUIDOS:\n- .env\nNOTA: ninguna')
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.ok(r.stdout.startsWith('`git status` falló'), r.stdout)
})

test('sin cambios, sin bloques COMMIT y sin --modo', () => {
  const { dir } = repo()
  assert.equal(correr(dir, 'push', 'ALCANCE: sin cambios').stdout.trim(), 'sin cambios')
  const soloExcluidos = correr(dir, 'push', 'ALCANCE: todo (1 archivos)\nEXCLUIDOS:\n- .env\nNOTA: ninguna')
  assert.equal(soloExcluidos.stdout.trim(), 'Sin commit (posibles secretos): .env\nsin commit')
  const sinModo = spawnSync(process.execPath, [SCRIPT], { cwd: dir, input: 'x', encoding: 'utf8' })
  assert.equal(sinModo.status, 2)
  assert.match(sinModo.stderr, /^Uso: /)
  for (const texto of ['', 'algo que no es la respuesta del agente']) {
    const vacia = correr(dir, 'push', texto)
    assert.equal(vacia.status, 2, texto)
    assert.match(vacia.stdout, /^Respuesta del agente vacía/)
  }
  const sinArchivo = spawnSync(process.execPath, [SCRIPT, '--modo', 'push', '--archivo', path.join(dir, 'no-existe.txt')], { cwd: dir, encoding: 'utf8' })
  assert.equal(sinArchivo.status, 2)
  assert.match(sinArchivo.stderr, /^No pude leer /)
})

/**
 * Repo con cuatro carpetas: `anidado/` (ignorada, repo propio con su remoto y un cambio), `quieto/` (ignorada, repo sin
 * cambios), `vacia/` (ignorada, sin `.git`) y `suelto/` (repo propio con un cambio, sin ignorar).
 */
function conAnidados() {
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

test('una viñeta de 72 caracteres con «- » no avisa y una de 73 sí', () => {
  const { dir } = repo()
  escribir(dir, 'a.txt', 'a\n')
  const justa = correr(dir, 'solo', respuesta({ commits: [[['a.txt'], 'Agrega a', ['a'.repeat(70)]]] }))
  assert.equal(justa.status, 0, justa.stdout + justa.stderr)
  assert.doesNotMatch(justa.stdout, /viñeta de/)
  escribir(dir, 'b.txt', 'b\n')
  const larga = correr(dir, 'solo', respuesta({ commits: [[['b.txt'], 'Agrega b', ['b'.repeat(71)]]] }))
  assert.equal(larga.status, 0, larga.stdout + larga.stderr)
  assert.match(larga.stdout, /^Aviso: viñeta de 73 caracteres \(tope 72\) en «Agrega b»$/m)
})

test('un borrado real en stage que no va en ningún commit queda sin commit y no como sacado del índice', () => {
  const { dir } = repo()
  escribir(dir, 'a.txt', 'a\n')
  git(dir, 'rm', '-q', '--', 'base.txt')
  const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt'], 'Agrega a']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(r.stdout, /^Quedó sin commit \(no debía\): base\.txt\. Corre \/commit de nuevo\.$/m)
  assert.doesNotMatch(r.stdout, /siguen versionados/)
})

test('lo sacado por estar en una carpeta con nombre de secreto se avisa como posible secreto, no como olvidado', () => {
  const { dir } = repo()
  escribir(dir, '.env/dato.txt', 'CLAVE=1\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['.env/'], 'Agrega datos']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(r.stdout, /^Sin commit \(posibles secretos\): \.env\/dato\.txt$/m)
  assert.doesNotMatch(r.stdout, /Quedó sin commit/)
})

test('si el stage se devuelve bien tras un fallo sin commits, no avisa que no pudo devolverlo', () => {
  const { dir } = repo()
  escribir(dir, 'a.txt', 'en stage\n')
  git(dir, 'add', '--', 'a.txt')
  const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt', 'no-existe.txt'], 'Agrega a']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stdout, /^Aviso: quedaron en stage: a\.txt$/m)
  assert.doesNotMatch(r.stdout, /no pude devolver el stage/)
  assert.equal(git(dir, 'status', '--short'), 'A  a.txt')
})

test('desde web/, ../.env sacado con git rm --cached entra en su commit y deja de versionarse', () => {
  const { dir } = repo()
  escribir(dir, '.env', 'CLAVE=ficticia\n')
  escribir(dir, 'web/app.txt', 'app\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'Env y app')
  git(dir, 'rm', '-q', '--cached', '--', '.env')
  const r = correr(path.join(dir, 'web'), 'solo', respuesta({ commits: [[['../.env'], 'Deja de versionar .env']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-status', '--format=', 'HEAD'), 'D\t.env')
  assert.equal(git(dir, 'ls-files', '--', '.env'), '')
  assert.ok(fs.existsSync(path.join(dir, '.env')))
})

test('desde web/, ../notas.md modificado y sacado del índice se deja de versionar sin agregar su contenido', () => {
  const { dir } = repo()
  escribir(dir, 'notas.md', 'uno\n')
  escribir(dir, 'web/app.txt', 'app\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'Notas')
  escribir(dir, 'notas.md', 'dos\n')
  git(dir, 'rm', '-q', '--cached', '--', 'notas.md')
  const r = correr(path.join(dir, 'web'), 'solo', respuesta({ commits: [[['../notas.md'], 'Deja de versionar notas']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-status', '--format=', 'HEAD'), 'D\tnotas.md')
  assert.equal(git(dir, 'ls-files', '--', 'notas.md'), '')
  assert.equal(fs.readFileSync(path.join(dir, 'notas.md'), 'utf8'), 'dos\n')
})

test('desde web/, avisa si ../.env sacado del índice no va en ningún grupo', () => {
  const { dir } = repo()
  escribir(dir, '.env', 'CLAVE=ficticia\n')
  escribir(dir, 'web/app.txt', 'uno\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'Env y app')
  git(dir, 'rm', '-q', '--cached', '--', '.env')
  escribir(dir, 'web/app.txt', 'dos\n')
  const r = correr(path.join(dir, 'web'), 'solo', respuesta({ commits: [[['app.txt'], 'Cambia app']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(r.stdout, /^Aviso: siguen versionados, aunque estaban sacados del índice: \.\.\/\.env$/m)
})

test('x.js agregado al stage y borrado del disco no frena el grupo con otro archivo modificado', () => {
  const { dir } = repo()
  escribir(dir, 'base.txt', 'cambiada\n')
  escribir(dir, 'x.js', 'x\n')
  git(dir, 'add', '--', 'x.js')
  fs.rmSync(path.join(dir, 'x.js'))
  const r = correr(dir, 'solo', respuesta({ commits: [[['base.txt', 'x.js'], 'Cambia la base']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-status', '--format=', 'HEAD'), 'M\tbase.txt')
  assert.equal(git(dir, 'status', '--short'), '')
})

test('x.js solo en su grupo se salta con aviso y el segundo grupo se commitea', () => {
  const { dir } = repo()
  escribir(dir, 'base.txt', 'cambiada\n')
  escribir(dir, 'x.js', 'x\n')
  git(dir, 'add', '--', 'x.js')
  fs.rmSync(path.join(dir, 'x.js'))
  const r = correr(dir, 'solo', respuesta({ commits: [[['x.js'], 'Agrega x'], [['base.txt'], 'Cambia la base']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(r.stdout, /^Aviso: «Agrega x» no tenía nada que commitear: lo salté$/m)
  assert.equal(git(dir, 'log', '--format=%s'), 'Cambia la base\nBase')
})

test('una carpeta cuyo único archivo agregado al stage se borró del disco se salta con aviso', () => {
  const { dir } = repo()
  escribir(dir, 'base.txt', 'cambiada\n')
  escribir(dir, 'dir/x.js', 'x\n')
  git(dir, 'add', '--', 'dir/x.js')
  fs.rmSync(path.join(dir, 'dir/x.js'))
  const r = correr(dir, 'solo', respuesta({ commits: [[['dir/'], 'Agrega dir'], [['base.txt'], 'Cambia la base']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(r.stdout, /^Aviso: «Agrega dir» no tenía nada que commitear: lo salté$/m)
  assert.equal(git(dir, 'log', '--format=%s'), 'Cambia la base\nBase')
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

test('una plantilla de .env con anotación que no calza con ningún archivo corta la corrida sin commits', () => {
  const { dir } = repo()
  const head = git(dir, 'rev-parse', 'HEAD')
  escribir(dir, 'config/a.txt', 'a\n')
  git(dir, 'add', '--', 'config/a.txt')
  escribir(dir, 'config/.env.example', 'CLAVE=\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['config/'], 'Agrega config']], excluidos: ['config/.env.example (trae un token real)'] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stdout, /rutas de EXCLUIDOS que no existen/)
  assert.match(r.stdout, /config\/\.env\.example \(trae un token real\)/)
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head)
  assert.equal(git(dir, 'diff', '--cached', '--name-only'), 'config/a.txt')
})

test('una carpeta excluida sin barra final deja fuera sus archivos nuevos y no los marca como olvidados', () => {
  const { dir } = repo()
  escribir(dir, 'config/a.txt', 'a\n')
  escribir(dir, 'config/privado/b.txt', 'b\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['config/'], 'Agrega config']], excluidos: ['config/privado'] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-only', '--format=', 'HEAD'), 'config/a.txt')
  assert.match(r.stdout, /^Sin commit \(posibles secretos\): config\/privado\/b\.txt$/m)
  assert.doesNotMatch(r.stdout, /Quedó sin commit \(no debía\)/)
})

test('un archivo versionado y borrado del disco en EXCLUIDOS queda sin commit', () => {
  const { dir } = repo()
  escribir(dir, 'borrado.txt', 'contenido\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'Borrado')
  fs.rmSync(path.join(dir, 'borrado.txt'))
  escribir(dir, 'otro.txt', 'otro\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['borrado.txt', 'otro.txt'], 'Agrega otro']], excluidos: ['borrado.txt'] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-only', '--format=', 'HEAD'), 'otro.txt')
  assert.match(git(dir, 'ls-tree', '--name-only', 'HEAD'), /^borrado\.txt$/m)
})

test('un renombre en EXCLUIDOS con «viejo -> nuevo» deja fuera las dos rutas', () => {
  const { dir } = repo()
  escribir(dir, 'viejo.txt', 'contenido\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'Viejo')
  git(dir, 'mv', 'viejo.txt', 'nuevo.txt')
  escribir(dir, 'otro.txt', 'otro\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['otro.txt'], 'Agrega otro']], excluidos: ['viejo.txt -> nuevo.txt'] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-only', '--format=', 'HEAD'), 'otro.txt')
  assert.match(git(dir, 'ls-tree', '--name-only', 'HEAD'), /^viejo\.txt$/m)
  assert.doesNotMatch(git(dir, 'ls-tree', '--name-only', 'HEAD'), /^nuevo\.txt$/m)
})

test('una entrada de EXCLUIDOS con nombre de secreto que no es plantilla de .env no corta la corrida', () => {
  const { dir } = repo()
  escribir(dir, 'a.txt', 'a\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt'], 'Agrega a']], excluidos: ['.env.local (clave)'] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-only', '--format=', 'HEAD'), 'a.txt')
})

test('una plantilla de .env con formato de anotación «:token» que no existe corta la corrida sin commits', () => {
  const { dir } = repo()
  const head = git(dir, 'rev-parse', 'HEAD')
  escribir(dir, 'config/a.txt', 'a\n')
  escribir(dir, 'config/.env.example', 'CLAVE=\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['config/'], 'Agrega config']], excluidos: ['config/.env.example:token'] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stdout, /rutas de EXCLUIDOS que no existen/)
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head)
})

test('una entrada con nota entre paréntesis que termina en nombre de secreto no se salta como secreto', () => {
  const { dir } = repo()
  const head = git(dir, 'rev-parse', 'HEAD')
  escribir(dir, 'config/ajustes.json', '{}\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['config/'], 'Agrega config']], excluidos: ['config/ajustes.json (token copiado de config/.env)'] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stdout, /rutas de EXCLUIDOS que no existen/)
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head)
})

test('una entrada con anotación libre que termina en nombre de secreto no se salta como secreto', () => {
  const { dir } = repo()
  const head = git(dir, 'rev-parse', 'HEAD')
  escribir(dir, 'config/ajustes.json', '{}\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['config/'], 'Agrega config']], excluidos: ['config/ajustes.json — clave de deploy/prod.pem'] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stdout, /rutas de EXCLUIDOS que no existen/)
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head)
})

for (const entrada of ['config/ajustes.json/', 'config/ajustes.json//']) test(`un archivo de EXCLUIDOS con barra final queda sin commit: ${entrada}`, () => {
  const { dir } = repo()
  escribir(dir, 'config/a.txt', 'a\n')
  escribir(dir, 'config/ajustes.json', '{}\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['config/'], 'Agrega config']], excluidos: [entrada] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-only', '--format=', 'HEAD'), 'config/a.txt')
})

for (const entrada of ['./config/ajustes.json', 'config/../config/ajustes.json', ...(process.platform === 'win32' ? ['config\\ajustes.json', 'Config/ajustes.json'] : [])]) test(`una entrada de EXCLUIDOS se compara por la ruta a la que apunta: ${entrada}`, () => {
  const { dir } = repo()
  escribir(dir, 'config/a.txt', 'a\n')
  escribir(dir, 'config/ajustes.json', '{}\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['config/'], 'Agrega config']], excluidos: [entrada] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-only', '--format=', 'HEAD'), 'config/a.txt')
  assert.match(r.stdout, /^Sin commit \(posibles secretos\): config\/ajustes\.json$/m)
  assert.doesNotMatch(r.stdout, /no debía/)
})

test('una entrada de EXCLUIDOS con ruta absoluta queda sin commit', () => {
  const { dir } = repo()
  escribir(dir, 'config/a.txt', 'a\n')
  escribir(dir, 'config/ajustes.json', '{}\n')
  const real = fs.realpathSync.native(dir)
  const r = correr(real, 'solo', respuesta({ commits: [[['config/'], 'Agrega config']], excluidos: [path.join(real, 'config/ajustes.json')] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-only', '--format=', 'HEAD'), 'config/a.txt')
  assert.match(r.stdout, /^Sin commit \(posibles secretos\): config\/ajustes\.json$/m)
  assert.doesNotMatch(r.stdout, /no debía/)
})

test('una carpeta excluida con ./ deja fuera sus archivos nuevos y no los marca como olvidados', () => {
  const { dir } = repo()
  escribir(dir, 'config/a.txt', 'a\n')
  escribir(dir, 'config/privado/b.txt', 'b\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['config/'], 'Agrega config']], excluidos: ['./config/privado'] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-only', '--format=', 'HEAD'), 'config/a.txt')
  assert.match(r.stdout, /^Sin commit \(posibles secretos\): config\/privado\/b\.txt$/m)
  assert.doesNotMatch(r.stdout, /Quedó sin commit \(no debía\)/)
})

test('en Linux las mayúsculas en EXCLUIDOS cuentan y la entrada inexistente corta la corrida', { skip: process.platform !== 'linux' }, () => {
  const { dir } = repo()
  const head = git(dir, 'rev-parse', 'HEAD')
  escribir(dir, 'config/a.txt', 'a\n')
  escribir(dir, 'config/ajustes.json', '{}\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['config/'], 'Agrega config']], excluidos: ['Config/ajustes.json'] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stdout, /rutas de EXCLUIDOS que no existen/)
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head)
})

for (const entrada of [
  'config/.env.example(token)', '`config/.env.example`', '"config/.env.example"', '**config/.env.example**', 'config/.env.example[token]', 'config/.env.example—token', 'config/.env.example.', 'config/.ENV.EXAMPLE.bak',
  'config/ajustes.json,config/.env', 'config/ajustes.json+config/.env', 'config/ajustes.json|config/.env', 'config/ajustes.json→config/.env',
]) test(`una entrada de EXCLUIDOS con signos pegados a la ruta corta la corrida: ${entrada}`, () => {
  const { dir } = repo()
  const head = git(dir, 'rev-parse', 'HEAD')
  escribir(dir, 'config/ajustes.json', '{}\n')
  escribir(dir, 'config/.env.example', 'CLAVE=\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['config/'], 'Agrega config']], excluidos: [entrada] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stdout, /rutas de EXCLUIDOS que no existen/)
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head)
})

test('una entrada «ninguno» en EXCLUIDOS no corta la corrida', () => {
  const { dir } = repo()
  escribir(dir, 'a.txt', 'a\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['a.txt'], 'Agrega a']], excluidos: ['ninguno'] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-only', '--format=', 'HEAD'), 'a.txt')
})

test('un archivo ignorado agregado con git add -f entra en su commit si está en ARCHIVOS', () => {
  const { dir } = repo()
  escribir(dir, '.gitignore', 'dist/\n')
  git(dir, 'add', '.gitignore')
  git(dir, 'commit', '-q', '-m', 'Ignora dist')
  escribir(dir, 'dist/x.js', 'x\n')
  escribir(dir, 'dist/otro.js', 'otro\n')
  git(dir, 'add', '-f', '--', 'dist/x.js')
  const r = correr(dir, 'solo', respuesta({ commits: [[['dist/x.js'], 'Agrega dist/x.js']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-only', '--format=', 'HEAD'), 'dist/x.js')
})

test('un archivo ignorado agregado con git add -f entra solo él en su commit si ARCHIVOS pide la carpeta', () => {
  const { dir } = repo()
  escribir(dir, '.gitignore', 'dist/\n')
  git(dir, 'add', '.gitignore')
  git(dir, 'commit', '-q', '-m', 'Ignora dist')
  escribir(dir, 'dist/x.js', 'x\n')
  escribir(dir, 'dist/otro.js', 'otro\n')
  git(dir, 'add', '-f', '--', 'dist/x.js')
  const r = correr(dir, 'solo', respuesta({ commits: [[['dist/'], 'Agrega dist']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-only', '--format=', 'HEAD'), 'dist/x.js')
})

test('un secreto agregado con git add -f sigue fuera y se avisa que quedó sin versionar', () => {
  const { dir } = repo()
  escribir(dir, '.gitignore', '.env\n')
  git(dir, 'add', '.gitignore')
  git(dir, 'commit', '-q', '-m', 'Ignora .env')
  escribir(dir, '.env', 'CLAVE=1\n')
  escribir(dir, 'a.txt', 'a\n')
  git(dir, 'add', '-f', '--', '.env')
  const r = correr(dir, 'solo', respuesta({ commits: [[['.env', 'a.txt'], 'Agrega a']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-only', '--format=', 'HEAD'), 'a.txt')
  assert.match(r.stdout, /^Aviso: estaban en stage con git add -f y quedaron sin versionar: \.env$/m)
})

test('un forzado que no va en ningún grupo se avisa sin versionar', () => {
  const { dir } = repo()
  escribir(dir, '.gitignore', 'dist/\n')
  git(dir, 'add', '.gitignore')
  git(dir, 'commit', '-q', '-m', 'Ignora dist')
  escribir(dir, 'dist/x.js', 'x\n')
  git(dir, 'add', '-f', '--', 'dist/x.js')
  escribir(dir, 'base.txt', 'cambiada\n')
  const r = correr(dir, 'solo', respuesta({ commits: [[['base.txt'], 'Cambia la base']] }))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(git(dir, 'show', '--name-only', '--format=', 'HEAD'), 'base.txt')
  assert.match(r.stdout, /^Aviso: estaban en stage con git add -f y quedaron sin versionar: dist\/x\.js$/m)
})

test('un forzado junto a una ruta inexistente corta la corrida y devuelve el stage con el forzado', () => {
  const { dir } = repo()
  escribir(dir, '.gitignore', 'dist/\n')
  git(dir, 'add', '.gitignore')
  git(dir, 'commit', '-q', '-m', 'Ignora dist')
  escribir(dir, 'dist/x.js', 'x\n')
  git(dir, 'add', '-f', '--', 'dist/x.js')
  const r = correr(dir, 'solo', respuesta({ commits: [[['dist/x.js', 'no-existe.txt'], 'Agrega x']] }))
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.equal(git(dir, 'status', '--short'), 'A  dist/x.js')
})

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
