/** Tests de corrida.mjs: consumoDe, pedidoDe, partirInspeccion y corridas simultáneas. */
import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { mapa, arbolActual, consumoDe, pedidoDe, costosDeCuenta, partesDe, partirInspeccion } from './corrida.mjs'
import { IMPL, lectura, lanzar, temporal, git, repo, subagente, auditoria } from './corrida.comun.mjs'

test('consumoDe ignora cifras de usage que no son números', () => {
  const sesion = path.join(temporal('consumo-cifras'), 's.jsonl')
  const comando = { type: 'user', timestamp: '2026-11-14T01:00:00Z', message: { content: '<command-name>/impl-n:n</command-name>\n<command-args>-p arregla el login</command-args>' } }
  const sano = { input_tokens: 1, cache_read_input_tokens: 100, cache_creation_input_tokens: 10, output_tokens: 5 }
  const uso = (id, usage) => ({ type: 'assistant', timestamp: '2026-11-14T01:00:05Z', message: { id, model: 'claude-opus-5-5', usage } })
  for (const campo of ['input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens', 'output_tokens']) {
    for (const malo of ['9', 'x', {}]) {
      fs.writeFileSync(sesion, [JSON.stringify(comando), JSON.stringify(uso('sano', sano)), JSON.stringify(uso('malo', { [campo]: malo }))].join('\n'))
      const r = consumoDe(sesion, '2026-11-14T01:00:00.500Z', '2026-11-14T02:00:00Z')
      assert.deepEqual(r.roles.sesion, { agentes: 0, pedidos: 2, modelos: { 'claude-opus-5-5': 2 }, tokens: { entrada: 1, leidos: 100, escritos: 10, salida: 5 } })
    }
  }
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
  assert.deepEqual(r.roles.sesion, { agentes: 0, pedidos: 2, modelos: { 'claude-opus-5-5': 2 }, tokens: { entrada: 2, leidos: 200, escritos: 20, salida: 12 } })
  assert.equal(r.roles.explorador.agentes, 1)
  assert.deepEqual(r.roles.revisor, { agentes: 2, pedidos: 2, modelos: { 'claude-opus-5-5': 2 }, tokens: { entrada: 2, leidos: 200, escritos: 20, salida: 6 } })
  assert.deepEqual(r.roles.asesor, { agentes: 1, pedidos: 1, modelos: { 'claude-opus-5-5': 1 }, tokens: { entrada: 1, leidos: 100, escritos: 10, salida: 3 } })
  assert.deepEqual(r.roles.trabajador, { agentes: 2, pedidos: 2, modelos: { 'claude-opus-5-5': 2 }, tokens: { entrada: 2, leidos: 200, escritos: 20, salida: 6 } })
  assert.equal(r.roles.otros, undefined)
})

test('consumoDe toma el último veredicto del revisor aunque siga otro texto', () => {
  const dir = temporal('consumo-veredicto')
  const sub = path.join(dir, 's', 'subagents')
  fs.mkdirSync(sub, { recursive: true })
  const uso = (id, t, extra = {}) => ({ type: 'assistant', timestamp: t, message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 1, cache_read_input_tokens: 100, cache_creation_input_tokens: 10, output_tokens: 3 }, ...extra } })
  const lineas = (eventos) => eventos.map((e) => JSON.stringify(e)).join('\n') + '\n'
  const agente = (id, tipo, t, mensajes) => {
    fs.writeFileSync(path.join(sub, `agent-${id}.meta.json`), JSON.stringify({ agentType: tipo }))
    fs.writeFileSync(path.join(sub, `agent-${id}.jsonl`), lineas(mensajes.map(([ts, bloques], i) => uso(`${id}-${i}`, ts ?? t, { content: bloques.map((text) => ({ type: 'text', text })) }))))
  }
  const revisor = 'impl-n:qcc-revisor'
  agente('r1', revisor, '2026-11-14T01:01:00Z', [['2026-11-14T01:01:00Z', ['VEREDICTO: APROBADO\nCRITERIOS: ok']], ['2026-11-14T01:01:10Z', ['Archivos revisados: a.mjs']]])
  agente('r2', revisor, '2026-11-14T01:02:00Z', [['2026-11-14T01:02:00Z', ['VEREDICTO: RECHAZADO', 'Listo.']]])
  agente('r3', revisor, '2026-11-14T01:03:00Z', [['2026-11-14T01:03:00Z', ['VEREDICTO: RECHAZADO']], ['2026-11-14T01:03:10Z', ['VEREDICTO: APROBADO']]])
  agente('r4', revisor, '2026-11-14T01:04:00Z', [['2026-11-14T01:04:00Z', ['**VEREDICTO:** APROBADO']], ['2026-11-14T01:04:10Z', ['Fin.']]])
  agente('r5', revisor, '2026-11-14T01:05:00Z', [['2026-11-14T01:05:00Z', ['La revisión anterior dio VEREDICTO: RECHAZADO; sigo leyendo.']]])
  agente('r6', revisor, '2026-11-14T01:06:00Z', [['2026-11-14T01:06:00Z', []]])
  const r = consumoDe(path.join(dir, 's.jsonl'), '2026-11-14T01:00:00Z', '2026-11-14T02:00:00Z')
  assert.deepEqual(r.veredictos, ['APROBADO', 'RECHAZADO', 'APROBADO', 'APROBADO', 'sin veredicto', 'sin veredicto'])
})

