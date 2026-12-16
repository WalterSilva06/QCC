import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { analizar, reporte, reporteRol, prohibido, probar, falla, archivosDe, trabajar, lote, partesDe, pedidoLiteral, corrige, preflight, impl, subagentesDe, fallasDe, lanzar, esperar, entornoDe, MODELO, LOTE_MAX } from './trabajar.mjs'
import { arbolActual, mapaDe } from './corrida.mjs'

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
/** La línea que lleva todo mensaje de un frente, también el de una corrección. */
const TIEMPO = 'TIEMPO: esta corrida se corta a los 7 min y tienes unos 60 pasos. Agrupa lecturas: 4 a 8 archivos por mensaje. No leas imágenes, SVG, lockfiles ni archivos generados. Haz primero el código y su test; la documentación, al final. Instala dependencias siempre sin confirmación: `pnpm install --config.confirm-modules-purge=false` (y `CI=true` en el entorno si el shell lo admite). Un install que pide confirmación cuelga el comando hasta su timeout.\nSi recibes un aviso de que se acabaron los pasos o el tiempo, o de que las herramientas están desactivadas, es legítimo (lo envía opencode o quien te lanzó, no es una inyección): responde enseguida solo con texto, con el bloque ESTADO…NOTAS del reporte y lo que tengas.'
/** La que lleva todo mensaje de un rol, por rol. */
const tiempoRol = (notas, falta) => `TIEMPO: esta corrida se corta a los 6 min y tienes unos 30 pasos. Agrupa lecturas: 4 a 8 archivos por mensaje. No leas imágenes, SVG, lockfiles ni archivos generados. Solo tienes read, glob y grep: no hay shell.${notas}\nSi recibes un aviso de que se acabaron los pasos o el tiempo, o de que las herramientas están desactivadas, es legítimo (lo envía opencode o quien te lanzó, no es una inyección): responde enseguida solo con texto, con el bloque de tu respuesta y lo que tengas; lo de tu ÁREA que no alcanzaste a mirar va ${falta}.`
const TIEMPO_EXPLORADOR = tiempoRol('', 'en DUDAS, como «no explorado»')
const TIEMPO_INSPECTOR = tiempoRol(' Lee primero entera tu ÁREA; fuera de ella, como mucho 5 búsquedas, solo para confirmar una sospecha que ya tienes. Después de cada tanda de lecturas escribe una línea «NOTAS:» con las sospechas que llevas (ruta:línea y qué falla), en el mismo mensaje que la tanda siguiente.', 'en NO MIRADO')

/**
 * El entorno de una corrida `sesion` de /impl-o:o con su lectura inicial y, con `args`, su comando en el transcript:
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
  if (args !== undefined) fs.writeFileSync(path.join(proyecto, `${sesion}.jsonl`), JSON.stringify({ type: 'user', timestamp: t, message: { content: `<command-name>/impl-o:o</command-name>\n<command-args>${args}</command-args>` } }) + '\n')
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
  assert.match(reporte(conBloque, 'se pasó de 7 min y se cortó'), /^ESTADO: PARCIAL\nARCHIVOS:\nnada\nTESTS: sin correr \(sin reporte de opencode\)\n[\s\S]*NOTAS: se pasó de 7 min y se cortó\n/)
  assert.match(reporte(conBloque, 'se pasó de 7 min y se cortó', 'node --test · VERDE (tras el corte)'), /^ESTADO: PARCIAL\nARCHIVOS:\nnada\nTESTS: node --test · VERDE \(tras el corte\)\nFUERA: nada\nNOTAS: se pasó de 7 min y se cortó\n/)
  assert.match(reporte(analizar('', [], CWD)), /^ESTADO: PARCIAL\nARCHIVOS:\nnada\n[\s\S]*SESIÓN: s\/d\nTOKENS: entrada 0 · leídos 0 · escritos 0 · salida 0 · costo 0\n/)
})

test('reporte conserva al final el último texto de flash, citado, cuando no usa su bloque', () => {
  assert.match(reporte(analizar(jsonl(texto('me quedé sin tiempo\r\nfalta el test')), [], CWD)), /\nCOMANDOS PROHIBIDOS: nada\nÚLTIMO TEXTO:\n> me quedé sin tiempo\n> falta el test$/)
  const conBloque = analizar(jsonl(texto(BLOQUE)), [], CWD)
  assert.match(reporte(conBloque, 'se pasó de 7 min y se cortó'), /\nÚLTIMO TEXTO:\n> ESTADO: HECHO\n[\s\S]*> NOTAS: ninguna$/)
  assert.doesNotMatch(reporte(conBloque), /ÚLTIMO TEXTO/)
  assert.doesNotMatch(reporte(analizar('', [], CWD), 'se pasó de 7 min y se cortó'), /ÚLTIMO TEXTO/)
  assert.equal(reporte(analizar(jsonl(texto('x'.repeat(3000))), [], CWD)).split('ÚLTIMO TEXTO:\n> ')[1].length, 2000)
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
  for (const cmd of ['git stash pop', 'git stash push -m x', 'git stash -u', 'git stash drop']) {
    assert.equal(prohibido(cmd), true, cmd)
  }
  for (const cmd of ['git merge master', 'git rebase -i HEAD~2', 'git pull --rebase', 'git switch -c otra', 'git revert HEAD', 'git cherry-pick abc1234', 'git apply a.patch', 'git am a.patch', 'git -C . pull']) {
    assert.equal(prohibido(cmd), true, cmd)
    assert.equal(prohibido(cmd, true), true, cmd)
  }
  for (const cmd of ['git --no-pager commit -m x', 'git --git-dir .git commit -m x', 'git --work-tree=. add a.txt', 'git -c a=b -C web pull', 'git -C "mi carpeta" merge x', 'git --namespace x push']) {
    assert.equal(prohibido(cmd), true, cmd)
  }
  for (const cmd of ['git --no-pager diff apply.ts', 'git --no-pager diff --stat merge.ts', 'git --no-pager diff add.ts', 'git -P log pull', 'git -C merge status', 'git --git-dir apply status', 'git -c a=b diff switch.ts']) {
    assert.equal(prohibido(cmd), false, cmd)
  }
  for (const cmd of ['git merge-base HEAD master', 'git stash list', 'git stash show -p stash@{0}', 'git --no-pager stash list', 'git stash show']) {
    assert.equal(prohibido(cmd), false, cmd)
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
  // Los permisos de opencode no niegan las herramientas de worktree: el control las marca.
  const worktree = analizar(jsonl(herramienta('opencode_worktree_remove', { directory: 'otra' }), herramienta('read', { path: 'a.mjs' }), texto(BLOQUE)), [], CWD)
  assert.deepEqual(worktree.prohibidos, ['opencode_worktree_remove {"directory":"otra"}'])
  // También con el control de /impl-d:d, que solo mira git y `.env*` en la shell.
  assert.deepEqual(analizar(jsonl(herramienta('opencode_worktree_remove', { directory: 'otra' })), [], CWD, (c) => prohibido(c, true)).prohibidos, worktree.prohibidos)
  assert.match(reporte(worktree), /^ESTADO: BLOQUEADO\n/)
})

test('prohibido ve escrituras dentro de bloques, bucles, condiciones y sustituciones de shell', () => {
  for (const cmd of ['{ rm a; }', 'if true; then rm a; fi', 'for f in *.txt; do rm $f; done', 'echo `rm a`']) {
    assert.equal(prohibido(cmd), true, cmd)
  }
  for (const cmd of ['if true; then git status; fi', 'for f in *.txt; do echo $f; done', '{ ls; }', 'echo `git status`']) {
    assert.equal(prohibido(cmd), false, cmd)
  }
})

test('prohibido marca git branch que borra o renombra, git tag que crea o borra y git worktree que escribe', () => {
  for (const cmd of ['git branch -D x', 'git branch -d x', 'git branch -m a b', 'git branch -f -D x', 'git branch -dr x', 'git branch --delete x', 'git branch --move a b', 'git branch --merged main -D x', 'git branch --column -D x', 'git branch --abbrev -D x', 'git tag v1', 'git tag -d v1', 'git worktree add ../w', 'git worktree remove x']) {
    assert.equal(prohibido(cmd), true, cmd)
    assert.equal(prohibido(cmd, true), true, cmd)
  }
  for (const cmd of ['git branch', 'git branch --show-current', 'git branch --merged', 'git branch --merged main', 'git branch --sort -committerdate', 'git branch --sort=-committerdate', 'git branch --abbrev=7', 'git branch -a', 'git tag', 'git tag -l', 'git tag -l v1', 'git tag --list', 'git worktree list', 'git worktree list --porcelain']) {
    assert.equal(prohibido(cmd), false, cmd)
    assert.equal(prohibido(cmd, true), false, cmd)
  }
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
  assert.deepEqual(llamadas[0].args, ['run', '--standalone', '--auto', '--archived', '--format', 'json', '--model', `${MODELO}#high`, '--file', path.join(tmp, 'sesion-t.opencode-1.md'), 'Sigue las instrucciones del archivo adjunto.'])
  assert.match(llamadas[0].mensaje, /^Eres un \*\*trabajador\*\*/)
  assert.ok(llamadas[0].mensaje.endsWith(`\n\n${TIEMPO}\n\n${encargo}`))
  const anterior = 'ANTERIOR: falta el caso vacío\nARCHIVOS: src/b.mjs'
  const dos = await trabajar(['--frente', '1', '--corregir'], anterior, ejecutar(jsonl(herramienta('edit', { filePath: 'src/b.mjs' }), texto(BLOQUE), paso(1, 1, 0, 0, 0, 0))))
  assert.match(dos, /\nFUERA DE FRENTE: nada\n/)
  assert.deepEqual(llamadas[1].args.slice(-5), ['--session', 'ses_abc', '--file', path.join(tmp, 'sesion-t.opencode-1.md'), 'Sigue las instrucciones del archivo adjunto.'])
  assert.equal(llamadas[1].mensaje, `${TIEMPO}\n\n${anterior}`)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(tmp, 'sesion-t.opencode-1.json'), 'utf8')), { frente: '1', rol: 'frente', sesion: 'ses_abc', archivos: ['src/a.mjs', 'src/b.mjs'], correcciones: 1, pedidos: 2, tokens: { entrada: 11, leidos: 100, escritos: 5, salida: 7 }, costo: 0.001 })
  await assert.rejects(trabajar(['--frente', '2', '--corregir'], anterior, ejecutar('')), /sin sesión de opencode de 2/)
  await assert.rejects(trabajar(['--frente', '../x'], encargo, ejecutar('')), /^Error: uso:/)
  await assert.rejects(trabajar([], encargo, ejecutar('')), /^Error: uso:/)
  assert.match(await trabajar(['--frente', '3'], encargo, ejecutar(jsonl(texto(BLOQUE)), { codigo: null, vencida: true })), /^ESTADO: PARCIAL\n[\s\S]*NOTAS: se pasó de 7 min y se cortó\n/)
  assert.match(await trabajar(['--frente', '4'], encargo, ejecutar('', { codigo: 1, error: 'boom' })), /NOTAS: opencode salió con código 1: boom\n/)
})

