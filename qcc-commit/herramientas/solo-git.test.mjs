// Tests de la guardia solo-git: comandos permitidos, negados, rodeos y corrida real por stdin.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { motivoDe, esAgenteDeCommit, esNombreSecreto, normalizarRuta, reposAnidados } from './solo-git.mjs'

const RUTA = fileURLToPath(new URL('./solo-git.mjs', import.meta.url))

const PERMITIDOS = [
  'git status --short',
  'git status --short -unormal',
  'git status --short -uall -- src/',
  'git diff --cached --stat',
  'git diff --stat',
  'git diff -U1 -- "a b.txt"',
  'git log -8 --format=%s',
  'git show --stat HEAD',
  '  git status  ',
  'git -c core.quotePath=false status --short',
  'git -c core.quotePath=false status --short -unormal',
  'git -c core.quotepath=false status --short -uall -- src/',
  'git -c core.quotePath=false diff -- "diseño.md"',
  "git -c core.quotePath=false diff HEAD -- 'sucursales/$id.tsx'",
  "git diff -- '$(whoami)'",
  'git status --short 2>/dev/null',
  'git log -8 --format=%s 2>/dev/null -- a.txt',
  'git diff 2>/dev/null -- x',
  'git log | head',
  'git log | head -20',
  'git log | head -n 20',
  'git log -8 --format=%s 2>/dev/null | head -n 20',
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
  ['$ sin comillas', 'git diff HEAD -- sucursales/$id.tsx'],
  ['$ entre comillas dobles', 'git diff -- "sucursales/$id.tsx"'],
  ['comilla simple dentro de dobles', `git diff -- "'$HOME'"`],
  ['comillas simples escapadas', "git diff -- \\'$HOME\\'"],
  ['comilla simple sin cerrar', "git diff -- 'a"],
  ['barra invertida y salto de línea', 'git diff --\\\noutput=robado.txt'],
  ['barra invertida y salto de línea entre comillas dobles', 'git diff -- "--\\\noutput=robado.txt"'],
  ['barra invertida y salto de línea con --ext-diff', 'git diff --\\\next-diff'],
  ['barra invertida y CRLF', 'git diff --\\\r\noutput=robado.txt'],
  ['barra invertida y CRLF entre comillas dobles', 'git diff -- "--\\\r\noutput=robado.txt"'],
  ['barra invertida y CRLF con --ext-diff', 'git diff --\\\r\next-diff'],
  ['2>/dev/null tras un salto de línea', 'git status\n2>/dev/null rm x'],
  ['2>/dev/null con sufijo', 'git status 2>/dev/nullx'],
  ['2>/dev/null con barra', 'git status 2>/dev/null/x'],
  ['stderr a un archivo', 'git status 2>f'],
  ['stdout a un archivo', 'git status >f'],
  ['stderr y stdout a /dev/null', 'git status &>/dev/null'],
  ['stderr al stdout', 'git status 2>&1'],
  ['head con archivo', 'git log | head archivo'],
  ['head y otro comando', 'git log | head; rm x'],
  ['head y otra tubería', 'git log | head | cat'],
  ['head -c', 'git log | head -c 5'],
  ['head -n sin número', 'git log | head -n'],
  ['tail', 'git log | tail'],
  ['head con redirección', 'git log | head > f'],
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

test('motivoDe niega leer un secreto o un .npmrc por su ruta, y deja pasar las plantillas y lo que los excluye', () => {
  for (const [comando, herramienta] of [
    ['git diff HEAD -- .env'],
    ['git show HEAD:.env'],
    ['git diff HEAD -- certs/a.pem'],
    ['git -c core.quotePath=false diff HEAD -U1 -- web/.ENV.local 2>/dev/null'],
    ["git diff HEAD -- 'mis certs/a.key'"],
    ["git diff HEAD -- ':(top).env'"],
    ['git diff HEAD -- :/.env'],
    ["git diff HEAD -- '*.pem'"],
    ["git diff HEAD -- 'config\\.env'"],
    ['git diff HEAD -- \\.env'],
    ['git diff HEAD -- config\\.env', 'PowerShell'],
    ['git log -p -- terraform.tfstate'],
    ['git log -L1,5:.netrc'],
    ['git diff HEAD -- .npmrc'],
    ['git show HEAD:web/.npmrc'],
    ['git diff HEAD:.env..HEAD:b'],
    ['git diff HEAD:b...HEAD:.env'],
    ['git diff HEAD:.npmrc...HEAD:b'],
    ['git diff HEAD -- ../.env'],
    ['git diff HEAD -- config/secrets.json'],
    ['git show HEAD:.pgpass'],
    ['git show HEAD:.pypirc'],
    ['git diff HEAD -- infra/terraform.tfvars'],
    ['git diff HEAD -- config/prod.env'],
    ['git show HEAD:config/prod.env'],
  ]) assert.match(motivoDe(comando, undefined, herramienta) ?? '', /tiene nombre de secreto o es un \.npmrc/, comando)
  for (const comando of [
    'git diff HEAD -- .env.example',
    'git show HEAD:web/.env.sample',
    'git diff HEAD -- config/example.env',
    'git diff HEAD -- src/env.ts docs/npmrc.md',
    'git diff HEAD~1..HEAD -- ../src/a.ts',
    'git diff HEAD -- . :!config/.env',
    "git diff HEAD -- . ':(top,exclude)config/.env'",
  ]) assert.equal(motivoDe(comando), null, comando)
})

test('esNombreSecreto: claves y credenciales en cualquier carpeta; ni las plantillas ni nombres parecidos', () => {
  for (const ruta of ['.env', 'a/.env.local', '.netrc', '_netrc', '.git-credentials', 'a.jks', 'b.kdbx', 'infra/terraform.tfstate', 'terraform.tfstate.backup', 'service-account.json', 'service_account-prod.json', 'serviceAccount.json', 'ID_RSA', 'certs.key/', 'secrets.json', 'config/SECRETS.JSON', '.htpasswd', 'web/.pgpass', '.pypirc', '.PYPIRC', 'infra/terraform.tfvars', 'AuthKey_ABC.p8', 'llaves/servidor.PPK', 'prod.env', 'config/db.env', 'DB.ENV']) assert.equal(esNombreSecreto(ruta), true, ruta)
  for (const ruta of ['.env.example', 'service-account.ts', 'terraform.tf', 'netrc.md', 'keys.ts', '.npmrc', 'secrets.json.md', 'secrets.ts', 'mis-secrets.json', 'htpasswd.md', 'pgpass.ts', 'pypirc.md', 'terraform.tfvars.example', 'prod.tfvars', 'a.p8.md', 'ppk.ts', 'example.env', 'config/sample.env', 'template.env', 'src/env.ts', 'env']) assert.equal(esNombreSecreto(ruta), false, ruta)
})

test('motivoDe niega lo que no es texto', () => {
  for (const valor of [undefined, null, 42, {}, ['git status']]) {
    assert.equal(typeof motivoDe(valor), 'string')
  }
})

const CWD = 'D:\\GitHub-Personal\\repo'

test('motivoDe acepta un 2>/dev/null en cualquier lugar del comando en Bash y un cd al cwd del evento', () => {
  for (const comando of [
    'git diff HEAD -U1 -- src/a.ts 2>/dev/null',
    'git -c core.quotePath=false diff HEAD -- a.md  2>/dev/null  ',
    'git diff 2>/dev/null -- x',
    'cd D:/GitHub-Personal/repo && git diff HEAD --stat',
    'cd "D:/GitHub-Personal/repo/" && git status --short 2>/dev/null',
    "cd 'D:\\GitHub-Personal\\repo'; git log -8 --format=%s",
  ]) assert.equal(motivoDe(comando, CWD, 'Bash'), null, comando)
})

test('motivoDe niega el cd a otra carpeta, sin cwd o con metacaracteres, y el 2>/dev/null mal formado o en PowerShell', () => {
  for (const [nombre, comando, cwd, herramienta] of [
    ['cd a otra carpeta', 'cd D:/otro && git status', CWD],
    ['cd relativo', 'cd .. && git status', CWD],
    ['cd sin cwd', 'cd D:/GitHub-Personal/repo && git status', undefined],
    ['cd con ||', 'cd D:/GitHub-Personal/repo || git status', CWD],
    ['cd y push', 'cd D:/GitHub-Personal/repo && git push', CWD],
    ['cd y otro comando', 'cd D:/GitHub-Personal/repo && git status && rm x', CWD],
    ['ruta con $', 'cd "D:/a$b" && git status', 'D:/a$b'],
    ['2>/dev/null y otro comando', 'git status 2>/dev/null && rm x', CWD],
    ['stdout a /dev/null', 'git status > /dev/null', CWD],
    ['stderr a un archivo', 'git status 2>/tmp/x', CWD],
    ['2>/dev/null en PowerShell', 'git status 2>/dev/null', CWD, 'PowerShell'],
    ['metacaracteres entre comillas simples en PowerShell', "git diff -- 'sucursales/$id.tsx'", CWD, 'PowerShell'],
    ['| head en PowerShell', 'git log | head', CWD, 'PowerShell'],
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
    llamada(RESPUESTA, { modo: 'push --anidados' }),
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
    ['--anidados antes de --modo', `node "${COMMITEAR}" --anidados --modo push <<'RESPUESTA'\n${RESPUESTA}\nRESPUESTA`],
    ['PowerShell', llamada(RESPUESTA), 'PowerShell'],
  ]) assert.equal(typeof motivoDe(comando, CWD, herramienta), 'string', nombre)
})

const AGENTE = 'commit:qcc-generador-commit'

/** Corre la guardia como hook real y devuelve el resultado. */
function correr(input) {
  return spawnSync(process.execPath, [RUTA], { input, encoding: 'utf8' })
}

const SESIONES = fs.mkdtempSync(path.join(os.tmpdir(), 'qcc-solo-git-sesiones-'))
test.after(() => fs.rmSync(SESIONES, { recursive: true, force: true }))
const SKILL = fs.readFileSync(new URL('../skills/commit/SKILL.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n').replace(/^---\n[^]*?\n---\n/, '')
let sesiones = 0

/** Escribe el transcript de un fork de /commit con esos argumentos y devuelve los campos del evento que llevan a él. */
function conArgumentos(argumentos) {
  const sesion = path.join(SESIONES, `s${++sesiones}`)
  fs.mkdirSync(path.join(sesion, 'subagents'), { recursive: true })
  const content = `Base directory for this skill: x\n${SKILL.replace('$ARGUMENTS', () => argumentos)}`
  fs.writeFileSync(path.join(sesion, 'subagents', 'agent-a1.jsonl'), `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n{"type":"assistant"}\n`)
  return { transcript_path: `${sesion}.jsonl`, agent_id: 'a1' }
}

/** Decisión de la guardia para una llamada con ese modo y los argumentos del usuario; undefined si pasa sin salida. */
function decision(argumentos, modo, cwd = CWD) {
  const { stdout } = correr(JSON.stringify({ agent_type: AGENTE, tool_name: 'Bash', cwd, ...conArgumentos(argumentos), tool_input: { command: llamada(RESPUESTA, { modo }) } }))
  return stdout && JSON.parse(stdout).hookSpecificOutput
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
  const evento = (tool_name) => JSON.stringify({ agent_type: AGENTE, tool_name, cwd: CWD, ...conArgumentos(''), tool_input: { command: llamada(RESPUESTA) } })
  assert.equal(correr(evento('Bash')).stdout, '')
  assert.equal(JSON.parse(correr(evento('PowerShell')).stdout).hookSpecificOutput.permissionDecision, 'deny')
})

test('hook real: con --solo del usuario se niega todo modo con push, también en un anidado, y el modo solo pasa', () => {
  for (const argumentos of ['--solo', '--solo Menú limpio, sin el HUD', '--solo --anidados Arregla x', '--anidados --solo Arregla "x"', '--anidados\n--solo x']) {
    for (const modo of ['push', 'rama', 'push --anidados']) {
      const salida = decision(argumentos, modo)
      assert.equal(salida.permissionDecision, 'deny', `${argumentos} · ${modo}`)
      assert.match(salida.permissionDecisionReason, /pidió --solo.*--modo solo/)
    }
    const conAnidados = argumentos.startsWith('--anidados') ? argumentos : `--anidados ${argumentos}`
    const anidado = decision(conAnidados, "push --repo 'anidado'", PADRE)
    assert.equal(anidado.permissionDecision, 'deny', argumentos)
    assert.match(anidado.permissionDecisionReason, /pidió --solo/, argumentos)
    assert.equal(decision(conAnidados, "solo --repo 'anidado'", PADRE), '', argumentos)
    assert.equal(decision(argumentos, 'solo'), '', argumentos)
    assert.equal(decision(argumentos, 'solo --anidados'), '', argumentos)
  }
  for (const argumentos of ['', 'Menú limpio', 'solo el menú, sin push', 'Documenta --solo', '--anidados solo el menú', '--soloista x']) {
    for (const modo of ['push', 'push --anidados']) assert.equal(decision(argumentos, modo), '', `${argumentos} · ${modo}`)
  }
  assert.equal(decision('--rama --anidados solo el menú', 'rama'), '')
})

test('hook real: con --rama del usuario solo pasa el modo rama, también en un anidado', () => {
  for (const argumentos of ['--rama', '--rama x', '--rama --anidados Arregla x', '--anidados --rama x']) {
    for (const modo of ['push', 'solo', 'push --anidados']) {
      const salida = decision(argumentos, modo)
      assert.equal(salida.permissionDecision, 'deny', `${argumentos} · ${modo}`)
      assert.match(salida.permissionDecisionReason, /pidió --rama.*--modo rama/)
    }
    const conAnidados = argumentos.startsWith('--anidados') ? argumentos : `--anidados ${argumentos}`
    const anidado = decision(conAnidados, "push --repo 'anidado'", PADRE)
    assert.equal(anidado.permissionDecision, 'deny', argumentos)
    assert.match(anidado.permissionDecisionReason, /pidió --rama/, argumentos)
    assert.equal(decision(argumentos, 'rama'), '', argumentos)
    assert.equal(decision(argumentos, 'rama --anidados'), '', argumentos)
    assert.equal(decision(conAnidados, "rama --repo 'anidado'", PADRE), '', argumentos)
  }
  for (const argumentos of ['Documenta --rama', '--ramas x']) {
    assert.equal(decision(argumentos, 'push'), '', argumentos)
  }
})

test('hook real: sin --anidados del usuario se niega la llamada con --repo', () => {
  for (const modo of ["push --repo 'anidado'", "solo --repo 'anidado'"]) {
    const salida = decision('', modo, PADRE)
    assert.equal(salida.permissionDecision, 'deny', modo)
    assert.match(salida.permissionDecisionReason, /--anidados/, modo)
  }
  assert.equal(decision('--anidados', "push --repo 'anidado'", PADRE), '')
  assert.equal(decision('--anidados --solo', "solo --repo 'anidado'", PADRE), '')
  const conSolo = decision('--anidados --solo', "push --repo 'anidado'", PADRE)
  assert.equal(conSolo.permissionDecision, 'deny')
  assert.match(conSolo.permissionDecisionReason, /pidió --solo/)
})

test('hook real: un push al repo actual cuyo heredoc menciona --repo pasa sin --anidados', () => {
  const r = correr(JSON.stringify({ agent_type: AGENTE, tool_name: 'Bash', cwd: CWD, ...conArgumentos(''), tool_input: { command: llamada(`usa --repo 'anidado' en el texto\n${RESPUESTA}`) } }))
  assert.equal(r.stdout, '')
})

test('hook real: sin poder leer los argumentos de /commit, un modo con push se niega y solo pasa', () => {
  const evento = (modo, extra) => correr(JSON.stringify({ agent_type: AGENTE, tool_name: 'Bash', cwd: CWD, ...extra, tool_input: { command: llamada(RESPUESTA, { modo }) } })).stdout
  for (const extra of [{}, { transcript_path: path.join(SESIONES, 'no-existe.jsonl'), agent_id: 'x' }]) {
    assert.match(JSON.parse(evento('push', extra)).hookSpecificOutput.permissionDecisionReason, /no pude leer los argumentos/)
    assert.equal(evento('solo', extra), '')
  }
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
  for (const otro of [undefined, null, '', 'impl:qcc-trabajador', 'otro:qcc-generador-commit', 'commit:otro', 'qcc-commit:qcc-generador-commit', 'xqcc-generador-commit', 42]) {
    assert.equal(esAgenteDeCommit(otro), false, String(otro))
  }
})

test('hook real: sin agent_type (sesión principal) o con otro agente, ni un git push se niega', () => {
  for (const evento of [{ tool_name: 'Bash', tool_input: { command: 'git push' } }, { agent_type: 'impl:qcc-trabajador', tool_name: 'Bash', tool_input: { command: 'git commit -m x' } }, { agent_type: 'otro', tool_name: 'PowerShell', tool_input: { command: 'rm -rf x' } }]) {
    const r = correr(JSON.stringify(evento))
    assert.equal(r.stdout, '')
    assert.equal(r.status, 0)
  }
})

test('hook real: PowerShell del agente de commits con git commit se niega', () => {
  const r = correr(JSON.stringify({ agent_type: AGENTE, tool_name: 'PowerShell', tool_input: { command: 'git commit -m x' } }))
  assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'deny')
})

