import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { analizar, reporte, reporteRol, prohibido, probar, falla, archivosDe, trabajar, lote, partesDe, pedidoLiteral, corrige, preflight, MODELO, LOTE_MAX } from './trabajar.mjs'
import { arbolActual } from './corrida.mjs'

const SCRIPT = fileURLToPath(new URL('./trabajar.mjs', import.meta.url))

/** Las carpetas de `temporal`: se borran al terminar el archivo. */
const temporales = []
const temporal = (nombre) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `qcc-trabajar-${nombre}-`))
  temporales.push(dir)
  return dir
}
after(() => {
  for (const dir of temporales) fs.rmSync(dir, { recursive: true, force: true })
})
const CWD = path.join(os.tmpdir(), 'repo')
/** JSONL de `opencode run --format json`, con CRLF como en Windows. */
const jsonl = (...eventos) => eventos.map((e) => JSON.stringify({ sessionID: 'ses_abc', ...e })).join('\r\n') + '\r\n'
const herramienta = (tool, input, extra = {}) => ({ type: 'tool_use', part: { tool, state: { status: 'completed', input, ...extra } } })
const texto = (text) => ({ type: 'text', part: { text } })
const paso = (input, output, reasoning, read, write, cost) => ({ type: 'step_finish', part: { tokens: { input, output, reasoning, cache: { read, write } }, cost } })
const BLOQUE = 'ESTADO: HECHO\nARCHIVOS:\nsrc/a.mjs — suma el caso vacío\nTESTS: node --test · VERDE\nFUERA: nada\nNOTAS: ninguna'

/**
 * El entorno de una corrida `sesion` de /impl:o con su lectura inicial y, con `args`, su comando en el transcript:
 * `{ QCC_IMPL_TMP, CLAUDE_CODE_SESSION_ID, CLAUDE_CONFIG_DIR }`.
 */
