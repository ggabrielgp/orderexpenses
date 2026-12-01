# Settings CRUD redesign

Fix the functional and design gaps found in the review of the `Configuración` modal (Perfil / Categorías / Reglas) and give it a product-consistent design that works on mobile.
Branch: `feat/settings-crud-redesign`.

## Specs

- S1 Rules have real per-row actions: "Poner 'Editar' y 'Eliminar' en cada fila de reglas y categorías (usando el endpoint DELETE que ya existe)". Deleting a rule uses `DELETE /api/counterparty-rules/:key` with an in-row confirmation; editing a rule loads it into the form.
- S2 "avisar cuando una regla apunta a una categoría borrada": a rule whose category is not in the catalog is flagged in its row, and the category delete confirmation says how many rules use that category.
- S3 Categories can be edited from their row ("No hay un botón 'editar' en la fila que cargue el formulario"): Editar loads name + color into the form; the form sits above the list.
- S4 "Dejar fijos el encabezado y las pestañas, con `dvh`, para que el modal se use bien en el celular": header + tabs stay visible, only the panel scrolls, close stays reachable; tabs do not wrap on narrow screens; visible `:focus-visible`.
- S5 "Sugerir contrapartes reales en el campo de la regla y mostrar cuántos movimientos afecta cada regla o categoría" (counts from the loaded cycle's movements).
- S6 Remove the triple heading in the rules tab and the dead standalone dialogs (`CategorySettingsDialog`, `CounterpartyRulesDialog`).
- S7 "que ademas tenga un diseño que concuerde con el producto, para mobile tambien": Identity B tokens (`design/system.md`), destructive actions styled as danger, dark mode, bottom sheet on ≤760px.

## Tasks

- T1 [S1,S2,S5] Rules tab: row actions, delete (clearing PUT), stale-category flag, suggestions, counts — inline — commit: 6660063
- T2 [S2,S3,S5] Categories tab: row edit, form first, rules-in-use in delete copy, counts — inline — commit: 6660063
- T3 [S4,S6,S7] Modal shell + CSS: sticky header/tabs, dvh, mobile tabs, dark mode, remove duplicate heading — inline — commit: 6660063
- T4 [S6] Remove dead standalone dialogs (done in code) and reconcile tests — worker (context backstop) — commit: 6660063
- T5 [S1-S7] Build, full test suite (787/788; 1 pre-existing failure in period-signin-prompt also on HEAD), visual check desktop + mobile light/dark — inline — commit: 6660063

## Log

- L1 (user): "perfecto si corrigelo y que ademas  tenga un diseño que concuerde con el producto, para mobile tambien" — replying to the review whose priorities were: 1) Editar/Eliminar per row + warn on rules pointing at deleted categories; 2) sticky header/tabs with dvh for mobile; 3) suggest real counterparties and show how many movements each rule/category affects.
- L2 (decision): rule deletion from the row reuses the documented clearing path (PUT with empty category) instead of `DELETE /api/counterparty-rules/:key`: same server effect, and it keeps the period reload, lock and feedback of the existing submitter. No API change.
- L3 (decision): the "Sin categoría" clearing option is removed from the rule select because each row now has `Eliminar`; the tab is renamed `Reglas` (fits a 3-column segmented control on mobile). Category rename stays unsupported (no endpoint): edit mode locks the name and only changes the colour.
- L4 (decision): the modal adopts the product dialog base `cycle-dialog` (title, why line, grab handle with drag-to-dismiss, scroll-shadow body, fixed footer) with a fixed height so tabs never jump; counts come from the loaded cycle's movements (`settingsUsage.ts`) and say "en este ciclo".
