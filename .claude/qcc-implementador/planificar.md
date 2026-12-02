## Al decidir el cambio

- Todo cambio visible sube `version` en `qcc-panel/.claude-plugin/plugin.json` y actualiza MODS.md en el mismo cambio; la `version` sube una sola vez por corrida, aunque cambien varias cosas visibles.
- Un campo nuevo en un atom es opcional, se lee con `?? 0` (o equivalente) y solo se escribe cuando hay algo que anotar: un valor neutro (`0`, `{}`, `null`) rompe los `toEqual` de los tests.
- Un cambio que toca estado compartido entre hooks y además suma tests con el motor simulado separa la lógica pura (`agentes.ts`, `semana.ts`, `formato.ts`) del dibujo (`register.tsx`).
- Archivo de pendientes: `PENDIENTES.md`, en la raíz.
- Queda para el usuario: la comprobación visual con `/reload-plugins` a 49 columnas (y a 32).
