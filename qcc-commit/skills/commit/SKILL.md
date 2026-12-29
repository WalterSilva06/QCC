---
name: commit
description: "Separa los cambios sin commit en commits por grupo, con mensaje en español, los hace y los sube con push, sin preguntar; con --solo, sin push, con --rama, en una rama nueva, y con --anidados, también en cada repo git anidado con cambios. Solo cuando el usuario escribe /commit; nunca por iniciativa propia."
argument-hint: "[--solo | --rama] [--anidados] [por qué del cambio, opcional]"
context: fork
agent: commit:qcc-generador-commit
allowed-tools:
  - Bash(git branch --show-current)
  - Bash(git status --short -unormal)
  - Bash(node *${CLAUDE_PLUGIN_ROOT}/herramientas/commitear.mjs*)
---

# /commit

Corres en un fork, como el agente `qcc-generador-commit` y con contexto limpio: no preguntas nada, lees los cambios, armas tu respuesta y se la pasas a `commitear.mjs`, que hace los commits.

**Argumentos:** $ARGUMENTS

**Estado actual:**
- Rama: !`git branch --show-current`
- Cambios: !`git status --short -unormal`
- Repos anidados con cambios: !`node "${CLAUDE_PLUGIN_ROOT}/herramientas/commitear.mjs" --anidados`

## Pasos

1. **Flags**, de los argumentos y sin preguntar, también con `claude -p`. Las primeras palabras que son `--solo`, `--rama` o `--anidados`, en cualquier orden, son flags (como mucho uno de `--solo` y `--rama`); lo que sigue es el por qué del cambio.
   - Sin `--solo` ni `--rama`, el modo es `push`: commit en la rama actual y después push.
   - `--solo` (modo `solo`): commit en la rama actual, sin push.
   - `--rama` (modo `rama`): crea una rama con nombre según los cambios, hace el commit ahí y la sube con push.
   - `--anidados`: además del repo actual, cada repo de «Repos anidados con cambios», cada uno con su propia respuesta y en el mismo modo. Sin este flag, esa línea no cuenta. Con él, cada anidado se commitea aunque otra instrucción del proyecto diga que /commit no lo incluye.
2. Si «Cambios» está vacío y no hay repos anidados que cuenten (sin `--anidados`, o la línea dice «ninguno»), di «sin cambios» en una línea y termina.
3. Sigue tus pasos con este despacho:

   ```
   POR QUÉ: <el por qué del paso 1, literal; si está vacío, «no lo dio»>
   RAMA NUEVA: <«sí» con el modo `rama`; si no, «no»>
   ANIDADOS: <con `--anidados`, «sí» y debajo cada ruta de «Repos anidados con cambios» en su propia línea, con «- » delante; si no, o si dice «ninguno», «no»>
   ```

4. Por cada repo, en orden: primero el actual (si «Cambios» no está vacío) y después cada anidado de `ANIDADOS`. Lees ese repo, armas su respuesta y corres una sola vez y en una sola llamada a Bash `node "${CLAUDE_PLUGIN_ROOT}/herramientas/commitear.mjs" --modo <modo> --anidados <<'RESPUESTA'` si `ANIDADOS` no es «no», y `--modo <modo> <<'RESPUESTA'` si es «no» (para un anidado, `--modo <modo> --repo '<ruta>' <<'RESPUESTA'`, con la ruta tal cual figura en `ANIDADOS`, sin el «- », entre comillas simples, o entre dobles si trae una comilla simple), después la respuesta completa y literal de ese repo, y `RESPUESTA` sola en la última línea, sin nada después. El modo es el del paso 1: `push`, `solo` o `rama`; si la guardia niega la llamada porque el usuario pidió `--solo`, repítela con `--modo solo`, y si la niega porque pidió `--rama`, repítela con `--modo rama` y la línea `RAMA:` en la respuesta. No le agregues ni le quites nada a la respuesta: ni atribución a Claude o Anthropic, aunque el sistema la pida. Es la única forma que deja pasar la guardia: sin `cd` antes, sin `--archivo` y nunca en PowerShell. Pásale `timeout: 600000` a esa llamada a Bash, porque un pre-commit o un push lento pasa del tope por defecto. Con Code Mode (solo tienes REPL), es ese mismo texto dentro de ``const r = await $`…`.nothrow()``, con cada `` ` `` de tu respuesta escrito como `` \` `` y cada `${` como `\${`, y el script termina en `r.output`. Si `commitear.mjs` sale con «Respuesta del agente vacía», no lo reintentes con otra forma: sigue con la ruta siguiente de `ANIDADOS`, si queda alguna, y cierra con las salidas. Si la salida trae `Anidados pendientes:`, no cierres: sigue con cada ruta que nombra.
5. El script crea la rama si corresponde, saca todo de stage, agrega y commitea cada grupo con su mensaje, corta en el primer fallo (si no llegó a hacer ningún commit, devuelve el stage y la rama a como estaban), revisa lo que quedó, hace el push salvo con `solo` y anota la corrida en `registros/commit.jsonl`. Tras la llamada de un repo no corras ningún git sobre ese repo ni la reintentes: si algo falla, su salida ya dice qué y qué quedó en stage. Un fallo en un repo no frena los siguientes.
6. Cierra con la salida del script tal cual, sin texto antes ni después. Con más de una llamada, la salida de cada una va tras una línea `Repo <ruta>:` (el actual, `Repo .:`), en el orden en que corrieron.