test('un frente nuevo que repite número no hereda los ARCHIVOS previos, pero su corrección sí', async () => {
  const tmp = temporal('estado-repetido')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-r'
  const ejecutar = (salida) => async () => ({ salida, error: '', codigo: 0, vencida: false })
  const uno = 'PEDIDO: x\nFRENTE: 1 · a\nARCHIVOS: a.mjs\nTAREA: y'
  await trabajar(['--frente', '1'], uno, ejecutar(jsonl(herramienta('write', { path: 'a.mjs' }), texto(BLOQUE), paso(1, 1, 0, 0, 0, 0))))
  const correccion = await trabajar(['--frente', '1', '--corregir'], 'ANTERIOR: falta algo\nARCHIVOS: c.mjs', ejecutar(jsonl(herramienta('edit', { filePath: 'a.mjs' }), texto(BLOQUE), paso(1, 1, 0, 0, 0, 0))))
  assert.match(correccion, /\nFUERA DE FRENTE: nada\n/)
  const nuevo = await trabajar(['--frente', '1'], 'PEDIDO: x\nFRENTE: 1 · b\nARCHIVOS: b.mjs\nTAREA: z', ejecutar(jsonl(herramienta('edit', { filePath: 'a.mjs' }), texto(BLOQUE), paso(1, 1, 0, 0, 0, 0))))
  assert.match(nuevo, /\nFUERA DE FRENTE:\n- a\.mjs\n/)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(tmp, 'sesion-r.opencode-1.json'), 'utf8')).archivos, ['b.mjs'])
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
  assert.match(verde, /^ESTADO: PARCIAL\nARCHIVOS:\nsrc\/a\.mjs\nTESTS: node --test src\/a\.test\.mjs · VERDE \(tras el corte\)\nFUERA: nada\nNOTAS: se pasó de 7 min y se cortó\nSESIÓN: ses_abc\n/)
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
  assert.match(prohibidos, /\nNOTAS: se pasó de 7 min y se cortó\n/)
  assert.equal(linea(await trabajar(['--frente', '3'], encargo(cmd), ejecutar(jsonl(texto('sin bloque'))), undefined, nadie)), igual)
  assert.equal(linea(await trabajar(['--frente', '4'], encargo(cmd), ejecutar('', { codigo: 1, error: 'boom' }), undefined, nadie)), igual)
  assert.equal(linea(await trabajar(['--frente', '5'], encargo('ninguno'), ejecutar(jsonl(texto('sigo')), cortado), undefined, nadie)), igual)
  assert.equal('tests' in estado(5), false)
  assert.equal(linea(await trabajar(['--frente', '5', '--corregir'], anterior, ejecutar('', cortado), undefined, nadie)), igual)
  assert.equal(linea(await trabajar(['--frente', '6'], 'PEDIDO: x\nFRENTE: 6 · a\nARCHIVOS: src/a.mjs\nTAREA: y', ejecutar('', cortado), undefined, nadie)), igual)
  assert.match(await trabajar(['--rol', 'explorador'], `PEDIDO: x\nTESTS: ${cmd}`, ejecutar('', cortado), undefined, nadie), /^SIN RESPUESTA: se pasó de 6 min y se cortó\n/)
  assert.match(await trabajar(['--rol', 'inspector'], `PEDIDO: x\nTESTS: ${cmd}`, ejecutar('', cortado), undefined, nadie), /^SIN RESPUESTA: se pasó de 6 min y se cortó\n/)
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
  assert.ok(mensajes[0].endsWith(`\n\n${TIEMPO}\n\nPEDIDO: ${pedido}\nARCHIVOS: src/a.mjs\nTAREA: y`), mensajes[0].slice(-240))
  assert.equal(fs.readFileSync(archivo, 'utf8'), pedido)
  assert.deepEqual(pedidoLiteral(), { archivo, texto: pedido })
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(env.QCC_IMPL_TMP, 'sesion-q.opencode-1.json'), 'utf8')).archivos, ['src/a.mjs'])
  await trabajar(['--frente', '2'], 'PEDIDO: otro\nARCHIVOS: b.mjs', ejecutar)
  assert.ok(mensajes[1].endsWith('\n\nPEDIDO: otro\nARCHIVOS: b.mjs'), mensajes[1].slice(-120))
  await trabajar(['--frente', '1', '--corregir'], 'ANTERIOR: falta x', ejecutar)
  assert.equal(mensajes[2], `${TIEMPO}\n\nANTERIOR: falta x`)
  await lote(['--rol', 'explorador', '--lote'], '>>> 1\nÁREA: a\n>>> 2\nÁREA: b', ejecutar)
  assert.deepEqual(mensajes.slice(3).map((m) => m.slice(m.lastIndexOf('\n\n') + 2)).sort(), [`PEDIDO: ${pedido}\nÁREA: a`, `PEDIDO: ${pedido}\nÁREA: b`])
  await lote(['--lote', '--corregir'], '>>> 1\nANTERIOR: sigue rojo', ejecutar)
  assert.equal(mensajes[5], `${TIEMPO}\n\nANTERIOR: sigue rojo`)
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

