// Tests de commitear.mjs: lectura de la respuesta del agente, respuestas inválidas o sin cambios, EXCLUIDOS y registro.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { leerRespuesta, mensajeDe } from './commitear.mjs'
import { REGISTROS, SCRIPT, correr, escribir, git, repo, respuesta } from './commitear.comun.mjs'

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
