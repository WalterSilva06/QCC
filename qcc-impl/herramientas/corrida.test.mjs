import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { leer, resumen, lineaLimites, mapa, filasDe, verificacionDe, reglasDe, arbolActual, consumoDe, pedidoDe, fallasEnLinea } from './corrida.mjs'

const SCRIPT = fileURLToPath(new URL('./corrida.mjs', import.meta.url))
/** Las entradas de `./qcc-impl` del marketplace del repo, en su orden. */
const IMPL = JSON.parse(fs.readFileSync(new URL('../../.claude-plugin/marketplace.json', import.meta.url), 'utf8')).plugins.filter((p) => p.source === './qcc-impl')
const RESET_5H = '2026-11-14T05:00:00.000Z'
const RESET_SEM = '2026-11-16T09:00:00.000Z'
const lectura = (t, pct5, pctSem, reset5 = RESET_5H, resetSem = RESET_SEM) => ({ t, five_hour: { pct: pct5, resetsAt: reset5 }, seven_day: { pct: pctSem, resetsAt: resetSem } })
/** Las carpetas de `temporal`: se borran al terminar el archivo. */
const temporales = []
const temporal = (nombre) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `qcc-impl-${nombre}-`))
  temporales.push(dir)
  return dir
}
after(() => {
  for (const dir of temporales) fs.rmSync(dir, { recursive: true, force: true })
})
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()

/** Un repo con `a.txt` en el commit y `suelto.txt` sin seguimiento. */
function repo() {
  const dir = temporal('repo')
  git(dir, 'init', '-q')
  fs.writeFileSync(path.join(dir, 'a.txt'), 'uno\n')
  git(dir, 'add', 'a.txt')
  git(dir, 'commit', '-qm', 'inicio')
  fs.writeFileSync(path.join(dir, 'suelto.txt'), 'previo\n')
  return dir
}

test('resumen resta las lecturas y redondea a 0,1', () => {
  assert.equal(resumen(lectura('2026-11-14T01:00:00Z', 40, 10), lectura('2026-11-14T01:20:00Z', 47, 11.5)), '5h +7 % · sem +1,5 %')
})

test('resumen da la cota mínima tras un reinicio y s/d sin dato', () => {
  const inicio = lectura('2026-11-14T04:50:00Z', 90, 10)
  assert.equal(resumen(inicio, lectura('2026-11-14T05:10:00Z', 3, 12, '2026-11-14T10:00:00.000Z')), '5h ≥+3 % · sem +2 %')
  assert.equal(resumen({ t: inicio.t, sinDato: 'sin snapshot del panel' }, inicio), '5h s/d · sem s/d')
  assert.equal(resumen(undefined, inicio), '5h s/d · sem s/d')
})

test('resumen marca con ≈ el gasto que parte o termina en un snapshot viejo de la misma ventana', () => {
  const viejo = { ...lectura('2026-11-14T01:00:00Z', 40.5, 10), edad: 900, sinDato: 'snapshot viejo' }
  assert.equal(resumen(viejo, lectura('2026-11-14T01:30:00Z', 43, 10)), '5h ≈+2,5 % · sem ≈+0 %')
  assert.equal(resumen(lectura('2026-11-14T01:00:00Z', 40, 10), { ...lectura('2026-11-14T01:30:00Z', 41, 12), sinDato: 'snapshot viejo' }), '5h ≈+1 % · sem ≈+2 %')
  assert.equal(resumen(viejo, lectura('2026-11-14T05:10:00Z', 3, 11, '2026-11-14T10:00:00.000Z')), '5h ≥+3 % · sem ≈+1 %')
})

/** El snapshot de `base` leído de nuevo a la hora `t`: su edad crece con el tiempo. */
const releida = (base, t) => ({ ...base, t, edad: base.edad + (Date.parse(t) - Date.parse(base.t)) / 1000, sinDato: 'snapshot viejo' })

test('resumen da s/d si el snapshot final es viejo y no es posterior al inicio de la corrida', () => {
  const viejo = { ...lectura('2026-11-14T01:00:00Z', 40, 10), edad: 900, sinDato: 'snapshot viejo' }
  assert.equal(resumen(viejo, releida(viejo, '2026-11-14T01:30:00Z')), '5h s/d · sem s/d')
  const fresco = { ...lectura('2026-11-14T01:00:00Z', 40, 10), edad: 60 }
  assert.equal(resumen(fresco, { ...lectura('2026-11-14T01:30:00Z', 41, 10), edad: 1800, sinDato: 'snapshot viejo' }), '5h s/d · sem s/d')
})

