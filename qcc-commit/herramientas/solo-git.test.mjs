// Tests de la guardia solo-git: comandos permitidos, negados, rodeos y corrida real por stdin.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { motivoDe, esAgenteDeCommit, normalizarRuta } from './solo-git.mjs'

const RUTA = fileURLToPath(new URL('./solo-git.mjs', import.meta.url))

const PERMITIDOS = [
  'git status --short',
  'git status --short -uall -- src/',
  'git diff --cached --stat',
  'git diff --stat',
  'git diff -U1 -- "a b.txt"',
  'git log -8 --format=%s',
  'git show --stat HEAD',
  '  git status  ',
  'git -c core.quotePath=false status --short',
  'git -c core.quotepath=false status --short -uall -- src/',
  'git -c core.quotePath=false diff -- "diseño.md"',
]

const NEGADOS = [
  ['vacío', ''],
  ['solo espacios', '   '],
  ['git sin subcomando', 'git'],
  ['git push', 'git push'],
  ['git add', 'git add -A'],
  ['git commit', 'git commit -m x'],
  ['otro programa', 'ls'],
  ['gitx', 'gitx status'],
  ['variable antes de git', 'GIT_DIR=x git status'],
  ['-c global', 'git -c core.pager=x log'],
  ['-C global', 'git -C .. status'],
  ['quotePath=true', 'git -c core.quotePath=true status'],
  ['otra clave parecida', 'git -c corexquotePath=false status'],
  ['quotePath entre comillas', 'git -c "core.quotePath=false" status'],
  ['quotePath sin espacio', 'git -ccore.quotePath=false status'],
  ['quotePath sin subcomando', 'git -c core.quotePath=false'],
  ['quotePath con push', 'git -c core.quotePath=false push'],
  ['quotePath y otro -c', 'git -c core.quotePath=false -c core.pager=x log'],
  ['quotePath con --output', 'git -c core.quotePath=false diff --output=f'],
  ['punto y coma', 'git status; rm x'],
  ['&&', 'git status && x'],
  ['pipe', 'git status | x'],
  ['redirección de salida', 'git log > f'],
  ['redirección de entrada', 'git diff < f'],
  ['backtick', 'git log `x`'],
  ['sustitución', 'git log $(x)'],
  ['variable', 'git log $HOME'],
  ['paréntesis', 'git log (x)'],
  ['salto de línea', 'git status\nrm x'],
  ['retorno de carro', 'git status\r'],
  ['--output=', 'git diff --output=f'],
  ['--output separado', 'git diff --output f'],
  ['-o', 'git diff -o f'],
  ['-of', 'git diff -of'],
  ['--ext-diff', 'git diff --ext-diff'],
  ['--exec=', 'git log --exec=x'],
  ['comillas', 'git diff "--output=f"'],
  ['barra invertida', 'git diff --out\\put=f'],
  ['abreviatura --outp', 'git diff --outp=f'],
  ['abreviatura --ext', 'git diff --ext'],
  ['llaves --output', 'git diff --{output=f,}'],
  ['llaves en medio de --output', 'git diff --out{put,}=f'],
  ['llaves --ext-diff', 'git log -p --{ext-diff,}'],
  ['comodín *', 'git diff --out*=f'],
  ['comodín ?', 'git diff --outpu?=f'],
  ['comodín [', 'git diff --outpu[t]=f'],
]

test('motivoDe permite los comandos git simples', () => {
  for (const comando of PERMITIDOS) assert.equal(motivoDe(comando), null, comando)
})

test('motivoDe niega lo demás con un texto', () => {
  for (const [nombre, comando] of NEGADOS) {
    const motivo = motivoDe(comando)
    assert.equal(typeof motivo, 'string', nombre)
    assert.ok(motivo.length > 0, nombre)
  }
})

test('motivoDe niega lo que no es texto', () => {
  for (const valor of [undefined, null, 42, {}, ['git status']]) {
    assert.equal(typeof motivoDe(valor), 'string')
  }
})

const CWD = 'D:\\GitHub-Personal\\repo'

test('motivoDe acepta un 2>/dev/null final en Bash y un cd al cwd del evento', () => {
  for (const comando of [
    'git diff HEAD -U1 -- src/a.ts 2>/dev/null',
    'git -c core.quotePath=false diff HEAD -- a.md  2>/dev/null  ',
    'cd D:/GitHub-Personal/repo && git diff HEAD --stat',
    'cd "D:/GitHub-Personal/repo/" && git status --short 2>/dev/null',
    "cd 'D:\\GitHub-Personal\\repo'; git log -8 --format=%s",
  ]) assert.equal(motivoDe(comando, CWD, 'Bash'), null, comando)
})