test('consumoDe cuenta en modelos los pedidos por modelo de cada rol, sin <synthetic> ni ids repetidos', () => {
  const dir = temporal('consumo-modelos')
  const sesion = path.join(dir, 's.jsonl')
  const uso = (id, model) => ({ type: 'assistant', timestamp: '2026-11-14T01:00:05Z', message: { id, model, usage: { output_tokens: 1 } } })
  const lineas = (eventos) => eventos.map((e) => JSON.stringify(e)).join('\n') + '\n'
  const sub = path.join(dir, 's', 'subagents')
  fs.mkdirSync(sub, { recursive: true })
  const agente = (id, tipo, eventos) => {
    fs.writeFileSync(path.join(sub, `agent-${id}.meta.json`), JSON.stringify({ agentType: tipo }))
    fs.writeFileSync(path.join(sub, `agent-${id}.jsonl`), lineas(eventos))
  }
  // Un pedido sin `model` cuenta como pedido, pero no como modelo.
  fs.writeFileSync(sesion, lineas([uso('m1', 'claude-opus-5-6'), uso('m1', 'claude-opus-5-6'), uso('m2', 'claude-sonnet-5-6'), uso('m3', 'claude-opus-5-6'), uso('m4', '<synthetic>'), uso('m5')]))
  agente('e1', 'impl-n:qcc-explorador', [uso('e1', 'claude-haiku-5-5'), uso('e2', 'claude-haiku-5-5')])
  agente('r1', 'impl-n:qcc-revisor', [uso('r1', 'claude-opus-5-6')])
  agente('r2', 'impl-n:qcc-revisor', [uso('r2', 'claude-opus-5-6'), uso('r3', 'claude-opus-5-5')])
  agente('a1', 'impl-n:qcc-asesor', [uso('a1', '<synthetic>')])
  agente('i1', 'auditar-n:qcc-inspector', [uso('i1', 'claude-haiku-5-5')])
  agente('v1', 'auditar-n:qcc-verificador', [uso('v1', 'claude-opus-5-6')])
  agente('g1', 'general-purpose', [uso('g1', 'claude-sonnet-5-6')])
  const { roles } = consumoDe(sesion, '2026-11-14T01:00:00Z', '2026-11-14T02:00:00Z')
  assert.equal(roles.sesion.pedidos, 4)
  assert.deepEqual(roles.sesion.modelos, { 'claude-opus-5-6': 2, 'claude-sonnet-5-6': 1 })
  assert.deepEqual(roles.explorador.modelos, { 'claude-haiku-5-5': 2 })
  assert.deepEqual(roles.revisor.modelos, { 'claude-opus-5-6': 2, 'claude-opus-5-5': 1 })
  assert.deepEqual(roles.inspector.modelos, { 'claude-haiku-5-5': 1 })
  assert.deepEqual(roles.verificador.modelos, { 'claude-opus-5-6': 1 })
  assert.deepEqual(roles.otros.modelos, { 'claude-sonnet-5-6': 1 })
  assert.equal(roles.asesor.agentes, 1)
  assert.equal('modelos' in roles.asesor, false)
})


test('consumoDe lee el consejo y las faltas del asesor', () => {
  const casos = [
    ['CONSEJO: SIGUE\nNO REVISADO: nada', { consejo: 'SIGUE', faltas: 0 }],
    ['CONSEJO: SIGUE\nFALTA:\na — x — y\nb — x — y\nNO REVISADO: nada\n\nOtra línea.', { consejo: 'SIGUE', faltas: 2 }],
    ['CONSEJO: CAMBIA\nFALTA: a — x — y\n\n- b — x — y\nc — x — y', { consejo: 'CAMBIA', faltas: 3 }],
    ['CONSEJO: SIGUE\nFALTA: ninguna\nNO REVISADO: nada', { consejo: 'SIGUE', faltas: 0 }],
    ['me quedé sin turnos', { consejo: 'sin consejo', faltas: 0 }],
  ]
  for (const [texto, esperado] of casos) {
    const dir = temporal('consejo')
    subagente(path.join(dir, 's', 'subagents'), 'a1', 'impl-n:qcc-asesor', '2026-11-14T01:01:00Z', 'Leo el pedido.', texto)
    const r = consumoDe(path.join(dir, 's.jsonl'), '2026-11-14T01:00:00Z', '2026-11-14T02:00:00Z')
    assert.deepEqual(r.asesor, esperado, texto)
    assert.equal(r.hallazgos, undefined)
  }
})

test('consumoDe lee los hallazgos de la primera línea CONTEOS del último verificador que la trae', () => {
  const dir = temporal('hallazgos')
  const sub = path.join(dir, 's', 'subagents')
  const consumo = () => consumoDe(path.join(dir, 's.jsonl'), '2026-11-14T01:00:00Z', '2026-11-14T02:00:00Z')
  subagente(sub, 'v1', 'auditar-n:qcc-verificador', '2026-11-14T01:01:00Z', 'CONTEOS: 1 confirmados · 0 sin confirmar · 2 descartados')
  // El informe puede citar otra línea CONTEOS dentro de un hallazgo.
  subagente(sub, 'v2', 'auditar-n:qcc-verificador', '2026-11-14T01:02:00Z', 'CONTEOS: 7 confirmados · 4 sin confirmar · 17 descartados\n## Confirmados\nCONTEOS: 7 confirmados · 1 sin confirmar · 6 descartados')
  subagente(sub, 'v3', 'auditar-n:qcc-verificador', '2026-11-14T01:03:00Z', 'sin turnos')
  assert.deepEqual(consumo().hallazgos, { confirmados: 7, sinConfirmar: 4, descartados: 17 })
  assert.equal(consumo().asesor, undefined)
})

