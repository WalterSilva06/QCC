/** Tests de corrida.mjs: --inicio y --fin, transcripts y memoria. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { mapaDe, arbolActual, pedidoDe, carpetaDeSesion, memoriaDe, prefijoOpencode } from './corrida.mjs'
import { SCRIPT, IMPL, lectura, temporal, repo } from './corrida.comun.mjs'

test('--inicio imprime lo que la skill usa y --fin anota la corrida y borra la lectura', () => {
  const dir = repo()
  fs.mkdirSync(path.join(dir, '.claude'))
  fs.writeFileSync(path.join(dir, '.claude', 'qcc-implementador.json'), JSON.stringify({ verificar: [{ nombre: 'test', cmd: 'node --test' }] }))
  const carpeta = temporal('e2e')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(path.join(proyecto, 'memory'), { recursive: true })
  fs.writeFileSync(path.join(proyecto, 'memory', 'MEMORY.md'), '- [x](x.md)\n')
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const registros = path.join(carpeta, 'registros')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const huerfana = path.join(tmp, 'cortada.json')
  fs.writeFileSync(huerfana, '{}')
  const dosDias = (Date.now() - 2 * 86_400_000) / 1000
  fs.utimesSync(huerfana, dosDias, dosDias)
  const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-1', CLAUDE_EFFORT: 'high', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' }).stdout.trim()
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  const salida = correr('--inicio').split('\n')
  assert.equal(salida[0], 'LÍMITES: 5h 20 % · sem 5 %')
  assert.match(salida[1], /^BASE: [0-9a-f]{40}$/)
  assert.ok(salida.includes('- ./ — 3 (3 archivos)'), salida.join('\n'))
  assert.ok(salida.includes('- test: `node --test`'))
  assert.ok(salida.includes('REGLAS: ninguna'))
  assert.equal(salida.at(-1), `MEMORIA: ${path.join(proyecto, 'memory', 'MEMORY.md')}`)
  assert.equal(fs.existsSync(huerfana), false)
  const t = new Date().toISOString()
  fs.writeFileSync(path.join(proyecto, 'sesion-1.jsonl'), [
    { type: 'user', timestamp: t, message: { content: '<command-name>/impl-n:n</command-name>\n<command-args>-p cambia algo</command-args>' } },
    { type: 'assistant', timestamp: t, message: { id: 'm1', model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 9 } } },
  ].map((e) => JSON.stringify(e)).join('\n'))
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 24, 5, reset, reset)))
  assert.equal(correr('--fin', '--resultado', 'COMPLETO'), 'LÍMITES: 5h +4 % · sem +0 %')
  assert.deepEqual(fs.readdirSync(tmp), [])
  const fila = JSON.parse(fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8'))
  assert.equal(fila.version, IMPL[0].version)
  assert.ok(fila.minutos >= 0 && fila.minutos < 1, String(fila.minutos))
  assert.equal(fila.pedido, '-p cambia algo')
  assert.equal(fila.modo, 'normal')
  assert.equal(fila.esfuerzo, 'high')
  assert.equal(fila.resultado, 'COMPLETO')
  assert.equal(fila.limites, '5h +4 % · sem +0 %')
  assert.ok(fila.edad.inicio >= 0 && fila.edad.inicio < 60 && fila.edad.fin >= 0 && fila.edad.fin < 60, JSON.stringify(fila.edad))
  assert.deepEqual(fila.roles.sesion.tokens, { entrada: 1, leidos: 0, escritos: 0, salida: 9 })
  assert.deepEqual(fila.roles.sesion.modelos, { 'claude-opus-5-5': 1 })
  assert.equal(fila.roles.opencode, undefined)
  assert.equal('fallas' in fila, false)
  assert.equal(correr('--fin'), 'LÍMITES: 5h s/d · sem s/d (sin lectura inicial)')
  const ultima = () => JSON.parse(fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8').trim().split('\n').at(-1))
  // Por stdin: como argumento, Git Bash reescribe como ruta lo que empieza con `/` o trae `=/`.
  const conFallas = (input, ...args) => spawnSync(process.execPath, [SCRIPT, '--fin', ...args, '--fallas'], { cwd: dir, env, encoding: 'utf8', input })
  correr('--inicio')
  conFallas('/commit no existe: usé $HOME "x"\n- ruta=/c/foo no está, \'corrí\' --arbol de más\n', '--resultado', 'DETENIDO')
  assert.equal(ultima().resultado, 'DETENIDO')
  assert.equal(ultima().fallas, '/commit no existe: usé $HOME "x" · ruta=/c/foo no está, \'corrí\' --arbol de más')
  for (const vacia of ['ninguna\n', '']) {
    correr('--inicio')
    conFallas(vacia)
    assert.equal(ultima().resultado, 's/d')
    assert.equal('fallas' in ultima(), false)
  }
})

/** Un repo y los temporales de una corrida `--inicio`/`--fin` aislados; `correr` devuelve stdout sin recortar. */
function corridaAislada(nombre) {
  const dir = repo()
  const carpeta = temporal(nombre)
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const config = path.join(carpeta, 'config')
  const tmp = path.join(carpeta, 'tmp')
  const registros = path.join(carpeta, 'registros')
  fs.mkdirSync(config)
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-1', CLAUDE_EFFORT: 'high', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' }).stdout
  return { snapshot, registros, correr }
}

