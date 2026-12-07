# Bubble challenge

User-approved rules (2026-12-08): retain the free game; separate paid entry using the existing artwork/layout. Default stakes are 100/200/500. Each maximum-level annihilation earns one stake, capped at five stakes. Small fragments are available before any annihilation, capped at 10% of the stake. A dedicated bank BOT issues bounded rewards; no initial bankroll is required. The user authorized separate production/test keys and small point issuance for verification.

Settings belong in the Misskey control panel: enablement, bank API/page origin, Auth origin, write-only bank key, stake tiers, annihilation multiplier, fragment cap/frequency, disconnection timeout. A running game retains its original settings. Defaults are disabled until configured. Medium-or-larger merges award a fragment every eight occurrences (two on a chain of at least five); this gives a deterministic, server-verifiable trigger. A disconnected game automatically settles after 120 seconds by default.

## Architecture

- Bank owns atomic approval/debit, idempotent state transitions, capped BOT issuance and refunds. Payment source is a bank-session-owned wallet belonging to the expected verified KokoAuth identity. Payout uses that same wallet.
- Misskey authenticates the player, resolves their linked KokoAuth ID and proxies commands to a private physics worker.
- The worker uses the existing `misskey-bubble-game` engine, never client-reported scores. Clients render authoritative snapshots. A PostgreSQL advisory lock permits one physics owner per database; normal web workers remain independent.
- Durable sessions keep server-issued seed, version, ordered input log, checkpoint frame, original policy and payment reference. Retry after ambiguous bank results uses the same reference. Restart reconstructs the server simulation; incompatible versions or inconsistent results refund the fee.
- The UI never receives either server secret. Bank keys are read only by the server, excluded from admin GET responses and client game snapshots.

## Validation and rollout

Exercise duplicate approval, insufficient balance, wrong owner/app, reordered settlement/refund, reward cap, response-loss retries, restart replay, pre-annihilation fragments and all configured stakes. Keep contracts, saved HTTP requests and unit/integration tests in the repositories. Generate misskey-js and check migration parity/SPDX/locales before shipping. Back up databases and current images, add new tables/columns without changing existing balances, deploy bank before the game worker/web, then enable the control-panel configuration and verify low-value production operations.

Validated locally: three engine tests; thirteen bank transaction tests; real bank HTTP + worker restart, offline settlement retry and abandoned-entry refund; six saved Postman requests with twelve passing assertions. The additive Misskey migration was applied, reverted and reapplied in isolated PostgreSQL 18; schema parity reports zero pending DDL. Production builds pass. Broader frontend/backend typechecking has existing unrelated diagnostics, with none in the new feature files. Production rollout remains pending.

Before GridSpace deployment, the user requires an AI Nevi announcement through the browser from @kokoa, describing changes, impact and services to restart. Do not post by API.
