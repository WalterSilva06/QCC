/** Tests del rol `inspector` de trabajar.mjs y de su cola, lo que corre /auditar-o:o. */
import { after, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { cola, cortaLimite, limiteDe, trabajar, COLA_MAX, MODELO } from './trabajar.mjs'

const SCRIPT = fileURLToPath(new URL('./trabajar.mjs', import.meta.url))
const CORRIDA = fileURLToPath(new URL('./corrida.mjs', import.meta.url))
const temporales = []
const temporal = (nombre) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `qcc-cola-${nombre}-`))
  temporales.push(dir)
  return dir
}
after(() => {
  for (const dir of temporales) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

const SESION = 'sesion-c'
let tmp
beforeEach(() => {
  tmp = temporal('tmp')
  Object.assign(process.env, { QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: SESION, FLUJOS_REGISTROS: temporal('registros') })
})

const jsonl = (...eventos) => eventos.map((e) => JSON.stringify({ sessionID: 'ses_abc', ...e })).join('\r\n') + '\r\n'
const texto = (text) => ({ type: 'text', part: { text } })
const paso = { type: 'step_finish', part: { tokens: { input: 10, output: 4, reasoning: 0, cache: { read: 100, write: 0 } }, cost: 0 } }
const BLOQUE = 'SOSPECHAS\n- a.js:1 · bug — x — y\nNO MIRADO\n- nada'
/** El mensaje sin el bloque de instrucciones del repo que `trabajar` añade al final de una sesión nueva. */
const sinInstrucciones = (mensaje) => mensaje.replace(/\n\nINSTRUCCIONES DEL REPO \([^)]+\):\n[\s\S]*$/, '')
/** Un evento de límite como los de opencode 2.4.5 ante un 429. */
const limite = (type, extra = {}) => ({ type, attempt: 2, error: { type: 'provider.rate-limit', message: 'Rate limit exceeded', status: 429, ...extra } })
const bien = (salida = jsonl(texto(BLOQUE), paso)) => ({ salida, error: '', codigo: 0, vencida: false })
const frenado = (extra) => ({ salida: jsonl({ type: 'step_start' }, limite('error', extra)), error: '', codigo: 1, vencida: false })
const partes = (n) => Array.from({ length: n }, (_, i) => ({ id: String(i + 1), texto: `ÁREA: src/${i + 1}` }))
const idDe = (args) => args[args.indexOf('--file') + 1].match(/inspector(\w+)\.md$/)[1]
const estadoDe = (id) => JSON.parse(fs.readFileSync(path.join(tmp, `${SESION}.opencode-inspector${id}.json`), 'utf8'))
/** Corre `cola` con `ejecutar` y junta lo que terminó y las esperas, que no duran nada. */
async function correrCola(lista, opciones) {
  const hechas = []
  const esperas = []
  const fin = await cola(lista, { pedido: 'todo el repo', esperar: async (ms) => { esperas.push(ms) }, alTerminar: (h) => hechas.push(h), ...opciones })
  return { fin, esperas, hechas, por: Object.fromEntries(hechas.map((h) => [h.id, h])) }
}

test('--rol inspector corre qcc-inspector.md en high, de solo lectura, con máximo 8 sospechas, y guarda su respuesta', async () => {
  const llamadas = []
  const r = await trabajar(['--rol', 'inspector', '--frente', '1'], 'ÁREA: src/', async (args, tope, config) => {
    llamadas.push({ args, config, mensaje: fs.readFileSync(args[args.indexOf('--file') + 1], 'utf8') })
    return bien()
  }, 'los permisos')
  assert.ok(r.startsWith(`${BLOQUE}\nTOKENS: `), r)
  const [{ args, config, mensaje }] = llamadas
  assert.equal(args[args.indexOf('--model') + 1], `${MODELO}#high`)
  assert.match(config, /opencode\.lectura\.json$/)
  assert.match(mensaje, /^Eres el \*\*inspector\*\* de \/auditar/)
  assert.match(mensaje, /Máximo 8 sospechas/)
  assert.doesNotMatch(mensaje, /MÁXIMO:/)
  assert.match(mensaje, /\n\nTIEMPO: /)
  assert.match(sinInstrucciones(mensaje), /va en NO MIRADO\.\n\nPEDIDO: los permisos\nÁREA: src\/$/)
  assert.doesNotMatch(mensaje, /DUDAS/)
  assert.deepEqual(estadoDe('1'), { frente: '1', rol: 'inspector', sesion: 'ses_abc', archivos: [], correcciones: 0, pedidos: 1, tokens: { entrada: 10, leidos: 100, escritos: 0, salida: 4 }, costo: 0, respuesta: BLOQUE, avisos: [] })
})

test('un inspector cortado por tiempo responde sin herramientas y esa respuesta queda en su estado', async () => {
  const salidas = [{ ...bien(jsonl(texto('voy leyendo'), paso)), vencida: true, codigo: null }, bien()]
  const mensajes = []
  const r = await trabajar(['--rol', 'inspector', '--frente', '1'], 'ÁREA: src/', async (args) => {
    mensajes.push(fs.readFileSync(args[args.indexOf('--file') + 1], 'utf8'))
    return salidas.shift()
  }, 'x')
  assert.match(r, /\nCORTE: se pasó de 6 min/)
  assert.match(mensajes[1], /va en NO MIRADO\.$/)
  assert.equal(estadoDe('1').respuesta, BLOQUE)
})

test('limiteDe reconoce los límites del proveedor y no cuenta uno del que opencode se recuperó', () => {
  assert.deepEqual(limiteDe(jsonl(limite('error', { retryAfterMs: 1000 }))), { motivo: 'Rate limit exceeded', ms: 1000 })
  for (const type of ['provider.go-limit', 'provider.free-limit', 'provider.quota']) assert.ok(limiteDe(jsonl(limite('error', { type, status: undefined }))), type)
  assert.ok(limiteDe(jsonl(limite('retry'))))
  assert.equal(limiteDe(jsonl(limite('retry'), texto('sigo'))), undefined)
  assert.equal(limiteDe(jsonl({ type: 'error', error: { type: 'provider.auth', message: 'x', status: 401 } })), undefined)
  assert.equal(limiteDe('null\nno es json\n{"type":"error"}'), undefined)
})

test('cortaLimite corta en el 5.º intento seguido, aunque el evento llegue partido', () => {
  const corta = cortaLimite()
  assert.equal(corta(jsonl({ ...limite('retry'), attempt: 4 })), false)
  assert.equal(corta(jsonl({ type: 'retry', attempt: 9, error: { type: 'provider.transport' } })), false)
  const evento = jsonl({ ...limite('retry'), attempt: 5 })
  assert.equal(corta(evento.slice(0, 40)), false)
  assert.equal(corta(evento.slice(40)), true)
})

test('la cola acepta más partes que el tope, no lo pasa y lanza la siguiente apenas termina una', { timeout: 10_000 }, async () => {
  let corriendo = 0
  let maximo = 0
  const eventos = []
  let soltar
  const ultima = new Promise((r) => { soltar = r })
  const ejecutar = async (args) => {
    const id = idDe(args)
    eventos.push(`+${id}`)
    if (id === '30') soltar()
    maximo = Math.max(maximo, ++corriendo)
    // La 1 no termina hasta que se lanza la 30: la cola no espera a que termine una tanda.
    if (id === '1') await ultima
    else await new Promise((r) => setTimeout(r, 5))
    corriendo--
    eventos.push(`-${id}`)
    return bien()
  }
  const { hechas, fin } = await correrCola(partes(30), { ejecutar })
  assert.equal(maximo, 12)
  assert.equal(hechas.length, 30)
  assert.deepEqual(fin, { limites: 0, aLaVez: 12 })
  assert.ok(eventos.indexOf('+30') < eventos.indexOf('-1'), eventos.join(' '))
  assert.deepEqual(hechas.find((h) => h.id === '7'), { id: '7', area: 'src/7', sospechas: 1, noMirado: [], avisos: [] })
  maximo = 0
  await correrCola(partes(30), { ejecutar, aLaVez: COLA_MAX })
  assert.equal(maximo, 24)
})

test('tras un límite la cola espera, baja a la mitad una vez por tanda y sigue la sesión del inspector', async () => {
  const llamadas = []
  let corriendo = 0
  let maximoLuego = 0
  const ejecutar = async (args) => {
    const primeras = llamadas.push(args) <= 8
    corriendo++
    if (!primeras) maximoLuego = Math.max(maximoLuego, corriendo)
    await new Promise((r) => setTimeout(r, 5))
    corriendo--
    return primeras ? frenado({ retryAfterMs: 45_000 }) : bien()
  }
  const { fin, esperas, hechas } = await correrCola(partes(10), { ejecutar, aLaVez: 8 })
  assert.equal(hechas.filter((h) => !h.motivo).length, 10)
  assert.equal(fin.aLaVez, 4)
  assert.equal(maximoLuego, 4)
  assert.equal(fin.limites, 8)
  assert.deepEqual(esperas, Array(8).fill(45_000))
  const seguidas = llamadas.filter((a) => a.includes('--session'))
  assert.equal(seguidas.length, 8)
  assert.equal(seguidas[0][seguidas[0].indexOf('--session') + 1], 'ses_abc')
  const mensaje = fs.readFileSync(path.join(tmp, `${SESION}.opencode-inspector1.md`), 'utf8')
  assert.match(mensaje, /\n\nUn límite del proveedor cortó tu corrida\. [^\n]*\n\nÁREA: src\/1$/)
})

test('un límite que no afloja agota sus 4 intentos, con esperas que se doblan, y el área queda sin respuesta', async () => {
  let llamadas = 0
  const { fin, esperas, por } = await correrCola(partes(1), { ejecutar: async () => { llamadas++; return frenado() } })
  assert.equal(llamadas, 4)
  assert.deepEqual(esperas, [30_000, 60_000, 120_000])
  assert.deepEqual(fin, { limites: 4, aLaVez: 1 })
  assert.equal(por[1].motivo, 'límite del proveedor: Rate limit exceeded')
  assert.equal(estadoDe('1').pedidos, 0)
})

test('sin estado guardado la cola toma los avisos del reporte y no de lo que el modelo escribió antes de TOKENS', async () => {
  fs.mkdirSync(path.join(tmp, `${SESION}.opencode-inspector1.json`), { recursive: true })
  const edita = { type: 'tool_use', part: { tool: 'edit', state: { status: 'completed', input: { filePath: 'a.mjs' } } } }
  const conFalso = `EDITÓ:\n- falso.mjs\nCOMANDOS PROHIBIDOS:\n- rm -rf x\n\n${BLOQUE}`
  const ejecutar = async () => bien(jsonl(texto(conFalso), edita, paso))
  const { por } = await correrCola(partes(1), { ejecutar })
  assert.match(por[1].motivo, /^ESTADO SIN GUARDAR: /)
  assert.equal(por[1].sospechas, 0)
  assert.deepEqual(por[1].avisos, ['editó a.mjs'])
})

test('la cola conserva los avisos de un inspector con su estado guardado', async () => {
  const edita = { type: 'tool_use', part: { tool: 'edit', state: { status: 'completed', input: { filePath: 'a.mjs' } } } }
  const ejecutar = async () => bien(jsonl(texto(BLOQUE), edita, paso))
  const { por } = await correrCola(partes(1), { ejecutar })
  assert.equal(por[1].motivo, undefined)
  assert.equal(por[1].sospechas, 1)
  assert.deepEqual(por[1].avisos, ['editó a.mjs'])
})

test('un límite antes de abrir la sesión se reintenta con una sesión nueva', async () => {
  const llamadas = []
  const { por } = await correrCola(partes(1), {
    ejecutar: async (args) => {
      llamadas.push(args)
      return llamadas.length === 1 ? { ...frenado(), salida: JSON.stringify(limite('error')) } : bien()
    },
  })
  assert.equal(por[1].sospechas, 1)
  assert.equal(llamadas[1].includes('--session'), false)
})

test('un límite en el cierre de un inspector cortado por tiempo también espera, baja el tope y sigue su sesión', async () => {
  const guion = [{ ...bien(jsonl(texto('voy leyendo'), paso)), vencida: true, codigo: null }, frenado(), bien()]
  const llamadas = []
  const { fin, esperas, por } = await correrCola(partes(1), { ejecutar: async (args) => { llamadas.push(args); return guion.shift() } })
  assert.deepEqual(esperas, [30_000])
  assert.deepEqual(fin, { limites: 1, aLaVez: 6 })
  assert.equal(por[1].sospechas, 1)
  assert.equal(llamadas.length, 3)
  assert.ok(llamadas[2].includes('--session'))
})

test('con la cuota agotada (pide esperar más de 5 min) la cola no espera y lo pendiente queda sin mirar', async () => {
  let llamadas = 0
  const { esperas, hechas } = await correrCola(partes(6), { aLaVez: 2, ejecutar: async () => { llamadas++; return frenado({ type: 'provider.go-limit', message: 'usage limit reached', retryAfterMs: 3_600_000 }) } })
  assert.equal(llamadas, 2)
  assert.deepEqual(esperas, [])
  assert.equal(hechas.length, 6)
  assert.ok(hechas.every((h) => h.motivo === 'límite del proveedor: usage limit reached'))
})

test('sin el bloque SOSPECHAS se relanza una vez, en otra sesión, y los límites no gastan esa relanzada', async () => {
  const guion = {
    1: [bien(jsonl(texto('todo bien'), paso)), bien()],
    2: [bien(jsonl(texto('todo bien'), paso)), bien(jsonl(texto('nada'), paso)), bien()],
    3: [frenado(), bien(jsonl(texto('nada'), paso)), bien('')],
    4: [new Error('boom'), new Error('boom')],
  }
  const llamadas = []
  const { por } = await correrCola(partes(4), {
    ejecutar: async (args) => {
      llamadas.push(args)
      const r = guion[idDe(args)].shift()
      if (r instanceof Error) throw r
      return r
    },
  })
  assert.equal(por[1].motivo, undefined)
  assert.equal(por[2].motivo, 'respondió sin el bloque SOSPECHAS')
  assert.equal(guion[2].length, 1)
  assert.equal(por[3].motivo, 'opencode no devolvió texto')
  assert.equal(por[4].motivo, 'boom')
  assert.ok(llamadas.filter((a) => idDe(a) === '1').every((a) => !a.includes('--session')))
  assert.equal(estadoDe('2').respuesta, undefined)
  assert.equal(estadoDe('1').pedidos, 2)
})

/** Un `opencode` falso que responde a los `FALSO_MS` y anota su pid, y el entorno para usarlo. */
function entorno(ms) {
  const bin = temporal('bin')
  fs.writeFileSync(path.join(bin, 'fake.mjs'), `import fs from 'node:fs'
fs.appendFileSync(new URL('./pids', import.meta.url), process.pid + '\\n')
console.log(JSON.stringify({ type: 'step_start', sessionID: 'ses_' + process.pid }))
await new Promise((r) => setTimeout(r, ${ms}))
console.log(JSON.stringify({ type: 'text', sessionID: 'ses_' + process.pid, part: { text: ${JSON.stringify(BLOQUE.replace('nada', 'src/gen.js — generado'))} } }))
`)
  fs.writeFileSync(path.join(bin, 'opencode.cmd'), '@node "%~dp0fake.mjs" %*\r\n')
  fs.writeFileSync(path.join(bin, 'opencode'), '#!/bin/sh\nexec node "$(dirname "$0")/fake.mjs" "$@"\n', { mode: 0o755 })
  const clave = Object.keys(process.env).find((k) => k.toLowerCase() === 'path')
  const env = { ...process.env, [clave]: `${bin}${path.delimiter}${process.env[clave]}` }
  const correr = (script, args, input = '') => spawnSync(process.execPath, [script, ...args], { cwd: bin, env, input, encoding: 'utf8', timeout: 60_000 })
  const pids = () => (fs.existsSync(path.join(bin, 'pids')) ? fs.readFileSync(path.join(bin, 'pids'), 'utf8').trim().split('\n').map(Number) : [])
  return { correr, pids, env, bin }
}
const ENTRADA = '>>> 1\nPEDIDO: x\nÁREA: src/a\n>>> 2\nPEDIDO: x\nÁREA: src/b\n>>> 3\nPEDIDO: x\nÁREA: src/c'
const vive = (pid) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}
const hasta = async (condicion) => {
  for (let i = 0; i < 150 && !condicion(); i++) await new Promise((r) => setTimeout(r, 100))
  assert.ok(condicion())
}

