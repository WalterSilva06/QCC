## Cómo buscar

- El mod entero son `qcc-panel/hooks/*.ts(x)`, `qcc-panel/types/index.d.ts` y `qcc-panel/tests/`, un archivo por tema (qué cubre cada uno, en AGENTS.md). `panel.test.tsx` y `panel-consumo.test.tsx` pasan de 2.500 líneas: léelos por tramos con Grep y `offset`, no enteros.
- Los tipos de `claude-code` no están en el repo (no hay `node_modules`): no los busques; lo que haga cada evento está en MODS.md.
- Los flujos se editan en `qcc-flujos/` (`herramientas/` común, `impl/` y `auditar/`) y `qcc-commit/`, y los plugins se leen desde el repo. No leas ni edites `~/.claude`: el repo es la fuente.
- **Acoplamientos:** si el pedido toca uno de estos archivos, revisa también su pareja y repórtala en ACOPLAMIENTOS.
  - `qcc-panel/types/index.d.ts` ↔ los atoms de `qcc-panel/hooks/register.tsx`.
