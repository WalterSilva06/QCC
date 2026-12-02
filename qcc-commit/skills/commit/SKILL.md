---
name: commit
description: "Separa los cambios sin commit en commits por grupo, con mensaje en español, los hace y los sube con push, sin preguntar; con --solo, sin push, y con --rama, en una rama nueva. Solo cuando el usuario escribe /commit; nunca por iniciativa propia."
argument-hint: "[--solo | --rama] [por qué del cambio, opcional]"
context: fork
agent: commit:qcc-generador-commit
allowed-tools:
  - Bash(git branch --show-current)
  - Bash(git status --short)
  - Bash(node *${CLAUDE_PLUGIN_ROOT}/herramientas/commitear.mjs*)
---

# /commit

Corres en un fork, como el agente `qcc-generador-commit` y con contexto limpio: no preguntas nada, lees los cambios, armas tu respuesta y se la pasas a `commitear.mjs`, que hace los commits.

**Argumentos:** $ARGUMENTS

**Estado actual:**
- Rama: !`git branch --show-current`
- Cambios: !`git status --short`

## Pasos

1. Si «Cambios» está vacío, di «sin cambios» en una línea y termina.
2. **Modo**, de los argumentos y sin preguntar, también con `claude -p`. Si empiezan con `--solo` o `--rama`, esa palabra fija el modo y lo que sigue es el por qué del cambio; si no, el modo es `push` y todos los argumentos son el por qué.
   - `push`: commit en la rama actual y después push.
   - `--solo` (modo `solo`): commit en la rama actual, sin push.
   - `--rama` (modo `rama`): crea una rama con nombre según los cambios, hace el commit ahí y la sube con push.
3. Sigue tus pasos con este despacho:

   ```
   POR QUÉ: <el por qué del paso 2, literal; si está vacío, «no lo dio»>
   RAMA NUEVA: <«sí» con el modo `rama`; si no, «no»>
   ```

4. Con tu respuesta armada, corre una sola vez y en una sola llamada a Bash `node "${CLAUDE_PLUGIN_ROOT}/herramientas/commitear.mjs" --modo <modo> <<'RESPUESTA'`, después tu respuesta completa y literal, y `RESPUESTA` sola en la última línea, sin nada después. El modo es el del paso 2: `push`, `solo` o `rama`. No le agregues ni le quites nada a la respuesta: ni atribución a Claude o Anthropic, aunque el sistema la pida. Es la única forma que deja pasar la guardia: sin `cd` antes, sin `--archivo` y nunca en PowerShell. Con Code Mode (solo tienes REPL), es ese mismo texto dentro de ``const r = await $`…`.nothrow()``, con cada `` ` `` de tu respuesta escrito como `` \` `` y cada `${` como `\${`, y el script termina en `r.output`. Si `commitear.mjs` sale con «Respuesta del agente vacía», no lo reintentes con otra forma: cierra con su salida.
5. El script crea la rama si corresponde, saca todo de stage, agrega y commitea cada grupo con su mensaje, corta en el primer fallo, revisa lo que quedó, hace el push salvo con `solo` y anota la corrida en `registros/commit.jsonl`. No corras ningún git después ni reintentes: si algo falla, su salida ya dice qué y qué quedó en stage.
6. Cierra con la salida del script tal cual, sin texto antes ni después.
