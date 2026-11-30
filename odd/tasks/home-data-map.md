# Home data map (animated diagram)

Add an animated diagram to the home that shows what user data is saved and what is only processed on the fly.
Branch `feat/home-data-map`.

## Specs
- S1: "agregar al home un diagrama con animacion de como funciona el guardado de datos de usuario, es decir cuando asigna categoria" — the diagram animates the category assignment flow: Gmail receipt processed on the fly → user assigns a category → the saved decision is applied automatically on the next load.
- S2: "ve que otra funcion es importante para mostrarle graficamente" — chosen: "Mapa completo de datos". The diagram covers every kind of user data the app saves (counterparty rules, movement corrections, hidden movements, manual expenses, categories, cycle/income preferences, session) and states that Gmail-derived movements are not stored.
- S3: chosen placement: "Entre Cómo funciona y Seguridad" — new section between `LandingHowItWorksSection` and `LandingSecuritySection`.
- S4: chosen: "Implementar directo" — SVG/CSS with tests, no design-canvas step.
- S5: (harness constraint) respects `prefers-reduced-motion` with a static step diagram, and exposes an equivalent text list to screen readers; copy matches real server behavior.

## Tasks
- T1 (S1-S5) data-map section component + CSS + tests + README note — inline — commit: feat(landing) data map, single commit on feat/home-data-map (build ok; suite 740 tests, 1 order assertion updated for S3)

## Log
- L1: "quiero evaluar la posibilidad de agregar al home un diagrama con animacion de como funciona el guardado de datos de usuario, es decir cuando asigna categoria y ve que otra funcion es importante para mostrarle graficamente con diagrama animado al usuario"
- L2: answers: Historia = "Mapa completo de datos"; Ubicación = "Entre Cómo funciona y Seguridad"; Siguiente = "Implementar directo".
- L3: slice is ~510 lines in one commit (component+CSS+tests+docs of one behavior); delivery shape decided at publish time.