test('consumoDe no lee los subagentes sin cambios desde el inicio', () => {
  const dir = temporal('consumo-mtime')
  const sub = path.join(dir, 's', 'subagents')
  subagente(sub, 'viejo', 'impl-n:qcc-explorador', '2026-11-14T00:30:00Z', 'ARCHIVOS')
  subagente(sub, 'nuevo', 'impl-n:qcc-explorador', '2026-11-14T01:30:00Z', 'ARCHIVOS')
  const viejo = path.join(sub, 'agent-viejo.jsonl')
  fs.utimesSync(viejo, new Date('2026-11-14T00:31:00Z'), new Date('2026-11-14T00:31:00Z'))
  const leer = mock.method(fs, 'readFileSync')
  try {
    assert.equal(consumoDe(path.join(dir, 's.jsonl'), '2026-11-14T01:00:00Z', '2026-11-14T02:00:00Z').roles.explorador.agentes, 1)
    const leidos = leer.mock.calls.map((c) => c.arguments[0])
    assert.ok(leidos.includes(path.join(sub, 'agent-nuevo.jsonl')))
    assert.equal(leidos.includes(viejo), false)
  } finally {
    leer.mock.restore()
  }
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

test('consumoDe suma la espera de AskUserQuestion y los comandos colgados', () => {
  const dir = temporal('consumo-espera')
  const lineas = (eventos) => eventos.map((e) => JSON.stringify(e)).join('\n') + '\n'
  const sesion = path.join(dir, 's.jsonl')
  fs.writeFileSync(sesion, lineas([
    { type: 'assistant', timestamp: '2026-11-14T01:01:00Z', message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'q1', name: 'AskUserQuestion', input: {} }], usage: { input_tokens: 1, output_tokens: 2 } } },
    { type: 'user', timestamp: '2026-11-14T01:03:00Z', message: { content: [{ type: 'tool_result', tool_use_id: 'q1', content: 'respuesta' }] } },
    { type: 'user', timestamp: '2026-11-14T01:05:00Z', message: { content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'Command did not complete within its 60s timeout' }] } },
  ]))
  const r = consumoDe(sesion, '2026-11-14T01:00:00Z', '2026-11-14T02:00:00Z')
  assert.equal(r.espera, 2)
  assert.equal(r.colgado, 1)
  const vacio = path.join(dir, 'v.jsonl')
  fs.writeFileSync(vacio, lineas([{ type: 'user', timestamp: '2026-11-14T01:00:00Z', message: { content: 'hola' } }]))
  const s = consumoDe(vacio, '2026-11-14T01:00:00Z', '2026-11-14T02:00:00Z')
  assert.equal(s.espera, 0)
  assert.equal(s.colgado, 0)
})

test('las cuatro entradas de qcc-flujos en el marketplace llevan la misma version', () => {
  assert.deepEqual(IMPL.map((p) => p.name), ['auditar-n', 'auditar-o', 'impl-n', 'impl-o'])
  assert.match(IMPL[0].version, /^\d+\.\d+\.\d+$/)
  for (const p of IMPL) assert.equal(p.version, IMPL[0].version, p.name)
})

test('cada entrada de qcc-flujos registra su skill y los agentes que esa skill lanza', () => {
  const raiz = new URL('../', import.meta.url)
  for (const p of IMPL) {
    assert.equal(p.skills.length, 1, p.name)
    const skill = fs.readFileSync(new URL(`${p.skills[0]}/SKILL.md`, raiz), 'utf8')
    const lanzados = new Set([...skill.matchAll(new RegExp(`${p.name}:(qcc-[a-z-]+)`, 'g'))].map((m) => m[1]))
    const registrados = p.agents.map((a) => fs.readFileSync(new URL(a, raiz), 'utf8').match(/^name: (.+)$/m)[1])
    assert.deepEqual([...lanzados].sort(), registrados.sort(), p.name)
  }
  const [normal, opencode] = ['auditar-n', 'auditar-o'].map((n) => IMPL.find((p) => p.name === n).agents.map((a) => path.basename(a, '.md')))
  assert.deepEqual(opencode, normal.filter((a) => a !== 'qcc-inspector'))
})

