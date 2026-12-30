// Tests de la guardia solo-git por el proceso real del hook con stdin.
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { AGENTE, CWD, PADRE, RESPUESTA, SESIONES, correr, conArgumentos, decision, llamada } from './solo-git.comun.mjs'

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

test('hook real: git -C al repo anidado del cwd pasa; a un secreto suyo o a una carpeta ignorada sin .git se niega', () => {
  const evento = (command) => JSON.stringify({ agent_type: AGENTE, tool_name: 'Bash', cwd: PADRE, tool_input: { command } })
  assert.equal(correr(evento('git -C anidado status --short')).stdout, '')
  assert.match(JSON.parse(correr(evento('git -C anidado diff HEAD -- .env')).stdout).hookSpecificOutput.permissionDecisionReason, /^Guardia \/commit: \.env tiene nombre de secreto/)
  assert.equal(JSON.parse(correr(evento('git -C vacia status --short')).stdout).hookSpecificOutput.permissionDecision, 'deny')
})