test('--fin explica el motivo cuando no hay snapshot en ninguna de las dos lecturas', () => {
  const { registros, correr } = corridaAislada('e2e-sin-snapshot')
  correr('--inicio')
  const salida = correr('--fin', '--resultado', 'COMPLETO')
  assert.equal(salida.trimEnd(), 'LÍMITES: 5h s/d · sem s/d (sin snapshot del panel)')
  const fila = JSON.parse(fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8'))
  assert.equal(fila.limites, '5h s/d · sem s/d')
})

test('--fin explica el motivo de la lectura inicial cuando el snapshot llega antes del cierre', () => {
  const { snapshot, correr } = corridaAislada('e2e-snapshot-tarde')
  const inicio = correr('--inicio')
  assert.equal(inicio.split(/\r?\n/)[0], 'LÍMITES: s/d (sin snapshot del panel)')
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  assert.equal(correr('--fin').trimEnd(), 'LÍMITES: 5h s/d · sem s/d (al empezar, sin snapshot del panel)')
})

test('--fin no agrega motivo si las dos ventanas se reiniciaron con dato en las dos lecturas', () => {
  const { snapshot, correr } = corridaAislada('e2e-reiniciadas')
  const reset = new Date(Date.now() - 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  correr('--inicio')
  assert.equal(correr('--fin').trimEnd(), 'LÍMITES: 5h s/d · sem s/d')
})

test('--fin con snapshot viejo al empezar y fresco al cerrar marca ≈+ y no lleva motivo', () => {
  const { snapshot, correr } = corridaAislada('e2e-viejo-fresco')
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  const viejo = new Date(Date.now() - 20 * 60_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(viejo, 20, 5, reset, reset)))
  correr('--inicio')
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 24, 7, reset, reset)))
  assert.equal(correr('--fin').trimEnd(), 'LÍMITES: 5h ≈+4 % · sem ≈+2 %')
})