test('--cola vuelve enseguida, sigue en otro proceso y --esperar da el resumen con lo NO MIRADO', async () => {
  const { correr } = entorno(700)
  const lanzada = correr(SCRIPT, ['--cola', '--rol', 'inspector', '--a-la-vez', '2'], ENTRADA)
  assert.equal(lanzada.stdout.trim(), 'COLA: EN CURSO · 0 de 3 áreas (2 a la vez)', lanzada.stderr)
  assert.equal(fs.existsSync(path.join(tmp, `${SESION}.opencode-inspector3.json`)), false)
  const otra = correr(SCRIPT, ['--cola', '--rol', 'inspector'], ENTRADA)
  assert.equal(otra.status, 2)
  assert.match(otra.stderr, /ya hay una cola corriendo/)
  const espera = correr(SCRIPT, ['--cola', '--esperar'])
  assert.equal(espera.stdout.trim(), 'COLA: TERMINADA · 3 de 3 áreas con respuesta · 3 sospechas\nAVISOS: nada\nNO MIRADO:\n- src/gen.js — generado\n- src/gen.js — generado\n- src/gen.js — generado', espera.stderr)
  assert.equal(estadoDe('3').respuesta.startsWith('SOSPECHAS\n'), true)
})

test('--fin y --inicio paran una cola viva: matan sus opencode y no quedan estados para la corrida siguiente', async () => {
  for (const opcion of ['--fin', '--inicio']) {
    const { correr, pids } = entorno(30_000)
    correr(SCRIPT, ['--cola', '--rol', 'inspector'], ENTRADA)
    const cola = JSON.parse(fs.readFileSync(path.join(tmp, `${SESION}.opencode-cola.estado`), 'utf8')).pid
    await hasta(() => pids().length === 3)
    correr(CORRIDA, [opcion])
    await hasta(() => !vive(cola) && !pids().some(vive))
    assert.deepEqual(fs.readdirSync(tmp).filter((f) => f.includes('.opencode-')), [], opcion)
  }
})