function corrida(sesion, args) {
  const tmp = temporal(`${sesion}-tmp`)
  const config = temporal(`${sesion}-config`)
  const cwd = temporal(`${sesion}-cwd`)
  const t = '2026-11-14T01:00:00Z'
  fs.writeFileSync(path.join(tmp, `${sesion}.json`), JSON.stringify({ t, cwd }))
  const proyecto = path.join(config, 'projects', path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  if (args !== undefined) fs.writeFileSync(path.join(proyecto, `${sesion}.jsonl`), JSON.stringify({ type: 'user', timestamp: t, message: { content: `<command-name>/impl:o</command-name>\n<command-args>${args}</command-args>` } }) + '\n')
  return { QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: sesion, CLAUDE_CONFIG_DIR: config }
}

test('analizar lee la sesión, el último texto y los tokens de un JSONL con CRLF, y reporte copia el bloque', () => {
  const r = analizar(jsonl({ type: 'step_start' }, texto('pienso'), herramienta('write', { path: 'src/a.mjs', content: 'x' }), paso(10, 4, 2, 100, 5, 0.001), texto(`listo:\n${BLOQUE}\n\ndespués`), paso(3, 1, 0, 50, 0, 0.0005)), ['src/a.mjs'], CWD)
  assert.equal(r.sesion, 'ses_abc')
  assert.equal(r.pedidos, 2)
  assert.deepEqual(r.tokens, { entrada: 13, leidos: 150, escritos: 5, salida: 7 })
  assert.deepEqual(r.editados, ['src/a.mjs'])
  assert.deepEqual(r.fuera, [])
  assert.equal(reporte(r), `${BLOQUE}\nSESIÓN: ses_abc\nTOKENS: entrada 13 · leídos 150 · escritos 5 · salida 7 · costo 0.0015\nFUERA DE FRENTE: nada\nCOMANDOS PROHIBIDOS: nada`)
})

test('reporte da ESTADO: PARCIAL con los archivos de los eventos sin bloque, con un motivo o sin salida', () => {
  const r = analizar(jsonl(herramienta('edit', { filePath: path.join(CWD, 'src', 'a.mjs'), oldString: 'a', newString: 'b' }), texto('me quedé sin tiempo')), ['src/a.mjs'], CWD)
  assert.equal(reporte(r).split('\n').slice(0, 7).join('\n'), 'ESTADO: PARCIAL\nARCHIVOS:\nsrc/a.mjs\nTESTS: sin correr (sin reporte de opencode)\nFUERA: nada\nNOTAS: opencode no devolvió el bloque ESTADO\nSESIÓN: ses_abc')
  const conBloque = analizar(jsonl(texto(BLOQUE)), [], CWD)
  assert.match(reporte(conBloque, 'se pasó de 9 min y se cortó'), /^ESTADO: PARCIAL\nARCHIVOS:\nnada\nTESTS: sin correr \(sin reporte de opencode\)\n[\s\S]*NOTAS: se pasó de 9 min y se cortó\n/)
  assert.match(reporte(conBloque, 'se pasó de 9 min y se cortó', 'node --test · VERDE (tras el corte)'), /^ESTADO: PARCIAL\nARCHIVOS:\nnada\nTESTS: node --test · VERDE \(tras el corte\)\nFUERA: nada\nNOTAS: se pasó de 9 min y se cortó\n/)
  assert.match(reporte(analizar('', [], CWD)), /^ESTADO: PARCIAL\nARCHIVOS:\nnada\n[\s\S]*SESIÓN: s\/d\nTOKENS: entrada 0 · leídos 0 · escritos 0 · salida 0 · costo 0\n/)
})

test('analizar marca fuera de frente lo editado fuera de ARCHIVOS, también en un patch y en los toolCalls de execute', () => {
  const r = analizar(jsonl(
    herramienta('write', { path: 'otro.mjs', content: 'x' }),
    herramienta('edit', { filePath: path.join(CWD, 'src', 'a.mjs') }),
    herramienta('read', { path: 'leido.mjs' }),
    herramienta('patch', { patchText: '*** Begin Patch\n*** Update File: src/b.mjs\n@@\n-a\n+b\n*** Add File: src/a.test.mjs\n+x\n*** End Patch' }),
    { type: 'tool_use', part: { name: 'execute', state: { input: { code: 'await tools.write({})' }, metadata: { toolCalls: [{ tool: 'write', status: 'completed', input: { path: 'README.md' } }] } } } },
    texto(BLOQUE),
  ), ['src/a.mjs', 'src/a.test.mjs'], CWD)
  assert.deepEqual(r.editados, ['otro.mjs', 'src/a.mjs', 'src/b.mjs', 'src/a.test.mjs', 'README.md'])
  assert.deepEqual(r.fuera, ['otro.mjs', 'src/b.mjs', 'README.md'])
  const salida = reporte(r)
  assert.match(salida, /^ESTADO: BLOQUEADO\n/)
  assert.match(salida, /\nFUERA DE FRENTE:\n- otro.mjs\n- src\/b.mjs\n- README.md\nCOMANDOS PROHIBIDOS: nada$/)
})

test('analizar no cuenta lo editado fuera de la raíz del repo, como un temporal', () => {
  const otraUnidad = process.platform === 'win32' ? [herramienta('write', { path: 'Z:\\temp\\diag.mjs' })] : []
  const r = analizar(jsonl(
    herramienta('write', { path: path.join(os.tmpdir(), 'diag.mjs') }),
    herramienta('write', { path: '../vecino/x.mjs' }),
    ...otraUnidad,
    herramienta('edit', { filePath: 'src/a.mjs' }),
    texto(BLOQUE),
  ), ['src/a.mjs'], CWD)
  assert.deepEqual(r.editados, ['src/a.mjs'])
  assert.deepEqual(r.fuera, [])
  assert.match(reporte(r), /^ESTADO: HECHO\n[\s\S]*\nFUERA DE FRENTE: nada\n/)
})

test('prohibido marca git que escribe, .env, redirecciones y comandos que crean o modifican archivos', () => {
  for (const cmd of ['git commit -m x', 'git -C . add a.txt', 'git -c user.name=x commit -m y', 'git push', 'git stash', 'cat .env', 'type config\\.env.local', 'echo hola > a.txt', 'ls >> log.txt', 'pnpm test 2> err.txt', 'echo x > nul-x.txt', 'node -e "1"', 'sed -i s/a/b/ a.txt', 'python3 x.py', 'cat a | tee b', 'rm -rf dist', 'cd src && rm a.txt', 'mv a b', 'Set-Content a.txt hola', 'bash -c "git commit -m x"', "sh -c 'rm -rf dist'", 'powershell -NoProfile -Command "Set-Content a.txt hola"', 'cmd /c "echo x > a.txt"', 'env git commit -m x', 'bash -lc "git commit -m x"', 'powershell -ExecutionPolicy Bypass -Command "Set-Content a.txt x"', 'sudo bash -c "rm -rf dist"', 'env bash -c "git push"', 'timeout 60 bash -c "rm a"', 'timeout 60 rm a', 'nohup rm a', 'echo $(bash -c "rm a")', '(cd src && bash -c "rm a")']) {
    assert.equal(prohibido(cmd), true, cmd)
  }
  for (const cmd of ['node --test "qcc-impl/herramientas/*.test.mjs"', 'claude plugin test qcc-panel 2>&1 | grep -vE pass | tail -n 150', 'git status --short', 'git diff -- a.mjs', 'ls 2>/dev/null', 'dir > nul', 'grep -n "process.env" a.mjs', 'echo "(a) => a"', 'pnpm test', 'pnpm test src/validar-cp.test.ts', 'node --test tests/rm.test.mjs', 'git diff -- add.mjs', 'git --no-pager log --oneline', 'pnpm vitest run -t "renders <Button>"', "git log --format='%h > %s'", 'echo x > nul', 'bash -c "pnpm test -t \'a > b\'"', 'sh -c "git status"', 'echo "x; bash -c \'rm a\'"', 'bash -lc "pnpm test"', 'timeout 60 pnpm test']) {
    assert.equal(prohibido(cmd), false, cmd)
  }
  for (const cmd of ['node --input-type=module -e "console.log(1)"', 'node -p 1', 'node --eval=1', 'bash -c "node -e 1"']) {
    assert.equal(prohibido(cmd), true, cmd)
  }
  const r = analizar(jsonl(herramienta('shell', { command: 'git commit -m "listo"\n', workdir: CWD }), herramienta('bash', { command: 'git status' }), texto(BLOQUE)), [], CWD)
  assert.deepEqual(r.prohibidos, ['git commit -m "listo"'])
  assert.match(reporte(r), /^ESTADO: BLOQUEADO\n[\s\S]*\nCOMANDOS PROHIBIDOS:\n- git commit -m "listo"$/)
})

test('reporte copia unas NOTAS de varias líneas hasta la línea en blanco o el cierre del bloque', () => {
  const notas = 'NOTAS:\n- descartado: src/a.mjs:3 — pasa sin cambio\n- sin tests de b'
  const bloque = `ESTADO: HECHO\nARCHIVOS:\nsrc/a.mjs — x\nTESTS: node --test · VERDE\nFUERA: nada\n${notas}`
  for (const resto of ['', '\n\nListo, eso es todo.', '\n\`\`\`\nListo.']) {
    assert.ok(reporte(analizar(jsonl(texto(`\`\`\`\n${bloque}${resto}`.replace(/\n/g, '\r\n'))), [], CWD)).startsWith(`${bloque}\nSESIÓN: ses_abc\n`), JSON.stringify(resto))
  }
})

test('archivosDe lee ARCHIVOS separados por coma o uno por línea', () => {
  assert.deepEqual(archivosDe('PEDIDO: x\nFRENTE: 1 · a\nARCHIVOS: `src/a.mjs`, src/a.test.mjs\nTAREA: y'), ['src/a.mjs', 'src/a.test.mjs'])
  assert.deepEqual(archivosDe('ARCHIVOS:\nsrc/a.mjs — nuevo\n- docs/B.md\nTAREA: y'), ['src/a.mjs', 'docs/B.md'])
  assert.deepEqual(archivosDe('ANTERIOR: falta x\nARCHIVOS: c.mjs'), ['c.mjs'])
  assert.deepEqual(archivosDe('ANTERIOR: falta x'), [])
})

test('trabajar corre el frente, guarda su estado y --corregir sigue su sesión con los ARCHIVOS sumados', async () => {
  const tmp = temporal('estado')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-t'
  const llamadas = []
  const ejecutar = (salida, extra = {}) => async (args) => {
    llamadas.push({ args, mensaje: fs.readFileSync(args[args.indexOf('--file') + 1], 'utf8') })
    return { salida, error: '', codigo: 0, vencida: false, ...extra }
  }
  const encargo = 'PEDIDO: x\nFRENTE: 1 · a\nARCHIVOS: src/a.mjs\nTAREA: y'
  const uno = await trabajar(['--frente', '1'], encargo, ejecutar(jsonl(herramienta('write', { path: 'src/a.mjs' }), texto(BLOQUE), paso(10, 4, 2, 100, 5, 0.001))))
  assert.match(uno, /^ESTADO: HECHO\n/)
  assert.deepEqual(llamadas[0].args, ['run', '--standalone', '--auto', '--archived', '--format', 'json', '--model', `${MODELO}#max`, '--file', path.join(tmp, 'sesion-t.opencode-1.md'), 'Sigue las instrucciones del archivo adjunto.'])
  assert.match(llamadas[0].mensaje, /^Eres un \*\*trabajador\*\*/)
  assert.ok(llamadas[0].mensaje.endsWith(`\n\n${encargo}`))
  const anterior = 'ANTERIOR: falta el caso vacío\nARCHIVOS: src/b.mjs'
  const dos = await trabajar(['--frente', '1', '--corregir'], anterior, ejecutar(jsonl(herramienta('edit', { filePath: 'src/b.mjs' }), texto(BLOQUE), paso(1, 1, 0, 0, 0, 0))))
  assert.match(dos, /\nFUERA DE FRENTE: nada\n/)
  assert.deepEqual(llamadas[1].args.slice(-5), ['--session', 'ses_abc', '--file', path.join(tmp, 'sesion-t.opencode-1.md'), 'Sigue las instrucciones del archivo adjunto.'])
  assert.equal(llamadas[1].mensaje, anterior)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(tmp, 'sesion-t.opencode-1.json'), 'utf8')), { frente: '1', sesion: 'ses_abc', archivos: ['src/a.mjs', 'src/b.mjs'], correcciones: 1, pedidos: 2, tokens: { entrada: 11, leidos: 100, escritos: 5, salida: 7 }, costo: 0.001 })
  await assert.rejects(trabajar(['--frente', '2', '--corregir'], anterior, ejecutar('')), /sin sesión de opencode de 2/)
  await assert.rejects(trabajar(['--frente', '../x'], encargo, ejecutar('')), /^Error: uso:/)
  await assert.rejects(trabajar([], encargo, ejecutar('')), /^Error: uso:/)
  assert.match(await trabajar(['--frente', '3'], encargo, ejecutar(jsonl(texto(BLOQUE)), { codigo: null, vencida: true })), /^ESTADO: PARCIAL\n[\s\S]*NOTAS: se pasó de 9 min y se cortó\n/)
  assert.match(await trabajar(['--frente', '4'], encargo, ejecutar('', { codigo: 1, error: 'boom' })), /NOTAS: opencode salió con código 1: boom\n/)
})

