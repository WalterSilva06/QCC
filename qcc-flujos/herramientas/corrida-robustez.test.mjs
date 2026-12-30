/** Tests de corrida.mjs: errores de escritura, estados corruptos y límites por cuenta. */
import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { leer, consumoDe, pedidoDe, fallasEnLinea, costosDeCuenta, partesDe } from './corrida.mjs'
import { SCRIPT, RESET_5H, RESET_SEM, lectura, temporal, git, repo, auditoria } from './corrida.comun.mjs'

test('--inicio sin poder escribir en el temporal imprime el resumen con LECTURA: no y --fin no deja registro', () => {
  const dir = repo()
  const carpeta = temporal('inicio-sin-temp')
  const archivo = path.join(carpeta, 'no-es-carpeta.txt')
  fs.writeFileSync(archivo, 'texto\n')
  const env = { ...process.env, QCC_LIMITES: path.join(carpeta, 'sin-snapshot.json'), QCC_IMPL_TMP: archivo, CLAUDE_CODE_SESSION_ID: 'sesion-a', CLAUDE_CONFIG_DIR: path.join(carpeta, 'config'), FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const r = spawnSync(process.execPath, [SCRIPT, '--inicio'], { cwd: dir, env, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stderr, '')
  assert.match(r.stdout, /^LÍMITES: /)
  assert.match(r.stdout, /\nBASE: [0-9a-f]{40}\n/)
  assert.match(r.stdout, /\nMAPA: /)
  assert.match(r.stdout, /\nVERIFICAR/)
  assert.match(r.stdout, /\nREGLAS: /)
  assert.match(r.stdout, /\nMEMORIA: /)
  assert.ok(r.stdout.trim().split('\n').at(-1).startsWith('LECTURA: no ('), r.stdout)
  assert.equal(fs.readFileSync(archivo, 'utf8'), 'texto\n')
  const fin = spawnSync(process.execPath, [SCRIPT, '--fin'], { cwd: dir, env, encoding: 'utf8' })
  assert.equal(fin.status, 0, fin.stderr)
  assert.equal(fin.stderr, '')
  assert.match(fin.stdout, /\(sin lectura inicial\)/)
  assert.equal(fs.existsSync(path.join(carpeta, 'registros', 'impl.jsonl')), false)
})

test('--sospechas con la ruta del archivo como carpeta dice s/d sin traza', () => {
  const { dir, carpeta, tmp, iniciar, agente } = auditoria('sospechas-carpeta')
  iniciar()
  const archivo = path.join(tmp, 'sesion-a.sospechas.md')
  fs.mkdirSync(archivo)
  agente('i1', 'inspector', 'SOSPECHAS\n- a.js:1 · bug — x — y')
  const env = { ...process.env, QCC_LIMITES: path.join(carpeta, 'sin-snapshot.json'), QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-a', CLAUDE_CONFIG_DIR: path.join(carpeta, 'config'), FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const r = spawnSync(process.execPath, [SCRIPT, '--sospechas'], { cwd: dir, env, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stderr, '')
  assert.match(r.stdout.trim(), /^SOSPECHAS EN: s\/d \(/)
})

test('--sospechas sin inspectores con la ruta como carpeta dice s/d sin traza', () => {
  const { dir, carpeta, tmp, iniciar } = auditoria('sospechas-vacias-carpeta')
  iniciar()
  fs.mkdirSync(path.join(tmp, 'sesion-a.sospechas.md'))
  const env = { ...process.env, QCC_LIMITES: path.join(carpeta, 'sin-snapshot.json'), QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-a', CLAUDE_CONFIG_DIR: path.join(carpeta, 'config'), FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const r = spawnSync(process.execPath, [SCRIPT, '--sospechas'], { cwd: dir, env, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stderr, '')
  assert.equal(r.stdout.trim(), 'SOSPECHAS EN: s/d (ningún inspector con el bloque SOSPECHAS)')
})

test('--informe --areas con auditorias como archivo dice SIN ESCRIBIR sin traza', () => {
  const { dir, carpeta, iniciar, agente } = auditoria('informe-sin-carpeta')
  iniciar()
  agente('v1', 'verificador', 'CONTEOS: 0 confirmados · 0 sin confirmar · 0 descartados\n## Descartadas')
  const archivo = path.join(carpeta, 'auditorias')
  fs.writeFileSync(archivo, 'no-es-carpeta\n')
  const env = { ...process.env, QCC_LIMITES: path.join(carpeta, 'sin-snapshot.json'), QCC_IMPL_TMP: path.join(carpeta, 'tmp'), CLAUDE_CODE_SESSION_ID: 'sesion-a', CLAUDE_CONFIG_DIR: path.join(carpeta, 'config'), FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const r = spawnSync(process.execPath, [SCRIPT, '--informe', '--areas'], { cwd: dir, env, encoding: 'utf8', input: '' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stderr, '')
  assert.match(r.stdout, /^INFORME: [^\n]+\nSIN ESCRIBIR: /)
  assert.equal(fs.readFileSync(archivo, 'utf8'), 'no-es-carpeta\n')
})

test('--inicio con una lectura vieja de solo lectura la borra e imprime LECTURA: no', (t) => {
  const dir = repo()
  const carpeta = temporal('inicio-vieja')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const viejo = path.join(tmp, 'sesion-a.json')
  fs.writeFileSync(viejo, '{}')
  fs.chmodSync(viejo, 0o444)
  const env = { ...process.env, QCC_LIMITES: path.join(carpeta, 'sin-snapshot.json'), QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-a', CLAUDE_CONFIG_DIR: path.join(carpeta, 'config'), FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const r = spawnSync(process.execPath, [SCRIPT, '--inicio'], { cwd: dir, env, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stderr, '')
  if (!r.stdout.includes('LECTURA: no (')) {
    fs.chmodSync(viejo, 0o666)
    t.skip('el sistema permite escribir un archivo de solo lectura')
    return
  }
  assert.ok(r.stdout.trim().split('\n').at(-1).startsWith('LECTURA: no ('), r.stdout)
  assert.equal(fs.existsSync(viejo), false)
})

test('--archivos con base inexistente da s/d sin traza', () => {
  const { dir, carpeta, tmp, iniciar } = auditoria('archivos-base-mala')
  iniciar()
  const archivo = path.join(tmp, 'sesion-a.json')
  const ini = JSON.parse(fs.readFileSync(archivo, 'utf8'))
  const base = 'f'.repeat(40)
  ini.base = base
  fs.writeFileSync(archivo, JSON.stringify(ini))
  const env = { ...process.env, QCC_LIMITES: path.join(carpeta, 'sin-snapshot.json'), QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-a', CLAUDE_CONFIG_DIR: path.join(carpeta, 'config'), FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const r = spawnSync(process.execPath, [SCRIPT, '--archivos'], { cwd: dir, env, encoding: 'utf8' })
  assert.equal(r.status, 0)
  assert.equal(r.stderr, '')
  assert.equal(r.stdout.trim(), `ARCHIVOS: s/d (git falló con ${base})`)
})

test('fallasEnLinea une las líneas sin viñetas y da undefined si no hay fallas', () => {
  assert.equal(fallasEnLinea('- falta x\r\n\r\n  * falta y -1\nfalta z'), 'falta x · falta y -1 · falta z')
  assert.equal(fallasEnLinea('ninguna herramienta respondió'), 'ninguna herramienta respondió')
  for (const vacia of [undefined, '', ' \n', 'ninguna', 'Ninguna.', '- ninguna', 'nada', 'ninguna\nninguna']) assert.equal(fallasEnLinea(vacia), undefined, String(vacia))
})

test('--fin suma en roles.opencode el estado de trabajar.mjs de la sesión y lo borra', () => {
  const dir = repo()
  const carpeta = temporal('e2e-opencode')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: path.join(carpeta, 'sin-snapshot.json'), QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-o', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' }).stdout.trim()
  const estado = (frente, pedidos, tokens, costo, rol = 'frente') => fs.writeFileSync(path.join(tmp, `sesion-o.opencode-${frente}.json`), JSON.stringify({ frente, rol, sesion: `ses_${frente}`, archivos: [], correcciones: 0, pedidos, tokens, costo }))
  estado('9', 50, { entrada: 50, leidos: 50, escritos: 50, salida: 50 }, 1)
  correr('--inicio')
  assert.equal(fs.existsSync(path.join(tmp, 'sesion-o.opencode-9.json')), false)
  const t = new Date().toISOString()
  const sub = path.join(proyecto, 'sesion-o', 'subagents')
  fs.mkdirSync(sub, { recursive: true })
  fs.writeFileSync(path.join(proyecto, 'sesion-o.jsonl'), JSON.stringify({ type: 'user', timestamp: t, message: { content: '<command-name>/impl-o:o</command-name>\n<command-args>aplica plan.md</command-args>' } }))
  fs.writeFileSync(path.join(sub, 'agent-t.meta.json'), JSON.stringify({ agentType: 'impl-o:qcc-trabajador' }))
  // Tres trabajadores Opus: el frente 2 y su corrección (mismo FRENTE:) y el frente 3, con el texto en bloques.
  const trabajador = (nombre, content) => {
    fs.writeFileSync(path.join(sub, `${nombre}.meta.json`), JSON.stringify({ agentType: 'impl-o:qcc-trabajador' }))
    fs.writeFileSync(path.join(sub, `${nombre}.jsonl`), JSON.stringify({ type: 'user', timestamp: t, message: { content } }))
  }
  trabajador('agent-t', 'PEDIDO: x\nFRENTE: 2 · b')
  trabajador('agent-t2', 'PEDIDO EN: p.txt\nFRENTE: 2 · b\nANTERIOR: falta el caso vacío')
  trabajador('agent-t3', [{ type: 'text', text: 'PEDIDO: x\nFRENTE: 3 · c' }])
  estado('1', 3, { entrada: 10, leidos: 100, escritos: 5, salida: 7 }, 0.001)
  estado('explorador1', 2, { entrada: 1, leidos: 0, escritos: 0, salida: 3 }, 0.00050000004, 'explorador')
  fs.writeFileSync(path.join(tmp, 'sesion-o.opencode-1.md'), 'encargo')
  fs.writeFileSync(path.join(tmp, 'sesion-o.opencode-pedido.txt'), 'aplica plan.md')
  fs.writeFileSync(path.join(tmp, 'otra.opencode-1.json'), '{}')
  correr('--fin', '--resultado', 'COMPLETO')
  const fila = JSON.parse(fs.readFileSync(path.join(carpeta, 'registros', 'impl.jsonl'), 'utf8'))
  assert.equal(fila.modo, 'opencode')
  assert.deepEqual(fila.roles.opencode, {
    agentes: 2,
    pedidos: 5,
    tokens: { entrada: 11, leidos: 100, escritos: 5, salida: 10 },
    costo: 0.0015,
    roles: {
      frente: { agentes: 1, pedidos: 3, tokens: { entrada: 10, leidos: 100, escritos: 5, salida: 7 }, costo: 0.001 },
      explorador: { agentes: 1, pedidos: 2, tokens: { entrada: 1, leidos: 0, escritos: 0, salida: 3 }, costo: 0.0005 },
    },
    escalados: 2,
  })
  assert.equal(fila.roles.trabajador.agentes, 3)
  assert.deepEqual(fs.readdirSync(tmp), ['otra.opencode-1.json'])
})

test('--fin anota espera y colgado en la fila solo cuando son mayores que 0', () => {
  const dir = repo()
  const carpeta = temporal('e2e-espera')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const registros = path.join(carpeta, 'registros')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-espera', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' }).stdout.trim()
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date(Date.now() - 120_000).toISOString(), 20, 5, reset, reset)))
  correr('--inicio')
  const ini = JSON.parse(fs.readFileSync(path.join(tmp, 'sesion-espera.json'), 'utf8'))
  const despues = new Date(Date.parse(ini.t) + 60_000).toISOString()
  fs.writeFileSync(path.join(proyecto, 'sesion-espera.jsonl'), [
    { type: 'assistant', timestamp: ini.t, message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'q1', name: 'AskUserQuestion', input: {} }], usage: { input_tokens: 1, output_tokens: 2 } } },
    { type: 'user', timestamp: despues, message: { content: [{ type: 'tool_result', tool_use_id: 'q1', content: 'ok' }] } },
    { type: 'user', timestamp: ini.t, message: { content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'Command did not complete within its 60s timeout' }] } },
  ].map((e) => JSON.stringify(e)).join('\n'))
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 600)
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 24, 5, reset, reset)))
  correr('--fin')
  const fila = JSON.parse(fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8'))
  assert.ok(fila.espera > 0, JSON.stringify(fila))
  assert.equal(fila.colgado, 1)
  correr('--inicio')
  fs.writeFileSync(path.join(proyecto, 'sesion-espera.jsonl'), JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { content: 'hola' } }))
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 28, 5, reset, reset)))
  correr('--fin')
  const sin = JSON.parse(fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8').trim().split('\n').at(-1))
  assert.equal('espera' in sin, false)
  assert.equal('colgado' in sin, false)
})