/**
 * Repo temporal con `anidado/` (ignorada, repo propio que ignora su `sub/`, otro repo), `vacia/` (ignorada, sin `.git`),
 * `otros/` (ignorada, sin `.git`, con los repos `mi repo`, `x$y,z` y `node_modules/dep`), `node_modules/dep` (repo, en el
 * `node_modules/*` ignorado), `pkg/foo/dist/r` (repo, en un `dist/` ignorado), `enlace` (junction ignorado al propio repo)
 * y `suelto/` (repo propio, sin ignorar). Devuelve su raíz.
 */
function conAnidado() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qcc-solo-git-'))
  test.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'ignore' })
  git(dir, 'init', '-q')
  // `node_modules/*` hace que git liste `node_modules/dep/`, y `dist/` lista `pkg/`, `pkg/foo/` y `pkg/foo/dist/`.
  fs.writeFileSync(path.join(dir, '.gitignore'), 'anidado/\nvacia/\notros/\nnode_modules/*\nenlace\ndist/\n')
  for (const nombre of ['anidado', 'suelto', 'anidado/sub', 'otros/mi repo', 'otros/x$y,z', 'otros/node_modules/dep', 'node_modules/dep', 'pkg/foo/dist/r']) {
    fs.mkdirSync(path.join(dir, nombre), { recursive: true })
    git(path.join(dir, nombre), 'init', '-q')
  }
  fs.writeFileSync(path.join(dir, 'anidado', '.gitignore'), 'sub/\n')
  // Un junction ignorado que apunta al propio repo: recorrerlo no terminaría nunca de anidar.
  fs.symlinkSync(dir, path.join(dir, 'enlace'), 'junction')
  fs.mkdirSync(path.join(dir, 'vacia'))
  fs.writeFileSync(path.join(dir, 'vacia', 'x.txt'), 'x\n')
  return dir
}