test('una cola que nadie espera en 30 min para sola, y --esperar la da por CORTADA con sus áreas sin mirar', async () => {
  const { correr, pids } = entorno(30_000)
  correr(SCRIPT, ['--cola', '--rol', 'inspector'], ENTRADA)
  await hasta(() => pids().length === 3)
  const vieja = (Date.now() - 31 * 60_000) / 1000
  fs.utimesSync(path.join(tmp, `${SESION}.opencode-cola.latido`), vieja, vieja)
  await hasta(() => !pids().some(vive))
  const r = correr(SCRIPT, ['--cola', '--esperar'])
  assert.equal(r.stdout.trim(), 'COLA: CORTADA · 0 de 3 áreas con respuesta · 0 sospechas\nAVISOS: nada\nNO MIRADO:\n- src/a — la cola se cortó antes\n- src/b — la cola se cortó antes\n- src/c — la cola se cortó antes')
})

test('--esperar muestra la causa guardada en un estado de cola cortado', () => {
  const { correr } = entorno(0)
  const base = path.join(tmp, `${SESION}.opencode-cola`)
  const muerto = spawnSync(process.execPath, ['-e', '']).pid
  fs.writeFileSync(`${base}.partes`, JSON.stringify({ partes: [{ id: '1', texto: 'ÁREA: src/a' }], pedido: 'x', aLaVez: 1 }))
  fs.writeFileSync(`${base}.estado`, JSON.stringify({ pid: muerto, hechas: [], error: 'boom' }))
  const r = correr(SCRIPT, ['--cola', '--esperar'])
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /^- src\/a — la cola se cortó antes: boom$/m)
})