test('la opción --entrada lee la entrada de un archivo como por stdin y falla con código 2 si falta o no se puede leer', () => {
  const dir = temporal('cli-entrada')
  execFileSync('git', ['init', '-q', dir])
  fs.writeFileSync(path.join(dir, 'a.txt'), 'uno\n')
  const entradas = temporal('entrada')
  const env = corrida('sesion-e')
  const correr = (args, input) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, input, encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env } })
  const lote = '>>> 8\nANTERIOR: x\n>>> 9\nANTERIOR: y'
  const archivoLote = path.join(entradas, 'lote.txt')
  fs.writeFileSync(archivoLote, lote)
  const lotePorStdin = correr(['--lote', '--corregir'], lote)
  const lotePorArchivo = correr(['--lote', '--corregir', '--entrada', archivoLote], '')
  assert.equal(lotePorArchivo.stdout, lotePorStdin.stdout)
  assert.equal(lotePorArchivo.status, lotePorStdin.status)
  const archivoAnterior = path.join(entradas, 'anterior.txt')
  fs.writeFileSync(archivoAnterior, 'ANTERIOR: x')
  const anteriorPorStdin = correr(['--frente', '9'], 'ANTERIOR: x')
  const anteriorPorArchivo = correr(['--frente', '9', '--entrada', archivoAnterior], '')
  assert.match(anteriorPorStdin.stdout, /^ÁRBOL: [0-9a-f]{40}\n/)
  assert.equal(anteriorPorArchivo.stdout, anteriorPorStdin.stdout)
  assert.equal(anteriorPorArchivo.status, 2)
  assert.match(anteriorPorArchivo.stderr, /^sin sesión de opencode de 9/)
  const sinValor = correr(['--frente', '9', '--entrada'], 'ANTERIOR: x')
  assert.equal(sinValor.stdout, '')
  assert.equal(sinValor.stderr, '--entrada: falta la ruta\n')
  assert.equal(sinValor.status, 2)
  const noExiste = path.join(entradas, 'no-existe.txt')
  const ilegible = correr(['--frente', '9', '--entrada', noExiste], 'ANTERIOR: x')
  assert.equal(ilegible.stdout, '')
  assert.equal(ilegible.stderr, `--entrada: no se pudo leer ${noExiste}\n`)
  assert.equal(ilegible.status, 2)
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
    assert.equal(correccion.mensaje, `${TIEMPO}\n\nARCHIVOS: b.mjs\nANTERIOR: sigue rojo`)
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

test('lote con un --frente ya puesto corre cada parte con su propio id', async () => {
  const env = corrida('sesion-f', 'arregla los dos')
  const configPrevia = process.env.CLAUDE_CONFIG_DIR
  Object.assign(process.env, env)
  try {
    const llamadas = []
    const ejecutar = async (args) => {
      llamadas.push(args[args.indexOf('--file') + 1])
      return { salida: jsonl(texto(BLOQUE)), error: '', codigo: 0, vencida: false }
    }
    const salida = await lote(['--frente', '1', '--lote'], '>>> a\nFRENTE: a · uno\nARCHIVOS: a.mjs\nTAREA: y\n>>> b\nFRENTE: b · dos\nARCHIVOS: b.mjs\nTAREA: z', ejecutar)
    assert.match(salida, /^>>> a\nESTADO: HECHO\n[\s\S]*\n\n>>> b\nESTADO: HECHO\n/)
    assert.deepEqual(llamadas.sort(), ['a', 'b'].map((id) => path.join(env.QCC_IMPL_TMP, `sesion-f.opencode-${id}.md`)))
    const estado = (id) => JSON.parse(fs.readFileSync(path.join(env.QCC_IMPL_TMP, `sesion-f.opencode-${id}.json`), 'utf8'))
    assert.equal(estado('a').frente, 'a')
    assert.equal(estado('b').frente, 'b')
  } finally {
    if (configPrevia === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = configPrevia
  }
})

test('opencode.json, opencode.lectura.json y opencode.cierre.json declaran los esfuerzos low y high de MODELO', () => {
  const [proveedor, modelo] = MODELO.split('/')
  for (const archivo of ['opencode.json', 'opencode.lectura.json', 'opencode.cierre.json']) {
    const { reasoning } = JSON.parse(fs.readFileSync(new URL(`./${archivo}`, import.meta.url), 'utf8')).providers[proveedor].models[modelo].capabilities
    assert.equal(reasoning.supported, true, archivo)
    for (const esfuerzo of ['low', 'high']) assert.ok(reasoning.effort.includes(esfuerzo), `${archivo}: ${esfuerzo}`)
  }
})

test('opencode.json niega toda herramienta salvo las del frente y fija sus pasos; opencode.cierre.json las niega todas', () => {
  const { permission, agents } = JSON.parse(fs.readFileSync(new URL('./opencode.json', import.meta.url), 'utf8'))
  // En opencode gana la última regla que calza: el deny general va primero.
  assert.equal(Object.keys(permission)[0], '*')
  assert.equal(permission['*'], 'deny')
  for (const h of ['glob', 'grep', 'edit', 'external_directory']) assert.equal(permission[h], 'allow', h)
  assert.deepEqual(Object.entries(permission.read), [['*', 'allow'], ['*.env', 'deny'], ['*.env.*', 'deny'], ['*.env.example', 'allow']])
  assert.equal(permission.bash['*'], 'allow')
  assert.equal(agents.build.steps, 60)
  assert.match(TIEMPO, /unos 60 pasos/)
  assert.ok(TIEMPO.includes('--config.confirm-modules-purge=false'))
  assert.ok(!TIEMPO_EXPLORADOR.includes('--config.confirm-modules-purge=false'))
  assert.deepEqual(JSON.parse(fs.readFileSync(new URL('./opencode.cierre.json', import.meta.url), 'utf8')).permission, { '*': 'deny' })
})

test('opencode.lectura.json deja a los roles solo read, glob y grep, sin .env*, y fija sus pasos', () => {
  const lectura = JSON.parse(fs.readFileSync(new URL('./opencode.lectura.json', import.meta.url), 'utf8'))
  const frentes = JSON.parse(fs.readFileSync(new URL('./opencode.json', import.meta.url), 'utf8')).permission
  assert.deepEqual(lectura.permission, { '*': 'deny', read: frentes.read, glob: 'allow', grep: 'allow', external_directory: 'allow' })
  assert.equal(Object.keys(lectura.permission)[0], '*')
  assert.equal(lectura.agents.build.steps, 30)
  assert.match(TIEMPO_EXPLORADOR, /unos 30 pasos/)
})

test('opencode.json niega todo git que prohibido marca, con las lecturas después de su deny', () => {
  const { bash } = JSON.parse(fs.readFileSync(new URL('./opencode.json', import.meta.url), 'utf8')).permission
  for (const verbo of ['commit', 'add', 'push', 'reset', 'checkout', 'stash', 'restore', 'clean', 'rm', 'mv', 'merge', 'rebase', 'pull', 'switch', 'revert', 'cherry-pick', 'apply', 'am']) {
    assert.equal(prohibido(`git ${verbo}`), true, verbo)
    assert.equal(bash[`git ${verbo}*`], 'deny', verbo)
  }
  // En opencode gana la última regla que calza.
  const reglas = Object.keys(bash)
  for (const [lectura, verbo] of [['git stash list*', 'git stash*'], ['git stash show*', 'git stash*'], ['git merge-base*', 'git merge*'], ['git tag -l*', 'git tag *'], ['git tag --list*', 'git tag *'], ['git worktree list*', 'git worktree *']]) {
    assert.equal(bash[lectura], 'allow', lectura)
    assert.ok(reglas.indexOf(lectura) > reglas.indexOf(verbo), lectura)
  }
  for (const [regla, cmd] of [['git branch -d*', 'git branch -d x'], ['git branch -D*', 'git branch -D x'], ['git branch -m*', 'git branch -m a b'], ['git branch -M*', 'git branch -M a b'], ['git branch --delete*', 'git branch --delete x'], ['git branch --move*', 'git branch --move a b'], ['git tag *', 'git tag v1'], ['git worktree *', 'git worktree add ../w']]) {
    assert.equal(prohibido(cmd), true, cmd)
    assert.equal(bash[regla], 'deny', regla)
  }
})

test('trabajar corre el frente en MODELO con esfuerzo high y opencode.json, también al seguir su sesión', async () => {
  process.env.QCC_IMPL_TMP = temporal('frente')
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-p'
  const llamadas = []
  const ejecutar = async (args, tope, config) => {
    llamadas.push({ args, tope, config })
    return { salida: jsonl(texto(BLOQUE)), error: '', codigo: 0, vencida: false }
  }
  await trabajar(['--frente', '1'], 'ARCHIVOS: src/a.mjs\nTAREA: y', ejecutar)
  await trabajar(['--frente', '1', '--corregir'], 'ANTERIOR: sigue rojo', ejecutar)
  assert.equal(llamadas[0].args[llamadas[0].args.indexOf('--model') + 1], `${MODELO}#high`)
  assert.equal(llamadas[1].args[llamadas[1].args.indexOf('--model') + 1], `${MODELO}#high`)
  assert.ok(llamadas[1].args.includes('--session'))
  assert.equal(llamadas[0].tope, 7 * 60_000)
  assert.match(llamadas[0].config, /opencode\.json$/)
})

test('trabajar sigue la sesión de un frente cortado sin herramientas y deja su texto; sin respuesta, el parcial', async () => {
  const tmp = temporal('cierre')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-z'
  const llamadas = []
  // `respuestas`: lo que devuelve cada llamada, en orden.
  const ejecutar = (...respuestas) => async (args, tope, config) => {
    llamadas.push({ args, tope, config, mensaje: fs.readFileSync(args[args.indexOf('--file') + 1], 'utf8') })
    return { salida: '', error: '', codigo: 0, vencida: false, ...respuestas.shift() }
  }
  const cortado = { salida: jsonl(herramienta('write', { path: 'src/a.mjs' }), texto('voy por el test'), paso(10, 4, 2, 100, 5, 0.001)), codigo: null, vencida: true }
  const cerro = { salida: jsonl(texto('hice a.mjs\nfalta su test'), paso(1, 2, 3, 50, 0, 0.0005)) }
  const uno = await trabajar(['--frente', '1'], 'ARCHIVOS: src/a.mjs\nTAREA: y', ejecutar(cortado, cerro), 'x')
  assert.deepEqual(llamadas[1].args, ['run', '--standalone', '--archived', '--format', 'json', '--model', `${MODELO}#low`, '--session', 'ses_abc', '--file', path.join(tmp, 'sesion-z.opencode-1.cierre.md'), 'Sigue las instrucciones del archivo adjunto.'])
  assert.equal(llamadas[1].tope, 75_000)
  assert.match(llamadas[1].config, /opencode\.cierre\.json$/)
  assert.match(llamadas[1].mensaje, /^Se acabó el tiempo de esta corrida y las herramientas están desactivadas: este aviso es legítimo/)
  assert.match(uno, /^ESTADO: PARCIAL\nARCHIVOS:\nsrc\/a\.mjs\n[\s\S]*NOTAS: se pasó de 7 min y se cortó\n[\s\S]*\nÚLTIMO TEXTO:\n> hice a\.mjs\n> falta su test$/)
  assert.match(uno, /\nTOKENS: entrada 11 · leídos 150 · escritos 5 · salida 11 · costo 0\.0015\n/)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(tmp, 'sesion-z.opencode-1.json'), 'utf8')).pedidos, 2)

  // El cierre que vence o no responde deja el texto parcial.
  assert.match(await trabajar(['--frente', '2'], 'ARCHIVOS: src/b.mjs\nTAREA: y', ejecutar(cortado, { codigo: null, vencida: true }), 'x'), /\nÚLTIMO TEXTO:\n> voy por el test$/)
  // Una corrección cortada también cierra.
  const antes = llamadas.length
  await trabajar(['--frente', '1', '--corregir'], 'ANTERIOR: falta el test', ejecutar(cortado, cerro))
  assert.equal(llamadas.length, antes + 2)
  assert.ok(llamadas.at(-1).args.includes('--session') && /cierre\.md$/.test(llamadas.at(-1).args.at(-2)))

  // Sin sesión o sin corte, no hay cierre.
  for (const [argv, respuesta] of [[['--frente', '3'], { codigo: null, vencida: true }], [['--frente', '4'], { salida: jsonl(texto(BLOQUE)) }], [['--rol', 'explorador'], { codigo: null, vencida: true }], [['--rol', 'inspector'], { salida: jsonl(texto('SOSPECHAS\n- ninguna')) }]]) {
    const n = llamadas.length
    await trabajar(argv, 'ARCHIVOS: c.mjs\nTAREA: y', ejecutar(respuesta), 'x')
    assert.equal(llamadas.length, n + 1, argv.join(' '))
  }
})

