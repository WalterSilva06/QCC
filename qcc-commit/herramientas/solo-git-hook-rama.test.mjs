// Test de la guardia solo-git por el proceso real del hook con --rama del usuario.
import test from 'node:test'
import assert from 'node:assert/strict'
import { PADRE, decision } from './solo-git.comun.mjs'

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