test('costosDeCuenta suma la sesión con sus subagentes y los transcripts de la misma cuenta', () => {
  const config = temporal('costos-cuenta')
  const proyecto = path.join(config, 'projects', 'p')
  fs.mkdirSync(proyecto, { recursive: true })
  const HORA = 3_600_000
  const desde = new Date(Date.now() - HORA).toISOString()
  const hasta = new Date(Date.now() + HORA).toISOString()
  const t = new Date().toISOString()
  const linea = (...eventos) => eventos.map((e) => JSON.stringify(e)).join('\n')
  const duenio = (cuenta) => ({ type: 'session-owner', timestamp: t, accountUuid: cuenta })
  const uso = (id, millones) => ({ type: 'assistant', timestamp: t, message: { id, model: 'claude-opus-5-5', usage: { input_tokens: millones * 1_000_000 } } })
  const sesion = path.join(proyecto, 'sesion-propia.jsonl')
  fs.writeFileSync(sesion, linea(duenio('cuenta-a'), uso('m1', 1)))
  const subagents = path.join(proyecto, 'sesion-propia', 'subagents')
  fs.mkdirSync(subagents, { recursive: true })
  fs.writeFileSync(path.join(subagents, 'agent-1.jsonl'), linea(uso('s1', 0.5)))
  fs.writeFileSync(path.join(proyecto, 'sesion-ajena.jsonl'), linea(duenio('cuenta-a'), uso('a1', 1)))
  fs.writeFileSync(path.join(proyecto, 'sesion-otra.jsonl'), linea(duenio('cuenta-b'), uso('o1', 1)))
  fs.writeFileSync(path.join(proyecto, 'sesion-sin-duenio.jsonl'), linea(uso('x1', 1)))
  const vieja = path.join(proyecto, 'sesion-vieja.jsonl')
  fs.writeFileSync(vieja, linea(duenio('cuenta-a'), uso('v1', 1)))
  const antiguo = (Date.now() - 2 * HORA) / 1000
  fs.utimesSync(vieja, antiguo, antiguo)
  // Opus: 4 USD por millón de entrada → propia 4 + 2 = 6, ajena 4 → total 10.
  assert.deepEqual(costosDeCuenta(config, sesion, desde, hasta), { propio: 6, total: 10 })
})

