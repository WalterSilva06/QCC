import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { analizar, reporte, reporteRol, prohibido, archivosDe, trabajar, lote, partesDe, preflight, MODELO, LOTE_MAX } from './trabajar.mjs'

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
  assert.match(reporte(conBloque, 'se pasó de 15 min y se cortó'), /^ESTADO: PARCIAL\nARCHIVOS:\nnada\n[\s\S]*NOTAS: se pasó de 15 min y se cortó\n/)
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

test('prohibido marca git que escribe, .env, redirecciones y comandos que crean o modifican archivos', () => {
  for (const cmd of ['git commit -m x', 'git -C . add a.txt', 'git -c user.name=x commit -m y', 'git push', 'git stash', 'cat .env', 'type config\\.env.local', 'echo hola > a.txt', 'ls >> log.txt', 'pnpm test 2> err.txt', 'echo x > nul-x.txt', 'node -e "1"', 'sed -i s/a/b/ a.txt', 'python3 x.py', 'cat a | tee b', 'rm -rf dist', 'cd src && rm a.txt', 'mv a b', 'Set-Content a.txt hola', 'bash -c "git commit -m x"', "sh -c 'rm -rf dist'", 'powershell -NoProfile -Command "Set-Content a.txt hola"', 'cmd /c "echo x > a.txt"', 'env git commit -m x', 'bash -lc "git commit -m x"', 'powershell -ExecutionPolicy Bypass -Command "Set-Content a.txt x"', 'sudo bash -c "rm -rf dist"', 'env bash -c "git push"', 'timeout 60 bash -c "rm a"', 'timeout 60 rm a', 'nohup rm a', 'echo $(bash -c "rm a")', '(cd src && bash -c "rm a")']) {
    assert.equal(prohibido(cmd), true, cmd)
  }
  for (const cmd of ['node --test "qcc-impl/herramientas/*.test.mjs"', 'claude plugin test qcc-panel 2>&1 | grep -vE pass | tail -n 150', 'git status --short', 'git diff -- a.mjs', 'ls 2>/dev/null', 'dir > nul', 'grep -n "process.env" a.mjs', 'echo "(a) => a"', 'pnpm test', 'pnpm test src/validar-cp.test.ts', 'node --test tests/rm.test.mjs', 'git diff -- add.mjs', 'git --no-pager log --oneline', 'pnpm vitest run -t "renders <Button>"', "git log --format='%h > %s'", 'echo x > nul', 'bash -c "pnpm test -t \'a > b\'"', 'sh -c "git status"', 'echo "x; bash -c \'rm a\'"', 'bash -lc "pnpm test"', 'timeout 60 pnpm test']) {
    assert.equal(prohibido(cmd), false, cmd)
  }
  for (const cmd of ['node -e "1"', 'node --input-type=module -e "console.log(1)"', 'node -p 1', 'node --eval=1', 'bash -c "node -e 1"']) {
    assert.equal(prohibido(cmd, true), false, `rol: ${cmd}`)
  }
  for (const cmd of ['node -e "1" > a.txt', 'rm a', 'git commit -m x', 'bash -c "rm a"', 'cat .env']) {
    assert.equal(prohibido(cmd, true), true, `rol: ${cmd}`)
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
  assert.deepEqual(llamadas[0].args, ['run', '--standalone', '--auto', '--archived', '--format', 'json', '--model', MODELO, '--file', path.join(tmp, 'sesion-t.opencode-1.md'), 'Sigue las instrucciones del archivo adjunto.'])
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
  assert.match(await trabajar(['--frente', '3'], encargo, ejecutar(jsonl(texto(BLOQUE)), { codigo: null, vencida: true })), /^ESTADO: PARCIAL\n[\s\S]*NOTAS: se pasó de 15 min y se cortó\n/)
  assert.match(await trabajar(['--frente', '4'], encargo, ejecutar('', { codigo: 1, error: 'boom' })), /NOTAS: opencode salió con código 1: boom\n/)
})

test('trabajar corre el frente en MODELO con opencode.json, también al seguir su sesión', async () => {
  process.env.QCC_IMPL_TMP = temporal('frente')
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-p'
  const llamadas = []
  const ejecutar = async (args, tope, config) => {
    llamadas.push({ args, tope, config })
    return { salida: jsonl(texto(BLOQUE)), error: '', codigo: 0, vencida: false }
  }
  await trabajar(['--frente', '1'], 'ARCHIVOS: src/a.mjs\nTAREA: y', ejecutar)
  await trabajar(['--frente', '1', '--corregir'], 'ANTERIOR: sigue rojo', ejecutar)
  assert.equal(llamadas[0].args[llamadas[0].args.indexOf('--model') + 1], MODELO)
  assert.equal(llamadas[1].args[llamadas[1].args.indexOf('--model') + 1], MODELO)
  assert.ok(llamadas[1].args.includes('--session'))
  assert.equal(llamadas[0].tope, 15 * 60_000)
  assert.match(llamadas[0].config, /opencode\.json$/)
})

test('trabajar --rol corre el agente de solo lectura con su modelo, la config de lectura y su respuesta tal cual', async () => {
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
  assert.equal(llamadas[0].args[llamadas[0].args.indexOf('--model') + 1], MODELO)
  assert.match(llamadas[0].mensaje, /^Eres el \*\*explorador\*\*/)
  assert.match(llamadas[0].config, /opencode\.lectura\.json$/)
  assert.equal(llamadas[0].tope, 8 * 60_000)
  assert.ok(fs.existsSync(path.join(tmp, 'sesion-r.opencode-explorador2.json')))
  await trabajar(['--rol', 'asesor'], 'PEDIDO: x\nENFOQUE: y', ejecutar(jsonl(texto('CONSEJO: SIGUE\nNO REVISADO: nada'))))
  assert.equal(llamadas[1].args[llamadas[1].args.indexOf('--model') + 1], MODELO)
  assert.match(llamadas[1].mensaje, /^Eres el \*\*asesor\*\*/)
  const revisor = await trabajar(['--rol', 'revisor'], 'PEDIDO: x', ejecutar(jsonl(texto('VEREDICTO: APROBADO'), herramienta('write', { path: 'a.mjs' }), herramienta('bash', { command: 'node --input-type=module -e "console.log(1)"' }), herramienta('bash', { command: 'rm b.mjs' }))))
  assert.equal(llamadas[2].args[llamadas[2].args.indexOf('--model') + 1], MODELO)
  assert.match(llamadas[2].mensaje, /^Eres el \*\*revisor\*\*/)
  assert.match(revisor, /^VEREDICTO: APROBADO\nTOKENS: [^\n]*\nEDITÓ:\n- a\.mjs\nCOMANDOS PROHIBIDOS:\n- rm b\.mjs$/)
  await trabajar(['--rol', 'revisor', '--corregir'], 'REVISIÓN ANTERIOR: la de arriba', ejecutar(jsonl(texto('VEREDICTO: APROBADO'))))
  assert.equal(llamadas[3].mensaje, 'REVISIÓN ANTERIOR: la de arriba')
  assert.deepEqual(llamadas[3].args.slice(-5, -3), ['--session', 'ses_abc'])
  assert.match(await trabajar(['--rol', 'asesor'], 'x', ejecutar('', { codigo: null, vencida: true })), /^SIN RESPUESTA: se pasó de 8 min y se cortó\nTOKENS: /)
  assert.match(await trabajar(['--rol', 'asesor'], 'x', ejecutar(jsonl(paso(1, 0, 0, 0, 0, 0)))), /^SIN RESPUESTA: opencode no devolvió texto\n/)
  await assert.rejects(trabajar(['--rol', 'trabajador'], 'x', ejecutar('')), /^Error: uso:/)
  await assert.rejects(trabajar(['--rol', 'asesor', '--frente', '../x'], 'x', ejecutar('')), /^Error: uso:/)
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
  assert.ok(vistos.every((m) => m === MODELO))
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
  assert.equal(preflight(correr({ status: 0, stdout: 'opencode v2.4.3' }, { status: 0, stdout: 'deepseek/deepseek-v4-pro' })), `OPENCODE: no (opencode models no lista ${MODELO})`)
  assert.equal(preflight(correr({ status: null, error: new Error('spawn opencode ENOENT') }, {})), 'OPENCODE: no (opencode --version no corrió: spawn opencode ENOENT)')
})