const PADRE = conAnidado()

test('reposAnidados: las carpetas con su propio .git ignoradas o dentro de una ignorada, y los anidados de cada una; fuera de un repo, ninguna', () => {
  // `enlace` cuenta como un repo solo donde git lo lista como carpeta (Windows), y nunca se recorre.
  const repos = reposAnidados(PADRE)
  assert.ok(!repos.some((d) => d.startsWith('enlace/')), repos.join(', '))
  assert.deepEqual(repos.filter((d) => d !== 'enlace').sort(), ['anidado', 'anidado/sub', 'otros/mi repo', 'otros/x$y,z', 'pkg/foo/dist/r'])
  assert.deepEqual(reposAnidados(os.tmpdir()), [])
})

test('motivoDe acepta git -C <repo anidado>, relativo o absoluto, en Bash y PowerShell', () => {
  const absoluta = path.join(PADRE, 'anidado').replace(/\\/g, '/')
  for (const [comando, herramienta = 'Bash'] of [
    ['git -C anidado status --short'],
    ['git -C anidado -c core.quotePath=false diff HEAD -- a.md'],
    ['git -C "anidado" log -8 --format=%s'],
    ["git -C 'anidado/' show --stat HEAD"],
    [`git -C ${absoluta} status --short`],
    [`cd ${PADRE.replace(/\\/g, '/')} && git -C anidado status --short 2>/dev/null`],
    ['git -C anidado status --short', 'PowerShell'],
    [`git -C ${path.join(PADRE, 'anidado')} status --short`, 'PowerShell'],
    ['git -C anidado/sub status --short'],
    ["git -C 'otros/mi repo' status --short"],
    ['git -C "otros/mi repo" -c core.quotePath=false diff HEAD -- a.md'],
    ["git -C 'otros/x$y,z' log -8 --format=%s"],
    [`git -C '${path.join(PADRE, 'anidado')}' status --short`],
    ["git -C 'otros/mi repo' status --short", 'PowerShell'],
  ]) assert.equal(motivoDe(comando, PADRE, herramienta), null, comando)
})