test('trabajar corre los TESTS de un frente cortado por tiempo, también en una corrección, y deja el resultado en su línea TESTS', async () => {
  const tmp = temporal('corte')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-c'
  const cortado = { codigo: null, vencida: true }
  const ejecutar = (salida, extra = {}) => async () => ({ salida, error: '', codigo: 0, vencida: false, ...extra })
  const corridos = []
  const shell = (resultado) => async (cmd, ms) => {
    corridos.push({ cmd, ms })
    return { salida: '', error: '', todo: '', codigo: 0, vencida: false, ...resultado }
  }
  const cmd = 'node --test src/a.test.mjs'
  const encargo = (tests) => `PEDIDO: x\nFRENTE: 1 · a\nARCHIVOS: src/a.mjs\nTAREA: corre los tests así:\nTESTS: pnpm test\n${tests === undefined ? '' : `TESTS: ${tests}\n`}REGLAS: ninguna`
  const linea = (salida) => salida.match(/^TESTS: .*$/m)[0]
  const estado = (id) => JSON.parse(fs.readFileSync(path.join(tmp, `sesion-c.opencode-${id}.json`), 'utf8'))

  const verde = await trabajar(['--frente', '1'], encargo(`\`${cmd}\``), ejecutar(jsonl(herramienta('write', { path: 'src/a.mjs' }), texto(BLOQUE)), cortado), undefined, shell({}))
  assert.match(verde, /^ESTADO: PARCIAL\nARCHIVOS:\nsrc\/a\.mjs\nTESTS: node --test src\/a\.test\.mjs · VERDE \(tras el corte\)\nFUERA: nada\nNOTAS: se pasó de 9 min y se cortó\nSESIÓN: ses_abc\n/)
  assert.deepEqual(corridos, [{ cmd, ms: 45_000 }])
  assert.equal(estado(1).tests, cmd)

  const anterior = 'ANTERIOR: se cortó por tiempo\nTESTS: otro comando · VERDE (tras el corte)'
  const rojo = await trabajar(['--frente', '1', '--corregir'], anterior, ejecutar(jsonl(texto('sigo')), cortado), undefined, shell({ codigo: 1, todo: 'uno\r\n✖ falla el caso vacío\r\n\r\n' }))
  assert.equal(linea(rojo), `TESTS: ${cmd} · ROJO (tras el corte: ✖ falla el caso vacío)`)
  assert.equal(corridos[1].cmd, cmd)
  assert.equal(estado(1).tests, cmd)
  assert.equal(linea(await trabajar(['--frente', '1', '--corregir'], anterior, ejecutar('', cortado), undefined, shell({ codigo: 3 }))), `TESTS: ${cmd} · ROJO (tras el corte: código 3)`)
  assert.equal(linea(await trabajar(['--frente', '1', '--corregir'], anterior, ejecutar('', cortado), undefined, shell({ codigo: null, vencida: true }))), `TESTS: ${cmd} · sin correr (tras el corte: pasó de 45 s)`)
  assert.equal(corridos.length, 4)

  // Lo que queda igual: un comando prohibido, un frente sin cortar o sin TESTS, y un rol.
  const nadie = async () => assert.fail('no corre tests')
  const igual = 'TESTS: sin correr (sin reporte de opencode)'
  const prohibidos = await trabajar(['--frente', '2'], encargo('pnpm test > salida.txt'), ejecutar('', cortado), undefined, nadie)
  assert.equal(linea(prohibidos), 'TESTS: pnpm test > salida.txt · sin correr (comando prohibido)')
  assert.match(prohibidos, /\nNOTAS: se pasó de 9 min y se cortó\n/)
  assert.equal(linea(await trabajar(['--frente', '3'], encargo(cmd), ejecutar(jsonl(texto('sin bloque'))), undefined, nadie)), igual)
  assert.equal(linea(await trabajar(['--frente', '4'], encargo(cmd), ejecutar('', { codigo: 1, error: 'boom' }), undefined, nadie)), igual)
  assert.equal(linea(await trabajar(['--frente', '5'], encargo('ninguno'), ejecutar(jsonl(texto('sigo')), cortado), undefined, nadie)), igual)
  assert.equal('tests' in estado(5), false)
  assert.equal(linea(await trabajar(['--frente', '5', '--corregir'], anterior, ejecutar('', cortado), undefined, nadie)), igual)
  assert.equal(linea(await trabajar(['--frente', '6'], 'PEDIDO: x\nFRENTE: 6 · a\nARCHIVOS: src/a.mjs\nTAREA: y', ejecutar('', cortado), undefined, nadie)), igual)
  assert.match(await trabajar(['--rol', 'explorador'], `PEDIDO: x\nTESTS: ${cmd}`, ejecutar('', cortado), undefined, nadie), /^SIN RESPUESTA: se pasó de 8 min y se cortó\n/)
})