test('motivoDe niega el cd a otra carpeta, sin cwd o con metacaracteres, y el 2>/dev/null fuera de lugar o en PowerShell', () => {
  for (const [nombre, comando, cwd, herramienta] of [
    ['cd a otra carpeta', 'cd D:/otro && git status', CWD],
    ['cd relativo', 'cd .. && git status', CWD],
    ['cd sin cwd', 'cd D:/GitHub-Personal/repo && git status', undefined],
    ['cd con ||', 'cd D:/GitHub-Personal/repo || git status', CWD],
    ['cd y push', 'cd D:/GitHub-Personal/repo && git push', CWD],
    ['cd y otro comando', 'cd D:/GitHub-Personal/repo && git status && rm x', CWD],
    ['ruta con $', 'cd "D:/a$b" && git status', 'D:/a$b'],
    ['2>/dev/null en medio', 'git diff 2>/dev/null -- x', CWD],
    ['2>/dev/null y otro comando', 'git status 2>/dev/null && rm x', CWD],
    ['stdout a /dev/null', 'git status > /dev/null', CWD],
    ['stderr a un archivo', 'git status 2>/tmp/x', CWD],
    ['2>/dev/null en PowerShell', 'git status 2>/dev/null', CWD, 'PowerShell'],
  ]) assert.equal(typeof motivoDe(comando, cwd, herramienta), 'string', nombre)
})

test('normalizarRuta: barras y barra final siempre; /d/ y mayúsculas solo en Windows', () => {
  assert.equal(normalizarRuta('D:\\GitHub\\Repo\\', true), 'd:/github/repo')
  assert.equal(normalizarRuta('/d/GitHub/Repo', true), 'd:/github/repo')
  assert.equal(normalizarRuta('/D', true), 'd:')
  assert.equal(normalizarRuta('/d/GitHub/Repo/', false), '/d/GitHub/Repo')
  assert.equal(normalizarRuta('a\\B', false), 'a/B')
})

const COMMITEAR = fileURLToPath(new URL('./commitear.mjs', import.meta.url))
const RESPUESTA = 'ALCANCE: todo (1 archivos)\nCOMMIT 1\nARCHIVOS:\n- a.md\nRESUMEN: Usa `x`, $HOME, $(y) y {a,b}; a | b && c > f\nDESCRIPCIÓN:\nninguna\nEXCLUIDOS:\nninguno\nNOTA: ninguna'

/** La llamada de /commit a commitear.mjs, con lo que cada test cambia. */
function llamada(cuerpo, { ruta = COMMITEAR, modo = 'push', delimitador = "<<'RESPUESTA'" } = {}) {
  return `node "${ruta}" --modo ${modo} ${delimitador}\n${cuerpo}\nRESPUESTA`
}

test('motivoDe deja pasar en Bash la llamada exacta a commitear.mjs con su heredoc', () => {
  for (const comando of [
    llamada(RESPUESTA),
    llamada(RESPUESTA, { modo: 'solo' }),
    llamada(RESPUESTA, { modo: 'rama' }),
    llamada(RESPUESTA, { ruta: COMMITEAR.replace(/\\/g, '/') }),
    llamada(RESPUESTA) + '\n',
    llamada('RESPUESTA \n RESPUESTA\nxRESPUESTA'),
    `node "${COMMITEAR}" --modo push <<'RESPUESTA'\nRESPUESTA`,
  ]) assert.equal(motivoDe(comando, CWD, 'Bash'), null, comando)
})

test('motivoDe niega cualquier otra forma de correr commitear.mjs', () => {
  for (const [nombre, comando, herramienta = 'Bash'] of [
    ['otro script', llamada(RESPUESTA, { ruta: COMMITEAR.replace('commitear.mjs', 'solo-git.mjs') })],
    ['commitear.mjs de otra carpeta', llamada(RESPUESTA, { ruta: 'D:/otro/herramientas/commitear.mjs' })],
    ['otro modo', llamada(RESPUESTA, { modo: 'force' })],
    ['--archivo', `node "${COMMITEAR}" --modo push --archivo r.txt`],
    ['--archivo junto al heredoc', llamada(RESPUESTA, { modo: 'push --archivo r.txt' })],
    ['comando después de RESPUESTA', llamada(RESPUESTA) + '\nrm -rf x'],
    ['RESPUESTA en medio', llamada('a\nRESPUESTA\nrm -rf x')],
    ['delimitador con comillas dobles', llamada(RESPUESTA, { delimitador: '<<"RESPUESTA"' })],
    ['delimitador sin comillas', llamada(RESPUESTA, { delimitador: '<<RESPUESTA' })],
    ['<<-', llamada(RESPUESTA, { delimitador: "<<-'RESPUESTA'" })],
    ['algo después del delimitador', llamada(RESPUESTA, { delimitador: "<<'RESPUESTA' && rm -rf x" })],
    ['$ en la ruta', llamada(RESPUESTA, { ruta: '$(rm -rf x)/commitear.mjs' })],
    ['barra invertida final en la ruta', llamada(RESPUESTA, { ruta: COMMITEAR + '\\' })],
    ['barra final en la ruta', llamada(RESPUESTA, { ruta: COMMITEAR + '/' })],
    ['retorno de carro', llamada(RESPUESTA).replace(/\n/g, '\r\n')],
    ['sin RESPUESTA al final', `node "${COMMITEAR}" --modo push <<'RESPUESTA'\n${RESPUESTA}`],
    ['cd antes', `cd ${CWD} && ${llamada(RESPUESTA)}`],
    ['PowerShell', llamada(RESPUESTA), 'PowerShell'],
  ]) assert.equal(typeof motivoDe(comando, CWD, herramienta), 'string', nombre)
})