test('motivoDe niega git -C a lo que no es un repo anidado, sin cwd o con otra forma', () => {
  for (const [nombre, comando, cwd = PADRE] of [
    ['carpeta ignorada sin .git', 'git -C vacia status'],
    ['repo sin ignorar', 'git -C suelto status'],
    ['carpeta padre', 'git -C .. status'],
    ['carpeta que no existe', 'git -C otra status'],
    ['sin cwd', 'git -C anidado status', null],
    ['sin ruta', 'git -C'],
    ['sin subcomando', 'git -C anidado'],
    ['push', 'git -C anidado push'],
    ['dos -C', 'git -C anidado -C anidado status'],
    ['-C después de -c', 'git -c core.quotePath=false -C anidado status'],
    ['otro -c', 'git -C anidado -c core.pager=x log'],
    ['--output', 'git -C anidado diff --output=f'],
    ['comilla sin cerrar', 'git -C "anidado status'],
    ['barra invertida en Bash', `git -C ${path.join(PADRE, 'anidado').replace(/\//g, '\\')} status`],
    ['metacaracteres', 'git -C anidado status && rm x'],
    ['espacio sin comillas', 'git -C otros/mi repo status'],
    ['carpeta ignorada que contiene repos', "git -C 'otros' status"],
    ['repo dentro de node_modules', "git -C 'otros/node_modules/dep' status"],
    ['repo dentro del node_modules ignorado de la raíz', 'git -C node_modules/dep status'],
    ['repo detrás de un junction', 'git -C enlace/anidado status'],
    ['comilla simple pegada', "git -C 'anidado'x status"],
    ['comilla doble pegada', 'git -C "otros/mi repo"x status'],
    ['comillas dentro de la ruta sin comillas', "git -C an'id'ado status"],
    ['barra invertida entre comillas dobles en Bash', `git -C "${path.join(PADRE, 'anidado').replace(/\//g, '\\')}" status`],
    ['$ en la ruta entre comillas dobles', 'git -C "otros/x$y,z" status'],
  ]) assert.equal(typeof motivoDe(comando, cwd, 'Bash'), 'string', nombre)
})