test('resumen da +0 % con el mismo snapshot fresco en las dos lecturas', () => {
  // El panel no reescribió el snapshot: ninguna ventana subió un punto entero.
  const fresco = { ...lectura('2026-11-14T01:00:00Z', 40, 10), edad: 120 }
  const { sinDato, ...releidoFresco } = releida(fresco, '2026-11-14T01:00:02Z')
  assert.equal(resumen(fresco, releidoFresco), '5h +0 % · sem +0 %')
})

test('resumen da s/d con el mismo snapshot fresco y un reinicio dentro de la corrida', () => {
  // Snapshot de las 04:57 al 40 %, reinicio de 5 h a las 05:00, corrida de 04:59 a 05:01: el % es de antes del reinicio.
  const fresco = { ...lectura('2026-11-14T04:59:00Z', 40, 10), edad: 120 }
  const { sinDato, ...releidoFresco } = releida(fresco, '2026-11-14T05:01:00Z')
  assert.equal(resumen(fresco, releidoFresco), '5h s/d · sem +0 %')
})

test('resumen da s/d con el mismo snapshot viejo al 90 % y su reinicio ya pasado al cerrar', () => {
  const viejo = { ...lectura('2026-11-14T04:50:00Z', 90, 10), edad: 900, sinDato: 'snapshot viejo' }
  assert.equal(resumen(viejo, releida(viejo, '2026-11-14T05:20:00Z')), '5h s/d · sem s/d')
})

test('resumen da s/d si la ventana se reinició antes de empezar la corrida', () => {
  // Snapshot de las 03:00 al 80 %, reinicio a las 05:00, corrida de 06:00 a 06:30.
  const viejo = { ...lectura('2026-11-14T06:00:00Z', 80, 10), edad: 3 * 3600, sinDato: 'snapshot viejo' }
  assert.equal(resumen(viejo, lectura('2026-11-14T06:30:00Z', 30, 12, '2026-11-14T10:00:00.000Z')), '5h s/d · sem ≈+2 %')
})

test('resumen con un snapshot final viejo pero posterior al inicio de la corrida', () => {
  const inicio = { ...lectura('2026-11-14T04:30:00Z', 80, 10), edad: 30 }
  // Posterior también al reinicio, que cae dentro de la corrida: cota mínima.
  assert.equal(resumen(inicio, { ...lectura('2026-11-14T05:40:00Z', 3, 12, '2026-11-14T10:00:00.000Z'), edad: 900, sinDato: 'snapshot viejo' }), '5h ≥+3 % · sem ≈+2 %')
  // Anterior al reinicio, aunque la lectura final sea posterior: el gasto hasta el snapshot, aproximado.
  assert.equal(resumen(inicio, { ...lectura('2026-11-14T05:20:00Z', 85, 12), edad: 1800, sinDato: 'snapshot viejo' }), '5h ≈+5 % · sem ≈+2 %')
})

test('resumen sin resetsAt: cota mínima solo si el % inicial es fresco', () => {
  const sinReinicio = (t, pct, extra) => ({ t, five_hour: { pct }, ...extra })
  assert.equal(resumen(sinReinicio('2026-11-14T01:00:00Z', 40), sinReinicio('2026-11-14T01:30:00Z', 3)), '5h ≥+3 % · sem s/d')
  const viejo = sinReinicio('2026-11-14T01:00:00Z', 40, { edad: 900, sinDato: 'snapshot viejo' })
  assert.equal(resumen(viejo, sinReinicio('2026-11-14T01:30:00Z', 3)), '5h s/d · sem s/d')
  assert.equal(resumen(viejo, sinReinicio('2026-11-14T01:30:00Z', 45)), '5h ≈+5 % · sem s/d')
})

test('leer marca sin dato al snapshot ausente, roto o viejo, y del viejo guarda el %', () => {
  const archivo = path.join(temporal('leer'), 'qcc-limites.json')
  const ahora = Date.parse('2026-11-14T01:00:00Z')
  assert.equal(leer(archivo, ahora).sinDato, 'sin snapshot del panel')
  fs.writeFileSync(archivo, '{"t":"no es fecha"}')
  assert.equal(leer(archivo, ahora).sinDato, 'snapshot roto')
  fs.writeFileSync(archivo, JSON.stringify(lectura('2026-11-14T00:49:00Z', 40, 10)))
  assert.equal(leer(archivo, ahora).sinDato, 'snapshot viejo')
  assert.equal(leer(archivo, ahora).edad, 660)
  assert.deepEqual(leer(archivo, ahora).five_hour, { pct: 40, resetsAt: RESET_5H })
  assert.equal(lineaLimites(leer(archivo, ahora)), 'LÍMITES: s/d (snapshot viejo)')
  fs.writeFileSync(archivo, '{"t":"no es fecha","five_hour":{"pct":40}}')
  assert.equal(leer(archivo, ahora).five_hour, undefined)
  fs.writeFileSync(archivo, JSON.stringify(lectura('2026-11-14T00:55:00Z', 40, 10)))
  assert.deepEqual(leer(archivo, ahora).five_hour, { pct: 40, resetsAt: RESET_5H })
  assert.equal(leer(archivo, ahora).edad, 300)
  fs.writeFileSync(archivo, JSON.stringify(lectura('2026-11-14T00:59:59.750Z', 40, 10)))
  assert.equal(leer(archivo, ahora).edad, 0.25)
})

