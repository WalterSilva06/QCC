// Tests de commitear.mjs: las entradas de EXCLUIDOS: notas, barras, rutas equivalentes y signos pegados.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { correr, escribir, git, repo, respuesta } from './commitear.comun.mjs'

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
