---
name: o
description: "Flujo /auditar-o:o, /auditar-n:n con DeepSeek en opencode para gastar menos de Claude: audita sin editar el proyecto lo que cambió desde la última auditoría del mismo pedido (con --todo, entero); deepseek-v4.1-flash inspecciona cada área de ~1.000 líneas, sin máximo de áreas (trabajar.mjs, en una cola), un inspector Opus medium sigue los flujos críticos entre archivos, un verificador Opus high confirma o descarta las sospechas, el informe queda fuera del repo, en ~/.claude/flujos/auditorias, con el % de los límites que gastó y una fila en registros/auditar.jsonl. Manda el código del repo a OpenCode Go. Solo cuando el usuario escribe /auditar-o:o; nunca por iniciativa propia."
argument-hint: "[-p] [--todo] [--a-la-vez <1-24>] [qué auditar]"
model: opus
allowed-tools: Read, Glob, Grep, Write, Agent, AskUserQuestion, Bash(node *${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs*), Bash(node *${CLAUDE_PLUGIN_ROOT}/herramientas/trabajar.mjs*)
---

# /auditar-o:o

Respondes «¿qué está mal o se puede mejorar?» sin editar el proyecto auditado: lo único que escribes es el informe, fuera del repo. No lees el código para juzgarlo ni juzgas hallazgos: inspecciona DeepSeek en opencode, que no gasta los límites de Claude, y juzga el verificador. De Claude quedan tu sesión, el inspector de flujos y el verificador. Pides en un mismo mensaje todo lo que no depende entre sí; con Code Mode (la herramienta REPL), un mismo mensaje es un mismo script con `Promise.all`. Todo en español.

**El código del repo auditado va a OpenCode Go**, un proveedor externo: para un repo que no puede salir de Claude está `/auditar-n:n`.

**`TRABAJAR`** es `node "${CLAUDE_PLUGIN_ROOT}/herramientas/trabajar.mjs"`.

**Pedido:** $ARGUMENTS

**Al empezar:** !`node "${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs" --inicio --descartes || echo "s/d (no corrió corrida.mjs)"`

**Opencode:** !`node "${CLAUDE_PLUGIN_ROOT}/herramientas/trabajar.mjs" --preflight || echo "OPENCODE: no (no corrió trabajar.mjs)"`

El `BASE`, el `VERIFICAR` y el árbol no se usan. El `MAPA` que repartes es el de `--cambios` (sección 1), no este.

## Opciones

Van al principio del pedido, en cualquier orden, y las quitas (el pedido es lo que sigue):

- **`--a-la-vez <n>`:** cuántos inspectores de DeepSeek corren a la vez, de 1 a 24; lo pasas a `TRABAJAR --cola`. Sin él, 12.
- **`--todo`:** audita también lo que no cambió desde la última auditoría del mismo pedido. No lo pasas a ningún comando: `--cambios` lo lee del transcript.
- **`-p` (sin preguntas):** nunca llamas a AskUserQuestion: nadie va a responder, también bajo `claude -p`. Cualquier duda, la opción que recomendarías. Cada decisión va, una línea, en `Decisiones sin preguntar:` del cierre. En `Fallas del flujo:` va lo que falló o faltó del propio flujo o del entorno (una herramienta, un permiso, un archivo, una instrucción que no se puede cumplir), aunque lo hayas sorteado, y todo paso o comando tuyo fuera de estas instrucciones (p. ej. otra opción de `corrida.mjs`): qué pasó y qué hiciste, nunca un secreto ni el contenido de un archivo.

## 0. Preflight

- Sin texto (tras quitar las opciones), el pedido es `todo el repo`. Si el pedido pide cambiar algo, no lo cambias: auditas y lo dices.
- Con `OPENCODE: no (…)`, lo dices y terminas, recomendando `/auditar-n:n`.
- Si tu herramienta Agent no tiene el parámetro `run_in_background`, fork mode está activo y el verificador perdería Opus: dilo (se apaga con `"CLAUDE_CODE_FORK_SUBAGENT": "0"` en `env` de `~/.claude/settings.json`, reiniciando Claude Code) y termina.
- **Límites:** con `MARGEN BAJO` en `LÍMITES`, con `-p` vas directo al cierre con `DETENIDO (límite: 5h <n> %)`; sin `-p`, AskUserQuestion si seguir.
- **Reglas del proyecto:** de la línea `REGLAS`, los inspectores reciben la del explorador y el verificador la del revisor (con la forma «para todos», ese archivo para ambos); `MEMORIA` va al verificador.
- **Descartes previos:** la ruta de la línea `DESCARTES` (lo que otras auditorías descartaron en archivos que no cambiaron) va a los inspectores; no la lees tú.

## 1. Inspección

- **Qué se audita:** `node "${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs" --cambios` da el `MAPA` de lo que ninguna auditoría del mismo pedido miró con su contenido actual, sin las clases que nombra `FUERA`: `tests` (cada inspector los consulta desde el código que prueban), `documentos`, `estilos` y `especificaciones` (JSON y YAML). Solo si el pedido nombra alguna, `--con <clase,…>` la incluye: un pedido sobre los `.md` o las skills, `--con documentos`; sobre los tests mismos (su calidad, su velocidad), `--con tests`; «código sin tests» no la pide.
  - Con `CAMBIOS: ninguno`, o si nada de ese `MAPA` toca el pedido, no hay inspectores ni informe: cierras `COMPLETO`, con `Hallazgos: 0 confirmados · 0 sin confirmar · 0 descartados` y, en `No mirado:`, las líneas `CAMBIOS` y `FUERA`, que los hallazgos abiertos siguen en los informes anteriores y que `--todo` audita todo.
  - Con `CAMBIOS: s/d`, repartes el `MAPA` del principio, sin esas clases.
- **Reparto:** siempre por inspectores, al menos uno: las líneas de ese `MAPA` que toca el pedido (`todo el repo` = todas). Cada inspector cubre ~1.000 líneas, nunca más de 1.100, con su `ÁREA` por carpeta y sin solapar, y cada área se mira una sola vez; una línea del `MAPA` que pasa de eso se parte por grupos de archivos, con las líneas de cada uno que da `node "${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs" --archivos '<carpeta>' …` (los nombres del `MAPA`, entre comillas simples; con «… N carpetas más», sin carpetas, que da todo lo que se audita). Un archivo que solo pasa de 1.100 va en rangos `ruta:desde-hasta` de ~1.000 líneas, uno por inspector. Con `MAPA` `s/d`, listas con Glob. No hay máximo de áreas: las que salgan van todas.
- **`ÁREA`:** solo rutas completas separadas por comas, sin llaves, paréntesis ni palabras: archivos (`src/a.ts`), rangos (`src/b.ts:1-1000`) y carpetas (`src/c/`, con todo lo de adentro; `src/c/*`, solo sus archivos sueltos). El inspector lee entera la carpeta que nombras, así que va una carpeta solo con la primera auditoría del pedido o con `--todo`, y si `FUERA` no dejó nada en ella; si no, los archivos uno por uno, de `--archivos`. Un `ÁREA` con otra forma no cuenta como mirada y se audita de nuevo la próxima vez.
- **La cola:** un solo Bash con todas las áreas, una parte por área, cada una tras una línea que es solo `>>> <n>`. El pedido no lo copias: `TRABAJAR` lo lee del transcript y lo antepone (solo si falla con `sin el pedido de la corrida`, escribes `PEDIDO: <literal>` como primera línea de cada parte).

```
node "${CLAUDE_PLUGIN_ROOT}/herramientas/trabajar.mjs" --cola --rol inspector <<'FIN'
>>> <n>
ÁREA: <rutas separadas por comas>
REGLAS: <la ruta del explorador en REGLAS | ninguna>
DESCARTES: <la ruta de DESCARTES, sin el conteo | ninguno>
FIN
```

  Vuelve enseguida con `COLA: EN CURSO`: los inspectores corren en un proceso aparte, que lanza el siguiente apenas termina uno, espera y reintenta ante un límite del proveedor y relanza una vez al que responde sin su bloque. No la lanzas con `run_in_background` ni la relanzas.
- **Flujos críticos:** con dos áreas o más, en ese mismo mensaje y después de ese Bash, un solo Agent `auditar-o:qcc-inspector-flujos`, sin overrides y con `run_in_background: false`, con este prompt, nada más. Trabaja mientras corre la cola. Con una sola área no se lanza: su inspector ya la lee entera. Sin el bloque `SOSPECHAS` se relanza una vez; si vuelve a fallar, `flujos entre archivos` va a «Áreas no miradas».

```
PEDIDO: <literal, sin opciones | todo el repo>
ÁREA: <todo lo repartido, con las mismas rutas>
REGLAS: <la ruta del explorador en REGLAS | ninguna>
DESCARTES: <la ruta de DESCARTES, sin el conteo | ninguno>
```

- **Esperar la cola:** `TRABAJAR --cola --esperar`, en primer plano y con `timeout: 600000`: vuelve a los 9 min como mucho. Mientras diga `COLA: EN CURSO` lo repites, sin nada entre medio y sin límite de veces. Termina con `COLA: TERMINADA` (o `CORTADA`, si su proceso murió: vale lo que alcanzó a hacer) y tres datos: las sospechas, los `AVISOS` (un inspector que editó algo o mostró un `.env*`: van a `Fallas del flujo:`, sin `-p` en una línea antes del bloque) y lo `NO MIRADO`, que va tal cual a «Áreas no miradas», con las áreas que quedaron sin respuesta.
- Si ninguna área tuvo respuesta, cierras `DETENIDO (inspectores sin respuesta: <motivo>)` sin informe.

## 2. Verificación

- Sin ninguna sospecha en la cola ni en el inspector de flujos, no hay verificador: el informe lo escribes tú, con `## Confirmados`, `## Sin confirmar` y `## Descartadas` con «ninguno» y los conteos en 0.
- Si no, `node "${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs" --sospechas` junta en un archivo los bloques `SOSPECHAS` de los inspectores de opencode y del de flujos e imprime `SOSPECHAS EN: <ruta>` y `BLOQUES: <n> de <m> inspectores`. No los vuelves a escribir. Si da `s/d`, lo repites una vez; si vuelve a fallar, cierras `DETENIDO (sospechas sin juntar: <motivo>)` sin informe.
- Luego un solo Agent `auditar-o:qcc-verificador`, sin overrides y con `run_in_background: false`, con este prompt, nada más:

```
PEDIDO: <literal | todo el repo>
REGLAS: <la ruta del revisor en REGLAS | ninguna>
MEMORIA: <la ruta de MEMORIA | ninguna>
SOSPECHAS EN: <la ruta que imprimió --sospechas>
```

- Un verificador sin `CONTEOS` se relanza una vez; si vuelve a fallar, cierras `DETENIDO (verificador sin respuesta)` sin informe: `--fin` con resultado `DETENIDO` conserva las sospechas juntadas, y el bloque del cierre lleva `Informe: ninguno (sospechas sin verificar en <la ruta de SOSPECHAS EN>)`.

## 3. Informe

- `node "${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs" --informe --areas <<'FIN'`, con las áreas no miradas por heredoc (una por línea, `- <ruta — por qué>`, del `NO MIRADO` de la cola y del inspector de flujos y lo que quedó sin repartir: `- <la línea CAMBIOS, si omitió archivos> — sus hallazgos abiertos siguen en los informes anteriores` y `- <la línea FUERA> — los tests, solo consultados desde el código`; `- ninguna` si no hay), cerrado por `FIN`, escribe el informe con la respuesta del verificador e imprime `INFORME: <ruta>`. Va antes que `--fin`, en otro mensaje: `--fin` borra lo que necesita. Guarda además los descartes para las próximas auditorías; si imprime `DESCARTES: no (…)`, el informe vale igual y lo dices como una falla del flujo.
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

- `node "${CLAUDE_PLUGIN_ROOT}/herramientas/corrida.mjs" --fin --resultado "<COMPLETO | DETENIDO>"`: anota la corrida en `registros/auditar.jsonl`, con lo de DeepSeek en `roles.opencode`, y para la cola si sigue viva; su línea `LÍMITES:` va en `Límites:` tal cual (`s/d` si no hubo dato: no lo estimas). Con `COMPLETO` anota además lo que miraron los inspectores que respondieron sin dejar nada en `NO MIRADO`, que la próxima auditoría del mismo pedido omite si no cambió. Si imprime `REGISTRO: no (…)` o `VISTOS: no (…)`, dilo en `Fallas del flujo:` (sin `-p`, en una línea antes del bloque). Con `-p` y alguna falla, el comando termina en `--fallas <<'FIN'` y las recibe por heredoc, una por línea, cerrado por `FIN`.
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