test('probar corre el comando por la shell: VERDE, ROJO con su última línea, y lo mata si pasa del tope', async () => {
  const dir = temporal('probar')
  const guion = (nombre, codigo) => {
    fs.writeFileSync(path.join(dir, nombre), codigo)
    return `node "${path.join(dir, nombre).replace(/\\/g, '/')}"`
  }
  assert.equal(await probar(guion('verde.mjs', 'console.log("ok")')), 'VERDE (tras el corte)')
  assert.equal(await probar(guion('rojo.mjs', 'console.log("uno\\nfalla el caso vacío\\n")\nprocess.exit(1)')), 'ROJO (tras el corte: falla el caso vacío)')
  const desde = Date.now()
  assert.equal(await probar(guion('lento.mjs', 'setTimeout(() => {}, 60_000)'), 300), 'sin correr (tras el corte: pasó de 0.3 s)')
  assert.ok(Date.now() - desde < 20_000)
  assert.equal(await probar('rm -rf dist', 300, async () => assert.fail('no corre un comando prohibido')), 'sin correr (comando prohibido)')
})

test('falla da la primera falla y el total de los tests, también en TAP, y si no los hay la última línea', async () => {
  const node = '▶ suma\n  ✔ caso a (1ms)\n  ✖ caso vacío (2ms)\n✖ suma (3ms)\nℹ tests 2\nℹ pass 1\nℹ fail 1\n\n✖ failing tests:\n\ntest at a.test.mjs:3:3\n✖ caso vacío (2ms)\n  AssertionError: falla\n  }\n'
  assert.equal(falla(node), '✖ caso vacío (2ms) · ℹ fail 1')
  assert.equal(falla(node.replace(/\n/g, '\r\n')), '✖ caso vacío (2ms) · ℹ fail 1')
  assert.equal(falla('TAP version 13\nnot ok 1 - suma\n  ---\n# pass 0\n# fail 1\n'), 'not ok 1 - suma · # fail 1')
  assert.equal(falla('ℹ fail 2\n  }\n'), 'ℹ fail 2')
  assert.equal(falla('uno\nfalla el caso vacío\n'), 'falla el caso vacío')
  assert.equal(falla(''), '')
  assert.equal(await probar('node --test', 300, async () => ({ todo: node, codigo: 1, vencida: false })), 'ROJO (tras el corte: ✖ caso vacío (2ms) · ℹ fail 1)')
})