test('consumoDe no abre corrida con /impl:n ni con un comando cruzado', () => {
  const sesion = path.join(temporal('consumo-ajeno'), 's.jsonl')
  const t = '2026-11-14T01:00:00Z'
  fs.writeFileSync(sesion, [
    { type: 'user', timestamp: t, message: { content: '<command-name>/impl:n</command-name>\n<command-args>viejo</command-args>' } },
    { type: 'user', timestamp: t, message: { content: '<command-name>/impl-n:o</command-name>\n<command-args>cruzado</command-args>' } },
    { type: 'user', timestamp: t, message: { content: '<command-name>/impl-x:x</command-name>\n<command-args>viejo</command-args>' } },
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

test('consumoDe y pedidoDe ignoran un Skill cuyo nombre no es texto', () => {
  const carpeta = temporal('skill-no-texto')
  const cwd = path.join(carpeta, 'repo')
  const proyecto = path.join(carpeta, 'config', 'projects', path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const previo = Object.fromEntries(['QCC_IMPL_TMP', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CONFIG_DIR'].map((k) => [k, process.env[k]]))
  Object.assign(process.env, { QCC_IMPL_TMP: carpeta, CLAUDE_CODE_SESSION_ID: 'sesion-skill', CLAUDE_CONFIG_DIR: path.join(carpeta, 'config') })
  try {
    const t = '2026-11-14T01:00:00Z'
    fs.writeFileSync(path.join(carpeta, 'sesion-skill.json'), JSON.stringify({ t, cwd }))
    const transcript = path.join(proyecto, 'sesion-skill.jsonl')
    const bloques = [
      { type: 'tool_use', name: 'Skill', input: { skill: ['impl-n:n'] } },
      { type: 'tool_use', name: 'Skill', input: { skill: 7 } },
      { type: 'tool_use', name: 'Skill', input: { skill: null } },
      { type: 'tool_use', name: 'Skill' },
    ]
    fs.writeFileSync(transcript, [
      { type: 'user', timestamp: t, message: { content: '<command-name>/impl-n:n</command-name>\n<command-args>-p arregla el login</command-args>' } },
      { type: 'assistant', timestamp: '2026-11-14T01:00:30Z', message: { id: 'm1', model: 'claude-opus-5-5', usage: { output_tokens: 1 }, content: bloques } },
    ].map((e) => JSON.stringify(e)).join('\n'))
    const r = consumoDe(transcript, '2026-11-14T01:00:00.500Z', '2026-11-14T02:00:00Z')
    assert.equal(r.pedido, '-p arregla el login')
    assert.equal(r.modo, 'normal')
    assert.deepEqual(r.roles.sesion, { agentes: 0, pedidos: 1, modelos: { 'claude-opus-5-5': 1 }, tokens: { entrada: 0, leidos: 0, escritos: 0, salida: 1 } })
    assert.equal(pedidoDe(), 'arregla el login')
  } finally {
    for (const [k, v] of Object.entries(previo)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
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

test('consumoDe reconoce /auditar-n:n, escrito o lanzado con Skill, y anota su flujo', () => {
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
  const sinTexto = correr(escrito('auditar-n:n', '-p'))
  assert.equal(sinTexto.modo, 'normal')
  assert.equal(sinTexto.pedido, 'todo el repo')
  assert.equal(sinTexto.flujo, 'auditar')
  const lanzado = correr(skill('auditar-n:n', 'revisa Y'))
  assert.equal(lanzado.modo, 'normal')
  assert.equal(lanzado.pedido, 'revisa Y')
  assert.equal(lanzado.flujo, 'auditar')
  const impl = correr(escrito('impl-n:n', 'cambia Z'))
  assert.equal(impl.modo, 'normal')
  assert.equal(impl.flujo, 'impl')
})

test('consumoDe reconoce /auditar-o:o, escrito o lanzado con Skill, con modo opencode y el pedido sin sus opciones', () => {
  const sesion = path.join(temporal('consumo-auditar-o'), 's.jsonl')
  const timestamp = '2026-11-14T01:00:00Z'
  const correr = (evento) => {
    fs.writeFileSync(sesion, JSON.stringify({ timestamp, ...evento }))
    const { modo, flujo, pedido } = consumoDe(sesion, '2026-11-14T01:00:00.500Z', '2026-11-14T02:00:00Z')
    return { modo, flujo, pedido }
  }
  const escrito = (args, skill = 'auditar-o:o') => correr({ type: 'user', message: { content: `<command-name>/${skill}</command-name>\n<command-args>${args}</command-args>` } })
  const fila = (pedido, modo = 'opencode') => ({ modo, flujo: 'auditar', pedido })
  assert.deepEqual(escrito(''), fila('todo el repo'))
  for (const args of ['revisa X', '-p revisa X', '--a-la-vez 24 revisa X', '-p --a-la-vez 24 revisa X', '--a-la-vez 24 -p revisa X']) assert.deepEqual(escrito(args), fila('revisa X'), args)
  for (const args of ['--todo revisa X', '-p --todo --a-la-vez 24 revisa X', '--a-la-vez 24 --todo -p revisa X']) assert.deepEqual(escrito(args), fila('revisa X'), args)
  assert.deepEqual(escrito('--todo'), fila('todo el repo'))
  assert.deepEqual(escrito('--todos los permisos'), fila('--todos los permisos'))
  assert.deepEqual(escrito('--todo revisa X', 'auditar-n:n'), fila('--todo revisa X', 'normal'))
  assert.deepEqual(escrito('-p --a-la-vez 24'), fila('todo el repo'))
  assert.deepEqual(escrito('revisa --a-la-vez 24 y -p'), fila('revisa --a-la-vez 24 y -p'))
  assert.deepEqual(escrito('-p --a-la-vez 24 revisa X', 'auditar-n:n'), fila('--a-la-vez 24 revisa X', 'normal'))
  assert.deepEqual(correr({ type: 'assistant', message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'auditar-o:o', args: 'revisa Y' } }], usage: { output_tokens: 1 } } }), fila('revisa Y'))
})

test('partirInspeccion cuenta las sospechas y da lo no mirado', () => {
  assert.deepEqual(partirInspeccion('Leo.\nSOSPECHAS\n- a.js:1 · bug — cita NO MIRADO — y\n- b.js:2 · UX — x — y\nNO MIRADO\n- dist/ — generado\n- c.js — no alcanzó'), { sospechas: 2, noMirado: ['dist/ — generado', 'c.js — no alcanzó'] })
  assert.deepEqual(partirInspeccion('SOSPECHAS\n- ninguna\nNO MIRADO\n- nada.'), { sospechas: 0, noMirado: [] })
  assert.deepEqual(partirInspeccion('**SOSPECHAS**: ninguna'), { sospechas: 0, noMirado: [] })
})

test('partirInspeccion no pierde sospechas ni lo no mirado con otro formato de lista', () => {
  for (const [a, b] of [['1. ', '2. '], ['1) ', '2) '], ['  - ', '  - '], ['• ', '• '], ['', '']]) {
    assert.deepEqual(partirInspeccion(`SOSPECHAS\r\n${a}a.js:1 · bug — x — y\r\n${b}b.js:3 · UX — x — y\r\nNO MIRADO\r\n${a}dist/ — generado`), { sospechas: 2, noMirado: ['dist/ — generado'] }, `«${a}»`)
  }
  for (const titulo of ['NO MIRADO: ', '**NO MIRADO:** ', '## NO MIRADO\n\n']) assert.deepEqual(partirInspeccion(`SOSPECHAS\nninguna\n${titulo}dist/ — generado`), { sospechas: 0, noMirado: ['dist/ — generado'] }, titulo)
  assert.deepEqual(partirInspeccion('SOSPECHAS\n- a.js:1 · bug — x\n  - detalle\nNO MIRADO: nada.'), { sospechas: 1, noMirado: [] })
  assert.deepEqual(partirInspeccion('SOSPECHAS\n'), { sospechas: 0, noMirado: [] })
  const noMirado = (texto) => partirInspeccion(`SOSPECHAS\nninguna\n${texto}`).noMirado
  assert.deepEqual(noMirado('NO MIRADO: src/pagos.js — no alcancé\n- src/c.js — grande'), ['src/pagos.js — no alcancé', 'src/c.js — grande'])
  assert.deepEqual(noMirado('NO MIRADO: src/pagos.js — no alcancé\n  - src/c.js — grande'), ['src/pagos.js — no alcancé · src/c.js — grande'])
  assert.deepEqual(noMirado('NO MIRADO\nsrc/pagos.js\n- src/c.js — grande'), ['src/pagos.js', 'src/c.js — grande'])
  assert.deepEqual(noMirado('NO MIRADO — dist/'), ['dist/'])
  assert.deepEqual(noMirado('NO MIRADO\nnada quedó sin leer'), [])
  assert.deepEqual(noMirado('NO MIRADO\n- ninguna prueba de src/a.js'), ['ninguna prueba de src/a.js'])
})

test('partirInspeccion no cuenta cercas, separadores ni frases que dicen que no hay nada', () => {
  const nada = { sospechas: 0, noMirado: [] }
  for (const texto of ['SOSPECHAS\nninguna\nNO MIRADO\nnada\n```', '```text\nSOSPECHAS\nninguna\nNO MIRADO\nnada\n```', 'SOSPECHAS\nninguna\n\n---\n\nNO MIRADO\nnada', 'SOSPECHAS\nNinguna sospecha en esta área.\n***\nNO MIRADO\n—']) assert.deepEqual(partirInspeccion(texto), nada, texto)
})

test('partirInspeccion descarta de NO MIRADO solo la frase que entera dice que no quedó nada', () => {
  const noMirado = (entrada) => partirInspeccion(`SOSPECHAS\nninguna\nNO MIRADO\n- ${entrada}`).noMirado
  for (const vacia of ['nada', 'Nada.', '**nada**', '`nada`', 'ninguna', 'Ninguno', 'nada más', 'nada pendiente', 'nada pendiente de leer', 'no quedó nada', 'No quedó nada sin leer.', 'nada sin leer', 'nada por revisar', 'nada quedó sin leer', 'Nada del área quedó sin leer.', 'nada quedó sin mirar en esta área', 'ninguno de los archivos quedó sin leer', 'ningún archivo quedó sin leer', 'nada (leí todo)', 'nada: todo leído.']) assert.deepEqual(noMirado(vacia), [], vacia)
  for (const real of ['Ninguno de los archivos del área: Read falló', 'Nada del área se pudo leer', 'nada de Dockerfile, no alcancé', 'Nada del área', 'Nada leído', 'Ninguno revisado', 'nada mirado en esta área', 'ningún archivo', 'nada quedó sin leer, salvo Dockerfile', 'nada — leí todo menos Dockerfile', 'nada: todo falló']) assert.deepEqual(noMirado(real), [real], real)
})

test('partirInspeccion suma una cerca de código a su entrada sin contarla ni perder su texto', () => {
  const sospechas = (texto) => partirInspeccion(`SOSPECHAS\n${texto}\nNO MIRADO\nnada`).sospechas
  const a = '- a.js:1 · bug — x — y'
  const b = '- b.js:2 · UX — x — y'
  assert.equal(sospechas(`${a}\n\`\`\`js\nfoo()\n\nbar()\n\`\`\`\n${b}`), 2)
  assert.equal(sospechas(`${a}\r\n\`\`\`\r\nfoo()\r\n\`\`\`\r\n${b}\r`), 2)
  assert.equal(sospechas(`  ${a}\n\`\`\`\nfoo()\n\`\`\`\n  ${b}`), 2, 'lista con sangría')
  assert.equal(sospechas(`${a}\n\`\`\`\`\nfoo()\n\`\`\`js\nbar()\n\`\`\`\n\`\`\`\`\n${b}`), 2, 'cerca de cuatro con otra adentro')
  assert.equal(sospechas(`${a}\n~~~js\nfoo()\n~~~\n${b}`), 2, 'cerca de ~~~')
  assert.equal(sospechas(`${a} \`\`\`js\nfoo()\n\`\`\`\n${b} \`\`\`js\nbar()\n\`\`\``), 2, 'cerca abierta al final de la sospecha')
  assert.equal(sospechas(`${a}\n- \`\`\`js\nfoo()\n\`\`\`\n${b}`), 2, 'cerca tras una viñeta')
  assert.equal(sospechas(`${a} \`\`\`foo()\`\`\`\n${b} \`\`\`bar()\`\`\``), 2, 'código dentro de la línea')
  assert.equal(sospechas(`${a}\n\`\`\`js\nconst RE = /^\`\`\`/\n\`\`\`\n${b}`), 2, 'código que contiene la marca')
  assert.equal(sospechas(`- \`\`\` sin cerrar en a.md:3 · bug — x — y\n${b}`), 2, 'sospecha que empieza con la marca')
  for (const real of ['~~~docs/a.md~~~ — no alcancé', '``` docs/a.md — no alcancé', '``` Dockerfile', '```Dockerfile', '```src/a.js``` — no alcancé']) {
    assert.deepEqual(partirInspeccion(`SOSPECHAS\nninguna\nNO MIRADO\n- ${real}\n- dist/`).noMirado, [real, 'dist/'], real)
    assert.deepEqual(partirInspeccion(`SOSPECHAS\nninguna\nNO MIRADO\n- dist/\n- ${real}`).noMirado, ['dist/', real], real)
  }
  assert.equal(sospechas(`${a}\n\`\`\`foo()\`\`\`\n${b}`), 2, 'cerca de una línea')
  assert.equal(sospechas(`\`\`\`\n${a}\n${b}\n\`\`\``), 2, 'la cerca envuelve la lista')
  assert.equal(sospechas(`${a}\n\`\`\`\n${b}\n\`\`\``), 2, 'la cerca trae otra sospecha')
  assert.equal(sospechas(`${a}\n\`\`\`js\n${b}`), 2, 'cerca sin cerrar')
  assert.equal(sospechas(`${a}\n\`\`\`\n${b}\n\`\`\`js\nfoo()\n\`\`\``), 2, 'cerca sin cerrar y otra cerrada')
  assert.deepEqual(partirInspeccion('SOSPECHAS\nninguna\nNO MIRADO\n- src/a.js — Read falló:\n```\n- EACCES\n}\n```\n- dist/ — generado').noMirado, ['src/a.js — Read falló: · - EACCES · }', 'dist/ — generado'])
})

test('consumoDe no abre corrida con /auditar-d:d ni un comando cruzado de auditar', () => {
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
    transcript(comando('auditar-n:n', '  '))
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


/** Repo temporal y sesiones de /auditar-n:n que comparten config, proyecto, QCC_IMPL_TMP y registros. */
function auditoriaCompartida(nombre, sesiones = ['sesion-a', 'sesion-b']) {
  const dir = repo()
  const carpeta = temporal(nombre)
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const registros = path.join(carpeta, 'registros')
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  const sesion = (id) => {
    const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: id, CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
    const sub = path.join(proyecto, id, 'subagents')
    const agente = (nombreAgente, rol, ...textos) => subagente(sub, nombreAgente, `auditar-n:qcc-${rol}`, new Date().toISOString(), ...textos)
    const correr = async (args, entrada) => {
      const r = await lanzar(args, { cwd: dir, env, entrada })
      assert.equal(r.codigo, 0, `${id} ${args.join(' ')}: ${r.errores}`)
      return r.salida.trim()
    }
    const transcript = (args = 'los permisos') => fs.writeFileSync(path.join(proyecto, `${id}.jsonl`), JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { content: `<command-name>/auditar-n:n</command-name>\n<command-args>${args}</command-args>` } }))
    const estadoOpencode = (frente = '1') => fs.writeFileSync(path.join(tmp, `${id}.opencode-${frente}.json`), JSON.stringify({ frente, rol: 'frente', sesion: `ses_${frente}`, archivos: [], correcciones: 0, pedidos: 1, tokens: { entrada: 1, leidos: 0, escritos: 0, salida: 1 }, costo: 0.000001 }))
    return { id, env, sub, agente, correr, transcript, estadoOpencode }
  }
  return { dir, carpeta, tmp, registros, config, proyecto, snapshot, sesiones: sesiones.map(sesion) }
}

test('corridas simultáneas de A y B no se pisan lecturas, sospechas, descartes ni estado de opencode', async () => {
  const { tmp, registros, sesiones: [a, b] } = auditoriaCompartida('simultaneas-a-b')
  const foto = () => Object.fromEntries(fs.readdirSync(tmp).sort().map((f) => [f, fs.readFileSync(path.join(tmp, f))]))
  await b.correr(['--inicio'])
  b.transcript()
  b.agente('i1', 'inspector', 'SOSPECHAS\n- b.txt:1 · bug — sospecha B')
  b.agente('v1', 'verificador', 'CONTEOS: 0 confirmados · 0 sin confirmar · 1 descartados\n## Descartadas\n- suelto.txt:1 · x — motivo B')
  assert.match(await b.correr(['--sospechas']), /BLOQUES: 1 de 1 inspectores$/)
  assert.match(await b.correr(['--informe', '--areas'], '- dist/ — generado\n'), /^INFORME: /)
  assert.match(await b.correr(['--inicio', '--descartes']), /\nDESCARTES: .+ \(1\)$/)
  b.estadoOpencode()
  const deB = foto()
  const nombres = Object.keys(deB)
  assert.equal(nombres.length, 4)
  assert.equal(nombres.filter((n) => n.endsWith('.sospechas.md')).length, 1)
  assert.equal(nombres.filter((n) => n.endsWith('.descartes.md')).length, 1)
  assert.equal(nombres.filter((n) => n.includes('.opencode-')).length, 1)
  assert.equal(nombres.filter((n) => n.endsWith('.json') && !n.includes('.opencode-')).length, 1)

  a.estadoOpencode()
  await a.correr(['--inicio'])
  assert.equal(fs.existsSync(path.join(tmp, `${a.id}.opencode-1.json`)), false)
  for (const [n, bytes] of Object.entries(deB)) assert.deepEqual(fs.readFileSync(path.join(tmp, n)), bytes)
  a.transcript()
  a.agente('i1', 'inspector', 'SOSPECHAS\n- a.txt:1 · bug — sospecha A')
  a.agente('v1', 'verificador', 'CONTEOS: 0 confirmados · 0 sin confirmar · 1 descartados\n## Descartadas\n- a.txt:1 · x — motivo A')
  assert.match(await a.correr(['--sospechas']), /BLOQUES: 1 de 1 inspectores$/)
  assert.match(await a.correr(['--inicio', '--descartes']), /\nDESCARTES: .+ \(1\)$/)
  a.estadoOpencode()
  const deAmbos = foto()
  assert.equal(Object.keys(deAmbos).length, 8)
  for (const [n, bytes] of Object.entries(deB)) assert.deepEqual(deAmbos[n], bytes)
  const sospechas = Object.entries(deAmbos).filter(([n]) => n.endsWith('.sospechas.md')).map(([, bytes]) => bytes.toString('utf8')).sort()
  assert.equal(sospechas.length, 2)
  assert.match(sospechas[0], /sospecha A/)
  assert.match(sospechas[1], /sospecha B/)

  await a.correr(['--fin', '--resultado', 'COMPLETO'])
  assert.deepEqual(foto(), deB)
  await b.correr(['--fin', '--resultado', 'COMPLETO'])
  assert.deepEqual(fs.readdirSync(tmp), [])
  const texto = fs.readFileSync(path.join(registros, 'auditar.jsonl'), 'utf8')
  assert.ok(texto.endsWith('\n'))
  const filas = texto.trimEnd().split('\n').map((l) => JSON.parse(l))
  assert.equal(filas.length, 2)
  assert.deepEqual(filas.map((f) => path.basename(f.sesion, '.jsonl')), [a.id, b.id])
})

test('seis sesiones a la vez escriben sus seis lecturas y sus seis filas de impl sin mezclarse', async () => {
  const dir = repo()
  const carpeta = temporal('simultaneas-seis')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const tmp = path.join(carpeta, 'tmp')
  const registros = path.join(carpeta, 'registros')
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  const ids = Array.from({ length: 6 }, (_, i) => `sesion-${i + 1}`)
  const sesiones = ids.map((id) => {
    const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: id, CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
    const correr = async (args, entrada) => {
      const r = await lanzar(args, { cwd: dir, env, entrada })
      assert.equal(r.codigo, 0, `${id} ${args.join(' ')}: ${r.errores}`)
      return r.salida.trim()
    }
    return { id, correr }
  })
  await Promise.all(sesiones.map((s) => s.correr(['--inicio'])))
  const lecturas = fs.readdirSync(tmp)
  assert.equal(lecturas.length, 6)
  for (const f of lecturas) JSON.parse(fs.readFileSync(path.join(tmp, f), 'utf8'))
  for (const s of sesiones) fs.writeFileSync(path.join(proyecto, `${s.id}.jsonl`), JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { content: '<command-name>/impl-n:n</command-name>\n<command-args>-p seis</command-args>' } }))
  await Promise.all(sesiones.map((s) => s.correr(['--fin', '--resultado', 'COMPLETO'])))
  assert.deepEqual(fs.readdirSync(tmp), [])
  const texto = fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8')
  assert.ok(texto.endsWith('\n'))
  const filas = texto.trimEnd().split('\n').map((l) => JSON.parse(l))
  assert.equal(filas.length, 6)
  assert.deepEqual(filas.map((f) => path.basename(f.sesion, '.jsonl')).sort(), [...ids].sort())
})

test('seis --arbol a la vez dan el mismo árbol y no tocan el índice ni el estado de git', async () => {
  const dir = repo()
  const carpeta = temporal('simultaneas-arbol')
  const env = { ...process.env, QCC_LIMITES: path.join(carpeta, 'sin-snapshot.json'), QCC_IMPL_TMP: path.join(carpeta, 'tmp'), CLAUDE_CONFIG_DIR: path.join(carpeta, 'config'), FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const hash = arbolActual(dir)
  const estado = git(dir, 'status', '--porcelain')
  const indice = fs.readFileSync(path.join(dir, '.git', 'index'))
  const resultados = await Promise.all(Array.from({ length: 6 }, () => lanzar(['--arbol'], { cwd: dir, env })))
  for (const r of resultados) {
    assert.equal(r.codigo, 0, r.errores)
    assert.equal(r.salida.trim(), hash)
  }
  assert.deepEqual(fs.readFileSync(path.join(dir, '.git', 'index')), indice)
  assert.equal(git(dir, 'status', '--porcelain'), estado)
})

test('dos --informe --areas a la vez escriben sus informes y descartes.jsonl íntegro', async () => {
  const { dir, carpeta, sesiones: [a, b] } = auditoriaCompartida('simultaneas-informe')
  await Promise.all([a.correr(['--inicio']), b.correr(['--inicio'])])
  a.transcript()
  b.transcript()
  a.agente('v1', 'verificador', 'CONTEOS: 0 confirmados · 0 sin confirmar · 1 descartados\n## Confirmados\n1. [baja] a.txt:1 · bug — MARCADOR-A\n## Descartadas\n- a.txt:1 · x — motivo A')
  b.agente('v1', 'verificador', 'CONTEOS: 0 confirmados · 0 sin confirmar · 1 descartados\n## Confirmados\n1. [baja] suelto.txt:1 · bug — MARCADOR-B\n## Descartadas\n- suelto.txt:1 · x — motivo B')
  const [ra, rb] = await Promise.all([
    a.correr(['--informe', '--areas'], '- área MARCADOR-A\n'),
    b.correr(['--informe', '--areas'], '- área MARCADOR-B\n'),
  ])
  const rutaDe = (salida) => {
    const m = salida.match(/^INFORME: (.+)$/m)
    assert.ok(m, salida)
    return m[1]
  }
  const rutaA = rutaDe(ra)
  const rutaB = rutaDe(rb)
  assert.notEqual(rutaA, rutaB)
  const informeA = fs.readFileSync(rutaA, 'utf8')
  const informeB = fs.readFileSync(rutaB, 'utf8')
  assert.match(informeA, /MARCADOR-A/)
  assert.doesNotMatch(informeA, /MARCADOR-B/)
  assert.match(informeB, /MARCADOR-B/)
  assert.doesNotMatch(informeB, /MARCADOR-A/)
  const descartes = path.join(carpeta, 'auditorias', path.basename(dir), 'descartes.jsonl')
  const texto = fs.readFileSync(descartes, 'utf8')
  assert.ok(texto.endsWith('\n'))
  const filas = texto.trimEnd().split('\n').map((l) => JSON.parse(l))
  assert.equal(filas.length, 2)
  assert.deepEqual(filas.map((f) => f.texto).sort(), ['a.txt:1 · x — motivo A', 'suelto.txt:1 · x — motivo B'])
})

test('costosDeCuenta incluye el transcript modificado justo al empezar la corrida', () => {
  const config = temporal('costos-mtime-igual')
  const proyecto = path.join(config, 'projects', 'p')
  fs.mkdirSync(proyecto, { recursive: true })
  const desde = '2026-11-14T01:00:00.000Z'
  const escribir = (nombre, id) => {
    const ruta = path.join(proyecto, nombre)
    fs.writeFileSync(ruta, [
      { type: 'session-owner', timestamp: desde, accountUuid: 'cuenta-a' },
      { type: 'assistant', timestamp: desde, message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 1_000_000 } } },
    ].map((e) => JSON.stringify(e)).join('\n'))
    fs.utimesSync(ruta, new Date(desde), new Date(desde))
    return ruta
  }
  const propia = escribir('propia.jsonl', 'm1')
  escribir('ajena.jsonl', 'a1')
  // Opus: 4 USD por millón de entrada en cada una.
  assert.deepEqual(costosDeCuenta(config, propia, desde, '2026-11-14T02:00:00.000Z'), { propio: 4, total: 8 })
})

test('partesDe no reparte con un costo ajeno de exactamente el 5 %', () => {
  assert.equal(partesDe('5h +28 %', { propio: 95, total: 100 }), undefined)
  assert.deepEqual(partesDe('5h +28 %', { propio: 94, total: 100 }), { five_hour: 26.3 })
})

test('mapa nombra como grande un archivo de 300 líneas y no detalla los sueltos que suman justo el tope', () => {
  assert.equal(mapa([{ ruta: 'grande.js', lineas: 700 }, { ruta: 'exacto.js', lineas: 300 }, { ruta: 'chico.js', lineas: 100 }], 1000)[1], '- ./ — 1100 (3 archivos; grande.js 700, exacto.js 300)')
  assert.equal(mapa([{ ruta: 'README.md', lineas: 300 }, { ruta: 'src/a.js', lineas: 1 }], 300)[1], '- ./* — 300 (1 archivos sueltos)')
})

test('--informe --areas no guarda un descarte cuya cita no nombra un archivo', () => {
  const { dir, carpeta, iniciar, correr, agente } = auditoria('descarte-sin-archivo')
  iniciar()
  agente('v1', 'verificador', 'CONTEOS: 0 confirmados · 0 sin confirmar · 1 descartados\n## Descartadas\n- ./:1 — motivo')
  assert.match(correr(['--informe', '--areas']), /^INFORME: /)
  assert.equal(fs.existsSync(path.join(carpeta, 'auditorias', path.basename(dir), 'descartes.jsonl')), false)
})