test('motivoDe deja pasar la llamada a commitear.mjs con --repo solo si es un repo anidado', () => {
  assert.equal(motivoDe(llamada(RESPUESTA, { modo: 'push --repo "anidado"' }), PADRE, 'Bash'), null)
  assert.equal(motivoDe(llamada(RESPUESTA, { modo: 'rama --repo "anidado"' }), PADRE, 'Bash'), null)
  for (const modo of ['push --repo "otros/mi repo"', "solo --repo 'otros/mi repo'", "push --repo 'otros/x$y,z'", "push --repo 'anidado/sub'"]) {
    assert.equal(motivoDe(llamada(RESPUESTA, { modo }), PADRE, 'Bash'), null, modo)
  }
  for (const [nombre, modo, cwd = PADRE] of [
    ['carpeta ignorada sin .git', 'push --repo "vacia"'],
    ['repo sin ignorar', 'push --repo "suelto"'],
    ['sin comillas', 'push --repo anidado'],
    ['barra final', 'push --repo "anidado/"'],
    ['vacía', 'push --repo ""'],
    ['--anidados y --repo', 'push --anidados --repo "anidado"'],
    ['$ en la ruta', 'push --repo "$(x)"'],
    ['$ entre comillas dobles', 'push --repo "otros/x$y,z"'],
    ['--repo antes de --modo', 'push'],
    ['sin cwd', 'push --repo "anidado"', null],
    ['simples: carpeta ignorada sin .git', "push --repo 'vacia'"],
    ['simples: carpeta ignorada que contiene repos', "push --repo 'otros'"],
    ['simples: repo sin ignorar', "push --repo 'suelto'"],
    ['simples: barra final', "push --repo 'anidado/'"],
    ['simples: vacía', "push --repo ''"],
    ['simples: comilla sin cerrar', "push --repo 'anidado"],
    ['simples: sin cwd', "push --repo 'anidado'", null],
  ]) {
    const comando = nombre === '--repo antes de --modo'
      ? `node "${COMMITEAR}" --repo "anidado" --modo push <<'RESPUESTA'\n${RESPUESTA}\nRESPUESTA`
      : llamada(RESPUESTA, { modo })
    assert.equal(typeof motivoDe(comando, cwd, 'Bash'), 'string', nombre)
  }
})