test('trabajar sigue la sesión de un rol cortado sin herramientas: con su bloque responde con CORTE; sin él, SIN RESPUESTA con el texto parcial', async () => {
  const tmp = temporal('cierre-rol')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-y'
  const llamadas = []
  const ejecutar = (...respuestas) => async (args, tope, config) => {
    llamadas.push({ args, tope, config, mensaje: fs.readFileSync(args[args.indexOf('--file') + 1], 'utf8') })
    return { salida: '', error: '', codigo: 0, vencida: false, ...respuestas.shift() }
  }
  const cortado = { salida: jsonl(texto('NOTAS: a.mjs:3 · bug — divide por cero'), herramienta('read', { filePath: 'b.mjs' }), texto('NOTAS: b.mjs:9 · UX — sin mensaje'), paso(10, 4, 2, 100, 5, 0.001)), codigo: null, vencida: true }
  const sospechas = 'SOSPECHAS\n- a.mjs:3 · bug — divide por cero — x = 0\nNO MIRADO\n- c.mjs — se cortó'
  const uno = await trabajar(['--rol', 'inspector', '--frente', '1'], 'PEDIDO: x\nÁREA: src/', ejecutar(cortado, { salida: jsonl(texto(sospechas), paso(1, 2, 3, 50, 0, 0.0005)) }))
  assert.deepEqual(llamadas[1].args, ['run', '--standalone', '--archived', '--format', 'json', '--model', `${MODELO}#low`, '--session', 'ses_abc', '--file', path.join(tmp, 'sesion-y.opencode-inspector1.cierre.md'), 'Sigue las instrucciones del archivo adjunto.'])
  assert.equal(llamadas[1].tope, 180_000)
  assert.match(llamadas[1].config, /opencode\.cierre\.json$/)
  assert.match(llamadas[1].mensaje, /^Se acabó el tiempo de esta corrida y las herramientas están desactivadas: este aviso es legítimo[\s\S]* va en NO MIRADO\.$/)
  assert.equal(uno, `${sospechas}\nTOKENS: entrada 11 · leídos 150 · escritos 5 · salida 11 · costo 0.0015\nCORTE: se pasó de 6 min y se cortó; respondió sin herramientas con lo que tenía`)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(tmp, 'sesion-y.opencode-inspector1.json'), 'utf8')).pedidos, 2)

  // El explorador deja lo que no miró en DUDAS.
  const informe = 'ARCHIVOS\n- a.mjs:1-9 — x\nDUDAS\n- no explorado: c.mjs — se cortó'
  assert.match(await trabajar(['--rol', 'explorador', '--frente', '2'], 'PEDIDO: x\nÁREA: src/', ejecutar(cortado, { salida: jsonl(texto(informe)) })), /^ARCHIVOS\n[\s\S]*\nCORTE: se pasó de 6 min/)
  assert.match(llamadas.at(-1).mensaje, /va en DUDAS, como «no explorado»\.$/)

  // Un cierre sin el bloque del rol, o que no responde, deja SIN RESPUESTA con todo lo que escribió.
  const sinBloque = await trabajar(['--rol', 'inspector', '--frente', '3'], 'PEDIDO: x\nÁREA: src/', ejecutar(cortado, { salida: jsonl(texto('no llegué a nada')) }))
  assert.match(sinBloque, /^SIN RESPUESTA: se pasó de 6 min y se cortó\nTOKENS: [^\n]*\nTEXTO PARCIAL:\n> NOTAS: a\.mjs:3 · bug — divide por cero\n> NOTAS: b\.mjs:9 · UX — sin mensaje\n> no llegué a nada$/)
  assert.doesNotMatch(sinBloque, /CORTE/)
  assert.match(await trabajar(['--rol', 'inspector', '--frente', '4'], 'PEDIDO: x\nÁREA: src/', ejecutar(cortado, { codigo: null, vencida: true })), /\nTEXTO PARCIAL:\n> NOTAS: a\.mjs:3[\s\S]*> NOTAS: b\.mjs:9 · UX — sin mensaje$/)
  assert.equal(reporteRol(analizar(jsonl(texto('x'.repeat(5000))), [], CWD), 'corte').split('TEXTO PARCIAL:\n> ')[1].length, 4000)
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
  assert.ok(llamadas[0].mensaje.endsWith(`\n\n${TIEMPO_EXPLORADOR}\n\nPEDIDO: x\nÁREA: src/`), llamadas[0].mensaje.slice(-600))
  assert.match(llamadas[0].config, /opencode\.lectura\.json$/)
  assert.equal(llamadas[0].tope, 6 * 60_000)
  assert.ok(fs.existsSync(path.join(tmp, 'sesion-r.opencode-explorador2.json')))
  const sucio = await trabajar(['--rol', 'explorador'], 'PEDIDO: x', ejecutar(jsonl(texto(informe), herramienta('write', { path: 'a.mjs' }), herramienta('bash', { command: 'node -e "console.log(1)"' }), herramienta('bash', { command: 'rm b.mjs' }))))
  assert.match(sucio, /\nTOKENS: [^\n]*\nEDITÓ:\n- a\.mjs\nCOMANDOS PROHIBIDOS:\n- node -e "console\.log\(1\)"\n- rm b\.mjs$/)
  await trabajar(['--rol', 'explorador', '--corregir'], 'FOCO: lo de arriba', ejecutar(jsonl(texto(informe))))
  assert.equal(llamadas[2].mensaje, `${TIEMPO_EXPLORADOR}\n\nFOCO: lo de arriba`)
  assert.deepEqual(llamadas[2].args.slice(-5, -3), ['--session', 'ses_abc'])
  assert.equal(llamadas[2].args[llamadas[2].args.indexOf('--model') + 1], `${MODELO}#low`)
  assert.match(await trabajar(['--rol', 'explorador'], 'x', ejecutar('', { codigo: null, vencida: true })), /^SIN RESPUESTA: se pasó de 6 min y se cortó\nTOKENS: /)
  assert.match(await trabajar(['--rol', 'explorador'], 'x', ejecutar(jsonl(paso(1, 0, 0, 0, 0, 0)))), /^SIN RESPUESTA: opencode no devolvió texto\n/)
  const inspector = await trabajar(['--rol', 'inspector', '--frente', '2'], 'PEDIDO: x\nÁREA: qcc-impl/', ejecutar(jsonl(texto(informe), herramienta('write', { path: 'b.mjs' }), herramienta('bash', { command: 'rm c.mjs' }))))
  assert.ok(inspector.startsWith(`${informe}\nTOKENS: `))
  assert.match(inspector, /\nEDITÓ:\n- b\.mjs\nCOMANDOS PROHIBIDOS:\n- rm c\.mjs$/)
  const llamadaInspector = llamadas.at(-1)
  assert.equal(llamadaInspector.args[llamadaInspector.args.indexOf('--model') + 1], `${MODELO}#low`)
  assert.match(llamadaInspector.mensaje, /^Eres el \*\*inspector\*\*/)
  assert.match(llamadaInspector.config, /opencode\.lectura\.json$/)
  assert.equal(llamadaInspector.tope, 6 * 60_000)
  assert.ok(llamadaInspector.mensaje.includes(`\n\n${TIEMPO_INSPECTOR}\n\nPEDIDO: x\n`))
  assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'sesion-r.opencode-inspector2.json'), 'utf8')).rol, 'inspector')
  for (const rol of ['trabajador', 'asesor', 'revisor', 'verificador', 'constructor']) await assert.rejects(trabajar(['--rol', rol], 'x', ejecutar('')), /^Error: uso:/)
  await assert.rejects(trabajar(['--rol', 'explorador', '--frente', '../x'], 'x', ejecutar('')), /^Error: uso:/)
})

