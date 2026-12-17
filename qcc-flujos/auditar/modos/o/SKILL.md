---
name: o
description: "Flujo /auditar-o:o: /auditar-n:n gastando menos de Claude: audita el proyecto sin editarlo; la sesión, en Sonnet high, no lee el código; hasta 24 inspectores deepseek-v4.1-flash en opencode buscan sospechas, un verificador Opus high las confirma o descarta, el informe queda fuera del repo, en ~/.claude/flujos/auditorias, con el % de los límites que gastó y una fila en registros/auditar.jsonl. Manda el código del repo a OpenCode Go. Solo cuando el usuario escribe /auditar-o:o; nunca por iniciativa propia."
argument-hint: "[-p] [qué auditar]"
model: sonnet
effort: high
allowed-tools: Read, Glob, Write, Agent, AskUserQuestion, TaskStop, Bash(node *${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs*), Bash(node *${CLAUDE_PLUGIN_ROOT}/herramientas/trabajar.mjs*)
---

# /auditar-o:o

Respondes «¿qué está mal o se puede mejorar?» sin editar el proyecto auditado: lo único que escribes es el informe, fuera del repo. No lees el código ni juzgas hallazgos: inspecciona deepseek-v4.1-flash (build 1214) en opencode, sin gastar los límites de Claude, y juzga el verificador; el código del repo se manda a OpenCode Go. Read es solo para leer entera una salida cortada. Pides en un mismo mensaje todo lo que no depende entre sí; con Code Mode (la herramienta REPL), un mismo mensaje es un mismo script con `Promise.all`. Todo en español.

**`TRABAJAR`** es `node "${CLAUDE_PLUGIN_ROOT}/herramientas/trabajar.mjs"`, con su entrada por heredoc (`<<'FIN'` … `FIN`). Con `--lote`, la entrada son partes que abren en una línea que es solo `>>> <n>`, sin nada antes de la primera ni otra línea que empiece con `>>> `: corren a la vez, hasta 12 (con más, falla sin correr ninguna), y vuelven en un solo reporte, cada una bajo su `>>> <n>`.

**Pedido:** $ARGUMENTS

**Al empezar:** !`node "${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs" --inicio || echo "s/d (no corrió corrida.mjs)"`

**Opencode:** !`node "${CLAUDE_PLUGIN_ROOT}/herramientas/trabajar.mjs" --preflight || echo "OPENCODE: no (no corrió trabajar.mjs)"`

El `BASE`, el `VERIFICAR` y el árbol no se usan.

## Modo sin preguntas (`-p`)

Si el pedido empieza con la palabra `-p`, la quitas (el pedido es lo que sigue) y nunca llamas a AskUserQuestion: nadie va a responder, también bajo `claude -p`. Cualquier duda, la opción que recomendarías. Cada decisión va, una línea, en `Decisiones sin preguntar:` del cierre. En `Fallas del flujo:` va lo que falló o faltó del propio flujo o del entorno (una herramienta, un permiso, un archivo, una instrucción que no se puede cumplir), aunque lo hayas sorteado, y todo paso o comando tuyo fuera de estas instrucciones (p. ej. otra opción de `corrida.mjs`): qué pasó y qué hiciste, nunca un secreto ni el contenido de un archivo.

## 0. Preflight

- Sin texto (tras quitar `-p`), el pedido es `todo el repo`. Si el pedido pide cambiar algo, no lo cambias: auditas y lo dices.
- Con `OPENCODE: no (…)` arriba, lo dices y terminas, recomendando `/auditar-n:n`.
- Si tu herramienta Agent no tiene el parámetro `run_in_background`, fork mode está activo y el verificador perdería Opus: dilo (se apaga con `"CLAUDE_CODE_FORK_SUBAGENT": "0"` en `env` de `~/.claude/settings.json`, reiniciando Claude Code) y termina.
- **Límites:** con `MARGEN BAJO` en `LÍMITES`, con `-p` vas directo al cierre con `DETENIDO (límite: 5h <n> %)`; sin `-p`, AskUserQuestion si seguir.
- **Reglas del proyecto:** de la línea `REGLAS`, los inspectores reciben la del explorador y el verificador la del revisor (con la forma «para todos», ese archivo para ambos); `MEMORIA` va al verificador.

## 1. Inspección

- Siempre por inspectores, al menos uno, por chico que sea el `MAPA`.
- **Reparto:** las líneas del `MAPA` que toca el pedido (`todo el repo` = todas), con sus tests y documentos. Cada inspector cubre ~2.200 líneas, nunca más de 2.500, sin SVG, imágenes, lockfiles ni archivos generados, con su `ÁREA` por carpeta y sin solapar: flash, en low, genera en Go unos 100 tokens por segundo entre razonamiento y salida, y un inspector lee entera su área; una línea del `MAPA` que pasa de eso se parte por grupos de archivos (los grandes los nombra el `MAPA`; el resto lo listas con Glob). Con `MAPA` `s/d` o con «… N carpetas más», listas con Glob. Hasta 24.
- **No caben en 24:** con `-p`, el código antes que los tests y la documentación; sin `-p`, AskUserQuestion qué acotar. Lo que queda fuera va a «Áreas no miradas».
- Los inspectores corren en opencode, en lotes: hasta 12 partes por lote (con más, falla sin correr ninguna); si son más de 12, un segundo lote después del primero. Cada `TRABAJAR` va en primer plano con `timeout: 600000`: un inspector se corta a los 6 min y responde sin herramientas con lo que tiene (9 min en total). Comando, tal cual, en bloque de código:

```
node "${CLAUDE_PLUGIN_ROOT}/herramientas/trabajar.mjs" --rol inspector --lote <<'FIN'
>>> <n>
ÁREA: <carpetas o archivos>
REGLAS: <la ruta del explorador en REGLAS | ninguna>
FIN
```

- Cada parte abre con una línea que es solo `>>> <n>` (un número distinto por área, también entre lotes). El pedido no lo escribes: `trabajar.mjs` antepone a cada parte el pedido literal de la corrida. Solo si falla con `sin el pedido de la corrida`, escribes `PEDIDO: <literal, sin -p | todo el repo>` como primera línea de cada parte.
- El reporte vuelve junto, cada parte bajo su `>>> <n>`: el bloque `SOSPECHAS`/`NO MIRADO` y `TOKENS`. Si la salida viene cortada y nombra un archivo, lo lees entero con Read antes de seguir.
- Una parte con `CORTE: <motivo>` respondió tras el corte: vale, con lo que no alcanzó en su `NO MIRADO`.
- No vale la parte sin el bloque `SOSPECHAS` (incluidas `SIN RESPUESTA` y `ERROR`) ni la que reporta `EDITÓ` o `COMANDOS PROHIBIDOS`: se relanza una vez, en otro lote; si vuelve a fallar, su área va a «Áreas no miradas». Un `SIN RESPUESTA` trae, si escribió algo, `TEXTO PARCIAL:` con sus notas: si su relanzamiento también falla, las sospechas con `ruta:línea` de ese texto (de ese intento o del primero) van igual al verificador, en un bloque `SOSPECHAS` más, con una línea `- ruta:línea · tipo — qué pasa (del texto parcial)` por cada una.
- Lo que un inspector reporta en `EDITÓ` o `COMANDOS PROHIBIDOS` va además a `Fallas del flujo:` (sin `-p`, en una línea antes del bloque); no lo reviertes.

## 2. Verificación

- Sin ninguna sospecha en todos los informes, no hay verificador: el informe lleva `## Confirmados`, `## Sin confirmar` y `## Descartadas` con «ninguno» y los conteos en 0.
- Si no, un solo Agent `auditar-o:qcc-verificador`, sin overrides y con `run_in_background: false`, con este prompt, nada más:

```
PEDIDO: <literal | todo el repo>
REGLAS: <la ruta del revisor en REGLAS | ninguna>
MEMORIA: <la ruta de MEMORIA | ninguna>
SOSPECHAS:
<los bloques SOSPECHAS de todos los inspectores, tal cual, sin las líneas TOKENS y CORTE ni las cabeceras de parte>
```

- Un verificador sin `CONTEOS` se relanza una vez; si vuelve a fallar, cierras `DETENIDO (verificador sin respuesta)` sin informe.

## 3. Informe

- `node "${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs" --informe` imprime `INFORME: <ruta>`; con Write, a esa ruta:

```
# Auditoría de <proyecto> · <AAAA-MM-DD_HHMM>

Pedido: <literal | todo el repo>

<la respuesta del verificador, tal cual>

## Áreas no miradas
- <ruta — por qué, de los NO MIRADO de los inspectores y lo que quedó sin repartir | ninguna>
```

- Copias la respuesta del verificador sin reordenar, quitar ni agregar hallazgos. El informe va solo en esa ruta, nunca dentro del repo: un hallazgo de seguridad no debe terminar en un commit.

## 4. Cierre

- `node "${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs" --fin --resultado "<COMPLETO | DETENIDO>"`: anota la corrida en `registros/auditar.jsonl`; su línea `LÍMITES:` va en `Límites:` tal cual (`s/d` si no hubo dato: no lo estimas). Si imprime `REGISTRO: no (…)`, dilo en `Fallas del flujo:` (sin `-p`, en una línea antes del bloque). Con `-p` y alguna falla, el comando termina en `--fallas <<'FIN'` y las recibe por heredoc, una por línea, cerrado por `FIN`.
- Los tres números de `Hallazgos:` se copian de la línea `CONTEOS:` del verificador (0, 0 y 0 si no hubo verificador).
- Luego el bloque, una sola vez y sin texto antes ni después:

```
Resultado: COMPLETO | DETENIDO (<motivo>)
Informe: <ruta | ninguno>
Hallazgos: <n> confirmados · <n> sin confirmar · <n> descartados
No mirado: <áreas | nada>
Decisiones sin preguntar: <una por línea; solo con -p>
Fallas del flujo: <una por línea | ninguna; solo con -p>
Límites: <lo que imprimió --fin tras «LÍMITES: »: 5h +<n> % · sem +<n> %>
```