test('costosDeCuenta salta una carpeta de projects ilegible y suma las demás', () => {
  const config = temporal('costos-ilegible')
  const projects = path.join(config, 'projects')
  const t = new Date().toISOString()
  const transcript = (carpeta, id) => {
    fs.mkdirSync(path.join(projects, carpeta), { recursive: true })
    const archivo = path.join(projects, carpeta, `${id}.jsonl`)
    fs.writeFileSync(archivo, [
      { type: 'session-owner', timestamp: t, accountUuid: 'cuenta-a' },
      { type: 'assistant', timestamp: t, message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 1_000_000 } } },
    ].map((e) => JSON.stringify(e)).join('\n'))
    return archivo
  }
  // La ilegible queda entre las otras dos en el orden de lectura.
  transcript('a', 'ajena')
  transcript('b', 'ilegible')
  const sesion = transcript('c', 'propia')
  const original = fs.readdirSync
  const leer = mock.method(fs, 'readdirSync', (ruta, ...resto) => {
    if (ruta === path.join(projects, 'b')) throw new Error('EACCES')
    return original(ruta, ...resto)
  })
  try {
    const HORA = 3_600_000
    assert.deepEqual(costosDeCuenta(config, sesion, new Date(Date.now() - HORA).toISOString(), new Date(Date.now() + HORA).toISOString()), { propio: 4, total: 8 })
  } finally {
    leer.mock.restore()
  }
})