test('trabajar y lote anteponen el pedido del transcript a cada entrada que no abre con PEDIDO y lo dejan en pedido.txt', async () => {
  const pedido = 'cambia a.mjs:\nARCHIVOS: los de siempre'
  const env = corrida('sesion-q', `-p ${pedido}\n`)
  const configPrevia = process.env.CLAUDE_CONFIG_DIR
  Object.assign(process.env, env)
  try {
    await conPedido(env, pedido)
  } finally {
    if (configPrevia === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = configPrevia
  }
})

/** Los casos del test de arriba, con el entorno de la corrida `sesion-q` ya puesto. */
async function conPedido(env, pedido) {
  const mensajes = []
  const ejecutar = async (args) => {
    mensajes.push(fs.readFileSync(args[args.indexOf('--file') + 1], 'utf8'))
    return { salida: jsonl(texto(BLOQUE)), error: '', codigo: 0, vencida: false }
  }
  const archivo = path.join(env.QCC_IMPL_TMP, 'sesion-q.opencode-pedido.txt')
  await trabajar(['--frente', '1'], 'ARCHIVOS: src/a.mjs\nTAREA: y', ejecutar)
  assert.match(mensajes[0], /^Eres un \*\*trabajador\*\*/)
  assert.ok(mensajes[0].endsWith(`\n\nPEDIDO: ${pedido}\nARCHIVOS: src/a.mjs\nTAREA: y`), mensajes[0].slice(-120))
  assert.equal(fs.readFileSync(archivo, 'utf8'), pedido)
  assert.deepEqual(pedidoLiteral(), { archivo, texto: pedido })
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(env.QCC_IMPL_TMP, 'sesion-q.opencode-1.json'), 'utf8')).archivos, ['src/a.mjs'])
  await trabajar(['--frente', '2'], 'PEDIDO: otro\nARCHIVOS: b.mjs', ejecutar)
  assert.ok(mensajes[1].endsWith('\n\nPEDIDO: otro\nARCHIVOS: b.mjs'), mensajes[1].slice(-120))
  await trabajar(['--frente', '1', '--corregir'], 'ANTERIOR: falta x', ejecutar)
  assert.equal(mensajes[2], 'ANTERIOR: falta x')
  await lote(['--rol', 'explorador', '--lote'], '>>> 1\nÁREA: a\n>>> 2\nÁREA: b', ejecutar)
  assert.deepEqual(mensajes.slice(3).map((m) => m.slice(m.lastIndexOf('\n\n') + 2)).sort(), [`PEDIDO: ${pedido}\nÁREA: a`, `PEDIDO: ${pedido}\nÁREA: b`])
  await lote(['--lote', '--corregir'], '>>> 1\nANTERIOR: sigue rojo', ejecutar)
  assert.equal(mensajes[5], 'ANTERIOR: sigue rojo')
  const enMedio = 'FRENTE: 3\nARCHIVOS: c.mjs\nTAREA: copia el texto\nPEDIDO: en medio'
  await lote(['--lote'], `>>> 3\n${enMedio}`, ejecutar)
  assert.ok(mensajes[6].endsWith(`\n\nPEDIDO: ${pedido}\n${enMedio}`), mensajes[6].slice(-160))
  await trabajar(['--frente', '4'], '\n PEDIDO: propio\nARCHIVOS: d.mjs', ejecutar)
  assert.ok(mensajes[7].endsWith('\n\n\n PEDIDO: propio\nARCHIVOS: d.mjs'), mensajes[7].slice(-120))
  mensajes.length = 6
  Object.assign(process.env, corrida('sesion-v'))
  assert.deepEqual(pedidoLiteral(), { archivo: path.join(process.env.QCC_IMPL_TMP, 'sesion-v.opencode-pedido.txt'), texto: '' })
  assert.equal(fs.existsSync(path.join(process.env.QCC_IMPL_TMP, 'sesion-v.opencode-pedido.txt')), false)
  await trabajar(['--frente', '1'], 'ARCHIVOS: src/a.mjs\nTAREA: y', ejecutar)
  assert.ok(mensajes[6].endsWith('\n\nARCHIVOS: src/a.mjs\nTAREA: y'), mensajes[6].slice(-120))
}