test('prefijoOpencode usa el id de la sesión y sin-sesion si falta o trae otros caracteres', () => {
  const tmp = temporal('prefijo')
  const previo = Object.fromEntries(['QCC_IMPL_TMP', 'CLAUDE_CODE_SESSION_ID'].map((k) => [k, process.env[k]]))
  process.env.QCC_IMPL_TMP = tmp
  try {
    process.env.CLAUDE_CODE_SESSION_ID = 'sesion_1-a'
    assert.equal(prefijoOpencode(), path.join(tmp, 'sesion_1-a.opencode-'))
    for (const id of ['../fuera', 'a/b', 'a\\b', 'con espacio', '']) {
      process.env.CLAUDE_CODE_SESSION_ID = id
      assert.equal(prefijoOpencode(), path.join(tmp, 'sin-sesion.opencode-'), JSON.stringify(id))
    }
    delete process.env.CLAUDE_CODE_SESSION_ID
    assert.equal(prefijoOpencode(), path.join(tmp, 'sin-sesion.opencode-'))
  } finally {
    for (const [k, v] of Object.entries(previo)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})

test('--inicio y --fin con un id de sesión que es una ruta no escriben ni borran fuera del temporal', () => {
  const dir = repo()
  const carpeta = temporal('sesion-ruta')
  const tmp = path.join(carpeta, 'tmp')
  const config = path.join(carpeta, 'config')
  const registros = path.join(carpeta, 'registros')
  fs.mkdirSync(tmp)
  fs.mkdirSync(config)
  fs.mkdirSync(registros)
  const ajeno = path.join(carpeta, 'fuera.json')
  fs.writeFileSync(ajeno, 'ajeno')
  const env = { ...process.env, QCC_LIMITES: path.join(carpeta, 'no-existe.json'), QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: '../fuera', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' })
  const inicio = correr('--inicio')
  assert.equal(inicio.status, 0, inicio.stderr)
  const estado = path.join(tmp, 'sin-sesion.json')
  assert.equal(fs.existsSync(estado), true)
  assert.equal(fs.readFileSync(ajeno, 'utf8'), 'ajeno')
  const fin = correr('--fin', '--resultado', 'COMPLETO')
  assert.equal(fin.status, 0, fin.stderr)
  assert.equal(fs.existsSync(estado), false)
  assert.equal(fs.readFileSync(ajeno, 'utf8'), 'ajeno')
  const filas = fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8').trim().split('\n')
  assert.equal(filas.length, 1)
})

test('pedidoDe halla el transcript en otra carpeta de projects cuando el cwd no la tiene', () => {
  const carpeta = temporal('pedido-otra-carpeta')
  const cwd = path.join(carpeta, 'repo', 'sub')
  const config = path.join(carpeta, 'config')
  const otra = path.join(config, 'projects', 'A')
  fs.mkdirSync(otra, { recursive: true })
  const previo = Object.fromEntries(['QCC_IMPL_TMP', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CONFIG_DIR'].map((k) => [k, process.env[k]]))
  Object.assign(process.env, { QCC_IMPL_TMP: carpeta, CLAUDE_CODE_SESSION_ID: 'sesion-otra', CLAUDE_CONFIG_DIR: config })
  try {
    const t = '2026-11-14T01:00:00Z'
    fs.writeFileSync(path.join(carpeta, 'sesion-otra.json'), JSON.stringify({ t, cwd }))
    fs.writeFileSync(path.join(otra, 'sesion-otra.jsonl'), JSON.stringify({ type: 'user', timestamp: t, message: { content: '<command-name>/impl-n:n</command-name>\n<command-args>arregla X</command-args>' } }))
    assert.equal(pedidoDe(), 'arregla X')
  } finally {
    for (const [k, v] of Object.entries(previo)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})

test('--inicio desde una subcarpeta y --fin leen el transcript y los subagentes en otra carpeta de projects', () => {
  const dir = repo()
  const sub = path.join(dir, 'sub')
  fs.mkdirSync(sub)
  const carpeta = temporal('e2e-otra-carpeta')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const registros = path.join(carpeta, 'registros')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-sub', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  const salida = spawnSync(process.execPath, [SCRIPT, '--inicio'], { cwd: sub, env, encoding: 'utf8' }).stdout.trim()
  assert.ok(salida.split('\n').some((l) => /^BASE: [0-9a-f]{40}$/.test(l)), salida)
  // El MAPA es el del repo entero (`a.txt` y `suelto.txt`, en la raíz), no el de la subcarpeta.
  const deRaiz = mapaDe(dir, arbolActual(dir))
  assert.match(deRaiz[0], /^MAPA: 2 líneas/)
  assert.ok(salida.includes(`\n${deRaiz.join('\n')}\n`), salida)
  const t = new Date().toISOString()
  const uso = (id, salida, extra = {}) => ({ type: 'assistant', timestamp: t, message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: salida }, ...extra } })
  const lineas = (eventos) => eventos.map((e) => JSON.stringify(e)).join('\n') + '\n'
  fs.writeFileSync(path.join(proyecto, 'sesion-sub.jsonl'), lineas([
    { type: 'user', timestamp: t, message: { content: '<command-name>/impl-n:n</command-name>\n<command-args>arregla X</command-args>' } },
    uso('m1', 9),
  ]))
  const subagents = path.join(proyecto, 'sesion-sub', 'subagents')
  fs.mkdirSync(subagents, { recursive: true })
  fs.writeFileSync(path.join(subagents, 'agent-e1.meta.json'), JSON.stringify({ agentType: 'impl-n:qcc-explorador' }))
  fs.writeFileSync(path.join(subagents, 'agent-e1.jsonl'), lineas([uso('e1-1', 3, { content: [{ type: 'text', text: 'ARCHIVOS' }] })]))
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 24, 5, reset, reset)))
  const fin = spawnSync(process.execPath, [SCRIPT, '--fin'], { cwd: sub, env, encoding: 'utf8' }).stdout.trim()
  assert.equal(fin, 'LÍMITES: 5h +4 % · sem +0 %')
  const fila = JSON.parse(fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8'))
  assert.equal(fila.sesion, path.join(proyecto, 'sesion-sub.jsonl'))
  assert.equal(fila.pedido, 'arregla X')
  assert.ok(fila.roles.sesion.tokens.salida > 0)
  assert.equal(fila.roles.explorador.agentes, 1)
})

test('--fin no pierde la fila con bloques nulos ni un agentType que no es texto', () => {
  const dir = repo()
  const carpeta = temporal('fin-raro')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const registros = path.join(carpeta, 'registros')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-rara', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  spawnSync(process.execPath, [SCRIPT, '--inicio'], { cwd: dir, env, encoding: 'utf8' })
  const t = new Date().toISOString()
  const uso = (id, salida, extra = {}) => ({ type: 'assistant', timestamp: t, message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: salida }, ...extra } })
  const lineas = (eventos) => eventos.map((e) => JSON.stringify(e)).join('\n') + '\n'
  fs.writeFileSync(path.join(proyecto, 'sesion-rara.jsonl'), lineas([
    { type: 'user', timestamp: t, message: { content: '<command-name>/impl-n:n</command-name>\n<command-args>-p algo raro</command-args>' } },
    uso('m1', 9, { content: [null, { type: 'text', text: 7 }] }),
  ]))
  const subagents = path.join(proyecto, 'sesion-rara', 'subagents')
  fs.mkdirSync(subagents, { recursive: true })
  fs.writeFileSync(path.join(subagents, 'agent-t1.meta.json'), JSON.stringify({ agentType: 'impl-n:qcc-trabajador' }))
  fs.writeFileSync(path.join(subagents, 'agent-t1.jsonl'), lineas([
    { type: 'user', timestamp: t, message: { content: [null, { type: 'text', text: 'FRENTE: 1' }] } },
    uso('t1-1', 3, { content: [{ type: 'text', text: 'ESTADO: HECHO' }] }),
  ]))
  fs.writeFileSync(path.join(subagents, 'agent-r1.meta.json'), JSON.stringify({ agentType: 'impl-n:qcc-revisor' }))
  fs.writeFileSync(path.join(subagents, 'agent-r1.jsonl'), lineas([
    uso('r1-1', 4, { content: [null, { type: 'text', text: 'VEREDICTO: APROBADO' }] }),
  ]))
  fs.writeFileSync(path.join(subagents, 'agent-x1.meta.json'), JSON.stringify({ agentType: 7 }))
  fs.writeFileSync(path.join(subagents, 'agent-x1.jsonl'), lineas([uso('x1-1', 1)]))
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 24, 5, reset, reset)))
  const fin = spawnSync(process.execPath, [SCRIPT, '--fin'], { cwd: dir, env, encoding: 'utf8' }).stdout.trim()
  assert.equal(fin.includes('REGISTRO: no'), false, fin)
  const filas = fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8').trim().split('\n')
  assert.equal(filas.length, 1)
  const fila = JSON.parse(filas[0])
  assert.deepEqual(fila.veredictos, ['APROBADO'])
  assert.equal(fila.roles.otros.agentes, 1)
  assert.equal(fila.roles.trabajador.agentes, 1)
  assert.equal(fila.roles.revisor.agentes, 1)
})