const AGENTE = 'commit:qcc-generador-commit'

/** Corre la guardia como hook real y devuelve el resultado. */
function correr(input) {
  return spawnSync(process.execPath, [RUTA], { input, encoding: 'utf8' })
}

test('hook real: Bash con git push se niega', () => {
  const r = correr(JSON.stringify({ agent_type: AGENTE, tool_name: 'Bash', tool_input: { command: 'git push' } }))
  const salida = JSON.parse(r.stdout)
  assert.equal(salida.hookSpecificOutput.permissionDecision, 'deny')
  assert.equal(salida.hookSpecificOutput.hookEventName, 'PreToolUse')
  assert.match(salida.hookSpecificOutput.permissionDecisionReason, /^Guardia \/commit: /)
})

test('hook real: el cd al cwd del evento y el 2>/dev/null pasan; un cd a otra carpeta se niega', () => {
  const evento = (command) => JSON.stringify({ agent_type: AGENTE, tool_name: 'Bash', cwd: CWD, tool_input: { command } })
  assert.equal(correr(evento('cd "D:/GitHub-Personal/repo" && git status --short 2>/dev/null')).stdout, '')
  assert.equal(JSON.parse(correr(evento('cd D:/otro && git status --short')).stdout).hookSpecificOutput.permissionDecision, 'deny')
})

test('hook real: PowerShell con git status --short pasa sin salida', () => {
  const r = correr(JSON.stringify({ agent_type: AGENTE, tool_name: 'PowerShell', tool_input: { command: 'git status --short' } }))
  assert.equal(r.stdout, '')
})

test('hook real: la llamada del agente a commitear.mjs pasa en Bash y se niega en PowerShell', () => {
  const evento = (tool_name) => JSON.stringify({ agent_type: AGENTE, tool_name, cwd: CWD, tool_input: { command: llamada(RESPUESTA) } })
  assert.equal(correr(evento('Bash')).stdout, '')
  assert.equal(JSON.parse(correr(evento('PowerShell')).stdout).hookSpecificOutput.permissionDecision, 'deny')
})

test('hook real: otra herramienta pasa sin salida', () => {
  const r = correr(JSON.stringify({ agent_type: AGENTE, tool_name: 'Read', tool_input: { file_path: 'x' } }))
  assert.equal(r.stdout, '')
})

test('hook real: un input que no es JSON no imprime y sale en 0', () => {
  const r = correr('no es json')
  assert.equal(r.stdout, '')
  assert.equal(r.status, 0)
})

test('esAgenteDeCommit: el agente del plugin y su nombre sin plugin; ningún otro', () => {
  assert.equal(esAgenteDeCommit('commit:qcc-generador-commit'), true)
  assert.equal(esAgenteDeCommit('qcc-generador-commit'), true)
  for (const otro of [undefined, null, '', 'impl-d:qcc-trabajador-directo', 'otro:qcc-generador-commit', 'commit:otro', 'qcc-commit:qcc-generador-commit', 'xqcc-generador-commit', 42]) {
    assert.equal(esAgenteDeCommit(otro), false, String(otro))
  }
})

test('hook real: sin agent_type (sesión principal) o con otro agente, ni un git push se niega', () => {
  for (const evento of [{ tool_name: 'Bash', tool_input: { command: 'git push' } }, { agent_type: 'impl-d:qcc-trabajador-directo', tool_name: 'Bash', tool_input: { command: 'git commit -m x' } }, { agent_type: 'otro', tool_name: 'PowerShell', tool_input: { command: 'rm -rf x' } }]) {
    const r = correr(JSON.stringify(evento))
    assert.equal(r.stdout, '')
    assert.equal(r.status, 0)
  }
})

test('hook real: PowerShell del agente de commits con git commit se niega', () => {
  const r = correr(JSON.stringify({ agent_type: AGENTE, tool_name: 'PowerShell', tool_input: { command: 'git commit -m x' } }))
  assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'deny')
})

test('hooks.json declara solo-git para Bash y PowerShell, y el agente no declara hooks', () => {
  const hooks = JSON.parse(fs.readFileSync(new URL('../hooks/hooks.json', import.meta.url), 'utf8'))
  const entradas = hooks.hooks.PreToolUse.filter((h) => h.hooks.some((x) => /solo-git\.mjs/.test(x.command)))
  assert.equal(entradas.length, 1)
  assert.match(entradas[0].hooks[0].command, /^node "\$\{CLAUDE_PLUGIN_ROOT\}\/herramientas\/solo-git\.mjs"$/)
  for (const herramienta of ['Bash', 'PowerShell']) assert.match(herramienta, new RegExp(`^(?:${entradas[0].matcher})$`), herramienta)
  // Los agentes de un plugin ignoran `hooks:`: declararlo ahí daría una falsa seguridad.
  const cabecera = fs.readFileSync(new URL('../agents/qcc-generador-commit.md', import.meta.url), 'utf8').split('\n---')[0]
  assert.doesNotMatch(cabecera, /^hooks:/m)
})