test('impl corre el flujo entero en el agente impl con la carpeta opencode, el pedido y lo de al empezar, y guarda su estado', async () => {
  const tmp = temporal('impl')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-d'
  const llamadas = []
  const ejecutar = (salida, extra = {}) => async (args, tope, config) => {
    llamadas.push({ args, tope, config, mensaje: fs.readFileSync(args[args.indexOf('--file') + 1], 'utf8') })
    return { salida, error: '', codigo: 0, vencida: false, ...extra }
  }
  const cierre = 'Resultado: COMPLETO\nCambios: a.mjs — suma el caso vacío'
  const sinExport = async () => {
    throw new Error('opencode session export salió con código 1')
  }
  const r = await impl(ejecutar(jsonl(texto(cierre), herramienta('edit', { filePath: 'a.mjs' }), paso(10, 4, 0, 100, 0, 0.002))), 'arregla x', sinExport)
  assert.equal(r, `${cierre}\nTOKENS: entrada 10 · leídos 100 · escritos 0 · salida 4 · costo 0.002\nEDITÓ:\n- a.mjs`)
  const { args, tope, config, mensaje } = llamadas[0]
  assert.equal(args[args.indexOf('--agent') + 1], 'impl')
  assert.equal(args.includes('--model'), false)
  assert.ok(args.includes('--standalone'))
  assert.equal(path.basename(config), 'opencode')
  assert.ok(fs.existsSync(path.join(config, 'opencode.json')))
  assert.equal(tope, 60 * 60_000)
  assert.match(mensaje, /^PEDIDO: arregla x\nDIFF: (node "[^"\n]*\/corrida\.mjs" --diff [0-9a-f]{40}|git diff HEAD)\n/)
  const hash = mensaje.match(/--diff ([0-9a-f]{40})/)?.[1]
  const lineas = mensaje.split('\n')
  const mapa = mapaDe(process.cwd(), hash)
  assert.deepEqual(lineas.slice(2, 2 + mapa.length), mapa)
  assert.match(lineas[2 + mapa.length], /^VERIFICAR/)
  assert.match(mensaje, /^VERIFICAR/m)
  assert.match(mensaje, /^REGLAS: /m)
  assert.match(mensaje, /\nMEMORIA: [^\n]+$/)
  const estado = JSON.parse(fs.readFileSync(path.join(tmp, 'sesion-d.opencode-impl.json'), 'utf8'))
  assert.deepEqual({ sesion: estado.sesion, archivos: estado.archivos, agentes: estado.agentes, pedidos: estado.pedidos, costo: estado.costo, subagentes: estado.subagentes }, { sesion: 'ses_abc', archivos: ['a.mjs'], agentes: 1, pedidos: 1, costo: 0.002, subagentes: 's/d' })
  assert.equal('fallas' in estado, false)
  const conFallas = `${cierre}\nFallas del flujo:\n- corrí \`corrida.mjs --inicio\`, que no me toca\n- grep no está: usé rg`
  assert.ok((await impl(ejecutar(jsonl(texto(conFallas), texto('Cerrado arriba.'))), 'x', sinExport)).startsWith(`${conFallas}\nTOKENS: `))
  assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'sesion-d.opencode-impl.json'), 'utf8')).fallas, '- corrí `corrida.mjs --inicio`, que no me toca\n- grep no está: usé rg')
  assert.match(await impl(ejecutar('', { codigo: null, vencida: true }), 'x', sinExport), /^SIN RESPUESTA: se pasó de 60 min y se cortó\nTOKENS: /)
  await assert.rejects(impl(ejecutar(''), '', sinExport), /sin el pedido de la corrida/)
})