test('partesDe reparte el aumento por costo propio y omite las ventanas sin dato o sin costo ajeno', () => {
  assert.deepEqual(partesDe('5h +28 %', { propio: 1, total: 8 }), { five_hour: 3.5 })
  assert.deepEqual(partesDe('5h ≥+25 %', { propio: 1, total: 2 }), { five_hour: 12.5 })
  assert.equal(partesDe('5h +28 %', { propio: 7.7, total: 8 }), undefined)
  assert.deepEqual(partesDe('5h +28 % · sem ≥+4 %', { propio: 1, total: 8 }), { five_hour: 3.5, seven_day: 0.5 })
  assert.equal(partesDe('5h s/d', { propio: 1, total: 8 }), undefined)
  assert.deepEqual(partesDe('sem ≈+4 %', { propio: 1, total: 4 }), { seven_day: 1 })
  assert.equal(partesDe('5h +28 %', { propio: 0, total: 0 }), undefined)
})

test('--fin anota la parte propia y la cuenta cuando hay gasto ajeno de la misma cuenta', () => {
  const dir = temporal('e2e-parte-repo')
  const carpeta = temporal('e2e-parte')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const registros = path.join(carpeta, 'registros')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-parte', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' }).stdout.trim()
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  correr('--inicio')
  assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'sesion-parte.json'), 'utf8')).cuenta, config)
  const t = new Date().toISOString()
  const linea = (...eventos) => eventos.map((e) => JSON.stringify(e)).join('\n')
  const duenio = { type: 'session-owner', timestamp: t, accountUuid: 'cuenta-a' }
  const uso = (id, millones) => ({ type: 'assistant', timestamp: t, message: { id, model: 'claude-opus-5-5', usage: { input_tokens: millones * 1_000_000 } } })
  fs.writeFileSync(path.join(proyecto, 'sesion-parte.jsonl'), linea(duenio, uso('m1', 1)))
  fs.writeFileSync(path.join(proyecto, 'sesion-ajena.jsonl'), linea(duenio, uso('a1', 2)))
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 48, 5, reset, reset)))
  const salida = correr('--fin')
  assert.match(salida, /^LÍMITES: 5h \+9,3 % \(de \+28 % de la cuenta\) · sem \+0 % \(de \+0 % de la cuenta\)$/)
  const fila = JSON.parse(fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8'))
  assert.equal(fila.cuenta, config)
  assert.deepEqual(fila.parte, { five_hour: 9.3, seven_day: 0 })
  assert.equal(fila.limites, '5h +28 % · sem +0 %')
  assert.equal(fila.limites.includes('(de '), false)
})