test('carpetaDeSesion devuelve la del cwd si no hay transcript en otra carpeta y la fila sale s/d', () => {
  const dir = repo()
  const sub = path.join(dir, 'sub')
  fs.mkdirSync(sub)
  const carpeta = temporal('e2e-sin-transcript')
  const config = path.join(carpeta, 'config')
  fs.mkdirSync(path.join(config, 'projects', 'A'), { recursive: true })
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const registros = path.join(carpeta, 'registros')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-nada', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  spawnSync(process.execPath, [SCRIPT, '--inicio'], { cwd: sub, env, encoding: 'utf8' })
  const previo = Object.fromEntries(['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_SESSION_ID'].map((k) => [k, process.env[k]]))
  Object.assign(process.env, { CLAUDE_CONFIG_DIR: config, CLAUDE_CODE_SESSION_ID: 'sesion-nada' })
  try {
    assert.equal(carpetaDeSesion(sub, 'sesion-nada'), path.join(config, 'projects', path.resolve(sub).replace(/[^a-zA-Z0-9]/g, '-')))
  } finally {
    for (const [k, v] of Object.entries(previo)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 24, 5, reset, reset)))
  spawnSync(process.execPath, [SCRIPT, '--fin'], { cwd: sub, env, encoding: 'utf8' })
  const fila = JSON.parse(fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8'))
  assert.equal(fila.modo, 's/d')
  assert.equal(fila.pedido, '')
})

