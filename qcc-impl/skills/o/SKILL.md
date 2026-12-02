---
name: o
description: "Flujo /impl:o, /impl:p con trabajadores DeepSeek en opencode: sin plan ni aprobación; explora con Haiku, un asesor Opus revisa el enfoque y los encargos, la sesión no edita: parte el pedido en frentes chicos sin archivos en común y cada uno lo implementa deepseek-v4.1-flash en opencode (trabajar.mjs), hasta 6 a la vez; revisa cada frente con Opus, escala a un trabajador Opus el frente que flash no saca, verifica y cierra con una revisión de la integración. Manda el código del repo a opencode y DeepSeek. Solo cuando el usuario escribe /impl:o; nunca por iniciativa propia."
argument-hint: "[-p] <qué cambiar>"
model: opus
allowed-tools:
  - Read
  - Glob
  - Grep
  - Agent
  - SendMessage
  - AskUserQuestion
  - TaskStop
  - Bash(git status*)
  - Bash(git diff*)
  - Bash(git log*)
  - Bash(node *${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs*)
  - Bash(node *${CLAUDE_PLUGIN_ROOT}/herramientas/trabajar.mjs*)
---

# /impl:o

Es /impl:p con otro implementador: cada frente lo hace `deepseek-v4.1-flash` en opencode, con `trabajar.mjs`, y no un Agent `impl:qcc-trabajador`, que queda de respaldo para el frente que flash no saca. Flash no deduce: lo que no está escrito en su encargo no existe para él. Por eso los frentes son más chicos y cada `TAREA` va casi en pseudocódigo. Lee entero `${CLAUDE_PLUGIN_ROOT}/skills/p/SKILL.md` y síguelo desde «# /impl:p», con estos cambios:

- El `Pedido`, los `Sucios previos`, lo de `Al empezar` y `Opencode` son los de abajo: ya corrieron. Los de /impl:p y los de /impl:n no se corren.
- En /impl:p y en /impl:n las variables salen sin expandir: la carpeta del plugin es `${CLAUDE_PLUGIN_ROOT}`, `corrida.mjs` se corre como `node "${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs"`, `trabajar.mjs` como `node "${CLAUDE_PLUGIN_ROOT}/herramientas/trabajar.mjs"` y el esfuerzo de la sesión es `${CLAUDE_EFFORT}`.
- El uso es `Uso: /impl:o [-p] <qué cambiar> (un pedido chico o de un solo frente conviene con /impl:n)`. No cambias de modo por tu cuenta.
- **Preflight:** el de /impl:p (el parámetro `effort` de Agent sigue haciendo falta, por la escalada); con `OPENCODE: no (…)` abajo, lo dices y terminas, recomendando `/impl:p`.
- Lo de abajo reemplaza lo del mismo nombre en /impl:p: «Frentes», «Asesor», «Trabajadores», «Correcciones» y «Límite». El resto de /impl:p rige igual; donde dice trabajador, es el frente en opencode o, si se escaló, su trabajador Opus.

## 2. Implementación

**Frentes:** los de /impl:p, más chicos: un frente es un archivo de código con su test, o un cambio de hasta ~150 líneas; uno más grande se parte en frentes sin archivos en común. Corren hasta 6 a la vez: los demás esperan su turno y los lanzas a medida que termina uno. La `TAREA` va casi en pseudocódigo: la función y su firma, los valores y textos literales y los casos de test concretos (entrada y resultado esperado); en `LEER`, los rangos exactos. Lo que no está escrito, flash no lo deduce: nada de «como en X» sin el rango de X en `LEER`.

**Asesor:** el de /impl:p, con `ENFOQUE` de hasta 25 líneas: por frente, sus archivos y su `TAREA` tal como va a flash, para que el asesor revise también que cada una se pueda ejecutar sin contexto.

**Trabajadores:** cada frente es Bash con `run_in_background: true` (avisa al terminar y su revisión arranca sin esperar a los demás; no lo esperas con comandos); los que no esperan a otro, en un mismo mensaje, hasta 6. El encargo es el bloque de /impl:p, por heredoc, con `ARCHIVOS` como rutas relativas separadas por coma y sin comentarios: `trabajar.mjs` las usa para el control. El comando, nada más:

```
node "${CLAUDE_PLUGIN_ROOT}/herramientas/trabajar.mjs" --frente <n> <<'ENCARGO'
PEDIDO: <literal>
FRENTE: <n> · <título>
ARCHIVOS: <ruta>, <ruta>
TAREA: …
LEER: …
OTROS FRENTES: …
TESTS: …
REGLAS: …
MEMORIA: …
ENCARGO
```

`trabajar.mjs` le pasa a flash el cuerpo de `qcc-trabajador.md` con el encargo, y reporta como un trabajador de /impl:p (`ESTADO`…`NOTAS`) más `SESIÓN`, `TOKENS`, `FUERA DE FRENTE` (lo que flash editó fuera de sus `ARCHIVOS`) y `COMANDOS PROHIBIDOS` (comandos de shell que escriben en git, tocan `.env*` o crean o modifican archivos); con alguno de los dos, `ESTADO: BLOQUEADO`. No revierte nada, porque otros frentes editan el mismo árbol: lo ves con `DIFF -- <esas rutas>` y lo resuelve la escalada. Un frente que pasa de 15 min se corta y reporta `ESTADO: PARCIAL`.

**Correcciones:** las de /impl:p, pero a un frente en opencode no van por SendMessage: van con Bash en segundo plano, `node "${CLAUDE_PLUGIN_ROOT}/herramientas/trabajar.mjs" --frente <n> --corregir` con `ANTERIOR: …` (y `ARCHIVOS: <los nuevos>`, si suma) por heredoc, que sigue la sesión de opencode del frente. A un frente escalado, por SendMessage como en /impl:p.

## 4. Revisión

- **Límite:** por frente, en vez del de /impl:p:
  1. El primer RECHAZADO lo corrige flash.
  2. El segundo RECHAZADO, un ROJO que sigue tras 2 correcciones o un `BLOQUEADO` con `FUERA DE FRENTE` o `COMANDOS PROHIBIDOS` escalan el frente: Agent `impl:qcc-trabajador` como en «Trabajadores» de /impl:p, con su prompt más `ANTERIOR: <qué falta o los PROBLEMAS con su repro, y lo de FUERA DE FRENTE o COMANDOS PROHIBIDOS>` y el comando `DIFF` con la `BASE` y `-- <sus ARCHIVOS>`, que corre él para ver lo que dejó flash. Desde ahí sus correcciones van por SendMessage y su revisión sigue con un ciclo más.
  3. Un RECHAZADO después de la escalada cierra `DETENIDO` con los problemas abiertos: no lanzas nada más, esperas a los frentes en curso (pararlos dejaría archivos a medias) y paras con TaskStop las revisiones en curso.

  En la integración, un segundo RECHAZADO cierra `DETENIDO`, como en /impl:p.

**Pedido:** $ARGUMENTS

**Sucios previos** (no son del cambio): !`git status --short`

**Al empezar:** !`node "${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs" --inicio || echo "s/d (no corrió corrida.mjs)"`

**Opencode:** !`node "${CLAUDE_PLUGIN_ROOT}/herramientas/trabajar.mjs" --preflight || echo "OPENCODE: no (no corrió trabajar.mjs)"`