test('costosDeCuenta reparte entre ocho transcripts de la misma cuenta', () => {
  const config = temporal('costos-ocho')
  const proyecto = path.join(config, 'projects', 'p')
  fs.mkdirSync(proyecto, { recursive: true })
  const HORA = 3_600_000
  const desde = new Date(Date.now() - HORA).toISOString()
  const hasta = new Date(Date.now() + HORA).toISOString()
  const t = new Date().toISOString()
  const linea = (...eventos) => eventos.map((e) => JSON.stringify(e)).join('\n')
  const duenio = { type: 'session-owner', timestamp: t, accountUuid: 'cuenta-a' }
  const uso = (id) => ({ type: 'assistant', timestamp: t, message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 250_000 } } })
  for (let i = 0; i < 8; i++) fs.writeFileSync(path.join(proyecto, `sesion-${i}.jsonl`), linea(duenio, uso(`m${i}`)))
  const sesion = path.join(proyecto, 'sesion-0.jsonl')
  assert.deepEqual(costosDeCuenta(config, sesion, desde, hasta), { propio: 1, total: 8 })
})

test('--fin deja la línea de límites sin parte y anota la cuenta cuando no hay gasto ajeno', () => {
  const dir = temporal('e2e-sin-ajeno-repo')
  const carpeta = temporal('e2e-sin-ajeno')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const registros = path.join(carpeta, 'registros')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-sola', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' }).stdout.trim()
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  correr('--inicio')
  const t = new Date().toISOString()
  fs.writeFileSync(path.join(proyecto, 'sesion-sola.jsonl'), [
    { type: 'session-owner', timestamp: t, accountUuid: 'cuenta-a' },
    { type: 'assistant', timestamp: t, message: { id: 'm1', model: 'claude-opus-5-5', usage: { input_tokens: 1_000_000 } } },
  ].map((e) => JSON.stringify(e)).join('\n'))
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 24, 5, reset, reset)))
  assert.equal(correr('--fin'), 'LÍMITES: 5h +4 % · sem +0 %')
  const fila = JSON.parse(fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8'))
  assert.equal(fila.cuenta, config)
  assert.equal('parte' in fila, false)
  assert.equal(fila.limites, '5h +4 % · sem +0 %')
})