test('lineaLimites da el % actual y avisa el margen bajo desde 85 % de 5 h', () => {
  assert.equal(lineaLimites(lectura('t', 62, 30.5)), 'LÍMITES: 5h 62 % · sem 30,5 %')
  assert.equal(lineaLimites(lectura('t', 84.9, 30)), 'LÍMITES: 5h 84,9 % · sem 30 %')
  assert.equal(lineaLimites(lectura('t', 85, 30)), 'LÍMITES: 5h 85 % · sem 30 % · MARGEN BAJO (5h ≥ 85 %)')
  assert.equal(lineaLimites({ t: 't', sinDato: 'snapshot viejo' }), 'LÍMITES: s/d (snapshot viejo)')
})

test('mapa parte en subcarpetas lo que pasa del tope y nombra los archivos grandes', () => {
  const filas = [
    { ruta: 'README.md', lineas: 50 },
    { ruta: 'docs/guia.md', lineas: 400 },
    { ruta: 'src/main.js', lineas: 100 },
    { ruta: 'src/mundo/mundo.js', lineas: 1500 },
    { ruta: 'src/mundo/mundo.test.js', lineas: 900 },
    { ruta: 'src/arte/a.js', lineas: 300 },
    { ruta: 'img/logo.png', lineas: 0 },
  ]
  assert.deepEqual(mapa(filas, 2000), [
    'MAPA: 3250 líneas de texto (versionadas y sin commit, sin lockfiles):',
    '- ./* — 50 (1 archivos sueltos)',
    '- docs/ — 400 (1 archivos)',
    '- src/* — 100 (1 archivos sueltos)',
    '- src/arte/ — 300 (1 archivos)',
    '- src/mundo/ — 2400 (2 archivos; mundo.js 1500, mundo.test.js 900)',
  ])
  assert.deepEqual(mapa(filas, 5000).slice(1), ['- ./ — 3250 (6 archivos)'])
  assert.deepEqual(mapa([]), ['MAPA: 0 líneas de texto (versionadas y sin commit, sin lockfiles):'])
})

test('filasDe deja las rutas con tilde sin comillas ni escapes', () => {
  const dir = repo()
  fs.mkdirSync(path.join(dir, 'módulos'))
  fs.writeFileSync(path.join(dir, 'módulos', 'canción.txt'), 'uno\ndos\n')
  assert.deepEqual(filasDe(dir, arbolActual(dir)).find((f) => f.ruta.includes('canci')), { ruta: 'módulos/canción.txt', lineas: 2 })
})

test('verificacionDe y reglasDe leen la configuración del repo con su respaldo', () => {
  const dir = temporal('config')
  assert.deepEqual(verificacionDe(dir), ['VERIFICAR: sin .claude/qcc-implementador.json: los del CLAUDE.md o AGENTS.md'])
  assert.equal(reglasDe(dir), 'REGLAS: ninguna')
  fs.mkdirSync(path.join(dir, '.claude', 'implementador'), { recursive: true })
  fs.writeFileSync(path.join(dir, '.claude', 'implementador.json'), JSON.stringify({ verificar: [{ nombre: 'test', cmd: 'node --test' }, { nombre: 'web', cmd: 'pnpm test', rutas: ['web/**'], paralelo: true }] }))
  fs.writeFileSync(path.join(dir, '.claude', 'implementador', 'revisor.md'), '')
  assert.deepEqual(verificacionDe(dir), ['VERIFICAR (.claude/implementador.json):', '- test: `node --test`', '- web: `pnpm test` · solo si toca web/** · paralelo'])
  assert.equal(reglasDe(dir), 'REGLAS: sesión ninguna · explorador ninguna · revisor .claude/implementador/revisor.md')
  fs.writeFileSync(path.join(dir, '.claude', 'qcc-implementador.json'), '{ roto')
  assert.match(verificacionDe(dir)[0], /^VERIFICAR: \.claude\/qcc-implementador\.json roto/)
  fs.writeFileSync(path.join(dir, '.claude', 'qcc-implementador.md'), '')
  assert.equal(reglasDe(dir), 'REGLAS: .claude/qcc-implementador.md (para todos)')
})