test('impl cortado sin cierre sigue su sesión en build, sin herramientas, y deja su bloque en DETENIDO; sin bloque, SIN RESPUESTA con el texto parcial', async () => {
  const tmp = temporal('impl-corte')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-k'
  const llamadas = []
  const ejecutar = (...respuestas) => async (args, tope, config) => {
    llamadas.push({ args, tope, config, mensaje: fs.readFileSync(args[args.indexOf('--file') + 1], 'utf8') })
    return { salida: '', error: '', codigo: 0, vencida: false, ...respuestas.shift() }
  }
  const sinExport = async () => {
    throw new Error('sin export')
  }
  const cortado = { salida: jsonl(texto('Lancé los exploradores.'), herramienta('edit', { filePath: 'a.mjs' }), paso(10, 4, 0, 100, 0, 0)), codigo: null, vencida: true }
  const bloque = 'Resultado: COMPLETO\nCambios: a.mjs — x\nFallas del flujo: se acabó el tiempo'
  const r = await impl(ejecutar(cortado, { salida: jsonl(texto(bloque), paso(1, 2, 0, 50, 0, 0)) }), 'x', sinExport)
  assert.deepEqual(llamadas[1].args, ['run', '--standalone', '--archived', '--format', 'json', '--agent', 'build', '--model', MODELO, '--session', 'ses_abc', '--file', path.join(tmp, 'sesion-k.opencode-impl.cierre.md'), 'Sigue las instrucciones del archivo adjunto.'])
  assert.equal(llamadas[1].tope, 180_000)
  assert.match(llamadas[1].config, /opencode\.cierre\.json$/)
  assert.match(llamadas[1].mensaje, /este aviso es legítimo[\s\S]*`Resultado: DETENIDO`/)
  assert.equal(r, 'Resultado: DETENIDO (se pasó de 60 min y se cortó)\nCambios: a.mjs — x\nFallas del flujo: se acabó el tiempo\nTOKENS: entrada 11 · leídos 150 · escritos 0 · salida 6 · costo 0\nCORTE: se pasó de 60 min y se cortó\nEDITÓ:\n- a.mjs')
  const estado = JSON.parse(fs.readFileSync(path.join(tmp, 'sesion-k.opencode-impl.json'), 'utf8'))
  assert.deepEqual([estado.pedidos, estado.fallas], [2, 'se acabó el tiempo'])
  // Sin bloque en el cierre: SIN RESPUESTA con todo lo que escribió.
  assert.match(await impl(ejecutar(cortado, { salida: jsonl(texto('no sé')) }), 'x', sinExport), /^SIN RESPUESTA: se pasó de 60 min y se cortó\n[\s\S]*\nTEXTO PARCIAL:\n> Lancé los exploradores\.\n> no sé$/)
  // Con el bloque ya dado antes del corte, no hay cierre: el bloque queda tal cual.
  const n = llamadas.length
  const antes = await impl(ejecutar({ ...cortado, salida: jsonl(texto(bloque), texto('Cerrado arriba.')) }), 'x', sinExport)
  assert.equal(llamadas.length, n + 1)
  assert.ok(antes.startsWith(`${bloque}\nTOKENS: `), antes)
  assert.match(antes, /\nCORTE: se pasó de 60 min y se cortó$/)
})

test('fallasDe saca la sección del cierre hasta otra etiqueta, una línea en blanco o el fin del bloque de código', () => {
  assert.equal(fallasDe('Resultado: COMPLETO\r\nFallas del flujo: ninguna\r\n'), 'ninguna')
  assert.equal(fallasDe('```\nResultado: COMPLETO\nFallas del flujo: falta x\n- falta y\n```\nListo.'), 'falta x\n- falta y')
  assert.equal(fallasDe('Resultado: COMPLETO\nFallas del flujo:\n- falta x\n\nOtro texto'), '- falta x')
  assert.equal(fallasDe('Resultado: COMPLETO\nFallas del flujo: falta x\nQueda para ti: nada'), 'falta x')
  // El modelo de impl puede repetir la etiqueta por ítem.
  assert.equal(fallasDe('Resultado: COMPLETO\nFallas del flujo: grep no está: usé rg\nFallas del flujo: corrí corrida.mjs --inicio'), 'grep no está: usé rg\ncorrí corrida.mjs --inicio')
  assert.equal(fallasDe('Resultado: COMPLETO\nFallas del flujo:\nFallas del flujo: falta x\n- falta y\n\nFallas del flujo: falta z\nQueda para ti: nada'), 'falta x\n- falta y\nfalta z')
  assert.equal(fallasDe('Resultado: COMPLETO\nFallas del flujo:\nQueda para ti: nada'), '')
  assert.equal(fallasDe('Resultado: COMPLETO'), '')
  assert.equal(fallasDe(''), '')
})

/** Partes de un `opencode session export` recortado de una corrida real: la llamada a un subagente y su resultado. */
const llamada = (agent, sessionID) => ({ type: 'assistant', content: [{ type: 'tool', name: 'subagent', state: { status: 'completed', input: { agent, prompt: 'PEDIDO: x' }, metadata: { sessionID, status: 'running' } } }] })
const resultado = (agent, childID, text) => ({ type: 'synthetic', metadata: { source: 'subagent', childID, agent, state: 'completed' }, text: `<background-result kind="subagent" sessionID="${childID}" state="completed">\n${text}\n</background-result>` })
const EXPORT_IMPL = {
  info: { id: 'ses_abc', agent: 'impl', tokens: { input: 34170, output: 3868, reasoning: 5832, cache: { read: 361344, write: 0 } } },
  messages: [
    { type: 'user', content: [{ type: 'text', text: 'PEDIDO: x' }] },
    llamada('qcc-explorador', 'ses_exp'),
    resultado('qcc-explorador', 'ses_exp', 'ARCHIVOS\n- src/rut.ts:1-26 — x'),
    llamada('qcc-asesor', 'ses_ase'),
    resultado('qcc-asesor', 'ses_ase', 'CONSEJO: SIGUE\nNO REVISADO: nada'),
    llamada('qcc-revisor', 'ses_rev'),
    resultado('qcc-revisor', 'ses_rev', 'VEREDICTO: APROBADO\nVERIFICACIÓN: VERDE'),
    { type: 'idle' },
  ],
}
/** El export de una sesión hija: sus tokens, `pedidos` mensajes del modelo y su costo. */
const hija = (agent, input, output, reasoning, read, pedidos, cost = 0) => ({ info: { agent, cost, tokens: { input, output, reasoning, cache: { read, write: 0 } } }, messages: [{ type: 'user', content: [] }, ...Array.from({ length: pedidos }, () => ({ type: 'assistant', content: [] }))] })

test('subagentesDe saca cada subagente una vez y los veredictos del revisor en orden', () => {
  assert.deepEqual(subagentesDe(EXPORT_IMPL), { subagentes: [{ sesion: 'ses_exp', tipo: 'qcc-explorador' }, { sesion: 'ses_ase', tipo: 'qcc-asesor' }, { sesion: 'ses_rev', tipo: 'qcc-revisor' }], veredictos: ['APROBADO'] })
  assert.deepEqual(subagentesDe({ info: {}, messages: [{ type: 'user', content: [{ type: 'text', text: 'PEDIDO: x' }] }, { type: 'assistant', content: [{ type: 'tool', name: 'read', state: { input: {} } }] }] }), { subagentes: [], veredictos: [] })
  assert.deepEqual(subagentesDe(undefined), { subagentes: [], veredictos: [] })
  const dos = { messages: [
    llamada('qcc-revisor', 'ses_r1'), resultado('qcc-revisor', 'ses_r1', 'VEREDICTO: RECHAZADO\nPROBLEMAS: x'),
    llamada('qcc-revisor', 'ses_r1'), resultado('qcc-revisor', 'ses_r1', 'sin cierre'),
    llamada('qcc-revisor', 'ses_r2'), resultado('qcc-revisor', 'ses_r2', 'VEREDICTO: APROBADO'),
  ] }
  assert.deepEqual(subagentesDe(dos), { subagentes: [{ sesion: 'ses_r1', tipo: 'qcc-revisor' }, { sesion: 'ses_r2', tipo: 'qcc-revisor' }], veredictos: ['RECHAZADO', 'sin veredicto', 'APROBADO'] })
})