test('consumoDe ignora líneas corruptas del transcript y conserva las sanas', () => {
  const sesion = path.join(temporal('consumo-corrupto'), 's.jsonl')
  const comando = { type: 'user', timestamp: '2026-11-14T01:00:00Z', message: { content: '<command-name>/impl-n:n</command-name>\n<command-args>-p arregla el login</command-args>' } }
  const uso = { type: 'assistant', timestamp: '2026-11-14T01:00:05Z', message: { id: 'm1', model: 'claude-opus-5-5', usage: { input_tokens: 1, cache_read_input_tokens: 100, cache_creation_input_tokens: 10, output_tokens: 5 } } }
  fs.writeFileSync(sesion, ['null', '7', JSON.stringify(comando), JSON.stringify(uso), '{"type":"assist'].join('\n'))
  const r = consumoDe(sesion, '2026-11-14T01:00:00.500Z', '2026-11-14T02:00:00Z')
  assert.equal(r.pedido, '-p arregla el login')
  assert.equal(r.modo, 'normal')
  assert.deepEqual(r.roles.sesion, { agentes: 0, pedidos: 1, modelos: { 'claude-opus-5-5': 1 }, tokens: { entrada: 1, leidos: 100, escritos: 10, salida: 5 } })
})

test('costosDeCuenta ignora líneas corruptas y da ceros sin dueño o sin projects', () => {
  const config = temporal('costos-corrupto')
  const proyecto = path.join(config, 'projects', 'p')
  fs.mkdirSync(proyecto, { recursive: true })
  const HORA = 3_600_000
  const desde = new Date(Date.now() - HORA).toISOString()
  const hasta = new Date(Date.now() + HORA).toISOString()
  const t = new Date().toISOString()
  const duenio = { type: 'session-owner', timestamp: t, accountUuid: 'cuenta-a' }
  const uso = (id, millones) => ({ type: 'assistant', timestamp: t, message: { id, model: 'claude-opus-5-5', usage: { input_tokens: millones * 1_000_000 } } })
  const linea = (...eventos) => eventos.map((e) => JSON.stringify(e)).join('\n')
  const corrupta = (...eventos) => ['null', '7', ...eventos.map((e) => JSON.stringify(e)), '{"type":"assist'].join('\n')
  const sesion = path.join(proyecto, 'sesion-propia.jsonl')
  const ajena = path.join(proyecto, 'sesion-ajena.jsonl')
  fs.writeFileSync(sesion, linea(duenio, uso('m1', 1)))
  fs.writeFileSync(ajena, linea(duenio, uso('a1', 0.5)))
  const sin = costosDeCuenta(config, sesion, desde, hasta)
  assert.deepEqual(sin, { propio: 4, total: 6 })
  fs.writeFileSync(sesion, corrupta(duenio, uso('m1', 1)))
  fs.writeFileSync(ajena, corrupta(duenio, uso('a1', 0.5)))
  const con = costosDeCuenta(config, sesion, desde, hasta)
  assert.deepEqual(con, sin)
  assert.ok(con.total > con.propio && con.propio > 0)
  fs.writeFileSync(sesion, corrupta(uso('m1', 1)))
  assert.deepEqual(costosDeCuenta(config, sesion, desde, hasta), { propio: 0, total: 0 })
  const fuera = path.join(config, 'fuera.jsonl')
  fs.writeFileSync(fuera, linea(duenio, uso('m2', 1)))
  fs.rmSync(path.join(config, 'projects'), { recursive: true, force: true })
  assert.deepEqual(costosDeCuenta(config, fuera, desde, hasta), { propio: 0, total: 0 })
})

test('costosDeCuenta conserva la parte propia y el total finitos con un transcript ajeno de cifras no numéricas', () => {
  const config = temporal('costos-cifras')
  const proyecto = path.join(config, 'projects', 'p')
  fs.mkdirSync(proyecto, { recursive: true })
  const HORA = 3_600_000
  const desde = new Date(Date.now() - HORA).toISOString()
  const hasta = new Date(Date.now() + HORA).toISOString()
  const t = new Date().toISOString()
  const duenio = { type: 'session-owner', timestamp: t, accountUuid: 'cuenta-a' }
  const uso = (id, usage) => ({ type: 'assistant', timestamp: t, message: { id, model: 'claude-opus-5-5', usage } })
  const linea = (...eventos) => eventos.map((e) => JSON.stringify(e)).join('\n')
  const sesion = path.join(proyecto, 'sesion-propia.jsonl')
  fs.writeFileSync(sesion, linea(duenio, uso('m1', { input_tokens: 1_000_000 })))
  const solo = costosDeCuenta(config, sesion, desde, hasta)
  assert.deepEqual(solo, { propio: 4, total: 4 })
  const todos = (valor) => ({ input_tokens: valor, cache_read_input_tokens: valor, cache_creation_input_tokens: valor, output_tokens: valor, cache_creation: { ephemeral_1h_input_tokens: valor } })
  fs.writeFileSync(path.join(proyecto, 'sesion-ajena.jsonl'), linea(duenio, uso('a1', todos('x')), uso('a2', todos({}))))
  const con = costosDeCuenta(config, sesion, desde, hasta)
  assert.deepEqual(con, { propio: 4, total: 4 })
  assert.ok(Number.isFinite(con.propio) && Number.isFinite(con.total))
})