test('arbolActual y --diff incluyen lo sin seguimiento y no tocan el índice real', () => {
  const dir = repo()
  const antes = git(dir, 'status', '--porcelain')
  const base = arbolActual(dir)
  assert.match(base, /^[0-9a-f]{40}$/)
  assert.equal(git(dir, 'status', '--porcelain'), antes)
  assert.equal(git(dir, 'show', `${base}:suelto.txt`), 'previo')
  fs.appendFileSync(path.join(dir, 'a.txt'), 'dos\n')
  fs.writeFileSync(path.join(dir, 'nuevo.txt'), 'nuevo\n')
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, '--diff', ...args], { cwd: dir, encoding: 'utf8' })
  const diff = (...args) => correr(base, ...args).stdout
  const stat = diff('--stat')
  assert.match(stat, /a\.txt/)
  assert.match(stat, /nuevo\.txt/)
  assert.doesNotMatch(stat, /suelto\.txt/)
  assert.match(diff('--', 'a.txt'), /^\+dos$/m)
  assert.equal(correr('--stat', base).stdout, stat)
  const deUno = diff('--stat', '--', 'a.txt')
  assert.doesNotMatch(deUno, /nuevo\.txt/)
  assert.equal(correr('--stat', base, '--', 'a.txt').stdout, deUno)
  for (const args of [[], ['--stat'], ['--', base], ['--stat', '--', base]]) {
    const r = correr(...args)
    assert.equal(r.status, 2, args.join(' '))
    assert.match(r.stderr, /^uso: corrida\.mjs /, args.join(' '))
  }
  assert.equal(arbolActual(temporal('sin-git')), null)
})

test('consumoDe suma por rol desde el inicio y lee los veredictos y el pedido', () => {
  const dir = temporal('consumo')
  const sesion = path.join(dir, 's.jsonl')
  const uso = (id, t, salida, extra = {}) => ({ type: 'assistant', timestamp: t, message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 1, cache_read_input_tokens: 100, cache_creation_input_tokens: 10, output_tokens: salida }, ...extra } })
  const lineas = (eventos) => eventos.map((e) => JSON.stringify(e)).join('\n') + '\n'
  fs.writeFileSync(sesion, lineas([
    uso('viejo', '2026-11-14T00:00:00Z', 999),
    { type: 'user', timestamp: '2026-11-14T01:00:00Z', message: { content: '<command-name>/impl-n:n</command-name>\n<command-args>-p arregla el login</command-args>' } },
    uso('m1', '2026-11-14T01:00:05Z', 5),
    uso('m1', '2026-11-14T01:00:05Z', 5),
    uso('m2', '2026-11-14T01:01:00Z', 7),
    { type: 'assistant', timestamp: '2026-11-14T01:01:30Z', message: { id: 's', model: '<synthetic>', usage: { output_tokens: 50 } } },
  ]))
  const sub = path.join(dir, 's', 'subagents')
  fs.mkdirSync(sub, { recursive: true })
  const agente = (id, tipo, t, texto) => {
    fs.writeFileSync(path.join(sub, `agent-${id}.meta.json`), JSON.stringify({ agentType: tipo }))
    fs.writeFileSync(path.join(sub, `agent-${id}.jsonl`), lineas([uso(`${id}-1`, t, 3, { content: [{ type: 'text', text: texto }] })]))
  }
  agente('e1', 'impl-n:qcc-explorador', '2026-11-14T01:00:10Z', 'ARCHIVOS')
  agente('r2', 'impl-n:qcc-revisor', '2026-11-14T01:05:00Z', 'VEREDICTO: APROBADO\nCRITERIOS:')
  agente('r1', 'impl-n:qcc-revisor', '2026-11-14T01:03:00Z', 'VEREDICTO: RECHAZADO')
  agente('viejo', 'impl-n:qcc-revisor', '2026-11-13T23:00:00Z', 'VEREDICTO: APROBADO')
  agente('a1', 'impl-n:qcc-asesor', '2026-11-14T01:02:00Z', 'CONSEJO: SIGUE')
  agente('t1', 'impl-o:qcc-trabajador', '2026-11-14T01:02:30Z', 'ESTADO: HECHO')
  agente('t2', 'impl-o:qcc-trabajador', '2026-11-14T01:02:31Z', 'ESTADO: HECHO')
  const r = consumoDe(sesion, '2026-11-14T01:00:00.500Z', '2026-11-14T02:00:00Z')
  assert.equal(r.pedido, '-p arregla el login')
  assert.equal(r.modo, 'normal')
  assert.deepEqual(r.veredictos, ['RECHAZADO', 'APROBADO'])
  assert.deepEqual(r.roles.sesion, { agentes: 0, pedidos: 2, tokens: { entrada: 2, leidos: 200, escritos: 20, salida: 12 } })
  assert.equal(r.roles.explorador.agentes, 1)
  assert.deepEqual(r.roles.revisor, { agentes: 2, pedidos: 2, tokens: { entrada: 2, leidos: 200, escritos: 20, salida: 6 } })
  assert.deepEqual(r.roles.asesor, { agentes: 1, pedidos: 1, tokens: { entrada: 1, leidos: 100, escritos: 10, salida: 3 } })
  assert.deepEqual(r.roles.trabajador, { agentes: 2, pedidos: 2, tokens: { entrada: 2, leidos: 200, escritos: 20, salida: 6 } })
  assert.equal(r.roles.otros, undefined)
})