test('la línea de comandos imprime ÁRBOL antes de un --corregir, PEDIDO EN antes de lo demás y falla sin pedido si una parte no abre con PEDIDO', () => {
  const dir = temporal('cli')
  execFileSync('git', ['init', '-q', dir])
  fs.writeFileSync(path.join(dir, 'a.txt'), 'uno\n')
  const correr = (cwd, env, args, input) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd, input, encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env } })
  const vacia = corrida('sesion-c')
  const uno = correr(dir, vacia, ['--frente', '9', '--corregir'], 'ANTERIOR: x')
  assert.equal(uno.stdout, `ÁRBOL: ${arbolActual(dir)}\n`)
  assert.match(uno.stdout, /^ÁRBOL: [0-9a-f]{40}\n$/)
  assert.match(uno.stderr, /^sin sesión de opencode de 9/)
  assert.equal(uno.status, 2)
  const sinSesion = (id) => `ERROR: sin sesión de opencode de ${id}: lánzalo como frente nuevo, sin --corregir y con FRENTE:`
  const varios = correr(dir, vacia, ['--lote', '--corregir'], '>>> 8\nANTERIOR: x\n>>> 9\nANTERIOR: y')
  assert.equal(varios.stdout, `ÁRBOL: ${arbolActual(dir)}\n>>> 8\n${sinSesion(8)}\n\n>>> 9\n${sinSesion(9)}\n`)
  assert.equal(varios.status, 0)
  // Sin --corregir, las partes con ANTERIOR y sin FRENTE corrigen: ÁRBOL y nada de pedido.
  const solas = correr(dir, vacia, ['--lote'], '>>> 8\nANTERIOR: x\n>>> 9\nARCHIVOS: b.mjs\nANTERIOR: y')
  assert.equal(solas.stdout, `ÁRBOL: ${arbolActual(dir)}\n>>> 8\n${sinSesion(8)}\n\n>>> 9\n${sinSesion(9)}\n`)
  assert.equal(solas.status, 0)
  // Mezcladas: ÁRBOL primero y el pedido solo para la nueva, que sin él falla antes de correr nada.
  const mezcla = correr(dir, vacia, ['--lote'], '>>> 8\nANTERIOR: x\n>>> 9\nFRENTE: 9\nARCHIVOS: a.mjs\nTAREA: y')
  assert.equal(mezcla.stdout, `ÁRBOL: ${arbolActual(dir)}\n`)
  assert.match(mezcla.stderr, /^sin el pedido de la corrida \(no está en el transcript\): escribe «PEDIDO: <literal>» en cada parte nueva/)
  assert.equal(mezcla.status, 2)
  assert.equal(correr(temporal('cli-sin-git'), vacia, ['--frente', '9', '--corregir'], 'ANTERIOR: x').stdout, 'ÁRBOL: s/d (no es un repo git)\n')
  for (const args of [['--frente', '1'], ['--lote'], ['--rol', 'explorador', '--lote']]) {
    const sin = correr(dir, vacia, args, '>>> 1\nARCHIVOS: a.mjs\nTAREA: y')
    assert.equal(sin.stdout, '', args.join(' '))
    assert.match(sin.stderr, /^sin el pedido de la corrida \(no está en el transcript\): escribe «PEDIDO: <literal>» en cada parte/, args.join(' '))
    assert.equal(sin.status, 2, args.join(' '))
  }
  for (const [args, input] of [[['--rol', 'malo', '--lote'], '>>> 1\nPEDIDO: x\nÁREA: a\n>>> 2\nÁREA: b'], [['--rol', 'malo', '--lote'], '>>> 1\nÁREA: a\n>>> 2\nPEDIDO: x\nÁREA: b'], [['--frente', '1'], 'ARCHIVOS: a.mjs\nTAREA: y\nPEDIDO: en medio']]) {
    const parcial = correr(dir, vacia, args, input)
    assert.equal(parcial.stdout, '', input)
    assert.match(parcial.stderr, /^sin el pedido de la corrida /, input)
    assert.equal(parcial.status, 2, input)
  }
  const propia = correr(dir, vacia, ['--rol', 'malo', '--lote'], '>>> 1\nPEDIDO: x\nÁREA: a\n>>> 2\n\nPEDIDO: x\nÁREA: b')
  assert.match(propia.stdout, /^>>> 1\nERROR: uso: [^\n]*\n\n>>> 2\nERROR: uso: /)
  assert.equal(propia.status, 0)
  const conComando = corrida('sesion-d', 'aplica plan.md')
  const lotePedido = correr(dir, conComando, ['--rol', 'malo', '--lote'], '>>> 1\nÁREA: a')
  const archivo = path.join(conComando.QCC_IMPL_TMP, 'sesion-d.opencode-pedido.txt')
  assert.match(lotePedido.stdout, /^PEDIDO EN: [^\n]+\n>>> 1\nERROR: uso: /)
  assert.equal(lotePedido.stdout.split('\n')[0], `PEDIDO EN: ${archivo}`)
  assert.equal(fs.readFileSync(archivo, 'utf8'), 'aplica plan.md')
})

test('corrige: con --corregir, o en un frente con ANTERIOR y sin FRENTE', () => {
  assert.equal(corrige(['--frente', '1'], 'ARCHIVOS: b.mjs\nANTERIOR: sigue rojo'), true)
  assert.equal(corrige(['--frente', '1', '--corregir'], 'FOCO: x'), true)
  assert.equal(corrige(['--rol', 'explorador', '--corregir'], 'FOCO: x'), true)
  assert.equal(corrige(['--frente', '1'], 'FRENTE: 1 · a\nTAREA: y\nANTERIOR: en la TAREA'), false)
  assert.equal(corrige(['--frente', '1'], 'TAREA: y\n  ANTERIOR: citado'), false)
  assert.equal(corrige(['--rol', 'explorador'], 'ANTERIOR: x'), false)
})

