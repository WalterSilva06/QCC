/** Tests de corrida.mjs: --informe, --sospechas y descartes. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { descarteDe } from './corrida.mjs'
import { SCRIPT, temporal, repo, auditoria } from './corrida.comun.mjs'

test('--informe imprime la ruta del informe de auditar junto a los registros y no crea nada', () => {
  const dir = repo()
  const sub = path.join(dir, 'sub')
  fs.mkdirSync(sub)
  const carpeta = temporal('informe')
  const informeDe = (sesion) => {
    const env = { ...process.env, FLUJOS_REGISTROS: path.join(carpeta, 'registros'), CLAUDE_CODE_SESSION_ID: sesion }
    const salida = spawnSync(process.execPath, [SCRIPT, '--informe'], { cwd: sub, env, encoding: 'utf8' }).stdout.trim()
    assert.match(salida, /^INFORME: /)
    return salida.slice('INFORME: '.length)
  }
  const ruta = informeDe('0a1b2c3d-4e5f-6789')
  assert.equal(path.isAbsolute(ruta), true)
  assert.equal(path.dirname(ruta), path.join(carpeta, 'auditorias', path.basename(dir)))
  // La sesión en el nombre separa dos auditorías del mismo minuto.
  assert.match(path.basename(ruta), /^\d{4}-\d{2}-\d{2}_\d{4}_0a1b2c3d\.md$/)
  assert.match(path.basename(informeDe('9f8e7d6c-4e5f-6789')), /^\d{4}-\d{2}-\d{2}_\d{4}_9f8e7d6c\.md$/)
  assert.equal(fs.existsSync(path.join(carpeta, 'auditorias')), false)
})

test('--informe usa el nombre de la carpeta actual fuera de un repo git', () => {
  const carpeta = temporal('informe-sin-git')
  const cwd = path.join(carpeta, 'suelta')
  fs.mkdirSync(cwd)
  const env = { ...process.env, FLUJOS_REGISTROS: path.join(carpeta, 'registros'), GIT_CEILING_DIRECTORIES: carpeta, CLAUDE_CODE_SESSION_ID: '' }
  const salida = spawnSync(process.execPath, [SCRIPT, '--informe'], { cwd, env, encoding: 'utf8' }).stdout.trim()
  assert.match(salida, /^INFORME: /)
  const ruta = salida.slice('INFORME: '.length)
  assert.equal(path.dirname(ruta), path.join(carpeta, 'auditorias', 'suelta'))
  assert.match(path.basename(ruta), /^\d{4}-\d{2}-\d{2}_\d{4}_sin-sesi\.md$/)
  assert.equal(fs.existsSync(path.join(carpeta, 'auditorias')), false)
})

test('--sospechas junta los bloques de los inspectores de la corrida y --fin borra el archivo', () => {
  const { carpeta, tmp, iniciar, correr, agente } = auditoria('sospechas')
  const archivo = path.join(tmp, 'sesion-a.sospechas.md')
  assert.match(correr(['--sospechas']), /^SOSPECHAS EN: s\/d /)
  iniciar()
  agente('i1', 'inspector', 'Leo el área.', 'SOSPECHAS\n- a.js:1 · bug — dice NO MIRADO y SOSPECHAS — <b>\nNO MIRADO\n- b.js — generado')
  agente('i2', 'inspector', 'Mejoras confirmadas, sin el bloque')
  agente('i3', 'inspector', '**SOSPECHAS**\n- c.js:3 · UX — x — y\n\nNO MIRADO: nada')
  agente('v1', 'verificador', 'SOSPECHAS\n- d.js:1 · bug — x — y')
  assert.equal(correr(['--sospechas']), `SOSPECHAS EN: ${archivo}\nBLOQUES: 2 de 3 inspectores`)
  const texto = fs.readFileSync(archivo, 'utf8')
  assert.deepEqual(texto.trim().split('\n\n').sort(), ['**SOSPECHAS**\n- c.js:3 · UX — x — y', 'SOSPECHAS\n- a.js:1 · bug — dice NO MIRADO y SOSPECHAS — <b>'])
  correr(['--fin', '--resultado', 'COMPLETO'])
  assert.deepEqual(fs.readdirSync(tmp), [])
  assert.equal(JSON.parse(fs.readFileSync(path.join(carpeta, 'registros', 'auditar.jsonl'), 'utf8')).roles.inspector.agentes, 3)
})

test('--fin con resultado DETENIDO conserva el archivo de sospechas', () => {
  const { tmp, iniciar, correr, agente } = auditoria('sospechas-detenido')
  const archivo = path.join(tmp, 'sesion-a.sospechas.md')
  iniciar()
  agente('i1', 'inspector', 'SOSPECHAS\n- a.js:1 · bug — x — y')
  assert.equal(correr(['--sospechas']), `SOSPECHAS EN: ${archivo}\nBLOQUES: 1 de 1 inspectores`)
  correr(['--fin', '--resultado', 'DETENIDO (verificador sin respuesta)'])
  assert.deepEqual(fs.readdirSync(tmp), ['sesion-a.sospechas.md'])
  assert.equal(fs.readFileSync(archivo, 'utf8').trim(), 'SOSPECHAS\n- a.js:1 · bug — x — y')
})

test('en /auditar-o:o --sospechas junta los inspectores de opencode, --informe escribe y --fin anota modo y tokens', () => {
  const { dir, carpeta, tmp, iniciar, correr, agente } = auditoria('auditar-o', '-p --a-la-vez 24 los permisos', 'auditar-o')
  iniciar()
  const estado = (id, datos) => fs.writeFileSync(path.join(tmp, `sesion-a.opencode-${id}.json`), JSON.stringify({ frente: id, rol: 'inspector', sesion: `ses_${id}`, archivos: [], correcciones: 0, pedidos: 2, tokens: { entrada: 10, leidos: 100, escritos: 0, salida: 7 }, costo: 0, avisos: [], ...datos }))
  estado('inspector1', { respuesta: 'Leo.\nSOSPECHAS\n- a.js:1 · bug — cita NO MIRADO — y\nNO MIRADO\n- b.js — generado' })
  estado('inspector2', {})
  estado('inspector3', { respuesta: 7 })
  estado('inspector4', { respuesta: 'No encontré nada raro.' })
  estado('explorador1', { rol: 'explorador', respuesta: 'SOSPECHAS\n- z.js:1 · bug — ajena — y' })
  // La cola también deja su estado: no es de ningún agente.
  fs.writeFileSync(path.join(tmp, 'sesion-a.opencode-cola.estado'), JSON.stringify({ pid: 1, hechas: [], fin: {} }))
  agente('f1', 'inspector-flujos', 'SOSPECHAS\n- c.js:3 · riesgo — x — y\nNO MIRADO\n- nada')
  const archivo = path.join(tmp, 'sesion-a.sospechas.md')
  assert.equal(correr(['--sospechas']), `SOSPECHAS EN: ${archivo}\nBLOQUES: 2 de 5 inspectores`)
  assert.equal(fs.readFileSync(archivo, 'utf8'), 'SOSPECHAS\n- c.js:3 · riesgo — x — y\n\nSOSPECHAS\n- a.js:1 · bug — cita NO MIRADO — y\n')
  agente('v1', 'verificador', 'CONTEOS: 1 confirmados · 0 sin confirmar · 1 descartados\n## Confirmados\n1. x')
  const salida = correr(['--informe', '--areas'], '- b.js — generado\n')
  assert.match(salida, /^INFORME: [^\n]+$/)
  assert.match(fs.readFileSync(salida.slice('INFORME: '.length), 'utf8'), new RegExp(`^# Auditoría de ${path.basename(dir)} · [^\\n]+\\n\\nPedido: los permisos\\n\\nCONTEOS: 1 [\\s\\S]*\\n## Áreas no miradas\\n- b\\.js — generado\\n$`))
  fs.rmSync(path.join(tmp, 'sesion-a.opencode-explorador1.json'))
  correr(['--fin', '--resultado', 'COMPLETO'])
  assert.deepEqual(fs.readdirSync(tmp), [])
  const fila = JSON.parse(fs.readFileSync(path.join(carpeta, 'registros', 'auditar.jsonl'), 'utf8'))
  assert.equal(fila.modo, 'opencode')
  assert.equal(fila.pedido, 'los permisos')
  assert.deepEqual(fila.hallazgos, { confirmados: 1, sinConfirmar: 0, descartados: 1 })
  assert.equal('inspector' in fila.roles, false)
  assert.equal(fila.roles['inspector-flujos'].agentes, 1)
  const inspector = { agentes: 4, pedidos: 8, tokens: { entrada: 40, leidos: 400, escritos: 0, salida: 28 }, costo: 0 }
  assert.deepEqual(fila.roles.opencode, { ...inspector, roles: { inspector } })
})

test('--sospechas tolera un null en el content de un inspector', () => {
  const { dir, carpeta, iniciar, correr, agente } = auditoria('sospechas-rara')
  iniciar()
  agente('i1', 'inspector', 'SOSPECHAS\n- a.js:1 · bug — x — y')
  const sub = path.join(carpeta, 'config', 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'), 'sesion-a', 'subagents')
  fs.writeFileSync(path.join(sub, 'agent-i1.jsonl'), JSON.stringify({
    type: 'assistant',
    timestamp: new Date().toISOString(),
    message: { id: 'i1-0', model: 'claude-opus-5-6', content: [null, { type: 'text', text: 'SOSPECHAS\n- a.js:1 · bug — x — y' }], usage: { output_tokens: 1 } },
  }))
  assert.match(correr(['--sospechas']), /BLOQUES: 1 de 1 inspectores/)
})

test('--sospechas sin ningún bloque da s/d y no deja un archivo de otra vez', () => {
  const { tmp, iniciar, correr } = auditoria('sospechas-vacias')
  iniciar()
  const archivo = path.join(tmp, 'sesion-a.sospechas.md')
  fs.writeFileSync(archivo, 'SOSPECHAS\n- vieja')
  assert.match(correr(['--sospechas']), /^SOSPECHAS EN: s\/d /)
  assert.equal(fs.existsSync(archivo), false)
})

test('--informe --areas escribe el informe con la respuesta del verificador y --fin anota sus hallazgos', () => {
  const { dir, carpeta, iniciar, correr, agente } = auditoria('informe-areas')
  iniciar()
  const sin = correr(['--informe', '--areas'], '- x\n')
  assert.match(sin, /^INFORME: .+\nSIN ESCRIBIR: ningún verificador con CONTEOS$/)
  assert.equal(fs.existsSync(path.join(carpeta, 'auditorias')), false)
  // La respuesta partida en dos mensajes va entera, y lo que hay antes de CONTEOS queda fuera.
  agente('v1', 'verificador', 'Abro las sospechas.', 'Listo.\nCONTEOS: 1 confirmados · 0 sin confirmar · 2 descartados\n## Confirmados\n1. [baja] a.js:1 · bug — `<command-name>` $HOME', '## Descartadas\n- b.js:2 — no pasa')
  const cuerpo = 'CONTEOS: 1 confirmados · 0 sin confirmar · 2 descartados\n## Confirmados\n1. [baja] a.js:1 · bug — `<command-name>` $HOME\n## Descartadas\n- b.js:2 — no pasa'
  for (const [areas, final] of [['- dist/ — generado\n', '- dist/ — generado'], ['', '- ninguna']]) {
    const salida = correr(['--informe', '--areas'], areas)
    assert.match(salida, /^INFORME: [^\n]+$/)
    const ruta = salida.slice('INFORME: '.length)
    const fecha = path.basename(ruta).slice(0, 15)
    assert.equal(fs.readFileSync(ruta, 'utf8'), `# Auditoría de ${path.basename(dir)} · ${fecha}\n\nPedido: los permisos\n\n${cuerpo}\n\n## Áreas no miradas\n${final}\n`)
  }
  correr(['--fin', '--resultado', 'COMPLETO'])
  const fila = JSON.parse(fs.readFileSync(path.join(carpeta, 'registros', 'auditar.jsonl'), 'utf8'))
  assert.deepEqual(fila.hallazgos, { confirmados: 1, sinConfirmar: 0, descartados: 2 })
  assert.equal('asesor' in fila, false)
})

test('--informe --areas guarda los descartes y --inicio --descartes da solo los de archivos sin cambios', () => {
  const { dir, carpeta, tmp, iniciar, correr, agente } = auditoria('descartes')
  const archivo = path.join(tmp, 'sesion-a.descartes.md')
  const escribir = (ruta, texto) => {
    fs.mkdirSync(path.dirname(path.join(dir, ruta)), { recursive: true })
    fs.writeFileSync(path.join(dir, ruta), texto)
  }
  for (const r of ['src/a.js', 'src/b.js', 'src/c.js', 'tests/a.test.js', 'uno/x.js', 'dos/x.js']) escribir(r, `// ${r}\n`)
  assert.match(correr(['--inicio', '--descartes']), /\nDESCARTES: ninguno$/)
  assert.doesNotMatch(correr(['--inicio']), /DESCARTES/)
  iniciar()
  agente('v1', 'verificador', [
    'CONTEOS: 0 confirmados · 1 sin confirmar · 7 descartados',
    '## Confirmados', 'ninguno',
    '## Sin confirmar', '- src/a.js:9 · bug — x — falta: y',
    '## Descartadas',
    '- src/a.js:1 · sin test — lo cubre `a.test.js:1`',
    `- ${path.join(dir, 'src', 'b.js')}:2 · puede ser null — a propósito`,
    '- src/c.js:3 · repetido — fuera del pedido',
    '- src/c.js:4 · repetido — duplicación, ajena al pedido',
    '- src/c.js:5 · sin guarda — lo valida no-esta.js:8',
    '- x.js:1 · ambigua — hay dos',
    '- la función — no nombra un archivo',
  ].join('\n'))
  // Un segundo informe de la misma corrida no repite las líneas al leerlas.
  for (let i = 0; i < 2; i++) assert.match(correr(['--informe', '--areas']), /^INFORME: [^\n]+$/)
  correr(['--fin', '--resultado', 'COMPLETO'])
  const [A, B] = ['- src/a.js:1 · sin test — lo cubre `a.test.js:1`\n', '- src/b.js:2 · puede ser null — a propósito\n']
  assert.ok(correr(['--inicio', '--descartes']).endsWith(`\nDESCARTES: ${archivo} (2)`))
  assert.equal(fs.readFileSync(archivo, 'utf8'), A + B)
  // Cambia el test que justificaba el primero: ya no vale, aunque su código siga igual.
  escribir('tests/a.test.js', '// otro\n')
  assert.ok(correr(['--inicio', '--descartes']).endsWith(`\nDESCARTES: ${archivo} (1)`))
  assert.equal(fs.readFileSync(archivo, 'utf8'), B)
  correr(['--fin'])
  assert.equal(fs.existsSync(archivo), false)
  fs.rmSync(path.join(dir, 'src', 'b.js'))
  assert.match(correr(['--inicio', '--descartes']), /\nDESCARTES: ninguno$/)
  assert.ok(fs.existsSync(path.join(carpeta, 'auditorias', path.basename(dir), 'descartes.jsonl')))
})

test('--informe --areas guarda los descartes en su propia línea aunque descartes.jsonl termine truncado', () => {
  const { dir, carpeta, tmp, iniciar, correr, agente } = auditoria('descartes-truncado')
  const archivo = path.join(tmp, 'sesion-a.descartes.md')
  const descartes = path.join(carpeta, 'auditorias', path.basename(dir), 'descartes.jsonl')
  for (const r of ['src/a.js', 'tests/a.test.js']) {
    fs.mkdirSync(path.dirname(path.join(dir, r)), { recursive: true })
    fs.writeFileSync(path.join(dir, r), `// ${r}\n`)
  }
  fs.mkdirSync(path.dirname(descartes), { recursive: true })
  fs.writeFileSync(descartes, '{"v":1,"t":"2026')
  iniciar()
  agente('v1', 'verificador', [
    'CONTEOS: 0 confirmados · 0 sin confirmar · 1 descartado',
    '## Confirmados', 'ninguno',
    '## Sin confirmar', 'ninguna',
    '## Descartadas',
    '- src/a.js:1 · sin test — lo cubre `a.test.js:1`',
  ].join('\n'))
  assert.match(correr(['--informe', '--areas']), /^INFORME: [^\n]+$/)
  const lineas = fs.readFileSync(descartes, 'utf8').trimEnd().split('\n')
  assert.equal(lineas[0], '{"v":1,"t":"2026')
  const nuevo = JSON.parse(lineas.at(-1))
  assert.equal(nuevo.texto, 'src/a.js:1 · sin test — lo cubre `a.test.js:1`')
  assert.ok(nuevo.archivos['src/a.js'])
  assert.ok(correr(['--inicio', '--descartes']).endsWith(`\nDESCARTES: ${archivo} (1)`))
  assert.equal(fs.readFileSync(archivo, 'utf8'), '- src/a.js:1 · sin test — lo cubre `a.test.js:1`\n')
})

test('descarteDe reconoce archivos sin extensión y no guarda una cita con línea que no encuentra', () => {
  const blobs = new Map([['src/a.js', '1'], ['Dockerfile', '2'], ['bin/tool', '3'], ['.gitignore', '4'], ['MODS.md', '5']])
  const archivos = (linea) => descarteDe(linea, '/repo', blobs)?.archivos
  assert.deepEqual(archivos('src/a.js:1 · corre como root — Dockerfile:1 fija el usuario'), { 'src/a.js': '1', Dockerfile: '2' })
  assert.deepEqual(archivos('bin/tool:8 · x — lo ignora .gitignore:3 y lo dice MODS.md.'), { 'bin/tool': '3', '.gitignore': '4', 'MODS.md': '5' })
  assert.deepEqual(archivos('`tool:8` · x — a propósito'), { 'bin/tool': '3' })
  assert.equal(archivos('src/a.js:1 · x — lo valida Makefile:3'), undefined)
  // Sin línea, una palabra con punto que no es un archivo no estorba.
  assert.deepEqual(archivos('src/a.js:1 · x — `lista.length` nunca es 0'), { 'src/a.js': '1' })
  assert.equal(archivos('la función — la prueba src/a.js:1'), undefined)
})