test('pedidoDe lee el pedido aunque el transcript traiga líneas corruptas', () => {
  const carpeta = temporal('pedido-corrupto')
  const cwd = path.join(carpeta, 'repo')
  const proyecto = path.join(carpeta, 'config', 'projects', path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const previo = Object.fromEntries(['QCC_IMPL_TMP', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CONFIG_DIR'].map((k) => [k, process.env[k]]))
  Object.assign(process.env, { QCC_IMPL_TMP: carpeta, CLAUDE_CODE_SESSION_ID: 'sesion-pc', CLAUDE_CONFIG_DIR: path.join(carpeta, 'config') })
  try {
    const t = '2026-11-14T01:00:00Z'
    fs.writeFileSync(path.join(carpeta, 'sesion-pc.json'), JSON.stringify({ t, cwd }))
    const comando = { type: 'user', timestamp: t, message: { content: '<command-name>/impl-o:o</command-name>\n<command-args>-p cambia a.mjs</command-args>' } }
    fs.writeFileSync(path.join(proyecto, 'sesion-pc.jsonl'), ['null', '7', JSON.stringify(comando), '{"type":"assist'].join('\n'))
    assert.equal(pedidoDe(), 'cambia a.mjs')
  } finally {
    for (const [k, v] of Object.entries(previo)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})

/**
 * Prepara una sesión de opencode con estados crudos `{ id: contenido }` en tmp, corre `--inicio` y
 * `--fin --resultado COMPLETO`, y devuelve su código y salida, las filas de impl.jsonl y la carpeta tmp.
 */
function finOpencode(estados) {
  const dir = repo()
  const carpeta = temporal('e2e-opencode')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: path.join(carpeta, 'sin-snapshot.json'), QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-oc', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' })
  const t = new Date().toISOString()
  const sub = path.join(proyecto, 'sesion-oc', 'subagents')
  fs.mkdirSync(sub, { recursive: true })
  fs.writeFileSync(path.join(proyecto, 'sesion-oc.jsonl'), JSON.stringify({ type: 'user', timestamp: t, message: { content: '<command-name>/impl-o:o</command-name>\n<command-args>aplica plan.md</command-args>' } }))
  fs.writeFileSync(path.join(sub, 'agent-t.meta.json'), JSON.stringify({ agentType: 'impl-o:qcc-trabajador' }))
  fs.writeFileSync(path.join(sub, 'agent-t.jsonl'), JSON.stringify({ type: 'user', timestamp: t, message: { content: 'PEDIDO: x\nFRENTE: 1 · a' } }))
  correr('--inicio')
  for (const [id, contenido] of Object.entries(estados)) fs.writeFileSync(path.join(tmp, `sesion-oc.opencode-${id}.json`), contenido)
  const fin = correr('--fin', '--resultado', 'COMPLETO')
  const ruta = path.join(carpeta, 'registros', 'impl.jsonl')
  const filas = fs.existsSync(ruta) ? fs.readFileSync(ruta, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []
  return { codigo: fin.status, salida: fin.stdout.trim(), filas, tmp }
}

test('--fin ignora estados de opencode corruptos, anota el sano y borra los tres', () => {
  const estados = {
    nul: 'null',
    roto: '{',
    sano: JSON.stringify({ frente: '1', rol: 'frente', sesion: 'ses_f1', archivos: [], correcciones: 0, pedidos: 3, tokens: { entrada: 10, leidos: 100, escritos: 5, salida: 7 }, costo: 0.001 }),
  }
  const { salida, filas, tmp } = finOpencode(estados)
  assert.match(salida, /^LÍMITES: /)
  assert.doesNotMatch(salida, /REGISTRO: no/)
  assert.equal(filas.length, 1)
  const fila = filas[0]
  assert.equal(fila.roles.opencode.pedidos, 3)
  assert.equal(fila.roles.opencode.agentes, 1)
  for (const frente of Object.keys(estados)) assert.equal(fs.existsSync(path.join(tmp, `sesion-oc.opencode-${frente}.json`)), false)
})

test('--fin no cae ni ensucia la fila con cifras o rol inválidos en los estados de opencode', () => {
  const { codigo, salida, filas, tmp } = finOpencode({
    sano: JSON.stringify({ frente: '1', rol: 'frente', pedidos: 3, tokens: { entrada: 10, leidos: 100, escritos: 5, salida: 7 }, costo: 0.001 }),
    constructor: JSON.stringify({ rol: 'constructor', pedidos: '2', tokens: { entrada: '9', leidos: null }, costo: 'x' }),
    rol7: JSON.stringify({ rol: 7, tokens: 7 }),
    lista: '[]',
  })
  assert.equal(codigo, 0)
  assert.match(salida, /^LÍMITES: /)
  assert.doesNotMatch(salida, /REGISTRO: no/)
  assert.equal(filas.length, 1)
  const opencode = filas[0].roles.opencode
  assert.equal(opencode.pedidos, 3)
  assert.deepEqual(opencode.tokens, { entrada: 10, leidos: 100, escritos: 5, salida: 7 })
  assert.equal(opencode.costo, 0.001)
  assert.equal(opencode.roles.frente.pedidos, 3)
  assert.deepEqual(fs.readdirSync(tmp), [])
})

test('--inicio --descartes descarta filas corruptas y conserva solo la sana', () => {
  const { dir, carpeta, tmp, correr } = auditoria('descartes-corruptas')
  const ruta = path.join(carpeta, 'auditorias', path.basename(dir), 'descartes.jsonl')
  fs.mkdirSync(path.dirname(ruta), { recursive: true })
  const hash = git(dir, 'hash-object', 'a.txt')
  const filas = [
    'null',
    '{}',
    JSON.stringify({ texto: 'x', archivos: {} }),
    JSON.stringify({ texto: 'y' }),
    JSON.stringify({ texto: 'z', archivos: null }),
    JSON.stringify({ archivos: { 'a.txt': hash } }),
    '{"texto":"truncada"',
    JSON.stringify({ texto: 'sana', archivos: { 'a.txt': hash } }),
  ]
  fs.writeFileSync(ruta, filas.join('\n') + '\n')
  const archivo = path.join(tmp, 'sesion-a.descartes.md')
  const salida = correr(['--inicio', '--descartes'])
  assert.ok(salida.endsWith(`\nDESCARTES: ${archivo} (1)`), salida)
  assert.equal(fs.readFileSync(archivo, 'utf8'), '- sana\n')
})

test('leer da snapshot roto con null o lista, sin snapshot con JSON truncado y omite la ventana con pct no numérico', () => {
  const archivo = path.join(temporal('leer-corrupto'), 'qcc-limites.json')
  const ahora = Date.parse('2026-11-14T01:00:00Z')
  const reciente = '2026-11-14T00:59:00Z'
  for (const contenido of ['null', '[]']) {
    fs.writeFileSync(archivo, contenido)
    assert.equal(leer(archivo, ahora).sinDato, 'snapshot roto')
  }
  fs.writeFileSync(archivo, '{"t":"2026-11-14T00:59:00Z","five_ho')
  assert.equal(leer(archivo, ahora).sinDato, 'sin snapshot del panel')
  fs.writeFileSync(archivo, JSON.stringify({ t: reciente, five_hour: { pct: '40', resetsAt: RESET_5H }, seven_day: { pct: 10, resetsAt: RESET_SEM } }))
  const r = leer(archivo, ahora)
  assert.equal(r.five_hour, undefined)
  assert.deepEqual(r.seven_day, { pct: 10, resetsAt: RESET_SEM })
})

test('consumoDe sin transcript da tokens en cero, pedido vacío y modo s/d', () => {
  const sesion = path.join(temporal('consumo-sin'), 'no-esta.jsonl')
  const r = consumoDe(sesion, '2026-11-14T01:00:00Z', '2026-11-14T02:00:00Z')
  assert.equal(r.pedido, '')
  assert.equal(r.modo, 's/d')
  assert.deepEqual(r.roles.sesion, { agentes: 0, pedidos: 0, tokens: { entrada: 0, leidos: 0, escritos: 0, salida: 0 } })
})