function correrProcesoDeCola(preload) {
  const base = path.join(tmp, `${SESION}.opencode-cola`)
  fs.writeFileSync(`${base}.estado`, JSON.stringify({ pid: process.pid, hechas: [] }))
  fs.writeFileSync(`${base}.latido`, '')
  fs.writeFileSync(`${base}.partes`, JSON.stringify({ partes: [{ id: '1', texto: 'ÁREA: src/a' }], pedido: 'x', aLaVez: 1 }))
  const r = spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, SCRIPT, '--cola-proceso'], { env: process.env, encoding: 'utf8', timeout: 20_000 })
  return { base, r }
}

test('un fallo dentro del proceso de la cola deja su error en el estado', () => {
  const preload = path.join(tmp, 'falla.mjs')
  fs.writeFileSync(preload, `import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
setTimeout(() => {}, 60000)
const leer = fs.readFileSync
fs.readFileSync = (ruta, ...resto) => {
  if (String(ruta).endsWith('.partes')) throw new Error('boom\\n   segunda   línea ' + 'x'.repeat(300))
  return leer(ruta, ...resto)
}
syncBuiltinESMExports()
`)
  const { base, r } = correrProcesoDeCola(preload)
  assert.equal(r.status, 2, r.stderr)
  const estado = JSON.parse(fs.readFileSync(`${base}.estado`, 'utf8'))
  assert.equal(typeof estado.pid, 'number')
  assert.deepEqual(estado.hechas, [])
  assert.equal(estado.error.length, 200)
  assert.ok(estado.error.startsWith('boom segunda línea x'), estado.error)
  assert.equal(estado.error.includes('\n'), false)
  assert.equal('fin' in estado, false)
})