test('hook real: git -C al repo anidado del cwd pasa; a un secreto suyo o a una carpeta ignorada sin .git se niega', () => {
  const evento = (command) => JSON.stringify({ agent_type: AGENTE, tool_name: 'Bash', cwd: PADRE, tool_input: { command } })
  assert.equal(correr(evento('git -C anidado status --short')).stdout, '')
  assert.match(JSON.parse(correr(evento('git -C anidado diff HEAD -- .env')).stdout).hookSpecificOutput.permissionDecisionReason, /^Guardia \/commit: \.env tiene nombre de secreto/)
  assert.equal(JSON.parse(correr(evento('git -C vacia status --short')).stdout).hookSpecificOutput.permissionDecision, 'deny')
})

test('hook real por un junction (o symlink) a su carpeta: niega igual, y la llamada a commitear.mjs por el junction pasa', (t) => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'qcc-solo-git-enlace-'))
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }))
  const enlace = path.join(raiz, 'herramientas')
  fs.symlinkSync(path.dirname(RUTA), enlace, 'junction')
  const evento = JSON.stringify({ agent_type: AGENTE, tool_name: 'Bash', cwd: CWD, tool_input: { command: 'git push --force' } })
  const r = spawnSync(process.execPath, [path.join(enlace, 'solo-git.mjs')], { input: evento, encoding: 'utf8' })
  assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'deny')
  assert.equal(motivoDe(llamada(RESPUESTA, { ruta: path.join(enlace, 'commitear.mjs') }), CWD, 'Bash'), null)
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

test('esNombreSecreto y motivoDe tratan los archivos p12 como secretos', () => {
  assert.equal(esNombreSecreto('certs/cliente.p12'), true)
  assert.equal(esNombreSecreto('respaldo.P12'), true)
  assert.match(motivoDe('git diff HEAD -- certs/cliente.p12') ?? '', /tiene nombre de secreto o es un \.npmrc/)
})

test('motivoDe niega un secreto partido por una barra invertida que Bash quita al interpretar el argumento', () => {
  assert.match(motivoDe('git diff HEAD -- .e\\nv', undefined, 'Bash') ?? '', /tiene nombre de secreto/)
})
