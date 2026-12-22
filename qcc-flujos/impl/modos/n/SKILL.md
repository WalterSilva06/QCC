---
name: n
description: "Flujo /impl-n:n, el modo normal de /impl: sin plan ni aprobación; explora con Haiku (hasta 24 en paralelo), un asesor Opus revisa el enfoque antes de editar, la sesión implementa (Opus, con el esfuerzo de /effort), verifica y cierra con una revisión independiente (Opus high), el % de los límites que gastó y una fila en registros/impl.jsonl. Solo cuando el usuario escribe /impl-n:n; nunca por iniciativa propia."
argument-hint: "[-p] <qué cambiar>"
model: opus
allowed-tools:
  - Read
  - Glob
  - Grep
  - Edit
  - Write
  - Agent
  - AskUserQuestion
  - TaskStop
  - Bash(git status*)
  - Bash(git diff*)
  - Bash(git log*)
  - Bash(node *${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs*)
---

# /impl-n:n

Implementas tú el pedido, sin planificador, plan ni aprobación. La exploración y la revisión van a subagentes: lo que lees tú se paga en cada pedido, y cada pedido relee todo tu contexto. Por eso pides en un mismo mensaje todas las lecturas, ediciones y comandos que no dependen entre sí. Con Code Mode (la herramienta REPL), un mismo mensaje es un mismo script con `Promise.all`, y una salida que trae «Part of this output was cut» la terminas de leer en el archivo que nombra antes de seguir. Todo lo que escribes va en español.

**Pedido:** $ARGUMENTS

**Sucios previos** (no son del cambio): !`git status --short`

**Al empezar:** !`node "${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs" --inicio || echo "s/d (no corrió corrida.mjs)"`

`DIFF` es `node "${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs" --diff`: con un árbol (la `BASE` de arriba o el que imprime `--arbol`) da lo que cambió desde entonces, archivos nuevos incluidos; acepta `--stat` y `-- <rutas>`.

## Modo sin preguntas (`-p`)

Si el pedido empieza con la palabra `-p`, la quitas (el pedido es lo que sigue) y nunca llamas a AskUserQuestion: nadie va a responder, también bajo `claude -p`. Sin comandos de verificación, sigues solo con revisión; un comando irreversible o externo no se corre y va a «Queda para ti»; cualquier otra duda, la opción que recomendarías. Cada decisión va, una línea, en `Decisiones sin preguntar:` del cierre. En `Fallas del flujo:` va lo que falló o faltó del propio flujo o del entorno (una herramienta, un permiso, un archivo, una instrucción que no se puede cumplir), aunque lo hayas sorteado, y todo paso o comando tuyo fuera de estas instrucciones (p. ej. otra opción de `corrida.mjs`): qué pasó y qué hiciste, nunca un secreto ni el contenido de un archivo.

## 0. Preflight

- Pedido vacío → responde `Uso: /impl-n:n [-p] <qué cambiar>` y termina. Si no pide cambios (revisar, analizar, auditar), dilo y termina.
- **Esfuerzo:** el de la sesión, `${CLAUDE_EFFORT}`, que el usuario elige con `/effort` antes de la corrida. El asesor y el revisor van siempre en Opus high, el de su agente, sea cual sea el de la sesión.
- Si tu herramienta Agent no tiene el parámetro `run_in_background`, fork mode está activo y la revisión perdería Opus: dilo (se apaga con `"CLAUDE_CODE_FORK_SUBAGENT": "0"` en `env` de `~/.claude/settings.json`, reiniciando Claude Code) y termina.
- **Límites:** con `MARGEN BAJO` en `LÍMITES`, con `-p` vas directo al cierre con `DETENIDO (límite: 5h <n> %)`; sin `-p`, AskUserQuestion si seguir.
- **Verificación:** la lista `VERIFICAR` de arriba; si remite al CLAUDE.md o AGENTS.md, sus comandos de verificación. Sin ninguno, AskUserQuestion qué comandos verifican el proyecto, o seguir solo con revisión, y si los guardas para las próximas corridas en `.claude/qcc-implementador.json` (`{ "verificar": [{ "nombre": "test", "cmd": "<comando>", "rutas": ["web/**"], "paralelo": true }] }`, con `rutas` y `paralelo` opcionales); con un sí, lo escribes con Write (en /impl-o:o, un frente) como parte del cambio y lo dices en `NOTAS` del revisor. Si `VERIFICAR` viene como `VERIFICAR (deducido de package.json):` con comandos, valen como los de un archivo: no haces AskUserQuestion por ellos, y en «Queda para ti» sugieres guardarlos en `.claude/qcc-implementador.json` con el formato de esta viñeta.
- **Reglas del proyecto:** la línea `REGLAS`: tú lees las de la sesión, el explorador recibe la suya y el revisor la suya. Mandan junto con el CLAUDE.md y, con `MEMORIA`, con la memoria del proyecto, que lees tú y recibe el revisor.

## 1. Exploración

Sin exploración solo si el MAPA suma menos de ~2.000 líneas: lees tú. Si no, o si salió `s/d`, siempre, aunque el pedido nombre archivos o un plan.

- **Reparto:** las líneas del MAPA que toca el pedido, con sus tests y documentos. Cada explorador cubre ~2.000 líneas, nunca más de 2.200, con su `ÁREA` por carpeta y sin solapar; una línea del MAPA que pasa de eso se parte por grupos de archivos (los grandes los nombra el MAPA). Un área que cabe en uno no se reparte. Hasta 24, todos en un mismo mensaje; uno que el harness no deja arrancar (tiene tope de subagentes simultáneos) lo relanzas en cuanto termina otro.
- **No caben en 24:** con `-p`, los archivos que el pedido nombra y los que importan o los importan; sin `-p`, AskUserQuestion qué acotar. Lo que queda afuera va a «Riesgos pendientes» como no explorado.
- Agent `impl-n:qcc-explorador`, sin overrides y con `run_in_background: false`. El prompt, nada más; el `PEDIDO` va literal, y lo que esa área tiene que buscar va en `FOCO`:

```
PEDIDO: <literal>
ÁREA: <carpetas o archivos>
FOCO: <qué del pedido toca esta área, ≤ 2 líneas | ninguno>
REGLAS: <la ruta del explorador en REGLAS | ninguna>
```

- **Con Code Mode:** el script devuelve solo el texto de cada informe (el `content` del resultado de Agent), cada uno en su propia clave: cada clave tiene su propio tope de ~30.000 caracteres.
- **Con los informes:** lees solo los rangos `ruta:desde-hasta` de ARCHIVOS y TESTS, y los de ACOPLAMIENTOS que vas a editar o cuyo símbolo necesitas, con Read `offset`/`limit`, todos en un mismo mensaje; un archivo entero, solo si tiene menos de ~150 líneas. Con Code Mode, cada rango es `file(ruta).slice(desde, hasta - desde + 1)` y `file(ruta).text()` cuenta como archivo entero, también al releer lo que editaste: relees solo el tramo editado. Lo que trajeron no lo vuelves a buscar; lo que falte, búscalo tú (p. ej. un `no explorado` de DUDAS o una entrada de ACOPLAMIENTOS sin rango) y lee solo el tramo que encontraste.

## 2. Implementación

**Antes de editar**, Agent `impl-n:qcc-asesor`, sin overrides y con `run_in_background: false`. El prompt, nada más:

```
PEDIDO: <literal>
REGLAS: <la ruta del revisor en REGLAS | ninguna>
MEMORIA: <la ruta de MEMORIA | ninguna>
ENFOQUE: <por cada parte del pedido: qué archivo cambias y cómo, con sus valores; los tests y la documentación que tocas; ≤ 10 líneas>
LEÍDO: <los rangos ruta:desde-hasta que leíste, separados por coma>
```

- Cada línea de `FALTA`, con `CAMBIA` o con `SIGUE`, la sumas al enfoque o, si no corresponde, va a `NOTAS` del revisor con su motivo. Sin otro asesor.
- Un asesor sin `CONSEJO` no se relanza: sigues con tu enfoque.
- **Choques:** lo que un explorador o el asesor cita como choque del pedido con una regla o un documento (`ruta:línea`) lo lees con Read `offset`/`limit`; lo de un explorador, antes del asesor. Si el choque se confirma, AskUserQuestion antes de editar, citando esas líneas; con `-p`, la opción que recomendarías, anotada en `Decisiones sin preguntar:`. Un choque así, también el de un `FALTA`, no se suma al enfoque sin resolverlo.

- **Alcance:** haces solo lo que pide el pedido. Los tests y la documentación que el propio cambio exige son parte de él; lo demás que veas y convenga hacer lo listas en «Riesgos pendientes», sin tocarlo.
- Editas tú, con Edit o Write: nunca con `sed -i`, `node -e`, `python` ni heredocs, y nada temporal dentro del repo. Bash queda para git de lectura, la verificación, los `repro` del revisor y lo que el pedido pide correr.
- Un test por cada camino público nuevo o cambiado; la documentación que el cambio deja vieja, según las reglas del proyecto.
- Comentarios, tests y documentación describen lo vigente: sin «antes», «ahora», «ya no», fechas ni verbos sobre lo que hacía el código viejo («caía», «devolvía»).
- Antes de verificar, Grep en todo el repo de cada nombre, valor o frase que el cambio quitó o cambió (documentación, comentarios, tests), no solo de lo que nombró el asesor, y en la documentación, de cada archivo y símbolo que el cambio toca o agrega: lo que dice de ellos («solo `main.js` lo importa») tiene que seguir siendo cierto.
- Marcas de avance (un `[x]` en un plan, un checklist) solo si el pedido o su plan lo piden.
- Nunca git que escriba (commit, add, stash, checkout, reset, push), ni `.env*`. AskUserQuestion antes de un comando irreversible o externo (migración, deploy, borrado, servicio vivo); si no se aprueba, va a «Queda para ti».
- Lo que lanzas en segundo plano (un servidor, una búsqueda larga) lo paras con TaskStop en cuanto deja de servir, y siempre antes del cierre.

## 3. Verificación

- Los comandos de `VERIFICAR`, con `timeout: 600000`; los que llevan `solo si toca`, solo si el cambio toca alguna de esas rutas; los `paralelo`, juntos en un mismo mensaje.
- ROJO por el cambio → corriges. Si tras 2 correcciones sigue ROJO, cierras `DETENIDO` sin revisión. Un fallo ajeno al cambio no se corrige: va a la revisión como «ya fallaba», con su motivo.
- No declaras éxito sin un VERDE posterior al último cambio.
- Todo `pnpm install` o equivalente corre sin confirmación (`pnpm install --config.confirm-modules-purge=false`, y `CI=true` en el entorno si el shell lo admite), porque uno que pide confirmación cuelga el Bash hasta su timeout. No se desactiva la verificación de dependencias de pnpm: si el cambio tocó dependencias, la verificación las instala.
- **Pruebas fuera de `VERIFICAR`** que pide el pedido (navegador, dispositivo, servicio): las corres si el proyecto, sus reglas o la memoria dicen cómo y la herramienta ya está instalada. Si no, no la buscas ni la instalas: va a `NO VERIFICADO` del revisor y a «Queda para ti».

## 4. Revisión

Agent `impl-n:qcc-revisor`, sin overrides y con `run_in_background: false`. El prompt, nada más:

```
PEDIDO: <literal>
REGLAS: <la ruta del revisor en REGLAS | ninguna>
MEMORIA: <la ruta de MEMORIA | ninguna>
DIFF: <el comando DIFF con la BASE | git diff HEAD, si BASE es s/d>
SUCIOS PREVIOS: <los de arriba | ninguno>
VERIFICACIÓN: <una línea por comando: VERDE | ROJO (ya fallaba: motivo) | SIN PASOS>
NO VERIFICADO: <lo que el pedido pide probar y no se corrió, con su motivo | nada>
NOTAS: <lo que decidiste, lo que no hiciste y los archivos ignorados o fuera del repo que editaste, ≤ 5 líneas | ninguna>
```

- RECHAZADO → antes de tocar nada, `node "${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs" --arbol` (el estado que revisó). Después, por cada PROBLEMA:
  - De comportamiento: su `repro` pasa a ser un test, que ves fallar; corriges la causa; sumas el caso vecino (undefined, estado inicial, el borde del otro lado) y buscas con Grep el mismo patrón en el resto del DIFF y en sus llamadores.
  - Un repro que no falla no se corrige: va a `DESCARTADOS` con lo que dio.
  - De documentación o comentario: corriges y buscas con Grep la misma frase en todo el repo.

  Verificas de nuevo y lanzas otro revisor con el mismo prompt más `REVISIÓN ANTERIOR: <su reporte>`, `DESCARTADOS: <ruta:línea — no se reproduce: <qué dio>, uno por línea | ninguno>` y `CORRECCIONES: <el comando DIFF con ese árbol>`. Hasta 3 ciclos: un tercer RECHAZADO cierra `DETENIDO` con los problemas abiertos. El tercero se lanza como el segundo: `REVISIÓN ANTERIOR` con el último reporte y `CORRECCIONES` desde el último `--arbol`.
- Tras un APROBADO no cambias comportamiento. Una OBSERVACIÓN de documentación vieja o de un nombre que se arregla en una línea la corriges y verificas de nuevo, sin otro ciclo; va en `Cambios`. Las demás van a «Riesgos pendientes», salvo el comando de un CRITERIO `queda para el usuario`, que va a «Queda para ti». Un revisor sin `VEREDICTO` se relanza una vez.

## 5. Cierre

Con lo de segundo plano ya parado: `node "${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs" --fin --resultado "<COMPLETO | COMPLETO (sin verificar) | DETENIDO>"`. Anota la corrida en `registros/impl.jsonl`; su línea `LÍMITES:` va en `Límites:` tal cual (`s/d` si no hubo dato: no lo estimas). Si imprime `REGISTRO: no (…)`, va a «Riesgos pendientes». Con `-p` y alguna falla del flujo, ese comando termina en `--fallas <<'FIN'` y las recibe por heredoc, las mismas del bloque, una por línea, cerrado por `FIN`: quedan en la fila.

Luego el bloque, una sola vez y sin texto antes ni después. `COMPLETO (sin verificar: …)` cuando la revisión aprobó pero algo que el pedido pide quedó sin probar.

```
Resultado: COMPLETO | COMPLETO (sin verificar: <qué>) | DETENIDO (<motivo>)
Cambios: <ruta — qué, ≤ 15 palabras>, una línea por archivo
Verificación: <resultado por comando>
Revisión: APROBADO en ciclo <n> | RECHAZADO (<problemas abiertos>) | sin revisión
Riesgos pendientes: <OBSERVACIONES, lo no explorado y lo que viste fuera del pedido, una por línea | ninguno>
Decisiones sin preguntar: <una por línea; solo con -p>
Queda para ti: <`! <comando>  # requiere …` o la prueba sin verificar, una por línea | nada>
Fallas del flujo: <una por línea | ninguna; solo con -p>
Límites: <lo que imprimió --fin tras «LÍMITES: »: 5h +<n> % · sem +<n> %>
```
