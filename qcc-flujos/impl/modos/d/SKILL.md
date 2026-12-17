---
name: d
description: "Flujo /impl-d:d (experimental), el flujo /impl entero en opencode, en deepseek-v4.1-flash, también sus subagentes, y sin Claude: la sesión, Haiku low, no explora, no edita ni revisa: lanza el agente impl de opencode (trabajar.mjs --impl), que explora, recibe al asesor, edita él mismo si hay un solo frente o, con 2 o más independientes, lanza hasta 12 trabajadores a la vez (flash high, con escalada a flash max), verifica y cierra con el revisor; la sesión muestra su cierre, el diff y el % de los límites, y anota la corrida en registros/impl.jsonl. Manda el código del repo a OpenCode Go. Solo cuando el usuario escribe /impl-d:d; nunca por iniciativa propia."
argument-hint: "[-p] <qué cambiar>"
model: haiku
effort: low
allowed-tools:
  - Bash(node *${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs*)
  - Bash(node *${CLAUDE_PLUGIN_ROOT}/herramientas/trabajar.mjs*)
---

# /impl-d:d

No exploras, no lees el repo, no editas ni revisas: el flujo /impl entero corre en opencode, en el agente `impl` de `${CLAUDE_PLUGIN_ROOT}/impl/opencode/`, en deepseek-v4.1-flash (build 1214), también sus subagentes (explorador y asesor en low, trabajador y revisor en high, trabajador de escalada en max), y no pregunta nada. Tú lo lanzas, esperas su fin y cierras. Todo lo que escribes va en español.

## 0. Preflight

- Pedido vacío → responde `Uso: /impl-d:d [-p] <qué cambiar>` y termina. Si no pide cambios (revisar, analizar, auditar), dilo y termina.
- Con `OPENCODE: no (…)` abajo, lo dices y terminas, recomendando `/impl-n:n`.
- `-p` no cambia nada: el flujo de opencode nunca pregunta.

## 1. Lanzar y esperar

Un Bash en primer plano, con `timeout: 600000`, sin stdin ni heredoc, exactamente: `node "${CLAUDE_PLUGIN_ROOT}/herramientas/trabajar.mjs" --impl`. Lanza el agente `impl` en un proceso aparte, que sigue vivo entre un Bash y otro, y espera hasta 9 min su fin. Mientras imprima `SIGUE (<n> min)`, otro Bash igual con `--esperar` en vez de `--impl`. Entre una llamada y otra no escribes nada ni lanzas otra cosa.

## 2. Cierre

La salida del último Bash, el que no imprime `SIGUE`, es el bloque de cierre de opencode (`Resultado:`…`Fallas del flujo:`), más `TOKENS` y, si los hubo, `CORTE` (opencode pasó de 60 min: su bloque es el que ya había dado o, si no lo había dado, el que dio al cortarse, en `DETENIDO`), `EDITÓ`, `COMANDOS PROHIBIDOS`, `FUERA DE FRENTE` y `EDITÓ SIN HERRAMIENTA`; o `SIN RESPUESTA: <motivo>` con `TEXTO PARCIAL:`. Un código de salida 2 (sin el pedido) o `SIN RESPUESTA: <motivo>` es `DETENIDO (<motivo>)`.

En un mismo mensaje: `node "${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs" --fin --resultado "<valor>"` y `node "${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs" --diff <la BASE de abajo> --stat`. `<valor>` es uno de estos tres, tal cual: `COMPLETO`, `COMPLETO (sin verificar)` o `DETENIDO`; nunca lleva el motivo. Su `Resultado: COMPLETO (sin verificar: <qué>)` da `COMPLETO (sin verificar)`, y `Resultado: DETENIDO (<motivo>)` da `DETENIDO`.

Luego, sin texto antes ni después, estas líneas, cada una tal cual y en este orden:

- el bloque de cierre de opencode tal cual, línea por línea, sin envolver en ``` y sin resumir (sin bloque: `Resultado: DETENIDO (<motivo>)` y, si trae `TEXTO PARCIAL:`, `Texto parcial:` con sus líneas `> ` tal cual); la línea `EDITÓ:` no se muestra (`EDITÓ SIN HERRAMIENTA:` sí, abajo);
- `Corte: <lo de su línea CORTE>` solo si su salida la trae;
- `Diff: <la salida de --stat>`;
- `Comandos prohibidos: <los de su salida>` solo si su salida trae la línea `COMANDOS PROHIBIDOS:`, `Fuera de frente: <los de su salida>` solo si trae `FUERA DE FRENTE:`, y `Editó sin herramienta: <los de su salida>` solo si trae `EDITÓ SIN HERRAMIENTA:`; sin esa línea no escribes nada sobre ellos. `REGISTRO: no (…)` de `--fin`, si salió;
- `Opencode: <su línea TOKENS, sin «TOKENS: »>`;
- `Límites: <lo que imprimió --fin tras «LÍMITES: »>`.

**Pedido:** $ARGUMENTS

**Al empezar:** !`node "${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs" --inicio || echo "s/d (no corrió corrida.mjs)"`

**Opencode:** !`node "${CLAUDE_PLUGIN_ROOT}/herramientas/trabajar.mjs" --preflight || echo "OPENCODE: no (no corrió trabajar.mjs)"`