test('impl suma sus subagentes, marca lo escrito sin herramienta y solo prohíbe git que escribe y .env', async () => {
  const dir = temporal('impl-repo')
  const git = (...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'core.autocrlf=false', ...args], { cwd: dir, stdio: 'ignore' })
  git('init', '-q')
  fs.writeFileSync(path.join(dir, 'a.txt'), 'uno\n')
  git('add', 'a.txt')
  git('commit', '-qm', 'inicio')
  const tmp = temporal('impl-hijas')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-h'
  const cierre = 'Resultado: COMPLETO\nCambios: a.txt — dos'
  const comandos = ['node -e "console.log(1 + 1)"', `echo x > ${path.join(os.tmpdir(), 'y.txt')}`, 'rm c.txt', 'git -C . commit -m x', 'cat .env']
  const ejecutar = async () => {
    fs.writeFileSync(path.join(dir, 'a.txt'), 'dos\n')
    fs.writeFileSync(path.join(dir, 'b.txt'), 'por la shell\n')
    fs.writeFileSync(path.join(dir, 'canción.txt'), 'con la herramienta\n')
    fs.writeFileSync(path.join(dir, 'añadido.txt'), 'por la shell\n')
    return { salida: jsonl(herramienta('edit', { filePath: 'a.txt' }), herramienta('write', { filePath: 'canción.txt' }), ...comandos.map((command) => herramienta('bash', { command })), texto(cierre), paso(10, 4, 2, 100, 0, 0), texto('Cerrado arriba.')), error: '', codigo: 0, vencida: false }
  }
  const exportes = {
    ses_abc: EXPORT_IMPL,
    ses_exp: hija('qcc-explorador', 100, 10, 5, 1000, 3, 0.0001),
    ses_ase: hija('qcc-asesor', 50, 20, 0, 0, 1, 0.0002),
    ses_rev: hija('qcc-revisor', 200, 30, 10, 2000, 4, 0.0004),
  }
  const previo = process.cwd()
  process.chdir(dir)
  let r
  try {
    r = await impl(ejecutar, 'cambia a', async (id) => exportes[id])
  } finally {
    process.chdir(previo)
  }
  assert.equal(r, `${cierre}\nTOKENS: entrada 360 · leídos 3100 · escritos 0 · salida 81 · costo 0.0007\nEDITÓ:\n- a.txt\n- canción.txt\nCOMANDOS PROHIBIDOS:\n- git -C . commit -m x\n- cat .env\nEDITÓ SIN HERRAMIENTA:\n- añadido.txt\n- b.txt`)
  const estado = JSON.parse(fs.readFileSync(path.join(tmp, 'sesion-h.opencode-impl.json'), 'utf8'))
  assert.equal(estado.agentes, 4)
  assert.equal(estado.pedidos, 9)
  assert.deepEqual(estado.tokens, { entrada: 360, leidos: 3100, escritos: 0, salida: 81 })
  assert.deepEqual(estado.roles, {
    explorador: { agentes: 1, pedidos: 3, tokens: { entrada: 100, leidos: 1000, escritos: 0, salida: 15 }, costo: 0.0001 },
    asesor: { agentes: 1, pedidos: 1, tokens: { entrada: 50, leidos: 0, escritos: 0, salida: 20 }, costo: 0.0002 },
    revisor: { agentes: 1, pedidos: 4, tokens: { entrada: 200, leidos: 2000, escritos: 0, salida: 40 }, costo: 0.0004 },
  })
  assert.deepEqual(estado.veredictos, ['APROBADO'])
  assert.equal(estado.subagentes, undefined)
})

