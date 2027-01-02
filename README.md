<div align="center">

# ◆ QCC

**Q**uorum **C**laude **C**ode · flujos multi-agente y panel de uso para Claude Code

Un cambio no se da por hecho hasta que varios agentes lo aprueban: el quórum.

![Licencia MIT](https://img.shields.io/badge/licencia-MIT-d97757)
![Plugins de Claude Code](https://img.shields.io/badge/Claude_Code-plugins-7aa2f7)
![Marketplace qcc](https://img.shields.io/badge/marketplace-qcc-5fb871)

[Plugins](#plugins) · [Instalar](#instalar) · [Panel](#panel) · [/impl](#impl) · [/auditar](#auditar) · [/commit](#commit) · [Límites](#límites-y-registros) · [Configurar](#configurar-un-proyecto) · [Problemas](#si-algo-falla) · [Verificar](#verificar)

</div>

---

## Plugins

Son herramientas personales, en siete plugins del marketplace `qcc`, repartidos en cuatro carpetas. Cada uno se instala por separado; cuatro comparten la carpeta `qcc-flujos/`.

![Mapa de QCC: el marketplace, sus siete plugins en cuatro carpetas y los archivos que cada uno escribe fuera del repo](docs/img/mapa.svg)

| Plugin | Comando | Carpeta | Qué hace | Documentación |
|---|---|---|---|---|
| 📊 `panel` | `/panel` | `qcc-panel/` | Panel lateral con los límites de uso, el contexto, los tokens por modelo y esfuerzo, las corridas de los flujos y los subagentes. | [MODS.md](MODS.md) |
| 🧩 `panel-opencode` | — | `qcc-panel-opencode/` | Extensión opcional de `panel`: suma al panel lo que corre en opencode. | [MODS.md](MODS.md) |
| ⚡ `impl-n` | `/impl-n:n` | `qcc-flujos/` | Implementa un cambio con Claude. Es el flujo principal y el recomendado. | [FLUJOS.md](FLUJOS.md#impl) |
| ⚡ `impl-o` | `/impl-o:o` | `qcc-flujos/` | Experimental. Como `/impl-n:n`, pero explora e implementa DeepSeek en opencode. | [FLUJOS.md](FLUJOS.md#impl) |
| 🔍 `auditar-n` | `/auditar-n:n` | `qcc-flujos/` | Busca qué está mal o se puede mejorar, sin editar el proyecto. | [FLUJOS.md](FLUJOS.md#auditar) |
| 🔍 `auditar-o` | `/auditar-o:o` | `qcc-flujos/` | Como `/auditar-n:n`, pero inspecciona DeepSeek en opencode, para gastar menos de Claude. | [FLUJOS.md](FLUJOS.md#auditar) |
| 📝 `commit` | `/commit` | `qcc-commit/` | Separa los cambios en grupos, hace un commit en español por grupo y los sube. | [FLUJOS.md](FLUJOS.md#commit) |

Los flujos son skills de Claude Code: solo corren cuando el usuario escribe el comando, nunca por iniciativa del modelo.

## Instalar

### Requisitos

| Qué | Para qué |
|---|---|
| Claude Code, con `claude plugin` | Todos los plugins. |
| Claude Code 2.1.354 o posterior | Opus 5.6 ([configuración de modelos](https://code.claude.com/docs/en/model-config)). |
| Node.js (`node` en el PATH) | Las herramientas de los flujos y de `/commit`; el panel lo usa para la pestaña Flujos, `/panel recuperar` y hallar la carpeta personal cuando no hay `CLAUDE_CONFIG_DIR`. No hay dependencias que instalar. |
| Node.js 22.13 o posterior (en la rama 23, 23.5 o posterior), y `panel` 0.42.0 o posterior | `panel-opencode`, la extensión opcional del panel. |
| git | `/commit`, y el diff contra el estado inicial en `/impl`. |
| Un plan de suscripción de Claude | Ver el % de los límites. Sin él, el resto funciona igual. |
| [opencode](https://opencode.ai) con la suscripción OpenCode Go | Solo `/impl-o:o` y `/auditar-o:o`. Tiene que listar el modelo `opencode-go/deepseek-v4.1-flash`. |

### Comandos

Clona el repo, suma el marketplace e instala solo los plugins que quieras:

```
git clone https://github.com/WalterSilva06/QCC.git
claude plugin marketplace add ./QCC
claude plugin install panel@qcc
claude plugin install panel-opencode@qcc
claude plugin install impl-n@qcc
claude plugin install impl-o@qcc
claude plugin install auditar-n@qcc
claude plugin install auditar-o@qcc
claude plugin install commit@qcc
```

Para empezar sin opencode alcanza con `panel`, `impl-n`, `auditar-n` y `commit`. `panel-opencode` es opcional: se quita con `claude plugin uninstall panel-opencode@qcc`.

Los plugins se leen desde la carpeta clonada: para actualizarlos, `git pull` en ella. Después de un `git pull` o de editar uno, `/reload-plugins` o una sesión nueva lo vuelve a leer; con `panel` instalado, también un `/clear`. Detalles del panel en [MODS.md](MODS.md#instalación) y de los flujos en [FLUJOS.md](FLUJOS.md#instalación).

## Panel

<img align="right" width="330" src="docs/img/panel.svg" alt="Pestaña Inicio del panel: límites, contexto y sesión">

`/panel` lo abre al costado de la conversación, `/panel inicio`, `/panel consumo`, `/panel flujos` y `/panel agentes` lo abren en esa pestaña (`/panel agentes`, solo si la sesión ya tiene algún agente; si no, lo explica), `/panel consumo mes` o `/panel flujos año` abren la pestaña ya en ese periodo (también `hoy`, `semana` y `todo`), `/panel carpeta` abre la carpeta del proyecto y `/panel recuperar` importa el consumo anterior de los transcripts de Claude Code que el panel no tenía, archivando por día lo anterior a 15 días. Mostrarlo cuesta 0 tokens: solo mira los eventos que ya pasan por Claude Code (**Precisar** sí hace peticiones a la API de conteo). Tras un `/clear` o `/new` corre `/reload-plugins`, que deja unas líneas en la conversación.

**En todas las pestañas**

- **Estado de la sesión:** `● trabajando`, `◐ esperando` una herramienta o `○ en reposo`.
- **Límites:** 5 horas, semanal y de gasto, con su barra, el % y cuánto falta para que se reinicien. Verde, ámbar desde 60 % y rojo desde 85 %.

**Inicio**

- **Contexto:** el % hasta el punto donde compacta, cuánto falta y el desglose por partes, como `/context`. Verde, ámbar desde 70 % y rojo desde 90 %.
- **Caché del prompt:** la cuenta regresiva de su duración (5 minutos o 1 hora según lo que informe la respuesta; sin ese dato, 5 minutos) y el % de aciertos.
- **Lo más pesado:** los 3 archivos de memoria, servidores MCP, skills o agentes que más ocupan.
- **Sesión:** los tokens por modelo y esfuerzo. La barra separa lo directo (naranja) de los subagentes (violeta).
- **El glifo de cada fila:** ● verde si trabaja, ◐ amarillo si espera una herramienta y ○ gris si reposa; `xN` es cuántos subagentes corren con ese modelo y esfuerzo (en opencode, cuántos de sus agentes).

<br clear="right">

![Pestañas Consumo y Agentes del panel](docs/img/panel-pestanas.svg)

- **Consumo:** botones de periodo `[ Hoy ][ Semana ][ Mes ][ Año ][ Todo ]` y, en una sola vista sin scroll, la cabecera con la comparación contra el periodo anterior, las líneas de resumen (pico y promedio o ritmo; en Mes, días activos y proyección; récord en Año y Todo; sesiones y respuestas), la evolución en columnas, la tabla por modelo y esfuerzo con total, salida y % de cada fila, y la composición (origen y tokens). En Semana, lo de otra cuenta de Claude va aparte, en su propia línea. Con `panel-opencode` suma también lo que corre en opencode. Las filas con menos del 0,5 % del total del periodo se juntan, si son 2 o más, en una fila «otros» (esfuerzo «—») al final de la tabla; una fila chica sola queda como está.
- **Agentes:** los subagentes de la sesión (`●` corriendo, `◐` esperando su tarea en segundo plano, `✓` listo, `✗` falló), con su tiempo, sus herramientas y su gasto, y los últimos 10 archivos editados. La pestaña sale cuando hay al menos un subagente, o un agente de opencode con `panel-opencode`.
- **Flujos:** las corridas de `/impl`, `/auditar` y `/commit` por flujo y periodo: corridas, tokens, tiempo (en horas o días cuando es largo) y aprobadas; con dos o más flujos con tokens, cada uno muestra una barra con su parte (%) del total de tokens del periodo; `/commit` muestra sus commits y errores, `/auditar` sus detenidas siempre y los flujos `/impl` las suyas cuando hay alguna (corridas que terminaron en DETENIDO).

| Tecla | Qué hace |
|---|---|
| `i` · `c` · `f` · `a` | Pestañas Inicio, Consumo, Flujos y Agentes. El panel recuerda la última. |
| `h` · `s` · `m` · `y` · `t` | Periodo de Consumo y Flujos: Hoy, Semana, Mes, Año y Todo; solo con Consumo o Flujos abierta. |
| `p` | **Precisar:** cambia la estimación del contexto por un conteo exacto. |

El panel avisa una vez cuando el contexto pasa del 80 % de lo que cabe antes de compactar y otra cuando pasa del 95 %. En una terminal angosta queda en una sola línea: `● ctx 42% · 5h 30% (en 2 h) · sem 12% · esfuerzo high`; el primer glifo es el estado de la sesión, el mismo de la cabecera. Todo el detalle está en [MODS.md](MODS.md).

**Con la extensión `panel-opencode`** (necesita `panel` 0.42.0 o posterior y Node 22.13 o posterior; en la rama 23, 23.5 o posterior)

- **Lectura:** lee la base local de opencode en solo lectura y deja el resultado en su `$.state`. Sin la extensión el panel se ve igual.
- **Consumo:** mezcla las filas de opencode (modelo y esfuerzo) con las de Claude en el mismo orden de mayor a menor, la barra de cada fila se mide contra la fila mayor (la mayor la llena) y su ancho es lo que sobra tras la etiqueta; la evolución y la cabecera suman los dos. La composición por origen muestra opencode solo si hay algo de opencode.
- **Esta sesión:** suma lo vinculado a la sesión de Claude abierta con la misma tabla y la línea de subtotales. Lo de opencode cuenta en el tramo de subagentes de la sesión y en el tramo opencode de Consumo.
- **Estado y glifo:** el estado de la cabecera y el pulso cuentan a los agentes de opencode corriendo. En Consumo, la fila de opencode lleva ● verde con ` xN` solo si N > 0 (hay agentes de ese modelo y esfuerzo corriendo) y ninguna marca si no; en «Esta sesión», las filas de opencode llevan ● verde u ○ gris, nunca ◐.
- **Agentes:** la pestaña lista también los agentes de opencode, mezclados con los de Claude: van primero los que están en curso o esperando y, dentro de cada grupo, el más reciente primero, con su estado, tiempo, tokens y modelo con esfuerzo, sin número de herramientas. El tope de 40 agentes vale para los dos juntos y la línea resumen cuenta todos los recibidos, también los que no caben: con más de 40 empieza por `40 de N agentes`.
- **Alcance:** en Consumo cuenta todo lo corrido en opencode, también lo lanzado a mano: Hoy y Semana por hora (los últimos 15 días) y Mes, Año y Todo por día (todo el historial de opencode); en la sesión, solo lo vinculado por `qcc-flujos`. La base de opencode es una sola para todas las cuentas de Claude.
- **Instalación:** `claude plugin install panel-opencode@qcc` la agrega y `claude plugin uninstall panel-opencode@qcc` la quita.

## /impl

Implementa un cambio sin plan ni aprobación: explora, un asesor revisa el enfoque antes de editar, implementa, verifica y cierra con un revisor independiente que compara el resultado con el pedido literal.

![Pasos de /impl-n:n y /impl-o:o, con el modelo, el esfuerzo y los topes de cada uno](docs/img/flujos.svg)

```
/impl-n:n agrega un botón para exportar la tabla a CSV
/impl-n:n -p corrige el redondeo del total en la factura
```

### Cuál elegir

| Si… | Usa |
|---|---|
| No sabes cuál, el repo es privado o el cambio es delicado | `/impl-n:n` |
| El pedido se parte en varias partes independientes y quieres gastar menos límites de Claude | `/impl-o:o` |
| El cambio es chico o de documentación | Ninguno: conviene pedirlo directo, sin flujo |

> [!WARNING]
> `/impl-o:o` manda el código del repo a OpenCode Go: para repos privados, `/impl-n:n`.

### Quién hace cada paso

«flash» es `deepseek-v4.1-flash` (build 1214), en opencode.

| Paso | `/impl-n:n` | `/impl-o:o` |
|---|---|---|
| Sesión | Opus, con el esfuerzo de `/effort` | Sonnet high: reparte y verifica, no edita |
| Exploración | Haiku low, hasta 24 áreas de ~2.000 líneas | flash low, hasta 12 áreas de ~2.000 líneas |
| Asesor | Opus high | Opus high |
| Implementación | La sesión | flash high, hasta 12 frentes a la vez |
| Escalada | — | Opus medium |
| Revisión | Opus high | Opus high |
| Corte por tiempo | — | 7 min por frente, 6 por explorador |

Un **frente** es una parte del pedido que no comparte archivos con otra, así varias se editan a la vez. Uno que no sale bien tras corregirse, o que se sale de sus archivos, **escala** a un modelo mayor.

### Qué comparten

- **Asesor:** busca lo que el revisor rechazaría (partes sin cubrir, reglas violadas, tests faltantes) antes de que se edite nada.
- **Verificación:** corre los comandos del proyecto (ver [Configurar un proyecto](#configurar-un-proyecto)). Si tras 2 correcciones siguen fallando, la corrida cierra como `DETENIDO`.
- **Revisión:** un `RECHAZADO` vuelve a la implementación con sus problemas, hasta 3 ciclos; el tercero cierra como `DETENIDO`.
- **Git:** ningún flujo hace commits ni toca `.env*`. Los cambios quedan sin commit, para revisarlos y usar `/commit`. En opencode, una búsqueda con `grep` puede mostrarle al modelo un `.env` que git no ignora: el reporte lo avisa en `COMANDOS PROHIBIDOS`, pero no lo impide.
- **Comandos irreversibles o externos** (migraciones, deploys, borrados): `/impl-n:n` y `/impl-o:o` preguntan antes; lo que no se corre queda en «Queda para ti».
- **`-p`:** no pregunta nada, para usarlo con `claude -p "/impl-n:n -p …"`. Anota cada decisión en el cierre.

El cierre es siempre un bloque como este:

```
Resultado: COMPLETO
Cambios: src/tabla.ts — agrega exportarCsv y su botón
Verificación: typecheck VERDE · test VERDE
Revisión: APROBADO en ciclo 1
Riesgos pendientes: ninguno
Queda para ti: nada
Límites: 5h +7 % · sem +1 %
```

## /auditar

Responde «¿qué está mal o se puede mejorar?» sin editar el proyecto ni correr sus tests. Sin texto, audita el repo entero.

![Pasos de /auditar-n:n y /auditar-o:o y las tres marcas que pone el verificador](docs/img/auditar.svg)

```
/auditar-n:n
/auditar-n:n los permisos de la API
/auditar-n:n -p el módulo de pagos
/auditar-o:o --a-la-vez 24
/auditar-o:o --todo
```

`/auditar-o:o` hace lo mismo gastando menos de Claude: los inspectores por área son `deepseek-v4.1-flash` en high, en opencode, con áreas de ~1.000 líneas, sin máximo de áreas y con hasta 8 sospechas en cada una. Corren de a 12 (hasta 24 con `--a-la-vez`) y, si el proveedor frena, espera, reintenta y baja la cantidad a la vez. El inspector de flujos y el verificador siguen siendo Opus.

Audita solo los archivos que cambiaron desde que otra auditoría del mismo pedido los miró; la primera vez, con otro pedido o con `--todo`, todos. Deja fuera documentos, estilos y especificaciones (JSON, YAML), salvo que el pedido los nombre.

> [!WARNING]
> `/auditar-o:o` manda el código del repo a OpenCode Go: para repos privados, `/auditar-n:n`.

Los pasos de `/auditar-n:n`:

1. **Reparte** el repo en hasta 24 áreas de código y documentos. Los tests se consultan desde el código que prueban; se reparten solo si el pedido es sobre ellos.
2. **Inspecciona:** cada inspector, Haiku medium, lee su área y anota hasta 8 sospechas de bugs, seguridad, riesgos, tests faltantes, rendimiento, velocidad, UX y código sobrante, después de buscar quién llama a ese código, si un test lo cubre y si es a propósito. Con dos áreas o más, un inspector Opus medium sigue los flujos críticos de un archivo a otro. Ninguno repite lo que otra auditoría descartó en archivos que no cambiaron.
3. **Verifica:** un solo verificador, Opus high, abre cada sospecha en el código, une las repetidas y la marca `CONFIRMADA`, `SIN CONFIRMAR` o `DESCARTADA`. Cada confirmada lleva severidad, prueba, arreglo mínimo, qué pasa si no se arregla y esfuerzo.
4. **Informa** en `~/.claude/flujos/auditorias/<proyecto>/<AAAA-MM-DD_HHMM>_<sesión>.md`, fuera del repo, para que un hallazgo de seguridad no termine en un commit. Lo que no se alcanzó a mirar va en «Áreas no miradas».

## /commit

Es el único camino para hacer commits: ningún flujo ni agente los hace por su cuenta.

![Pasos de /commit y un ejemplo de su salida](docs/img/commit.svg)

```
/commit
/commit arregla el aviso de contexto del panel
/commit --solo
/commit --rama suma el modo oscuro
/commit --solo --anidados
```

| Opción | Qué hace |
|---|---|
| (ninguna) | Commits en la rama actual y `git push -u origin HEAD`, sin preguntar. |
| `--solo` | Commits en la rama actual, sin push. |
| `--rama` | Crea una rama con nombre según los cambios (`feat/modo-oscuro`), commitea ahí y la sube. |
| `--anidados` | Además, cada repo git anidado con cambios: una carpeta con su propio `.git`, ignorada por `.gitignore` o dentro de una ignorada. Cada uno lleva sus propios commits. |
| texto | El porqué del cambio: el agente lo usa para escribir los mensajes. |

Las opciones van como primeras palabras, en cualquier orden; `--solo` y `--rama` no van juntas.

- **Grupos:** toma todo lo que no tiene commit, esté o no en stage, y lo separa en hasta 8 grupos lógicos: el código con sus tests y su documentación.
- **Mensajes:** en español, con el tono de `git log` del repo. Nunca llevan atribuciones a Claude: el autor es tu cuenta de git.
- **Contexto limpio:** corre en un fork del agente `qcc-generador-commit` (Haiku high), sin el historial de tu sesión.
- **Guardia `solo-git`:** el agente solo puede correr `git status`, `diff`, `log` y `show`, y `commitear.mjs`, que hace los commits y el push. Niega los que nombran un archivo de secretos o un `.npmrc`.
- **Secretos:** `.env*`, `*.env`, `.pem`, `.key`, `id_rsa*`, `.netrc`, `.tfstate` y similares nunca entran en un commit, ni un `.npmrc` con un token literal; el cierre los nombra. Las plantillas `.env.example`, `.env.sample`, `.env.template`, `example.env`, `sample.env` y `template.env` sí entran, salvo que traigan un valor que parece real. Si un hook `pre-commit` mete uno de ellos, o un archivo excluido, en un commit, `/commit` corta sin push y dice cómo deshacerlo.
- **Frenos:** nunca usa `--amend`, `--no-verify` ni `--force`. Con un merge, rebase, cherry-pick o revert a medias, o archivos en conflicto, no toca git. Corta en el primer fallo y dice qué quedó en stage; si no llegó a hacer ningún commit, el stage vuelve a como estaba y, con `--rama`, también vuelve a la rama de partida y borra la rama nueva, y avisa si no puede.

Detalles en [FLUJOS.md](FLUJOS.md#commit).

## Límites y registros

En un plan de suscripción lo que se agota es el % de la ventana de 5 horas y el de la semanal. El panel guarda ese % y cada corrida de `/impl` y `/auditar` dice cuánto subió. De cada sesión guarda además el proyecto, la cuenta de Claude, las respuestas y el historial de límites.

![Cómo se mide el % de límites de una corrida: el panel escribe qcc-limites.json y corrida.mjs lo lee al empezar y al cerrar](docs/img/limites.svg)

- **`MARGEN BAJO`:** desde 85 % de la ventana de 5 h, `/impl-n:n`, `/impl-o:o`, `/auditar-n:n` y `/auditar-o:o` preguntan si seguir; con `-p`, cierran como `DETENIDO` sin empezar.
- **Corridas simultáneas:** si otras sesiones de la cuenta gastaron a la vez, el cierre estima la parte propia: `5h +3,3 % (de +28 % de la cuenta)`.
- **DeepSeek no cuenta:** el % es solo de Claude. Lo que gasta opencode queda aparte, en tokens y costo, en la fila del registro.

| Archivo | Qué guarda |
|---|---|
| `~/.claude/flujos/registros/impl.jsonl` | Una fila por corrida de `/impl`: pedido, resultado, minutos, % de límites, y agentes, tokens y modelos por rol. |
| `~/.claude/flujos/registros/auditar.jsonl` | Lo mismo, por auditoría; `modo` distingue `/auditar-n:n` (`normal`) de `/auditar-o:o` (`opencode`). |
| `~/.claude/flujos/registros/commit.jsonl` | Una fila por repo en cada `/commit`: modo, commits, push, error y excluidos. |
| `~/.claude/flujos/registros/opencode-sesiones.jsonl` | Una línea JSON por sesión nueva de opencode: el vínculo entre la sesión de Claude y la de opencode, que escribe `trabajar.mjs` en `~/.claude/flujos/registros` o en la carpeta de `FLUJOS_REGISTROS`. |
| `~/.claude/flujos/auditorias/<proyecto>/` | Los informes de `/auditar`; `descartes.jsonl`, lo que descartó, para no repetirlo mientras el código no cambie, y `vistos.jsonl`, los archivos que miró `/auditar-o:o`, para no volver a leerlos mientras no cambien. |
| `qcc-limites.json`, en la carpeta de la cuenta (`~/.claude` o `CLAUDE_CONFIG_DIR`) | El último % que vio el panel. |

Los registros se comparten entre cuentas, y la base local de opencode es una sola para todas las cuentas de Claude. Qué mide cada límite y cómo se calcula el % está en [LIMITES.md](LIMITES.md).

## Configurar un proyecto

`/impl` funciona sin configurar nada, pero con estos archivos en el proyecto deja de adivinar:

**`.claude/qcc-implementador.json`**, los comandos que verifican un cambio:

```json
{
  "verificar": [
    { "nombre": "typecheck", "cmd": "pnpm typecheck" },
    { "nombre": "test web", "cmd": "pnpm test", "rutas": ["web/**"], "paralelo": true }
  ]
}
```

`rutas` corre el paso solo si el cambio toca alguna, y `paralelo` lo corre junto con los demás que lo llevan; los dos son opcionales. Sin el archivo, `/impl` deduce los pasos de los `scripts` de `package.json` como `pnpm <script>` o `npm run <script>` según el lockfile: con `pnpm-lock.yaml`, con pnpm; sin él, con `package-lock.json` o `npm-shrinkwrap.json`, sin lockfile de yarn ni de bun y sin `packageManager` de otro gestor, con npm; si no, usa los que nombren el CLAUDE.md o el AGENTS.md. Lo que no se dedujo de `package.json` sale en la línea `SIN DEDUCIR (package.json): …`, con su motivo (por ejemplo, `lockfile yarn.lock sin pnpm-lock.yaml: no se deduce`), y se resuelve escribiendo `.claude/qcc-implementador.json`.

**`.claude/qcc-implementador/`**, las reglas propias del proyecto, un archivo por rol:

| Archivo | Quién lo lee |
|---|---|
| `planificar.md` y `ejecutor.md` | La sesión y, en `/impl-o:o`, también quien hace cada frente |
| `buscar.md` | Los exploradores y los inspectores |
| `revisor.md` | El asesor, el revisor y el verificador de `/auditar` |

Si alcanza con un solo archivo para todos, va en `.claude/qcc-implementador.md`. Este repo usa los suyos: sirven de ejemplo en [.claude/](.claude/).

## Si algo falla

| Qué ves | Por qué | Qué hacer |
|---|---|---|
| `LÍMITES: s/d` | No hay un % reciente: el panel no lo escribió o tiene más de 10 min. El cierre muestra el motivo entre paréntesis (p. ej. `(sin snapshot del panel)`). | Instala `panel` y espera la primera respuesta de la sesión. La corrida sigue igual. |
| `BASE: s/d (…)` | El motivo entre paréntesis dice por qué git no pudo leer el estado: `no es un repo git` (la carpeta no es un repo), `git no está en el PATH`, `git no confía en el dueño de esta carpeta` (dueño dudoso) o `git falló: …` con el error de git (por ejemplo, `.git/index` dañado). | Según el motivo: si no es un repo git, abre Claude Code dentro del repo (o corre `git init`); si git no está en el PATH, instálalo o súmalo al PATH y reinicia Claude Code; si no confía en el dueño, y la carpeta es tuya o confías en ella, corre `git config --global --add safe.directory` con la ruta que trae el mensaje (si trae `<ruta>` porque la carpeta tiene `'`, `"`, `$` o `` ` ``, usa la carpeta del repo); si git falló, lee el error y, si nombra el índice (`index`), está dañado `.git/index` (la ruta del mensaje puede ser la de su copia temporal): borra `.git/index` y corre `git reset`; se pierde lo que estaba en stage, no los archivos. |
| El panel no muestra límites de uso aunque Claude ya respondió y dice «sin datos de límites: solo llegan con un plan de suscripción» | Los límites solo los informa un plan de suscripción de Claude; con una clave de API no llegan. | El resto del panel funciona igual. |
| `OPENCODE: no (…)` | El motivo dice si opencode no corre, con su causa, o si corre y no lista flash. | Si dice «no corrió», prueba en la terminal el comando que nombra (`opencode --version` u `opencode models`); si dice «no lista», revisa tu suscripción OpenCode Go. O usa `/impl-n:n` o `/auditar-n:n`. |
| `opencode: necesita Node 22.13 o posterior…` | El `node` del PATH no trae `node:sqlite` o le falta `db.function`. | Actualiza Node y abre una sesión nueva. |
| `opencode: node no arrancó o tardó más de 20 s; prueba «node -v» en la terminal` | `node` no está en el PATH o no arranca, o la lectura de la base pasa el tope de 20 s. | Corre `node -v` en la terminal; si falla, instala Node 22.13 o posterior (en la rama 23, 23.5 o posterior), déjalo en el PATH y abre Claude Code de nuevo. |
| `opencode: su base no tiene el formato esperado; actualiza opencode y panel-opencode` | La base de opencode no tiene las tablas o columnas que lee la extensión, por una versión distinta de opencode. | Actualiza opencode y la extensión `panel-opencode`. |
| `opencode: su base está dañada; ciérralo y ábrelo de nuevo, y si sigue, restaura opencode.db de una copia` | La base de opencode está dañada. | Cierra opencode y ábrelo de nuevo; si sigue, restaura `opencode.db` de una copia. |
| `opencode: no se pudo abrir …/opencode.db; abre opencode una vez para crearla` | opencode nunca se abrió, o guarda sus datos en otra carpeta. | Ábrelo una vez; si usa `XDG_DATA_HOME`, defínela también en el entorno donde se abre Claude Code. |
| `node no arrancó o tardó más de 20 s; prueba «node -v» en la terminal` en la pestaña Flujos, o `node no arrancó o tardó más de 5 s; prueba «node -v» en la terminal` al buscar la carpeta personal | `node` no está en el PATH o tardó más de 20 s (5 s al buscar la carpeta personal). | Corre `node -v` en la terminal; si falla, instala Node, déjalo en el PATH y abre Claude Code de nuevo; si funciona, deja abierta la pestaña Flujos, que reintenta cada 30 s. |
| Un flujo termina diciendo que fork mode está activo | Los subagentes perderían su modelo. | Pon `"CLAUDE_CODE_FORK_SUBAGENT": "0"` en `env` de `~/.claude/settings.json` y reinicia Claude Code. |
| `/commit` dice que hay un merge o un rebase a medias | Seguir lo cancelaría. | Termínalo o cancélalo y repite `/commit`. |
| `/commit` termina con `push: falló` | No hay remoto `origin`, HEAD no está en una rama, o el push fue rechazado (el remoto tiene commits que no tienes, sin permiso o sin red). | Los commits quedaron en local y repetir `/commit` no los sube; corre los comandos que da la línea `Aviso:` del cierre. |
| Editaste un plugin y nada cambia | La sesión tiene la versión anterior cargada. | `/reload-plugins`, `/clear` (con `panel` instalado) o una sesión nueva. |
| Moviste la carpeta del repo | El marketplace apunta a la ruta vieja. | `claude plugin marketplace remove qcc` y vuelve a [instalar](#instalar). |

## Verificar

```
claude plugin validate .
claude plugin validate qcc-panel
claude plugin test qcc-panel
claude plugin validate qcc-panel-opencode
claude plugin test qcc-panel-opencode
node --test "qcc-panel-opencode/tests/*.test.mjs"
node --test "qcc-commit/herramientas/*.test.mjs"
node --test "qcc-flujos/herramientas/*.test.mjs"
node --test "qcc-panel/tests/*.test.mjs"
```

Los nueve comandos tienen que terminar sin errores antes de dar algo por hecho (ver [AGENTS.md](AGENTS.md#verificar)). Aparte, `node --test qcc-flujos/herramientas/trabajar.humo.mjs` prueba `/impl-o:o` y un inspector de `/auditar-o:o` con opencode de verdad: gasta tokens y necesita red.

## Estructura

```
.claude-plugin/       el marketplace qcc
qcc-panel/            el panel: hooks, dibujo, tipos y tests
qcc-panel-opencode/   la extensión opcional del panel para opencode: motor, tipos y tests
qcc-flujos/           los cuatro plugins de flujos
  impl/               modos n y o, y sus roles
  auditar/            modos n y o, y sus roles
  herramientas/       corrida.mjs, trabajar.mjs y sus tests
qcc-commit/           /commit: skill, agente, guardia y commitear.mjs
docs/img/             los diagramas de este README
.claude/              verificación y reglas de /impl para este repo
```

El árbol completo, archivo por archivo, está en [AGENTS.md](AGENTS.md#estructura).

## Documentación

| Archivo | Qué cubre |
|---|---|
| [AGENTS.md](AGENTS.md) | Reglas generales del repo para Claude: estructura, verificación y convenciones. |
| [MODS.md](MODS.md) | El panel de uso: qué muestra, qué datos guarda y sus trampas conocidas. |
| [FLUJOS.md](FLUJOS.md) | Los flujos a fondo: `/impl`, `/auditar` y `/commit`. |
| [LIMITES.md](LIMITES.md) | Qué miden los límites de 5 h y semanal, y cómo se anota el % que gasta cada corrida. |

Las imágenes de `docs/img/` son ilustraciones en SVG: los números y los nombres son de ejemplo.

## Licencia

[MIT](LICENSE).
