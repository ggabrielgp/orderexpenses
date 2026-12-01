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
- S8 "el nombre de las categorias se deberían poder editar, al menos las creadas.": a custom category (one that does not shadow a builtin name) can be renamed from `Editar`; the new name cascades to the user's counterparty rules, manual movements and movement overrides atomically. Conflicts (new name equals another custom or builtin name, case-insensitive) are refused with a clear message; a case/whitespace-only change is allowed. Builtins keep a fixed name (colour only).
- S9 Deleting a category asks what happens to its movements and rules: "elegir a que categoria pasan o tambien elegir dejar sin categoria". Choosing a target moves rules, manual movements and overrides to it in one operation; choosing "Sin categoría" leaves those movements without category and deletes the rules that assigned it. The confirmation copy states the real consequence (counts when known). A custom row that shadows a builtin name only restores the builtin (no cascade).
- S10 "al presionar editar en una me lleve automaticamente con un scroll animation smooth hacia arriba donde se puede editar.": Editar scrolls the panel smoothly to the form (instant under reduced motion), moves focus to the form heading and briefly highlights the card.
- S11 "en las reglas, quizas deberia el comercio o persona poder elegir de los comercio o persona que ya existen, obviamente sin almacenarlos previamente, quizas solo para runtime.": the rule form offers one-tap picks of the loaded cycle's counterparties without a rule (most frequent first, with counts), derived at render time and never stored.
- S7 "que ademas tenga un diseño que concuerde con el producto, para mobile tambien": Identity B tokens (`design/system.md`), destructive actions styled as danger, dark mode, bottom sheet on ≤760px.

## Tasks

- T1 [S1,S2,S5] Rules tab: row actions, delete (clearing PUT), stale-category flag, suggestions, counts — inline — commit: 6660063
- T2 [S2,S3,S5] Categories tab: row edit, form first, rules-in-use in delete copy, counts — inline — commit: 6660063
- T3 [S4,S6,S7] Modal shell + CSS: sticky header/tabs, dvh, mobile tabs, dark mode, remove duplicate heading — inline — commit: 6660063
- T4 [S6] Remove dead standalone dialogs (done in code) and reconcile tests — worker (context backstop) — commit: 6660063
- T5 [S1-S7] Build, full test suite (787/788; 1 pre-existing failure in period-signin-prompt also on HEAD), visual check desktop + mobile light/dark — inline — commit: 6660063

- T6 [S10,S11] Smooth reveal on Editar + counterparty picks (code written inline, tests by worker) — worker — commit: 891cba1
- T7 [S8] Rename custom categories with cascade (server `PATCH /api/categories/:name` + one `db.batch` cascade + client mutation + UI; the catalog now flags `shadowsBuiltin`) — worker — Risk: item 1 (rewrites stored category text) — commit: 1198a32
- T8 [S9] Delete with target category or "Sin categoría" (server cascade via `reassignTo` + UI choice in the confirmation) — worker — Risk: item 1 (rewrites/deletes stored data) — commit: 00f75c9
- T9 [S8,S9] Independent verification of T7/T8 data rewrites — gentle-ai-verify — PASS S8, PASS S9 (no blocker; advisory: concurrent double delete may cascade before reporting 404; no NFC/NFD normalization) — commit: n/a

## Log

- L1 (user): "perfecto si corrigelo y que ademas  tenga un diseño que concuerde con el producto, para mobile tambien" — replying to the review whose priorities were: 1) Editar/Eliminar per row + warn on rules pointing at deleted categories; 2) sticky header/tabs with dvh for mobile; 3) suggest real counterparties and show how many movements each rule/category affects.
- L2 (decision): rule deletion from the row reuses the documented clearing path (PUT with empty category) instead of `DELETE /api/counterparty-rules/:key`: same server effect, and it keeps the period reload, lock and feedback of the existing submitter. No API change.
- L3 (decision): the "Sin categoría" clearing option is removed from the rule select because each row now has `Eliminar`; the tab is renamed `Reglas` (fits a 3-column segmented control on mobile). Category rename stays unsupported (no endpoint): edit mode locks the name and only changes the colour.
- L4 (decision): the modal adopts the product dialog base `cycle-dialog` (title, why line, grab handle with drag-to-dismiss, scroll-shadow body, fixed footer) with a fixed height so tabs never jump; counts come from the loaded cycle's movements (`settingsUsage.ts`) and say "en este ciclo".
- L5 (user): "1) el nombre de las categorias se deberían poder editar, al menos las creadas. 2) que significa esto: cuando borro una categoria? Los movimientos existentes conservan su categoría y no se reasigna ningún movimiento. 3) la manera de editar me parece un poco extraña, quizas se veria mejor si al presionar editar en una me lleve automaticamente con un scroll animation smooth hacia arriba donde se puede editar. 4) en las reglas, quizas deberia el comercio o persona poder elegir de los comercio o persona que ya existen, obviamente sin almacenarlos previamente, quizas solo para runtime. Aun que no estoy completamente seguro."
- L6 (evidence, explorer): category names are plain TEXT in `categories` (PK user_email,name), `counterparty_category_rules.category`, `manual_movements.category` and `movement_overrides.patch_json` ($.category); detected Gmail categories come only from builtin names (`src/parser.js:9-26,384`); DELETE today only removes the `categories` row (`src/db.js:544-552`); `db.batch` is the atomic write primitive.
- L7 (user decision on delete): "elegir a que categoria pasan o tambien elegir dejar sin categoria".
- L8 (decision, worker): `GET /api/categories` flags a custom row that took a builtin name with `shadowsBuiltin: true`, because the merged catalog hides the builtin it replaced and the client could not otherwise tell a renameable row from a shadow. Rename/delete cascades match the old name trimmed, whitespace-collapsed and case-insensitive (in JS, not SQLite `lower()`, which is ASCII-only) and write per-row statements guarded by the exact stored text, all in one `db.batch`. Delete reassignment travels as `?reassignTo=` (or a JSON body); absent keeps the old row-only delete.
- L9 (evidence, verifier): S8 pass, S9 pass. Probes on in-memory DB: cascades scoped by user (other user byte-identical), refused requests change nothing, json_set keeps other patch keys, injection strings stored literally or refused. Advisory low: `deleteUserCategoryReassigning` has no EXISTS guard on the row, so a concurrent double delete could run the cascade and still answer 404.
