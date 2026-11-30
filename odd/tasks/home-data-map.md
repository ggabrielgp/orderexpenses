# Home data map (animated diagram)

Add an animated diagram to the home that shows what user data is saved and what is only processed on the fly.
Branch `feat/home-data-map`.

## Specs
- S1: "agregar al home un diagrama con animacion de como funciona el guardado de datos de usuario, es decir cuando asigna categoria" — the diagram animates the category assignment flow: Gmail receipt processed on the fly → user assigns a category → the saved decision is applied automatically on the next load.
- S2: "ve que otra funcion es importante para mostrarle graficamente" — chosen: "Mapa completo de datos". The diagram covers every kind of user data the app saves (counterparty rules, movement corrections, hidden movements, manual expenses, categories, cycle/income preferences, session) and states that Gmail-derived movements are not stored.
- S3: chosen placement: "Entre Cómo funciona y Seguridad" — new section between `LandingHowItWorksSection` and `LandingSecuritySection`.
- S4: chosen: "Implementar directo" — SVG/CSS with tests, no design-canvas step.
- S6: "le falta el como se asocia el guardado a su gasto, a tal gasto, ya que nosotros no almacenamos los gastos del usuario, nadie los puede ver porque esos se procesan al cargar la pagina desde el correo, pero que el usuario tenga claro eso y que se guarda la asociacion del guardado que se hace y que hace match con ese gasto... Eso es importante" — an animated match block shows that Gmail expenses are rebuilt from the email on every load and not stored, that corrections/hidden flags are saved with a reference to the receipt plus only the changed fields (no amount), that rules match by normalized counterparty name, and how both join the expense at load time (src/movements.js:154-215).
- S5: (harness constraint) respects `prefers-reduced-motion` with a static step diagram, and exposes an equivalent text list to screen readers; copy matches real server behavior.

## Tasks
- T1 (S1-S5) data-map section component + CSS + tests + README note — inline — commit: feat(landing) data map, single commit on feat/home-data-map (build ok; suite 740 tests, 1 order assertion updated for S3)
- T2 (S6) match block "Cómo se une lo guardado con tu gasto" + tests + README — inline — commit: feat(landing) match block, second commit on feat/home-data-map (suite 741/741, build ok)

## Log
- L1: "quiero evaluar la posibilidad de agregar al home un diagrama con animacion de como funciona el guardado de datos de usuario, es decir cuando asigna categoria y ve que otra funcion es importante para mostrarle graficamente con diagrama animado al usuario"
- L2: answers: Historia = "Mapa completo de datos"; Ubicación = "Entre Cómo funciona y Seguridad"; Siguiente = "Implementar directo".
- L3: slice is ~510 lines in one commit (component+CSS+tests+docs of one behavior); delivery shape decided at publish time.
- L4: "me gusta como va quedando, pero creo que le falta el como se asocia el guardado a su gasto, a tal gasto, ya que nosotros no almacenamos los gastos del usuario, nadie los puede ver porque esos se procesan al cargar la pagina desde el correo, pero que el usuario tenga claro eso y que se guarda la asociacion del guardado que se hace y que hace match con ese gasto... Eso es importante"
- L5: evidence: movementKey = gm_ + sha256(source:sourceId), sourceId = bank operation id or Gmail message id; overrides store movement_key + patch (no amount); rules store normalized counterparty name. Copy avoids "nadie puede verlos" (server holds read-only tokens and processes in memory); it states "no quedan en nuestra base de datos".