test('memoriaDe con memoria propia del cwd gana la del cwd sobre la de otra carpeta de projects', () => {
  const carpeta = temporal('memoria-otra-carpeta-propia')
  const config = path.join(carpeta, 'config')
  const cwd = path.join(carpeta, 'repo')
  const propia = path.join(config, 'projects', path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-'))
  const otra = path.join(config, 'projects', 'A')
  for (const p of [propia, otra]) {
    fs.mkdirSync(path.join(p, 'memory'), { recursive: true })
    fs.writeFileSync(path.join(p, 'memory', 'MEMORY.md'), '- [x](x.md)\n')
  }
  fs.writeFileSync(path.join(otra, 'sesion-m.jsonl'), '')
  const previo = Object.fromEntries(['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_SESSION_ID'].map((k) => [k, process.env[k]]))
  Object.assign(process.env, { CLAUDE_CONFIG_DIR: config, CLAUDE_CODE_SESSION_ID: 'sesion-m' })
  try {
    assert.equal(memoriaDe(cwd), path.join(propia, 'memory', 'MEMORY.md'))
  } finally {
    for (const [k, v] of Object.entries(previo)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})

test('memoriaDe sin memoria del cwd halla la de otra carpeta de projects con transcript y cwd de subcarpeta', () => {
  const carpeta = temporal('memoria-otra-carpeta')
  const config = path.join(carpeta, 'config')
  const otra = path.join(config, 'projects', 'A')
  fs.mkdirSync(path.join(otra, 'memory'), { recursive: true })
  fs.writeFileSync(path.join(otra, 'sesion-m.jsonl'), '')
  const memoria = path.join(otra, 'memory', 'MEMORY.md')
  fs.writeFileSync(memoria, '- [x](x.md)\n')
  const previo = Object.fromEntries(['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_SESSION_ID'].map((k) => [k, process.env[k]]))
  Object.assign(process.env, { CLAUDE_CONFIG_DIR: config, CLAUDE_CODE_SESSION_ID: 'sesion-m' })
  try {
    const cwd = path.join(carpeta, 'repo', 'sub')
    assert.equal(memoriaDe(cwd), memoria)
  } finally {
    for (const [k, v] of Object.entries(previo)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})

test('--fin conserva la lectura y el estado de opencode si falla el registro y los borra tras anotar', () => {
  const dir = repo()
  const carpeta = temporal('e2e-orden')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const registros = path.join(carpeta, 'registros')
  const noCarpeta = path.join(carpeta, 'no-carpeta')
  fs.writeFileSync(noCarpeta, 'x\n')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-orden', CLAUDE_EFFORT: 'high', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: noCarpeta }
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' }).stdout.trim()
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  correr('--inicio')
  const inicio = path.join(tmp, 'sesion-orden.json')
  const estado = path.join(tmp, 'sesion-orden.opencode-1.json')
  fs.writeFileSync(estado, JSON.stringify({ rol: 'frente', agentes: 1, pedidos: 2, tokens: { entrada: 10, leidos: 0, escritos: 0, salida: 20 }, costo: 0.01 }))
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 24, 5, reset, reset)))
  const fallido = correr('--fin', '--resultado', 'COMPLETO')
  assert.match(fallido, /REGISTRO: no \(/)
  assert.equal(fs.existsSync(inicio), true)
  assert.equal(fs.existsSync(estado), true)
  env.FLUJOS_REGISTROS = registros
  assert.equal(correr('--fin', '--resultado', 'COMPLETO'), 'LÍMITES: 5h +4 % · sem +0 %')
  const fila = JSON.parse(fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8'))
  assert.equal(fila.roles.opencode.pedidos, 2)
  assert.deepEqual(fila.roles.opencode.tokens, { entrada: 10, leidos: 0, escritos: 0, salida: 20 })
  assert.equal(fs.existsSync(inicio), false)
  assert.equal(fs.existsSync(estado), false)
})

test('--fin sin lectura inicial o ilegible borra la lectura y el estado de opencode', () => {
  const dir = repo()
  const carpeta = temporal('e2e-sin-inicio')
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 's1', CLAUDE_EFFORT: 'high', FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' }).stdout.trim()
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  const estado = path.join(tmp, 's1.opencode-1.json')
  const pedido = path.join(tmp, 's1.opencode-pedido.txt')
  const lecturaInicial = path.join(tmp, 's1.json')
  fs.mkdirSync(path.join(tmp, 's1.opencode-0.json'))
  for (const inicial of [null, '{', '{}', '7', 'null', '{"cwd":"x","t":"ayer"}']) {
    if (inicial) fs.writeFileSync(lecturaInicial, inicial)
    else fs.rmSync(lecturaInicial, { force: true })
    fs.writeFileSync(estado, '{}')
    fs.writeFileSync(pedido, 'pedido\n')
    assert.equal(correr('--fin'), 'LÍMITES: 5h s/d · sem s/d (sin lectura inicial)')
    assert.equal(fs.existsSync(lecturaInicial), false)
    assert.equal(fs.existsSync(estado), false)
    assert.equal(fs.existsSync(pedido), false)
  }
})

test('--fin no marca REGISTRO: no si falla un borrado tras anotar la fila', () => {
  const dir = repo()
  const carpeta = temporal('e2e-borrado')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const registros = path.join(carpeta, 'registros')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 's1', CLAUDE_EFFORT: 'high', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' }).stdout.trim()
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  correr('--inicio')
  // Un directorio con el nombre del estado hace fallar `rmSync` sin `recursive`.
  fs.mkdirSync(path.join(tmp, 's1.opencode-1.json'))
  fs.writeFileSync(path.join(tmp, 's1.opencode-2.json'), JSON.stringify({ rol: 'frente', agentes: 1, pedidos: 2, tokens: { entrada: 10, leidos: 0, escritos: 0, salida: 20 }, costo: 0.01 }))
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 24, 5, reset, reset)))
  const salida = correr('--fin', '--resultado', 'COMPLETO')
  assert.equal(salida, 'LÍMITES: 5h +4 % · sem +0 %')
  assert.doesNotMatch(salida, /REGISTRO: no/)
  const lineas = fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8').trim().split('\n')
  assert.equal(lineas.length, 1)
  assert.equal(fs.existsSync(path.join(tmp, 's1.json')), false)
  assert.equal(fs.existsSync(path.join(tmp, 's1.opencode-2.json')), false)
})
