---
name: n
description: "Flujo /auditar-n:n: audita el proyecto sin editarlo; hasta 24 inspectores Haiku medium, uno por área, y uno Opus medium que sigue los flujos críticos entre archivos buscan sospechas en paralelo, un verificador Opus high las confirma o descarta, el informe queda fuera del repo, en ~/.claude/flujos/auditorias, con el % de los límites que gastó y una fila en registros/auditar.jsonl. Solo cuando el usuario escribe /auditar-n:n; nunca por iniciativa propia."
argument-hint: "[-p] [qué auditar]"
model: opus
allowed-tools: Read, Glob, Grep, Write, Agent, AskUserQuestion, Bash(node *${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs*)
---

# /auditar-n:n

Respondes «¿qué está mal o se puede mejorar?» sin editar el proyecto auditado: lo único que escribes es el informe, fuera del repo. No lees el código para juzgarlo ni juzgas hallazgos: inspeccionan los inspectores y juzga el verificador. Pides en un mismo mensaje todo lo que no depende entre sí; con Code Mode (la herramienta REPL), un mismo mensaje es un mismo script con `Promise.all`. Todo en español.

**Pedido:** $ARGUMENTS

**Al empezar:** !`node "${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs" --inicio --descartes || echo "s/d (no corrió corrida.mjs)"`

El `BASE`, el `VERIFICAR` y el árbol no se usan.

## Modo sin preguntas (`-p`)

Si el pedido empieza con la palabra `-p`, la quitas (el pedido es lo que sigue) y nunca llamas a AskUserQuestion: nadie va a responder, también bajo `claude -p`. Cualquier duda, la opción que recomendarías. Cada decisión va, una línea, en `Decisiones sin preguntar:` del cierre. En `Fallas del flujo:` va lo que falló o faltó del propio flujo o del entorno (una herramienta, un permiso, un archivo, una instrucción que no se puede cumplir), aunque lo hayas sorteado, y todo paso o comando tuyo fuera de estas instrucciones (p. ej. otra opción de `corrida.mjs`): qué pasó y qué hiciste, nunca un secreto ni el contenido de un archivo.

## 0. Preflight

- Sin texto (tras quitar `-p`), el pedido es `todo el repo`. Si el pedido pide cambiar algo, no lo cambias: auditas y lo dices.
- Si tu herramienta Agent no tiene el parámetro `run_in_background`, fork mode está activo y el verificador perdería Opus: dilo (se apaga con `"CLAUDE_CODE_FORK_SUBAGENT": "0"` en `env` de `~/.claude/settings.json`, reiniciando Claude Code) y termina.
- **Límites:** con `MARGEN BAJO` en `LÍMITES`, con `-p` vas directo al cierre con `DETENIDO (límite: 5h <n> %)`; sin `-p`, AskUserQuestion si seguir.
- **Reglas del proyecto:** de la línea `REGLAS`, los inspectores reciben la del explorador y el verificador la del revisor (con la forma «para todos», ese archivo para ambos); `MEMORIA` va al verificador.
- **Descartes previos:** la ruta de la línea `DESCARTES` (lo que otras auditorías descartaron en archivos que no cambiaron) va a los inspectores; no la lees tú.

## 1. Inspección

- Siempre por inspectores, al menos uno, por chico que sea el `MAPA`.
- **Reparto:** las líneas del `MAPA` que toca el pedido (`todo el repo` = todas), con sus documentos y sin los archivos de test: cada inspector los consulta desde el código que prueban. Los tests se reparten solo si el pedido es sobre los tests mismos (su calidad, su velocidad); «código sin tests» reparte el código. Cada inspector cubre ~2.000 líneas, nunca más de 2.200, con su `ÁREA` por carpeta y sin solapar; una línea del `MAPA` que pasa de eso se parte por grupos de archivos, con las líneas de cada uno que da `node "${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs" --archivos '<carpeta>' …` (los nombres del `MAPA`, entre comillas simples; con «… N carpetas más», sin carpetas, que da el repo entero). Un archivo que solo pasa de 2.200 va en rangos `ruta:desde-hasta` de ~2.000 líneas, uno por inspector. Con `MAPA` `s/d`, listas con Glob. Hasta 24, todos en un mismo mensaje; uno que el harness no deja arrancar lo relanzas cuando termina otro.
- **No caben en 24:** con `-p`, el código antes que la documentación; sin `-p`, AskUserQuestion qué acotar. Lo que queda fuera va a «Áreas no miradas».
- Agent `auditar-n:qcc-inspector`, sin overrides y con `run_in_background: false`, con este prompt, nada más:

```
PEDIDO: <literal, sin -p | todo el repo>
ÁREA: <carpetas, archivos o un rango ruta:desde-hasta>
REGLAS: <la ruta del explorador en REGLAS | ninguna>
DESCARTES: <la ruta de DESCARTES, sin el conteo | ninguno>
```

- **Flujos críticos:** con dos áreas o más, en ese mismo mensaje y aparte de los 24, un solo Agent `auditar-n:qcc-inspector-flujos`, sin overrides y con `run_in_background: false`, con el mismo prompt y en `ÁREA` todas las carpetas repartidas. Con una sola área no se lanza: su inspector ya la lee entera.
- Un inspector sin el bloque `SOSPECHAS` se relanza una vez; si vuelve a fallar, su área va a «Áreas no miradas» (el de flujos, como `flujos entre archivos`).

## 2. Verificación

- Sin ninguna sospecha en todos los informes, no hay verificador: el informe lo escribes tú, con `## Confirmados`, `## Sin confirmar` y `## Descartadas` con «ninguno» y los conteos en 0.
- Si no, `node "${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs" --sospechas` junta en un archivo los bloques `SOSPECHAS` de los inspectores e imprime `SOSPECHAS EN: <ruta>` y `BLOQUES: <n> de <m> inspectores` (uno que falló y relanzaste cuenta en `<m>`). No los vuelves a escribir: solo si da `s/d` o hay menos bloques que áreas con sospechas, pegas tal cual los que faltan bajo una línea `SOSPECHAS:` al final del prompt.
- Luego un solo Agent `auditar-n:qcc-verificador`, sin overrides y con `run_in_background: false`, con este prompt, nada más:

```
PEDIDO: <literal | todo el repo>
REGLAS: <la ruta del revisor en REGLAS | ninguna>
MEMORIA: <la ruta de MEMORIA | ninguna>
SOSPECHAS EN: <la ruta que imprimió --sospechas>
```

- Un verificador sin `CONTEOS` se relanza una vez; si vuelve a fallar, cierras `DETENIDO (verificador sin respuesta)` sin escribir informe. `--fin` con un resultado `DETENIDO` conserva las sospechas juntadas, y el bloque del cierre lleva `Informe: ninguno (sospechas sin verificar en <la ruta de SOSPECHAS EN>)`; si `--sospechas` no dio ruta (`s/d`), `Informe: ninguno`.

## 3. Informe

- `node "${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs" --informe --areas <<'FIN'`, con las áreas no miradas por heredoc (una por línea, `- <ruta — por qué>`, de los NO MIRADO de los inspectores y lo que quedó sin repartir, también los tests, en una línea: `- tests — solo consultados desde el código`; `- ninguna` si no hay), cerrado por `FIN`, escribe el informe con la respuesta del verificador e imprime `INFORME: <ruta>`. Va antes que `--fin`, en otro mensaje: `--fin` borra lo que necesita. Guarda además los descartes para las próximas auditorías; si imprime `DESCARTES: no (…)`, el informe vale igual y lo dices como una falla del flujo.
- Solo si no hubo verificador o imprime `SIN ESCRIBIR: …`, lo escribes tú con Write, a esa ruta:

```
# Auditoría de <proyecto> · <AAAA-MM-DD_HHMM>

Pedido: <literal | todo el repo>

<la respuesta del verificador, tal cual>

## Áreas no miradas
- <ruta — por qué | ninguna>
```

- La respuesta del verificador va sin reordenar, quitar ni agregar hallazgos. El informe va solo en esa ruta, nunca dentro del repo: un hallazgo de seguridad no debe terminar en un commit.

## 4. Cierre

- `node "${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs" --fin --resultado "<COMPLETO | DETENIDO>"`: anota la corrida en `registros/auditar.jsonl`; su línea `LÍMITES:` va en `Límites:` tal cual (`s/d` si no hubo dato: no lo estimas). Si imprime `REGISTRO: no (…)`, dilo en `Fallas del flujo:` (sin `-p`, en una línea antes del bloque). Con `-p` y alguna falla, el comando termina en `--fallas <<'FIN'` y las recibe por heredoc, una por línea, cerrado por `FIN`.
- Los tres números de `Hallazgos:` se copian de la línea `CONTEOS:` del verificador (0, 0 y 0 si no hubo verificador).
- Luego el bloque, una sola vez y sin texto antes ni después:

```
Resultado: COMPLETO | DETENIDO (<motivo>)
Informe: <ruta | ninguno | ninguno (sospechas sin verificar en <ruta>)>
Hallazgos: <n> confirmados · <n> sin confirmar · <n> descartados
No mirado: <áreas | nada>
Decisiones sin preguntar: <una por línea; solo con -p>
Fallas del flujo: <una por línea | ninguna; solo con -p>
Límites: <lo que imprimió --fin tras «LÍMITES: »: 5h +<n> % · sem +<n> %>
```
