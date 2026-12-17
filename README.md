<div align="center">

# ◆ QCC

**Q**uorum **C**laude **C**ode · flujos multi-agente y panel de uso para Claude Code

Un cambio no se da por hecho hasta que varios agentes lo aprueban: el quórum.

![Licencia MIT](https://img.shields.io/badge/licencia-MIT-d97757)
![Plugins de Claude Code](https://img.shields.io/badge/Claude_Code-plugins-7aa2f7)
![Marketplace qcc](https://img.shields.io/badge/marketplace-qcc-5fb871)

[Plugins](#plugins) · [Panel](#panel) · [Flujos](#flujos) · [/commit](#commit) · [Instalar](#instalar) · [Verificar](#verificar)

</div>

---

## Plugins

Son herramientas personales, en siete plugins del marketplace `qcc` (`.claude-plugin/marketplace.json`). Las carpetas conservan el nombre largo.

| Plugin | Carpeta | Qué es | Documentación |
|---|---|---|---|
| 📊 `panel` | `qcc-panel/` | Panel lateral con los límites de uso, el contexto, el consumo por modelo·esfuerzo y los subagentes. | [MODS.md](MODS.md) |
| ⚡ `impl-n`, `impl-o`, `impl-d` | `qcc-flujos/` | `/impl-n:n`, el flujo principal y el recomendado, y `/impl-o:o` y `/impl-d:d` (experimentales), cada uno en su plugin: sin plan ni aprobación, con verificación y una revisión independiente al final. Implementa la sesión en `/impl-n:n`, DeepSeek en opencode en `/impl-o:o` y el agente `impl` de opencode, o sus trabajadores, en `/impl-d:d`. | [FLUJOS.md](FLUJOS.md#impl) |
| 🔍 `auditar-n` | `qcc-flujos/` | `/auditar-n:n`: audita el proyecto sin editarlo, con hasta 24 inspectores Haiku y un verificador Opus high; el informe queda fuera del repo y comparte `qcc-flujos/` con `impl-n`, `impl-o`, `impl-d` y `auditar-o`. | [FLUJOS.md](FLUJOS.md#auditar) |
| 🔎 `auditar-o` | `qcc-flujos/` | `/auditar-o:o`: audita el proyecto sin editarlo; la sesión, en Sonnet high, no lee el código: los inspectores, `deepseek-v4.1-flash` (build 1214) en opencode, revisan cada área, y un verificador Opus high confirma, deja sin confirmar o descarta cada sospecha. El informe queda fuera del repo y comparte `qcc-flujos/` con `impl-n`, `impl-o`, `impl-d` y `auditar-n`. | [FLUJOS.md](FLUJOS.md#auditar) |
| 📝 `commit` | `qcc-commit/` | `/commit`: un commit en español por grupo de cambios y push, salvo con `--solo`; con `--anidados`, commitea además en cada repo git anidado con cambios; corre en un fork del agente, Haiku high. | [FLUJOS.md](FLUJOS.md#commit) |

## Panel

<img align="right" width="330" src="docs/img/panel.svg" alt="Pestaña Inicio del panel: límites, contexto y sesión">

`/panel` lo abre al costado de la conversación; `/panel carpeta` abre la carpeta del proyecto. Cuesta 0 tokens: solo mira los eventos que ya pasan por Claude Code (**Precisar** sí hace peticiones a la API de conteo).

- **Límites:** 5 horas, semanal y de gasto, con su barra, el % y cuánto falta para que se reinicien. Salen en todas las pestañas.
- **Contexto** (`i`): lo usado, dónde compacta y cuánto falta, el desglose por partes como `/context`, lo más pesado y la cuenta regresiva del caché del prompt con su % de aciertos. **Precisar** (`p`) cambia la estimación por un conteo exacto.
- **Sesión:** modelo y esfuerzo; tokens por modelo·esfuerzo con el tramo directo y el de los subagentes. El ■ de cada fila dice si trabaja (verde), espera una herramienta (amarillo) o reposa (gris), y `xN` cuántos subagentes corren con ese modelo.
- **Semana** (`s`): el gasto de la ventana semanal por modelo y por día.
- **Agentes** (`a`): los subagentes de la sesión, su estado y su gasto, y los archivos que se editaron.
- **Avisos:** avisa cuando el contexto pasa del 80 % y del 95 %.

Todo el detalle está en [MODS.md](MODS.md).

<br clear="right">

## Flujos

![Pasos de /impl-n:n, /impl-o:o, /impl-d:d y /commit, con el modelo de cada uno](docs/img/flujos.svg)

Los flujos son skills de Claude Code: solo corren cuando el usuario escribe el comando, nunca por iniciativa del modelo.

| Comando | Para qué |
|---|---|
| `/impl-n:n [-p] <qué cambiar>` | El flujo principal y el recomendado, sin plan ni aprobación: explora con Haiku, un asesor Opus revisa el enfoque antes de editar, la sesión implementa en Opus con el esfuerzo de `/effort`, verifica y cierra un revisor Opus independiente (high, o xhigh si la sesión va en high o xhigh y max si va en max). |
| `/impl-o:o [-p] <qué cambiar>` | Experimental. Gasta menos de Claude: la sesión, en Sonnet high, no explora ni edita; `deepseek-v4.1-flash` explora e implementa en opencode, en frentes sin archivos en común. De Claude quedan además el asesor, el revisor y un trabajador Opus para el frente que flash no saca. |
| `/impl-d:d [-p] <qué cambiar>` | Experimental. El flujo entero en opencode: el agente `impl` implementa si hay un solo frente o lanza hasta 12 trabajadores a la vez si hay 2 o más, y verifica; otros subagentes exploran, asesoran y revisan, todos en `deepseek-v4.1-flash`. La sesión, en Haiku low, solo lo lanza y muestra su cierre y el diff. También corre desde opencode, con `/impl`: ver [FLUJOS.md](FLUJOS.md#impl). |
| `/auditar-n:n [-p] [qué auditar]` | Audita sin editar el proyecto: hasta 24 inspectores Haiku revisan cada área y un verificador Opus high confirma, deja sin confirmar o descarta cada sospecha. Sin texto audita el repo entero; el informe queda fuera del repo, en `~/.claude/flujos/auditorias/<proyecto>/`, y la corrida en `registros/auditar.jsonl`. |
| `/auditar-o:o [-p] [qué auditar]` | Audita sin editar el proyecto sin gastar Claude en mirar el código: la sesión, en Sonnet high, no lo lee; los inspectores, `deepseek-v4.1-flash` (build 1214) en opencode, revisan cada área, y un verificador Opus high confirma, deja sin confirmar o descarta cada sospecha. Sin texto audita el repo entero; el informe queda fuera del repo, en `~/.claude/flujos/auditorias/<proyecto>/`, y la corrida en `registros/auditar.jsonl`. Manda el código del repo a OpenCode Go. |
| `/commit [--solo \| --rama] [--anidados] [por qué]` | Separa los cambios sin commit en grupos lógicos, hace un commit en español por grupo y los sube con push, sin preguntar; con `--anidados`, también en cada repo git anidado con cambios. Es el único camino para hacer commits: ningún flujo ni agente los hace por su cuenta. |

Los tres modos de `/impl` comparten:

- **Revisión:** un `RECHAZADO` vuelve a la implementación con sus problemas, hasta 3 ciclos; el tercero cierra la corrida como `DETENIDO`.
- **Cierre:** dice el % de la ventana de 5 h y de la semanal que gastó, y la corrida queda en `registros/impl.jsonl`.
- **`-p`:** no pregunta nada (sirve con `claude -p`); `/impl-d:d` nunca pregunta. Ver [FLUJOS.md](FLUJOS.md#comandos).

> [!WARNING]
> `/impl-o:o`, `/impl-d:d` y `/auditar-o:o` mandan el código del repo a OpenCode Go: para repos privados, `/impl-n:n` o `/auditar-n:n`.

> [!TIP]
> Para cambios de documentación o pequeños conviene trabajar directo en vez de usar un flujo completo.

## /commit

![Uso de /commit: agrupa los cambios, hace un commit por grupo y los sube con push](docs/img/commit.svg)

```
/commit
/commit arregla el aviso de contexto del panel
/commit --solo arregla el aviso de contexto del panel
```

El texto opcional es el porqué del cambio: el agente lo usa para escribir los mensajes. `--solo` (sin push), `--rama` (en una rama nueva) y `--anidados` (el repo actual y cada repo git anidado con cambios, o sea, una carpeta con su propio `.git` ignorada por `.gitignore` o dentro de una carpeta ignorada: cada uno con su respuesta y en el mismo modo, aunque otra instrucción del proyecto diga que /commit no lo incluye) van como primeras palabras, en cualquier orden y como mucho uno entre `--solo` y `--rama`.

1. **Agrupa:** el agente `qcc-generador-commit` (Haiku high) lee todo lo que no tiene commit, esté o no en stage, y lo separa en grupos lógicos: el código con sus tests y su documentación. Corre en un fork, con contexto limpio y sin el historial de tu sesión. Su guardia `solo-git` le deja correr solo `git status`, `diff`, `log` y `show` (con `git -C`, solo en un repo anidado; en Bash, con `2>/dev/null` en cualquier posición, un `| head`, con o sin `-N` o `-n N`, como último tramo y las rutas con metacaracteres de shell entre comillas simples), y `commitear.mjs` con su respuesta, que hace los commits y el push.
2. **Hace un commit por grupo**, con el mensaje en español, sin `--amend`, `--no-verify` ni atribuciones a Claude: el autor es tu cuenta de git.
3. **Sube** con `git push -u origin HEAD`, sin preguntar, salvo con `--solo`; con `--rama`, sube la rama nueva. Nunca `--force`.

Los archivos con aspecto de secreto (`.env*`, `.pem`, `.key`, `id_rsa*`…) nunca entran en un commit: el cierre los nombra como excluidos. Las plantillas `.env.example`, `.env.sample` y `.env.template` sí entran, salvo que traigan un valor que parece real. Cada vez que corre `commitear.mjs`, la corrida queda en `registros/commit.jsonl`. Detalles en [FLUJOS.md](FLUJOS.md#commit).

## Instalar

Desde la raíz del repo:

```
claude plugin marketplace add <ruta del repo>
claude plugin install panel@qcc
claude plugin install impl-n@qcc
claude plugin install impl-o@qcc
claude plugin install impl-d@qcc
claude plugin install auditar-n@qcc
claude plugin install auditar-o@qcc
claude plugin install commit@qcc
```

Los plugins se leen desde el repo: después de editar uno, `/reload-plugins` lo vuelve a leer. Detalles del panel en [MODS.md](MODS.md#instalación) y de los flujos en [FLUJOS.md](FLUJOS.md#instalación).

## Verificar

```
claude plugin validate .
claude plugin validate qcc-panel
claude plugin test qcc-panel
node --test "qcc-commit/herramientas/*.test.mjs"
node --test "qcc-flujos/herramientas/*.test.mjs"
```

Los cinco comandos tienen que terminar sin errores antes de dar algo por hecho (ver [AGENTS.md](AGENTS.md#verificar)).

## Documentación

| Archivo | Qué cubre |
|---|---|
| [AGENTS.md](AGENTS.md) | Reglas generales del repo para Claude: estructura, verificación y convenciones. |
| [MODS.md](MODS.md) | El panel de uso. |
| [FLUJOS.md](FLUJOS.md) | Los flujos: `/impl`, `/auditar-n:n`, `/auditar-o:o` y `/commit`. |
| [LIMITES.md](LIMITES.md) | Qué miden los límites de 5 h y semanal, y cómo `/impl` anota el % que gasta cada corrida. |

Las imágenes de `docs/img/` son ilustraciones en SVG dibujadas a partir de lo que muestra cada plugin.

## Licencia

[MIT](LICENSE).