test('lote junta correcciones y frentes nuevos: la corrección sigue su sesión sin el pedido y la nueva lo lleva', async () => {
  const env = corrida('sesion-m', 'arregla m.mjs')
  const configPrevia = process.env.CLAUDE_CONFIG_DIR
  Object.assign(process.env, env)
  try {
    const llamadas = []
    const ejecutar = async (args) => {
      llamadas.push({ args, mensaje: fs.readFileSync(args[args.indexOf('--file') + 1], 'utf8') })
      return { salida: jsonl(texto(BLOQUE)), error: '', codigo: 0, vencida: false }
    }
    await trabajar(['--frente', '1'], 'FRENTE: 1 · a\nARCHIVOS: a.mjs\nTAREA: y', ejecutar)
    const salida = await lote(['--lote'], '>>> 1\nARCHIVOS: b.mjs\nANTERIOR: sigue rojo\n>>> 2\nFRENTE: 2 · b\nARCHIVOS: c.mjs\nTAREA: z\nANTERIOR: citado en la TAREA', ejecutar)
    assert.match(salida, /^>>> 1\nESTADO: HECHO\n[\s\S]*\n\n>>> 2\nESTADO: HECHO\n/)
    const correccion = llamadas.slice(1).find((l) => l.args.includes('--session'))
    const nueva = llamadas.slice(1).find((l) => !l.args.includes('--session'))
    assert.equal(correccion.mensaje, 'ARCHIVOS: b.mjs\nANTERIOR: sigue rojo')
    assert.deepEqual(correccion.args.slice(-5, -3), ['--session', 'ses_abc'])
    assert.ok(nueva.mensaje.endsWith('\n\nPEDIDO: arregla m.mjs\nFRENTE: 2 · b\nARCHIVOS: c.mjs\nTAREA: z\nANTERIOR: citado en la TAREA'), nueva.mensaje.slice(-160))
    const estado = (id) => JSON.parse(fs.readFileSync(path.join(env.QCC_IMPL_TMP, `sesion-m.opencode-${id}.json`), 'utf8'))
    assert.deepEqual([estado(1).archivos, estado(1).correcciones], [['a.mjs', 'b.mjs'], 1])
    assert.deepEqual([estado(2).archivos, estado(2).correcciones], [['c.mjs'], 0])
  } finally {
    if (configPrevia === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = configPrevia
  }
})

test('opencode.json y opencode.lectura.json declaran los esfuerzos low y max de MODELO', () => {
  const [proveedor, modelo] = MODELO.split('/')
  for (const archivo of ['opencode.json', 'opencode.lectura.json']) {
    const { reasoning } = JSON.parse(fs.readFileSync(new URL(`./${archivo}`, import.meta.url), 'utf8')).providers[proveedor].models[modelo].capabilities
    assert.equal(reasoning.supported, true, archivo)
    for (const esfuerzo of ['low', 'max']) assert.ok(reasoning.effort.includes(esfuerzo), `${archivo}: ${esfuerzo}`)
  }
})

test('trabajar corre el frente en MODELO con esfuerzo max y opencode.json, también al seguir su sesión', async () => {
  process.env.QCC_IMPL_TMP = temporal('frente')
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-p'
  const llamadas = []
  const ejecutar = async (args, tope, config) => {
    llamadas.push({ args, tope, config })
    return { salida: jsonl(texto(BLOQUE)), error: '', codigo: 0, vencida: false }
  }
  await trabajar(['--frente', '1'], 'ARCHIVOS: src/a.mjs\nTAREA: y', ejecutar)
  await trabajar(['--frente', '1', '--corregir'], 'ANTERIOR: sigue rojo', ejecutar)
  assert.equal(llamadas[0].args[llamadas[0].args.indexOf('--model') + 1], `${MODELO}#max`)
  assert.equal(llamadas[1].args[llamadas[1].args.indexOf('--model') + 1], `${MODELO}#max`)
  assert.ok(llamadas[1].args.includes('--session'))
  assert.equal(llamadas[0].tope, 9 * 60_000)
  assert.match(llamadas[0].config, /opencode\.json$/)
})

test('trabajar --rol corre el agente de solo lectura en MODELO con esfuerzo low, la config de lectura y su respuesta tal cual', async () => {
  const tmp = temporal('rol')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-r'
  const llamadas = []
  const ejecutar = (salida, extra = {}) => async (args, tope, config) => {
    llamadas.push({ args, tope, config, mensaje: fs.readFileSync(args[args.indexOf('--file') + 1], 'utf8') })
    return { salida, error: '', codigo: 0, vencida: false, ...extra }
  }
  const informe = 'ARCHIVOS\n- src/a.mjs:1-20 — x\nDUDAS\n- ninguno'
  const uno = await trabajar(['--rol', 'explorador', '--frente', '2'], 'PEDIDO: x\nÁREA: src/', ejecutar(jsonl(texto(`${informe}\r\n`), paso(10, 4, 0, 100, 0, 0.001))))
  assert.equal(uno, `${informe}\nTOKENS: entrada 10 · leídos 100 · escritos 0 · salida 4 · costo 0.001`)
  assert.equal(llamadas[0].args[llamadas[0].args.indexOf('--model') + 1], `${MODELO}#low`)
  assert.match(llamadas[0].mensaje, /^Eres el \*\*explorador\*\*/)
  assert.match(llamadas[0].config, /opencode\.lectura\.json$/)
  assert.equal(llamadas[0].tope, 8 * 60_000)
  assert.ok(fs.existsSync(path.join(tmp, 'sesion-r.opencode-explorador2.json')))
  const sucio = await trabajar(['--rol', 'explorador'], 'PEDIDO: x', ejecutar(jsonl(texto(informe), herramienta('write', { path: 'a.mjs' }), herramienta('bash', { command: 'node -e "console.log(1)"' }), herramienta('bash', { command: 'rm b.mjs' }))))
  assert.match(sucio, /\nTOKENS: [^\n]*\nEDITÓ:\n- a\.mjs\nCOMANDOS PROHIBIDOS:\n- node -e "console\.log\(1\)"\n- rm b\.mjs$/)
  await trabajar(['--rol', 'explorador', '--corregir'], 'FOCO: lo de arriba', ejecutar(jsonl(texto(informe))))
  assert.equal(llamadas[2].mensaje, 'FOCO: lo de arriba')
  assert.deepEqual(llamadas[2].args.slice(-5, -3), ['--session', 'ses_abc'])
  assert.equal(llamadas[2].args[llamadas[2].args.indexOf('--model') + 1], `${MODELO}#low`)
  assert.match(await trabajar(['--rol', 'explorador'], 'x', ejecutar('', { codigo: null, vencida: true })), /^SIN RESPUESTA: se pasó de 8 min y se cortó\nTOKENS: /)
  assert.match(await trabajar(['--rol', 'explorador'], 'x', ejecutar(jsonl(paso(1, 0, 0, 0, 0, 0)))), /^SIN RESPUESTA: opencode no devolvió texto\n/)
  for (const rol of ['trabajador', 'asesor', 'revisor']) await assert.rejects(trabajar(['--rol', rol], 'x', ejecutar('')), /^Error: uso:/)
  await assert.rejects(trabajar(['--rol', 'explorador', '--frente', '../x'], 'x', ejecutar('')), /^Error: uso:/)
})

test('reporteRol no copia lo que no hubo', () => {
  assert.equal(reporteRol(analizar(jsonl(texto('CONSEJO: SIGUE')), [], CWD)), 'CONSEJO: SIGUE\nTOKENS: entrada 0 · leídos 0 · escritos 0 · salida 0 · costo 0')
})

test('partesDe parte por «>>> <id>» y lote corre las partes a la vez, hasta LOTE_MAX, en su orden', async () => {
  assert.deepEqual(partesDe('>>> 1\r\nPEDIDO: a\r\n\r\n>>> b2\nPEDIDO: b\n>>>no es cabecera\n'), [{ id: '1', texto: 'PEDIDO: a' }, { id: 'b2', texto: 'PEDIDO: b\n>>>no es cabecera' }])
  assert.deepEqual(partesDe(' \n'), [])
  assert.throws(() => partesDe('sin cabeceras'), /texto antes de la primera cabecera/)
  for (const mala of ['>>> 2 · título', '>>> x/y', '>>>  2', '>>> suma(1, 2)']) {
    assert.throws(() => partesDe(`>>> 1\nA\n${mala}\nB\n`), (e) => e.message.includes(`cabecera inválida: «${mala}»`), mala)
  }
  assert.throws(() => partesDe('>>> 1 · título\nA\n>>> 2\nB\n'), /cabecera inválida: «>>> 1 · título»/)
  assert.deepEqual(partesDe('\n  \n>>> 1\nA'), [{ id: '1', texto: 'A' }])
  process.env.QCC_IMPL_TMP = temporal('lote')
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-l'
  let corriendo = 0
  let maximo = 0
  const vistos = []
  const ejecutar = async (args) => {
    corriendo++
    maximo = Math.max(maximo, corriendo)
    vistos.push(args[args.indexOf('--model') + 1])
    await new Promise((r) => setTimeout(r, 5))
    corriendo--
    return { salida: jsonl(texto(BLOQUE)), error: '', codigo: 0, vencida: false }
  }
  const n = LOTE_MAX + 3
  const entrada = Array.from({ length: n }, (_, i) => `>>> ${i + 1}\nARCHIVOS: src/${i}.mjs\nTAREA: y`).join('\n')
  const salida = await lote(['--lote'], entrada, ejecutar)
  assert.equal(maximo, LOTE_MAX)
  assert.deepEqual([...salida.matchAll(/^>>> (\d+)\nESTADO: HECHO$/gm)].map((m) => Number(m[1])), Array.from({ length: n }, (_, i) => i + 1))
  assert.ok(vistos.every((m) => m === `${MODELO}#max`))
  const roles = await lote(['--rol', 'explorador', '--lote'], '>>> 1\nÁREA: a\n>>> 2\nÁREA: b', async () => ({ salida: jsonl(texto('ARCHIVOS\n- ninguno')), error: '', codigo: 0, vencida: false }))
  assert.match(roles, /^>>> 1\nARCHIVOS\n- ninguno\nTOKENS: [^\n]*\n\n>>> 2\nARCHIVOS\n- ninguno\nTOKENS: /)
  assert.match(await lote(['--lote'], '>>> 1\nsin ARCHIVOS ni nada', async () => { throw new Error('boom') }), /^>>> 1\nERROR: boom$/)
  await assert.rejects(lote(['--rol', 'explorador', '--lote'], '>>> 1\nÁREA: a\n>>> x/y\nÁREA: b', ejecutar), /cabecera inválida: «>>> x\/y»/)
  await assert.rejects(lote(['--lote'], '>>> 1\na\n>>> 1\nb', ejecutar), /id 1 repetido/)
  await assert.rejects(lote(['--lote'], '', ejecutar), /sin partes/)
  await assert.rejects(lote(['--lote'], 'nada', ejecutar), /texto antes de la primera cabecera/)
})

test('preflight pide que opencode corra y liste flash, sin pedir pro', () => {
  const correr = (version, modelos) => (arg) => (arg === '--version' ? version : modelos)
  assert.equal(preflight(correr({ status: 0, stdout: 'opencode v2.4.3\n' }, { status: 0, stdout: `otro/modelo\r\n${MODELO}\r\n` })), `OPENCODE: opencode v2.4.3 · ${MODELO}`)
  assert.equal(preflight(correr({ status: 0, stdout: 'opencode v2.4.3' }, { status: 0, stdout: 'opencode/deepseek-v4.1-flash-free' })), `OPENCODE: no (opencode models no lista ${MODELO})`)
  assert.equal(preflight(correr({ status: 0, stdout: 'opencode v2.4.3' }, { status: 0, stdout: 'deepseek/deepseek-flash\r\nopencode-go/deepseek-v4-pro' })), `OPENCODE: no (opencode models no lista ${MODELO})`)
  assert.equal(preflight(correr({ status: null, error: new Error('spawn opencode ENOENT') }, {})), 'OPENCODE: no (opencode --version no corrió: spawn opencode ENOENT)')
})