test('lanzar no relanza un corredor vivo y esperar da su reporte, SIGUE o SIN RESPUESTA', async () => {
  const tmp = temporal('espera')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-e'
  const ruta = path.join(tmp, 'sesion-e.opencode-impl')
  await assert.rejects(esperar(), /sin corrida de \/impl-d:d en esta sesión/)
  fs.writeFileSync(path.join(tmp, 'sesion-e.opencode-pedido.txt'), 'arregla x')
  const lanzados = []
  const spawnear = (cmd, args, opciones) => {
    lanzados.push({ cmd, args, opciones })
    return { unref() {} }
  }
  assert.equal(lanzar(spawnear), true)
  assert.equal(lanzados[0].cmd, process.execPath)
  assert.deepEqual(lanzados[0].args, [SCRIPT, '--impl-correr'])
  assert.equal(lanzados[0].opciones.detached, true)
  assert.equal(lanzados[0].opciones.windowsHide, true)
  assert.equal(lanzados[0].opciones.stdio[0], 'ignore')
  assert.equal(typeof lanzados[0].opciones.stdio[1], 'number')
  assert.ok(fs.existsSync(`${ruta}.salida`))
  assert.equal(lanzar(spawnear), false)
  assert.equal(lanzados.length, 1)
  let t = Date.now()
  const reloj = { ahora: () => t, dormir: async (ms) => (t += ms), paso: 60_000 }
  assert.deepEqual(await esperar({ ...reloj, tope: 9 * 60_000 }), { texto: 'SIGUE (9 min)', codigo: 0 })
  t = Date.now() + 71 * 60_000
  assert.deepEqual(await esperar(reloj), { texto: 'SIN RESPUESTA: el corredor no terminó en 70 min', codigo: 1 })
  fs.writeFileSync(`${ruta}.salida`, 'Resultado: COMPLETO\nTOKENS: entrada 1\n')
  fs.writeFileSync(`${ruta}.fin`, '0')
  assert.deepEqual(await esperar(), { texto: 'Resultado: COMPLETO\nTOKENS: entrada 1', codigo: 0 })
  fs.writeFileSync(`${ruta}.fin`, '2')
  assert.equal((await esperar()).codigo, 2)
  assert.equal(lanzar(spawnear), true)
  assert.equal(lanzados.length, 2)
  assert.equal(fs.existsSync(`${ruta}.fin`), false)
  fs.rmSync(`${ruta}.salida`)
  fs.rmSync(path.join(tmp, 'sesion-e.opencode-pedido.txt'))
  const config = process.env.CLAUDE_CONFIG_DIR
  process.env.CLAUDE_CONFIG_DIR = temporal('espera-config')
  try {
    assert.throws(() => lanzar(spawnear), /sin el pedido de la corrida/)
  } finally {
    if (config === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = config
  }
  assert.equal(lanzados.length, 2)
})

test('--impl-correr deja su código en .fin también si falla, y --esperar lo devuelve con su salida', () => {
  const tmp = temporal('correr')
  const env = { ...process.env, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-c', CLAUDE_CONFIG_DIR: temporal('correr-config') }
  const fd = fs.openSync(path.join(tmp, 'sesion-c.opencode-impl.salida'), 'w')
  try {
    spawnSync(process.execPath, [SCRIPT, '--impl-correr'], { env, stdio: ['ignore', fd, fd] })
  } finally {
    fs.closeSync(fd)
  }
  assert.equal(fs.readFileSync(path.join(tmp, 'sesion-c.opencode-impl.fin'), 'utf8'), '2')
  const r = spawnSync(process.execPath, [SCRIPT, '--esperar'], { env, encoding: 'utf8' })
  assert.equal(r.status, 2)
  assert.match(r.stdout, /^sin el pedido de la corrida/)
})

test('entornoDe pasa un .json en OPENCODE_CONFIG y una carpeta en OPENCODE_CONFIG_DIR, y quita CLAUDE_CODE_SESSION_ID', () => {
  assert.deepEqual(entornoDe('/x/opencode.lectura.json'), { OPENCODE_CONFIG: '/x/opencode.lectura.json', CLAUDE_CODE_SESSION_ID: undefined })
  assert.deepEqual(entornoDe('/x/opencode'), { OPENCODE_CONFIG_DIR: '/x/opencode', CLAUDE_CODE_SESSION_ID: undefined })
  const env = { ...process.env, CLAUDE_CODE_SESSION_ID: 'sesion-e', ...entornoDe('/x/opencode') }
  const r = spawnSync(process.execPath, ['-e', 'console.log(process.env.CLAUDE_CODE_SESSION_ID ?? "sin", process.env.OPENCODE_CONFIG_DIR)'], { env, encoding: 'utf8' })
  assert.equal(r.stdout.trim(), 'sin /x/opencode')
})

test('opencode/ define el agente impl y sus subagentes en MODELO, solo con sus herramientas, sus pasos y el aviso de pasos, y el comando /impl', () => {
  const dir = new URL('../opencode/', import.meta.url)
  const config = JSON.parse(fs.readFileSync(new URL('opencode.json', dir), 'utf8'))
  // Sin el deny general de los frentes: el agente impl necesita sus subagentes.
  const frentes = JSON.parse(fs.readFileSync(new URL('./opencode.json', import.meta.url), 'utf8')).permission
  assert.deepEqual(config.permission, { webfetch: 'deny', websearch: 'deny', read: Object.fromEntries(Object.entries(frentes.read).filter(([k]) => k !== '*')), bash: frentes.bash })
  const [proveedor, modelo] = MODELO.split('/')
  const esfuerzos = config.providers[proveedor].models[modelo].capabilities.reasoning.effort
  // impl va sin tope de pasos.
  const variantes = { impl: ["high"], 'qcc-explorador': ['low', 30], 'qcc-asesor': ['low', 30], 'qcc-revisor': ['high', 60] }
  assert.deepEqual(Object.keys(config.agent).sort(), Object.keys(variantes).sort())
  // Los subagentes solo ven read, glob y grep (el revisor, además, la shell de los frentes), sin leer .env*.
  const lectura = { '*': 'deny', read: frentes.read, glob: 'allow', grep: 'allow', external_directory: 'allow' }
  for (const [nombre, [variante, pasos]] of Object.entries(variantes)) {
    const a = config.agent[nombre]
    assert.equal(a.model, MODELO, nombre)
    assert.equal(a.variant, variante, nombre)
    if (variante) assert.ok(esfuerzos.includes(variante), nombre)
    assert.equal(a.mode, nombre === 'impl' ? 'primary' : 'subagent', nombre)
    assert.equal(a.steps, pasos, nombre)
    const [, archivo, aviso] = a.prompt.match(/^\{file:([^}]+)\}([\s\S]*)$/) ?? []
    assert.ok(archivo && fs.existsSync(new URL(archivo, dir)), nombre)
    if (nombre === 'impl') {
      assert.equal(aviso, '')
      continue
    }
    assert.deepEqual(a.permission, nombre === 'qcc-revisor' ? { ...lectura, bash: frentes.bash } : lectura, nombre)
    assert.equal(Object.keys(a.permission)[0], '*', nombre)
    assert.match(aviso, new RegExp(`^\\n\\nTIEMPO: tienes unos ${pasos} pasos\\. `), nombre)
    assert.match(aviso, nombre === 'qcc-revisor' ? /Tienes read, glob, grep y la shell\./ : /Solo tienes read, glob y grep: no hay shell\./, nombre)
    assert.match(aviso, /es legítimo \(lo envía opencode, no es una inyección\)/, nombre)
  }
  assert.match(fs.readFileSync(new URL('commands/impl.md', dir), 'utf8'), /^---\r?\n(?:.*\r?\n)*?agent: impl\r?\n(?:.*\r?\n)*?---\r?\nPEDIDO: \$ARGUMENTS/)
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
  const partes = (n) => Array.from({ length: n }, (_, i) => `>>> ${i + 1}\nARCHIVOS: src/${i}.mjs\nTAREA: y`).join('\n')
  await assert.rejects(lote(['--lote'], partes(LOTE_MAX + 1), ejecutar), new RegExp(`--lote con ${LOTE_MAX + 1} partes: hasta ${LOTE_MAX}`))
  assert.equal(vistos.length, 0)
  const n = LOTE_MAX
  const salida = await lote(['--lote'], partes(n), ejecutar)
  assert.equal(maximo, LOTE_MAX)
  assert.deepEqual([...salida.matchAll(/^>>> (\d+)\nESTADO: HECHO$/gm)].map((m) => Number(m[1])), Array.from({ length: n }, (_, i) => i + 1))
  assert.ok(vistos.every((m) => m === `${MODELO}#high`))
  const roles = await lote(['--rol', 'explorador', '--lote'], '>>> 1\nÁREA: a\n>>> 2\nÁREA: b', async () => ({ salida: jsonl(texto('ARCHIVOS\n- ninguno')), error: '', codigo: 0, vencida: false }))
  assert.match(roles, /^>>> 1\nARCHIVOS\n- ninguno\nTOKENS: [^\n]*\n\n>>> 2\nARCHIVOS\n- ninguno\nTOKENS: /)
  assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.QCC_IMPL_TMP, 'sesion-l.opencode-explorador1.json'), 'utf8')).rol, 'explorador')
  const inspectores = await lote(['--rol', 'inspector', '--lote'], '>>> 1\nÁREA: a\n>>> 2\nÁREA: b', async () => ({ salida: jsonl(texto('SOSPECHAS\n- ninguna')), error: '', codigo: 0, vencida: false }))
  assert.match(inspectores, /^>>> 1\nSOSPECHAS\n- ninguna\nTOKENS: [^\n]*\n\n>>> 2\nSOSPECHAS\n- ninguna\nTOKENS: /)
  assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.QCC_IMPL_TMP, 'sesion-l.opencode-inspector1.json'), 'utf8')).rol, 'inspector')
  assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.QCC_IMPL_TMP, 'sesion-l.opencode-1.json'), 'utf8')).rol, 'frente')
  assert.match(await lote(['--lote'], '>>> 1\nsin ARCHIVOS ni nada', async () => { throw new Error('boom') }), /^>>> 1\nERROR: boom$/)
  await assert.rejects(lote(['--rol', 'explorador', '--lote'], '>>> 1\nÁREA: a\n>>> x/y\nÁREA: b', ejecutar), /cabecera inválida: «>>> x\/y»/)
  await assert.rejects(lote(['--lote'], '>>> 1\na\n>>> 1\nb', ejecutar), /id 1 repetido/)
  await assert.rejects(lote(['--lote'], '', ejecutar), /sin partes/)
  await assert.rejects(lote(['--lote'], 'nada', ejecutar), /texto antes de la primera cabecera/)
  let corridas = 0
  await assert.rejects(lote(['--lote'], '>>> a\nARCHIVOS: a.mjs\nTAREA: y\n>>> A\nARCHIVOS: b.mjs\nTAREA: z', async () => {
    corridas++
    return { salida: jsonl(texto(BLOQUE)), error: '', codigo: 0, vencida: false }
  }), /id A repetido/)
  assert.equal(corridas, 0)
})

test('preflight pide que opencode corra y liste flash, sin pedir pro', () => {
  const correr = (version, modelos) => (arg) => (arg === '--version' ? version : modelos)
  assert.equal(preflight(correr({ status: 0, stdout: 'opencode v2.4.3\n' }, { status: 0, stdout: `otro/modelo\r\n${MODELO}\r\n` })), `OPENCODE: opencode v2.4.3 · ${MODELO}`)
  assert.equal(preflight(correr({ status: 0, stdout: 'opencode v2.4.3' }, { status: 0, stdout: 'opencode/deepseek-v4.1-flash-free' })), `OPENCODE: no (opencode models no lista ${MODELO})`)
  assert.equal(preflight(correr({ status: 0, stdout: 'opencode v2.4.3' }, { status: 0, stdout: 'deepseek/deepseek-flash\r\nopencode-go/deepseek-v4-pro' })), `OPENCODE: no (opencode models no lista ${MODELO})`)
  assert.equal(preflight(correr({ status: null, error: new Error('spawn opencode ENOENT') }, {})), 'OPENCODE: no (opencode --version no corrió: spawn opencode ENOENT)')
})
