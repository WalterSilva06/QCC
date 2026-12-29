/**
 * Prueba de humo de /impl-o:o y de los inspectores de /auditar-o:o: corre trabajar.mjs de verdad, con opencode y deepseek-v4.1-flash, sobre una carpeta temporal.
 * Gasta tokens y necesita red, así que no entra en `*.test.mjs`: se corre aparte con
 * `node --test qcc-flujos/herramientas/trabajar.humo.mjs`. Sin opencode o sin el modelo, se salta.
 */
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { preflight } from './trabajar.mjs'

const TRABAJAR = fileURLToPath(new URL('./trabajar.mjs', import.meta.url))
const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'qcc-humo-repo-'))
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qcc-humo-estado-'))
const registros = fs.mkdtempSync(path.join(os.tmpdir(), 'qcc-humo-registros-'))
after(() => {
  for (const dir of [repo, tmp, registros]) fs.rmSync(dir, { recursive: true, force: true })
})

/** Corre trabajar.mjs en `repo` con `args` y `entrada` por stdin; su estado queda en `tmp`. */
const correr = (args, entrada) => spawnSync(process.execPath, [TRABAJAR, ...args], {
  cwd: repo,
  input: entrada,
  encoding: 'utf8',
  timeout: 16 * 60_000,
  windowsHide: true,
  env: { ...process.env, QCC_IMPL_TMP: tmp, FLUJOS_REGISTROS: registros, CLAUDE_CODE_SESSION_ID: 'humo' },
})

const OPENCODE = preflight()

const ENCARGO = [
  'PEDIDO: crea suma.mjs con la función suma',
  'FRENTE: 1 · suma',
  'ARCHIVOS: suma.mjs',
  'TAREA: crea suma.mjs con esta única línea: export const suma = (a, b) => a + b. Sin test ni otro archivo.',
  'LEER: ninguno',
  'OTROS FRENTES: ninguno',
  'TESTS: ninguno',
  'REGLAS: ninguna',
  'MEMORIA: ninguna',
].join('\n')

/** El reporte de trabajar.mjs: salió bien, `ESTADO: HECHO` y nada fuera de frente ni prohibido. */
const limpio = (r) => {
  assert.equal(r.status, 0, r.stderr)
  for (const re of [/^ESTADO: HECHO/m, /^FUERA DE FRENTE: nada$/m, /^COMANDOS PROHIBIDOS: nada$/m]) assert.match(r.stdout, re, r.stdout)
}

const SALTA = OPENCODE.startsWith('OPENCODE: no') ? OPENCODE : false

test('flash explora con --rol explorador, en esfuerzo low', { skip: SALTA, timeout: 20 * 60_000 }, () => {
  const r = correr(['--rol', 'explorador'], 'PEDIDO: di qué archivos hay en esta carpeta\nÁREA: .\nFOCO: ninguno\nREGLAS: ninguna')
  assert.equal(r.status, 0, r.stderr)
  assert.doesNotMatch(r.stdout, /^SIN RESPUESTA/, r.stdout)
  assert.match(r.stdout, /^TOKENS: /m, r.stdout)
})

test('flash inspecciona en la cola y --esperar da su resumen', { skip: SALTA, timeout: 25 * 60_000 }, () => {
  const lanzada = correr(['--cola', '--rol', 'inspector'], '>>> 1\nPEDIDO: todo el repo\nÁREA: .\nREGLAS: ninguna\nDESCARTES: ninguno')
  assert.match(lanzada.stdout, /^COLA: EN CURSO · 0 de 1 áreas/, lanzada.stderr)
  let r
  do r = correr(['--cola', '--esperar'], '')
  while (r.stdout.startsWith('COLA: EN CURSO'))
  assert.match(r.stdout, /^COLA: TERMINADA · 1 de 1 áreas con respuesta/, r.stdout + r.stderr)
})

test('flash hace un frente y --corregir sigue su sesión', { skip: SALTA, timeout: 35 * 60_000 }, async () => {
  limpio(correr(['--frente', '1'], ENCARGO))
  const modulo = pathToFileURL(path.join(repo, 'suma.mjs')).href
  assert.equal((await import(modulo)).suma(2, 3), 5)
  limpio(correr(['--frente', '1', '--corregir'], 'ANTERIOR: agrega a suma.mjs esta segunda línea: export const resta = (a, b) => a - b. Sin test ni otro archivo.'))
  assert.equal((await import(`${modulo}?v=2`)).resta(5, 3), 2)
  const estado = JSON.parse(fs.readFileSync(path.join(tmp, 'humo.opencode-1.json'), 'utf8'))
  assert.ok(estado.sesion)
  assert.equal(estado.correcciones, 1)
  assert.ok(estado.pedidos >= 2)
})
