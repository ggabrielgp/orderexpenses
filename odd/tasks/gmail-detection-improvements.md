# Gmail detection improvements (Banco de Chile)

Make expense/income email detection more effective (no lost, no duplicated movements) and faster.
Work stays uncommitted on `main` until the user tests locally (L3). Items 7 and 8 of the proposal are out of scope here.

## Specs
- S1: (item 1) "Límites del período en hora de Chile" — Gmail queries use the exact Chile-local start/end instants (epoch seconds), so a movement between 00:00 and ~05:00 on the period's first day is fetched.
- S2: (item 2) "Eliminar duplicados entre tipos de correo" — the same real payment notified by two different email types (e.g. "Cargo en Cuenta" + "Comprobante de Pago") counts once: merged only across different email types, same amount, within ±2 min, counterparty one a prefix of the other; two emails of the same type are never merged. Exact transaction ids keep deduplicating as today.
- S3: (item 3) "Filtrar por remitente, no por lista de asuntos" — any email from the bank's transactional senders is fetched (except known non-movement emails such as cartolas), so a new subject is not silently lost.
- S4: (item 4) "Avisar correos no reconocidos" — bank emails the parser cannot turn into a movement are reported to the user as a count instead of disappearing.
- S5: (item 5) "Tests con correos reales anonimizados" — each supported email type has an anonymized fixture test.
- S6: (item 6) "Descarga en lote" — message details download faster (L8: higher bounded concurrency plus a trimmed `fields` response; true multipart batch is not supported by the googleapis Node client).

## Tasks
- T1 [S1-S4] read-only diagnostic over Oct–Nov 2026 for missed/duplicated/unrecognized emails — inline — done (L4)
- T2 [S1,S5] Chile-local epoch boundaries in Gmail queries — dropped: premise disproven (L5)
- T3 [S2,S5] cross-type duplicate merge — worker mxf8fw5f-1-1gu5 — done, uncommitted (L7)
- T4 [S3,S5] sender-based filter with exclusions — worker mxf8fw5f-1-1gu5 — done, uncommitted (L7)
- T5 [S4] unrecognized-email count surfaced to the UI — worker mxf8mt0x-2-v1uj — done, uncommitted (L10)
- T6 [S6] faster message download — worker mxf8mt13-3-53tt — done, uncommitted (L9)
- T7 local verification with the user's account and UI — inline — done (L11); awaiting the user's own local test before any commit

## Log
- L1: "dale en el orden que corresponda" (approving the recommended order of the detection improvements table: 1 → 2 → 3 → 4 with fixtures alongside, then 6; 7 needs a storage decision; 8 later).
- L2: Dec 2026 diagnostic: 25 bank emails, 13 fetched and parsed; "Comprobante de Pago" duplicates "Cargo en Cuenta" (KUSHKI), so adding it without dedup double-counts. Reverted.
- L3: "ojo no hagas commits primero se probara todo en local"
- L4: Oct 1–Dec 9 diagnostic (gaabriel.gomezp): 230 bank emails, 75 marketing (contacto@comercial). Transactional: Cargo en Cuenta 82, Transferencia a Terceros 41, Aviso de transferencia de fondos 12, Compra con Tarjeta de Crédito 3 — all fetched and parsed. Not fetched: Comprobante de Pago 4 (all 4 duplicate a Cargo en Cuenta: same amount, same second, counterparty prefix), Pago de Tarjeta de Crédito Internacional 1 (no duplicate; credit card payment), cartolas 4, Estado de Cuenta Tarjeta 2, contacto@ "Notificación por modificar o agregar un destinatario" 6 (no amount). Opposite-direction pairs exist: self-transfers (Transferencia a Terceros out + Aviso in, "Gabriel Gómez" vs "Gabriel David Gomez") — S2 must never merge across directions. No same-type pairs.
- L5: Gmail `after:2026/11/1` already returns Cargo en Cuenta emails at 00:46 and 00:52 Chile time; same result with epoch seconds. The PST boundary hypothesis is false for this account; S1 needs no change.
- L6: (orchestrator) S2 keeps the primary movement untouched (key, counterparty) so stored overrides and counterparty rules keep matching; only the duplicate is dropped. "Pago de Tarjeta de Crédito Internacional" stays excluded pending a product decision (counting it would double count credit card purchases).
- L7: T3+T4 verified: npm test 901/902 (only the known base failure). Real-data diff old vs new code, Oct/Nov/Dec: identical Gmail movements (56/59/13, same keys); scanned grows by the Comprobantes (61/63/14), which are dropped as duplicates.
- L8: (orchestrator) S6 implemented as concurrency + `fields` trimming, not a multipart batch.
- L9: T6: concurrency 10, `fields=id,threadId,internalDate,snippet,payload` (payload kept whole: nested parts have unbounded depth). Real Gmail, Oct–Nov (2 months): old 14.4 s / 14.8 s for 121 emails, new 7.0 s / 6.9 s for 124 emails, no empty bodies. npm test 902/903 (known base failure only).
- L10: T5: `parseEmailsWithUnrecognized`, `unrecognizedEmails {count, items[{subject, receivedAt}]}` (dedup, newest first, max 20) on month/period/sync results; HTTP responses omit the field when count is 0; notice `UnrecognizedEmailsNotice.tsx` rendered at DashboardPage.tsx:1393 after the Gmail warning; README documents the field.
- L11: T7 on combined changes: npm test 916/917 (known base failure only), `tsc -b` clean. Real data old vs new, Oct/Nov/Dec: full movement objects identical (sha256 b1ce48b031eb / d96f2497ea4a / 1e0ce7361c05), unrecognized 0, sync 9.4→3.4 s, 7.2→3.0 s, 2.1→1.3 s. UI after Actualizar: one PAGO ONLINE KUSHK, total gastado $596.940 (the $599.639 seen earlier included the reverted duplicate), no notice (count 0).