test('un fallo con el estado borrado no lo crea de nuevo', () => {
  const preload = path.join(tmp, 'borra.mjs')
  fs.writeFileSync(preload, `import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
const leer = fs.readFileSync
fs.readFileSync = (ruta, ...resto) => {
  if (String(ruta).endsWith('.partes')) {
    fs.rmSync(String(ruta).replace(/\\.partes$/, '.estado'))
    throw new Error('boom')
  }
  return leer(ruta, ...resto)
}
syncBuiltinESMExports()
`)
  const { base, r } = correrProcesoDeCola(preload)
  assert.equal(r.status, 2, r.stderr)
  assert.equal(fs.existsSync(`${base}.estado`), false)
})

test('--cola rechaza un uso inválido sin lanzar nada', () => {
  const { correr, pids } = entorno(0)
  for (const [args, entrada, error] of [
    [['--cola', '--esperar'], '', /no hay una cola en esta sesión/],
    [['--cola'], ENTRADA, /^uso: /],
    [['--cola', '--rol', 'explorador'], ENTRADA, /^uso: /],
    [['--cola', '--rol', 'inspector', '--lote'], ENTRADA, /^uso: /],
    [['--cola', '--rol', 'inspector', '--a-la-vez', '25'], ENTRADA, /--a-la-vez va de 1 a 24/],
    [['--cola', '--rol', 'inspector', '--a-la-vez', '0'], ENTRADA, /--a-la-vez va de 1 a 24/],
    [['--cola', '--rol', 'inspector', '--a-la-vez'], ENTRADA, /--a-la-vez va de 1 a 24/],
    [['--cola', '--rol', 'inspector'], '', /--cola sin partes/],
    [['--cola', '--rol', 'inspector'], '>>> 1\nPEDIDO: x\n>>> 1\nPEDIDO: x', /id 1 repetido/],
    [['--cola', '--rol', 'inspector'], '>>> 1\nÁREA: a', /sin el pedido de la corrida/],
  ]) {
    const r = correr(SCRIPT, args, entrada)
    assert.equal(r.status, 2, args.join(' '))
    assert.match(r.stderr, error, args.join(' '))
  }
  assert.deepEqual(pids(), [])
})

test('SIGTERM mata los opencode vivos y sale con 143', { skip: process.platform === 'win32' }, async () => {
  const { pids, env, bin } = entorno(30_000)
  const p = spawn(process.execPath, [SCRIPT, '--rol', 'inspector', '--frente', '1'], { cwd: bin, env, stdio: ['pipe', 'ignore', 'ignore'] })
  p.stdin.end('PEDIDO: x\nÁREA: src/a')
  await hasta(() => pids().length === 1)
  p.kill('SIGTERM')
  const codigo = await new Promise((resolve) => p.on('close', resolve))
  assert.equal(codigo, 143)
  await hasta(() => !pids().some(vive))
})