test('consumoDe anota el modo opencode de /impl-o:o, escrito o lanzado con Skill', () => {
  const dir = temporal('consumo-opencode')
  const escrito = path.join(dir, 'a.jsonl')
  fs.writeFileSync(escrito, JSON.stringify({ type: 'user', timestamp: '2026-11-14T01:00:00Z', message: { content: '<command-name>/impl-o:o</command-name>\n<command-args>aplica plan.md</command-args>' } }))
  const skill = path.join(dir, 'b.jsonl')
  fs.writeFileSync(skill, JSON.stringify({ type: 'assistant', timestamp: '2026-11-14T01:00:00Z', message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', name: 'Skill', input: { skill: '/impl-o:o', args: 'aplica plan.md' } }], usage: { output_tokens: 1 } } }))
  for (const sesion of [escrito, skill]) {
    const r = consumoDe(sesion, '2026-11-14T01:00:00.500Z', '2026-11-14T02:00:00Z')
    assert.equal(r.pedido, 'aplica plan.md')
    assert.equal(r.modo, 'opencode')
  }
})

test('consumoDe anota el modo solo-opencode de /impl-d:d, escrito o lanzado con Skill', () => {
  const dir = temporal('consumo-solo-opencode')
  const escrito = path.join(dir, 'a.jsonl')
  fs.writeFileSync(escrito, JSON.stringify({ type: 'user', timestamp: '2026-11-14T01:00:00Z', message: { content: '<command-name>/impl-d:d</command-name>\n<command-args>-p aplica plan.md</command-args>' } }))
  const skill = path.join(dir, 'b.jsonl')
  fs.writeFileSync(skill, JSON.stringify({ type: 'assistant', timestamp: '2026-11-14T01:00:00Z', message: { id: 'm1', model: 'claude-haiku-5-5', content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'impl-d:d', args: '-p aplica plan.md' } }], usage: { output_tokens: 1 } } }))
  for (const sesion of [escrito, skill]) {
    const r = consumoDe(sesion, '2026-11-14T01:00:00.500Z', '2026-11-14T02:00:00Z')
    assert.equal(r.pedido, '-p aplica plan.md')
    assert.equal(r.modo, 'solo-opencode')
  }
})

test('las cinco entradas de qcc-impl en el marketplace llevan la misma version', () => {
  assert.deepEqual(IMPL.map((p) => p.name), ['auditar-n', 'auditar-o', 'impl-n', 'impl-o', 'impl-d'])
  assert.match(IMPL[0].version, /^\d+\.\d+\.\d+$/)
  for (const p of IMPL) assert.equal(p.version, IMPL[0].version, p.name)
})

test('consumoDe no abre corrida con /impl:n ni con un comando cruzado', () => {
  const sesion = path.join(temporal('consumo-ajeno'), 's.jsonl')
  const t = '2026-11-14T01:00:00Z'
  fs.writeFileSync(sesion, [
    { type: 'user', timestamp: t, message: { content: '<command-name>/impl:n</command-name>\n<command-args>viejo</command-args>' } },
    { type: 'user', timestamp: t, message: { content: '<command-name>/impl-n:o</command-name>\n<command-args>cruzado</command-args>' } },
    { type: 'assistant', timestamp: t, message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'impl:o', args: 'viejo' } }], usage: { output_tokens: 1 } } },
  ].map((e) => JSON.stringify(e)).join('\n'))
  const r = consumoDe(sesion, '2026-11-14T01:00:00.500Z', '2026-11-14T02:00:00Z')
  assert.equal(r.pedido, '')
  assert.equal(r.modo, 's/d')
})

test('consumoDe lee el pedido y el modo cuando la sesión lanza la skill con Skill', () => {
  const sesion = path.join(temporal('consumo-skill'), 's.jsonl')
  const t = '2026-11-14T01:00:00Z'
  fs.writeFileSync(sesion, [
    { type: 'user', timestamp: t, message: { content: 'texto pegado… /impl-n:n aplica 1 y 2' } },
    { type: 'assistant', timestamp: t, message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'impl-n:n', args: ' aplica 1 y 2 ' } }], usage: { output_tokens: 1 } } },
  ].map((e) => JSON.stringify(e)).join('\n'))
  const r = consumoDe(sesion, '2026-11-14T01:00:00.500Z', '2026-11-14T02:00:00Z')
  assert.equal(r.pedido, 'aplica 1 y 2')
  assert.equal(r.modo, 'normal')
})

test('pedidoDe lee del transcript el pedido de la corrida en curso, sin el -p inicial', () => {
  const carpeta = temporal('pedido')
  const cwd = path.join(carpeta, 'repo')
  const proyecto = path.join(carpeta, 'config', 'projects', path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const previo = Object.fromEntries(['QCC_IMPL_TMP', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CONFIG_DIR'].map((k) => [k, process.env[k]]))
  Object.assign(process.env, { QCC_IMPL_TMP: carpeta, CLAUDE_CODE_SESSION_ID: 'sesion-p', CLAUDE_CONFIG_DIR: path.join(carpeta, 'config') })
  try {
    assert.equal(pedidoDe(), '')
    const t = '2026-11-14T01:00:00Z'
    fs.writeFileSync(path.join(carpeta, 'sesion-p.json'), JSON.stringify({ t, cwd }))
    assert.equal(pedidoDe(), '')
    const comando = (cuando, skill, args) => ({ type: 'user', timestamp: cuando, message: { content: `<command-name>/${skill}</command-name>\n<command-args>${args}</command-args>` } })
    const transcript = (...eventos) => fs.writeFileSync(path.join(proyecto, 'sesion-p.jsonl'), eventos.map((e) => JSON.stringify(e)).join('\n'))
    transcript(comando('2026-11-14T00:00:00Z', 'impl-n:n', 'el de antes'), comando(t, 'impl-o:o', ' -p cambia a.mjs:\n- el caso vacío\n'), comando('2026-11-14T01:30:00Z', 'impl-o:o', 'el de después'))
    assert.equal(pedidoDe(), 'cambia a.mjs:\n- el caso vacío')
    transcript(comando(t, 'impl-o:o', '-preparar el login'))
    assert.equal(pedidoDe(), '-preparar el login')
    transcript(comando(t, 'impl-o:o', '-p'))
    assert.equal(pedidoDe(), '')
  } finally {
    for (const [k, v] of Object.entries(previo)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})

test('consumoDe reconoce /auditar-n:n y /auditar-o:o, escritos o lanzados con Skill, y anota su flujo', () => {
  const dir = temporal('consumo-auditar')
  const sesion = path.join(dir, 's.jsonl')
  const escrito = (skill, args) => ({ type: 'user', timestamp: '2026-11-14T01:00:00Z', message: { content: `<command-name>/${skill}</command-name>\n<command-args>${args}</command-args>` } })
  const skill = (nombre, args) => ({ type: 'assistant', timestamp: '2026-11-14T01:00:00Z', message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', name: 'Skill', input: { skill: nombre, args } }], usage: { output_tokens: 1 } } })
  const correr = (...eventos) => {
    fs.writeFileSync(sesion, eventos.map((e) => JSON.stringify(e)).join('\n'))
    return consumoDe(sesion, '2026-11-14T01:00:00.500Z', '2026-11-14T02:00:00Z')
  }
  const normal = correr(escrito('auditar-n:n', 'revisa X'))
  assert.equal(normal.modo, 'normal')
  assert.equal(normal.pedido, 'revisa X')
  assert.equal(normal.flujo, 'auditar')
  const opencode = correr(escrito('auditar-o:o', '-p'))
  assert.equal(opencode.modo, 'opencode')
  assert.equal(opencode.pedido, 'todo el repo')
  assert.equal(opencode.flujo, 'auditar')
  const lanzado = correr(skill('auditar-o:o', 'revisa Y'))
  assert.equal(lanzado.modo, 'opencode')
  assert.equal(lanzado.pedido, 'revisa Y')
  assert.equal(lanzado.flujo, 'auditar')
  const impl = correr(escrito('impl-n:n', 'cambia Z'))
  assert.equal(impl.modo, 'normal')
  assert.equal(impl.flujo, 'impl')
})

test('consumoDe no abre corrida con /auditar-d:d ni con un comando cruzado de auditar', () => {
  const sesion = path.join(temporal('consumo-auditar-ajeno'), 's.jsonl')
  const t = '2026-11-14T01:00:00Z'
  fs.writeFileSync(sesion, [
    { type: 'user', timestamp: t, message: { content: '<command-name>/auditar-d:d</command-name>\n<command-args>viejo</command-args>' } },
    { type: 'user', timestamp: t, message: { content: '<command-name>/auditar-n:o</command-name>\n<command-args>cruzado</command-args>' } },
    { type: 'assistant', timestamp: t, message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'auditar-o:n', args: 'cruzado' } }], usage: { output_tokens: 1 } } },
  ].map((e) => JSON.stringify(e)).join('\n'))
  const r = consumoDe(sesion, '2026-11-14T01:00:00.500Z', '2026-11-14T02:00:00Z')
  assert.equal(r.pedido, '')
  assert.equal(r.modo, 's/d')
  assert.equal(r.flujo, 'impl')
})

test('pedidoDe devuelve todo el repo en auditar sin texto y deja vacío impl', () => {
  const carpeta = temporal('pedido-auditar')
  const cwd = path.join(carpeta, 'repo')
  const proyecto = path.join(carpeta, 'config', 'projects', path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const previo = Object.fromEntries(['QCC_IMPL_TMP', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CONFIG_DIR'].map((k) => [k, process.env[k]]))
  Object.assign(process.env, { QCC_IMPL_TMP: carpeta, CLAUDE_CODE_SESSION_ID: 'sesion-a', CLAUDE_CONFIG_DIR: path.join(carpeta, 'config') })
  try {
    const t = '2026-11-14T01:00:00Z'
    fs.writeFileSync(path.join(carpeta, 'sesion-a.json'), JSON.stringify({ t, cwd }))
    const comando = (skill, args) => ({ type: 'user', timestamp: t, message: { content: `<command-name>/${skill}</command-name>\n<command-args>${args}</command-args>` } })
    const transcript = (...eventos) => fs.writeFileSync(path.join(proyecto, 'sesion-a.jsonl'), eventos.map((e) => JSON.stringify(e)).join('\n'))
    transcript(comando('auditar-n:n', ''))
    assert.equal(pedidoDe(), 'todo el repo')
    transcript(comando('auditar-n:n', '-p'))
    assert.equal(pedidoDe(), 'todo el repo')
    transcript(comando('auditar-n:n', '-p revisa X'))
    assert.equal(pedidoDe(), 'revisa X')
    transcript(comando('auditar-o:o', '  '))
    assert.equal(pedidoDe(), 'todo el repo')
    transcript(comando('impl-n:n', ''))
    assert.equal(pedidoDe(), '')
  } finally {
    for (const [k, v] of Object.entries(previo)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})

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
  assert.equal(fila.pedido, '-p cambia algo')
  assert.equal(fila.modo, 'normal')
  assert.equal(fila.esfuerzo, 'high')
  assert.equal(fila.resultado, 'COMPLETO')
  assert.equal(fila.limites, '5h +4 % · sem +0 %')
  assert.ok(fila.edad.inicio >= 0 && fila.edad.inicio < 60 && fila.edad.fin >= 0 && fila.edad.fin < 60, JSON.stringify(fila.edad))
  assert.deepEqual(fila.roles.sesion.tokens, { entrada: 1, leidos: 0, escritos: 0, salida: 9 })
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

test('--fin de una corrida de auditar anota la fila en registros/auditar.jsonl y no en impl.jsonl', () => {
  const dir = repo()
  fs.mkdirSync(path.join(dir, '.claude'))
  fs.writeFileSync(path.join(dir, '.claude', 'qcc-implementador.json'), JSON.stringify({ verificar: [{ nombre: 'test', cmd: 'node --test' }] }))
  const carpeta = temporal('e2e-auditar')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(path.join(proyecto, 'memory'), { recursive: true })
  fs.writeFileSync(path.join(proyecto, 'memory', 'MEMORY.md'), '- [x](x.md)\n')
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const registros = path.join(carpeta, 'registros')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-auditar', CLAUDE_EFFORT: 'high', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' }).stdout.trim()
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  correr('--inicio')
  const t = new Date().toISOString()
  fs.writeFileSync(path.join(proyecto, 'sesion-auditar.jsonl'), [
    { type: 'user', timestamp: t, message: { content: '<command-name>/auditar-n:n</command-name>' } },
    { type: 'assistant', timestamp: t, message: { id: 'm1', model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 9 } } },
  ].map((e) => JSON.stringify(e)).join('\n'))
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 24, 5, reset, reset)))
  correr('--fin', '--resultado', 'COMPLETO')
  assert.equal(fs.existsSync(path.join(registros, 'impl.jsonl')), false)
  const fila = JSON.parse(fs.readFileSync(path.join(registros, 'auditar.jsonl'), 'utf8'))
  assert.equal(fila.pedido, 'todo el repo')
  assert.equal(fila.modo, 'normal')
})

test('--informe imprime la ruta del informe de auditar junto a los registros y no crea nada', () => {
  const dir = repo()
  const sub = path.join(dir, 'sub')
  fs.mkdirSync(sub)
  const carpeta = temporal('informe')
  const env = { ...process.env, FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const salida = spawnSync(process.execPath, [SCRIPT, '--informe'], { cwd: sub, env, encoding: 'utf8' }).stdout.trim()
  assert.match(salida, /^INFORME: /)
  const ruta = salida.slice('INFORME: '.length)
  assert.equal(path.isAbsolute(ruta), true)
  assert.equal(path.dirname(ruta), path.join(carpeta, 'auditorias', path.basename(dir)))
  assert.match(path.basename(ruta), /^\d{4}-\d{2}-\d{2}_\d{4}\.md$/)
  assert.equal(fs.existsSync(path.join(carpeta, 'auditorias')), false)
})

test('--informe usa el nombre de la carpeta actual fuera de un repo git', () => {
  const carpeta = temporal('informe-sin-git')
  const cwd = path.join(carpeta, 'suelta')
  fs.mkdirSync(cwd)
  const env = { ...process.env, FLUJOS_REGISTROS: path.join(carpeta, 'registros'), GIT_CEILING_DIRECTORIES: carpeta }
  const salida = spawnSync(process.execPath, [SCRIPT, '--informe'], { cwd, env, encoding: 'utf8' }).stdout.trim()
  assert.match(salida, /^INFORME: /)
  const ruta = salida.slice('INFORME: '.length)
  assert.equal(path.dirname(ruta), path.join(carpeta, 'auditorias', 'suelta'))
  assert.match(path.basename(ruta), /^\d{4}-\d{2}-\d{2}_\d{4}\.md$/)
  assert.equal(fs.existsSync(path.join(carpeta, 'auditorias')), false)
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

test('--fin de /impl-d:d lleva en roles.opencode los subagentes de opencode y en la fila sus veredictos y las fallas del cierre', () => {
  const dir = repo()
  const carpeta = temporal('e2e-solo-opencode')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  const tmp = path.join(carpeta, 'tmp')
  const registros = path.join(carpeta, 'registros')
  fs.mkdirSync(tmp)
  fs.mkdirSync(proyecto, { recursive: true })
  const env = { ...process.env, QCC_LIMITES: path.join(carpeta, 'sin-snapshot.json'), QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-d', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' }).stdout.trim()
  const filas = () => fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  const roles = {
    explorador: { agentes: 2, pedidos: 6, tokens: { entrada: 100, leidos: 1000, escritos: 0, salida: 15 }, costo: 0.0002 },
    revisor: { agentes: 2, pedidos: 4, tokens: { entrada: 200, leidos: 2000, escritos: 0, salida: 40 }, costo: 0.0003 },
  }
  const estado = (extra) => fs.writeFileSync(path.join(tmp, 'sesion-d.opencode-impl.json'), JSON.stringify({ frente: 'impl', sesion: 'ses_abc', archivos: ['a.txt'], correcciones: 0, agentes: 5, pedidos: 11, tokens: { entrada: 310, leidos: 3100, escritos: 0, salida: 61 }, costo: 0, ...extra }))
  correr('--inicio')
  fs.writeFileSync(path.join(proyecto, 'sesion-d.jsonl'), JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { content: '<command-name>/impl-d:d</command-name>\n<command-args>cambia a</command-args>' } }))
  estado({ roles, veredictos: ['RECHAZADO', 'APROBADO'], fallas: '- corrí `corrida.mjs --inicio`\n- grep no está: usé rg' })
  fs.writeFileSync(path.join(tmp, 'sesion-d.opencode-impl.salida'), 'Resultado: COMPLETO')
  fs.writeFileSync(path.join(tmp, 'sesion-d.opencode-impl.fin'), '0')
  correr('--fin', '--resultado', 'COMPLETO')
  const [fila] = filas()
  assert.equal(fila.modo, 'solo-opencode')
  assert.deepEqual(fila.roles.opencode, { agentes: 5, pedidos: 11, tokens: { entrada: 310, leidos: 3100, escritos: 0, salida: 61 }, costo: 0, roles, veredictos: ['RECHAZADO', 'APROBADO'], escalados: 0 })
  assert.deepEqual(fila.veredictos, ['RECHAZADO', 'APROBADO'])
  assert.equal(fila.fallas, 'corrí `corrida.mjs --inicio` · grep no está: usé rg')
  assert.deepEqual(fs.readdirSync(tmp), [])
  correr('--inicio')
  estado({ agentes: 1, subagentes: 's/d' })
  correr('--fin', '--resultado', 'COMPLETO')
  const sinExport = filas()[1]
  assert.equal(sinExport.roles.opencode.subagentes, 's/d')
  assert.equal(sinExport.roles.opencode.agentes, 1)
  assert.equal(sinExport.roles.opencode.roles, undefined)
  assert.deepEqual(sinExport.veredictos, [])
  assert.equal('fallas' in sinExport, false)
})
