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

Validated locally: four engine/schema tests; thirteen bank transaction tests; real bank HTTP + worker restart, offline settlement retry and abandoned-entry refund; six saved Postman requests with twelve passing assertions. The additive Misskey migration was applied, reverted and reapplied in isolated PostgreSQL 18; schema parity reports zero pending DDL. Production builds pass. Broader frontend/backend typechecking has existing unrelated diagnostics, with none in the new feature files.

## Production release, 2026-12-08

- Misskey master: implementation `9ccdebe64d`, strict request-schema correction `a1b080e01d`; image `codex-bubble-gridspace:2026.11.1-grid-space.28`.
- Bank backend main: `92836a3`; frontend main: `49d7a8c`. Their runtime dependency audits report zero advisories.
- Before rollout, @kokoa posted the [Nevi deployment notice](https://misskey.grid-space.io/notes/auh9lynvrq8g0du4) through the browser. Fresh private database/configuration backups are retained on both production hosts under `backups/20261208-bubble`.
- Applied only the additive bank and Misskey migrations. Bank account count and aggregate balances matched before/after migration; production Misskey schema parity is clean. Database and Auth processes were not restarted.
- Created a dedicated scoped production game key and BOT wallet, then installed the key without returning it to the browser. The control panel connection test succeeded, and admission was enabled with 100/200/500, 5× annihilation rewards, 10% fragments, every eight qualifying merges and a 120-second disconnect timeout.
- Verified the real linked @kokoa account reaches the bank confirmation with the correct source wallet, 100 fee and 510 reward ceiling. This production verification did not approve a debit: the intent was cancelled and its worker session became inactive/expired. The user's balance remained 18051.5. Real money-movement/reward tests were run against isolated local databases; production issuance/game completion was not exercised.
- Both production web and game-worker containers are healthy. Normal free play remains at `/bubble-game`, paid play at `/bubble-challenge`, and settings at `/admin/bubble-game`.
- Regression caught during release: using response-schema `optional` metadata as an Ajv input schema prevents server startup. Request/response schema roots are now separated and a strict Ajv compilation test covers the configuration.

Changelog candidate: Add a server-verified Bubble Challenge with Zoubank entry fees, bounded BOT rewards and control-panel settings.

## Fragment allowance correction, 2026-12-08

The owner reported that saving a 40% fragment allowance returned `INVALID_PARAM`. The original request schema and number input both had an unintended 20% maximum. Expand their range to 0–100 integer percent and show the range beside the input. Keep the default at 10%; apply the requested 40% only to the existing instance setting. Existing games retain their captured policy. Regression checks cover 40% and 100% acceptance, invalid boundaries, and a 200-point entry with 80 fragments and a 1080 total reward ceiling.

Released as `2026.11.1-grid-space.29` from `e60e10988d`. Five focused tests, SDK generation, production image build, changed-file lint, SPDX and locale checks pass. The [pre-deployment browser notice](https://misskey.grid-space.io/notes/auha5s1x0ud000y7) was posted as @kokoa. Only the production web service was restarted; the unchanged physics worker stayed running with its existing image. Browser checks saved 40% and retained it after reload on both the local and production control panels. Production's other settings were preserved, and both production containers remain healthy. The local preview is running at localhost:3200 with an explicit health check for that port.

Changelog candidate: Allow 0–100% fragment allowances in Bubble Challenge settings and show the permitted range.

Before GridSpace deployment, the user requires an AI Nevi announcement through the browser from @kokoa, describing changes, impact and services to restart. Do not post by API.

## Normal game UX and bounded synchronization (2026-12-08)

The paid page now reuses `drop-and-fusion.game.vue`, including local physics, pointer/touch input, hold/stock animations, READY/GO, sounds, combo effects and replay. The worker validates the seed and frame-stamped input batches rather than streaming a separate slow canvas. Healthy play sends one WebSocket checkpoint per second and does not poll the HTTP endpoint. A lost connection pauses new input and uses a bounded HTTP fallback; immutable payout intent and session replay retain the existing payment guarantees. Legacy sessions retain their original operation sequence, including rejected cooldown drops.

Validation: seven engine/schema tests, five frontend tests (including the real shared component), isolated real-bank/worker restart and duplicate settlement test, SDK generation, backend type check, production Docker build, changed-file lint, SPDX and locale safety pass. The full frontend type check reports existing unrelated errors; neither changed Vue file has a diagnostic. Local browser checks confirmed immediate drops/hold, restoration after reload, cancel/finish, result and replay. A captured healthy interval contained one WebSocket checkpoint per second and zero game HTTP calls. No database migration or bank application deployment is required.

Changelog candidate: バブルチャレンジを通常版と同じ操作・演出に統一し、過剰な通信とボタンの点滅を修正。

Released to production as `2026.11.1-grid-space.30` from `faa11d9209`, after the [browser-posted Nevi notice](https://misskey.grid-space.io/notes/auhaspkjkk1t01ey). Both web and game worker are healthy; DB, bank and KokoAuth were not restarted. Production restored an existing settled game (including its score and reward) and played its replay. The fresh pre-rollout database backup passed `pg_restore --list` and is retained under `backups/20261208-bubble-ux`.

Deployment initially hit a full disk. Six unused older image versions (20–25) were removed from the production cache after verifying that their matching images remain on the development PC. Current versions 28/29 and all database backups were retained. The uploaded image archive was removed after loading; free space was 2.3 GB at verification.

## Result image sharing (2026-12-08)

The paid result button had still opened a text-only composer. It now calls the normal game's shared image capture/upload flow and includes the challenge reward text alongside the board image. Focused tests cover the result button routing and real shared-component frame/board/logo capture with an attached Drive file. No backend, database or game worker change is involved.

Changelog candidate: バブルチャレンジの結果共有に、通常版と同じ盤面画像を添付するよう修正。

Image sharing was released as `2026.11.1-grid-space.31` from `c234f03cb3`, following the [Nevi browser notice](https://misskey.grid-space.io/notes/auhb6to4syd90158). Local and production browsers both displayed the board image attached to the composer, with the reward text preserved; test composers were closed without posting. Only web restarted, with the unchanged worker's start time checked before and after. Versions 28/29 were removed from the server image cache to make room; their exact images remain on the development PC, and the current 30/31 images were retained.

## Additional challenge styles (2026-12-08)

Add the original NORMAL/SQUARE/YEN/SWEETS selector to the paid entry page. Capture the selected mode immutably in each session and use it for rendering, replay and server verification; legacy records default to NORMAL. Stakes and reward caps remain the existing shared control-panel settings. Tests cover all four deterministic engines, mode selection/restoration and bank/worker restart recovery. No database migration is needed for the session JSON field.

Changelog candidate: バブルチャレンジでSQUARE・YEN・SWEETSを選択できるよう追加。

Released the four-style challenge as `2026.11.1-grid-space.32` from `9f6aa8cfbb`, after the [Nevi browser notice](https://misskey.grid-space.io/notes/auhbhjvk8ewf00rb). Local browser checks exercised drops and settlement in SQUARE, YEN and SWEETS and verified the four-item selector. Ten engine tests, ten frontend tests, SDK generation, backend types, mode-preserving bank/worker restart tests and shipping checks passed. Both production containers are healthy. The game-session table was backed up before the worker-first rollout; no migration was applied.

A subsequent sudden-game-over investigation found a pre-existing mismatch shared with the ordinary game: the SVG's red rim occupies y=37.5..50, while `overflowCollider` reaches down to y=100. Deterministic replay through both the challenge engine and the ordinary engine reproduced the same ending; moving only the test sensor boundary to y=50 prevented that ending. This is a display/termination-rule mismatch, not a challenge settlement discrepancy. Gameplay rules have not been changed by this investigation. Private replay data remains outside Git.


## Local v6 elephant contact-clear trial (2026-12-08)

Production remains at version 32. The user requested local testing before the next production release; do not deploy without their go-ahead.

The red rim is the bottom of the overflow sensor at y=50 in new games (legacy v3 keeps y=100). Version 5 introduced a 4% elephant pair bonus. The next requested rule, v6, consumes an elephant and the first ordinary bubble it contacts. Walls/floor do not trigger it; two elephants disappear without a reward. Clearing does not count as a normal annihilation or add fusion score. First contact is processed before simultaneous ordinary fusions; removed bodies cannot complete pending fusion callbacks or trigger overflow.

A cleared level pays `floor(stake / 20) * level`. At the default stakes 100/200/500 this is 5/10/25 per level, with a level-10 maximum of 50/100/250. It is always an integer. Count is uncapped; normal annihilation rewards still cap at five stakes. The bank's new `bonusPercent=5` scheme treats bonusCount as the sum of cleared levels; legacy `bonusPercent=25` still pays stake/4 per pair. New migration 20261208080000 extends the check constraint; the earlier migrations are not rewritten. Old games retain their captured engine version and reward scheme. New entry requires the current client engine version, so stale tabs cannot silently play new rules with an old engine.

The user approved a 2% rate for the new rule after the comparison below. Keep this rate in the default setting and local preview. The production setting must be changed to 2% if/when this rule is deployed.

Automatic examples use fixed seeds and stop at the first annihilation, game over, or 250 drops. None reached an annihilation. A simple matching/low-column heuristic at 4% recovered the stake in 10/12 examples (mean bonus 190); at 2%, 2/12 recovered it (mean bonus 75.42). Random drops at 4% lost in 8/12 examples (mean bonus 85); at 2%, 26/30 lost (mean 47.5). These are small bot examples, not human win-rate estimates. One 4% heuristic run was still alive at 250 drops, so its reward is only a lower bound. Results: `plans/bubble-balance-20261208.json`; rerun with `pnpm --filter backend exec tsx ../../scripts/bubble-balance.ts 12 4 merge`.

The ideal mass model explains the risk at 4%: normal drops average 6.2 units, and an annihilation needs 1024. If an elephant always removes a level-3 bubble (4 units), with perfect ordinary merges and no overflow, expected bonus before annihilation is about 106% of the stake at 4%, versus 51% at 2%. Real losses depend on placement and game-over timing.

The elephant uses a fixed 256×256 transparent PNG rasterized from the bundled Twemoji SVG (asset attribution included). Declared image dimensions and replay texture loading fix the earlier oversized sprite. Tests cover all four modes' rendered sprite size, replay cache, exact integer payouts, collision consumption and legacy payouts.

Changelog candidate: バブルチャレンジに、接触したバブルを消して大きさに応じた整数報酬を得る🐘を追加し、赤線と終了判定を揃える。


Local verification: 20 engine tests, 16 frontend tests, 14 bank tests and the real HTTP bank/worker recovery test passed; the local Postman collection passed 12 assertions across 6 requests. SDK generation, image builds, changed-file lint, SPDX and locale safety passed. Broad frontend typecheck still reports pre-existing failures outside these changed game files (custom Neos component, boot typing and misskey-js type-only imports); no changed game file errors remain.

The user explicitly allowed replacing the old debug server. The new v6 preview is running again at http://localhost:3200, container `bubble-misskey-preview-34`, image `codex-bubble-gridspace:2026.11.1-grid-space.34-2pct`. Its isolated databases are `bubble_preview_v6` on local port 55436 and `bank_games_preview_v6` on 55435; worker is 54833 and bank is 53502, supervised by the local excluded `.tmp/clear-preview.cjs`. Configs: `.config/bubble-clear-container.yml` (Docker), `.config/bubble-clear-preview.yml` (host worker), `.config/clear-preview.env`. The old 3200/3300 web containers and old 53501/54832 test services were stopped. Original Auth and bank dev services on 53440/53450/53451 were left alone. Dedicated test databases remain `bubble_test_v6` and `bank_games_test_v6`; integration tests use separate ports 54834/53503, so they do not erase the playable preview. The browser and database confirm the active demo is engine v6 at 2%, and the preview health check passes. No production change or Git commit/push has been made for this unreleased iteration.

## Cross-runtime physics correction and reduced reward (2026-12-08)

The owner's screenshot showed a 1,942-point board below the red line, while the server had ended the same game at 1,600 points. The initial explanation that a sunglasses bubble simply bounced across the line was incomplete: that happened on the server's different board. Replaying exactly the same seed and frame-stamped operations independently in Chromium and Node reproduced the divergence, beginning at frame 7,363. Native sine/cosine differences accumulate in the physics simulation; input delivery and rendering order were not the cause of this reproduction.

Engine v8 uses an isolated Matter bundle with the pinned pure-JavaScript `@stdlib/math-base-special-sin` and `@stdlib/math-base-special-cos` implementations. The build injects a local Math object into that bundle, never changes global Math, and excludes the arithmetic dependencies from injection to avoid a dependency initialization cycle. Both ordinary and challenge games use this version by default. Versions 3–7 keep their original Matter instance and arithmetic for existing records. Any future arithmetic dependency/algorithm change must introduce another engine version.

Cross-runtime validation replays the reported operations for all four modes and compares a hash of the unrounded position, angle and velocity of every body on every frame through frame 20,458. Chromium and Node match in all four cases: NORMAL ends at frame 18,414 with 1,017 points; SQUARE at 17,206 with 954; YEN at 19,473 with 9,147; SWEETS remains alive at the comparison boundary with 16,280. These values describe new v8 simulations using the old operations, not changes to the already-settled v6 result. Private player replay data and the diagnostic harness remain excluded from Git.

The user also requested one fifth of the elephant clear reward. Versions 7/8 pay `floor(stake / 100) * clearedLevel`: at a 100 stake, levels 1–10 pay 1–10 elephant points. The 2% spawn chance, uncapped clear count and five-stake ordinary annihilation cap remain unchanged. The bank captures `bonusPercent=1` in new immutable payment intents; migration `20261208090000_reduced_clear_bonus` adds this scheme while retaining the old 5% and 25% settlement rules. Existing games and their earned rewards, including the reported 45-point result, are preserved. The earlier balance samples above describe v6's larger payout and should not be treated as v8 win-rate estimates.

Validation: PASS — 25 engine tests, 17 frontend tests, 14 bank unit tests, the real bank/worker restart and settlement integration test, and 12 local Postman assertions across six requests. PASS — SDK generation, production image build, changed-file lint, SPDX and locale safety. PASS — API and Vue static reviews of the isolated arithmetic integration. BASELINE — the previously recorded broad frontend type-check errors outside the changed game files remain. SKIPPED — Misskey migration checks because no Misskey entity or migration changed; the new bank migration applied successfully to dedicated test and preview databases.

The updated local preview is `bubble-misskey-preview-35`, image `codex-bubble-gridspace:2026.11.1-grid-space.35`, at http://localhost:3200. Health is passing and the browser displayed the new version and a fresh 100-point NORMAL game. The existing preview databases were retained. Bank/worker supervision now uses the excluded bank `.tmp/clear-services.cjs`, which starts the two services without resetting data. The stopped version-34 container is retained. Production is still version 32; no production deployment, Git commit or push was performed.

Changelog candidate: バブルゲームのブラウザとサーバーで盤面がずれる問題を修正し、チャレンジの🐘消去報酬を従来の1/5に調整。

## Production v8 release (2026-12-08)

The owner approved deployment after the local trial. Released GridSpace `2026.11.1-grid-space.35` from `b92272bf18` (pushed to `katteni-kaihatu/misskey` master), bank backend `0d063bc` and bank frontend `8f13e3c` (both pushed to their main branches). The GridSpace image `6fa6b7f972d9` was verified against SHA-256 hashes of all 24 changed runtime/source files from that commit before rollout; the later plan-only commit is not an application change.

The [Nevi pre-deployment notice](https://misskey.grid-space.io/notes/auhefpw2zplq06z8) was posted through Chrome as @kokoa, with the actual account, text and successful post checked in the browser. New admission was disabled before rollout. No paid game was active. Both full PostgreSQL backups passed `pg_restore --list`; snapshots and original Compose files are retained under each server's `backups/20261208-bubble-v8/` with private permissions.

Applied the four pending bank migrations, then restarted bank backend/frontend, GridSpace worker and GridSpace web in that order. The migration's before/after account count and aggregate balance matched. DB, Redis and KokoAuth were not restarted. Existing four settled v3 game records and one expired record remained intact. Old application images and backups remain available for rollback.

PASS — bank web HTTP 200; both GridSpace containers healthy; worker and bank application connection checks; deployed engine version 8. The control-panel connection test passed, and admission was re-enabled through the browser with a 2% spawn chance, stakes 100/200/500, five-stake annihilation cap and original 120-second disconnect timeout. The old fragment settings are retained only for legacy games. The live entry page displayed 1–10 elephant points at stake 100, with no clear-count limit. Production verification did not charge a participation fee or issue test rewards. The bank production-dependency audit also reported zero known vulnerabilities; GitHub's remaining dependency alerts concern the wider dependency graph and were not suppressed.

Only the authorized GridSpace and bank release was deployed. The Resonite.love Misskey fork and Auth application were not changed by this rollout.

## Generic bank payment metadata and docs (implementation, 2026-12-08)

The owner requested generic game/service names and bank documentation. The bank now accepts immutable optional `title`/`description`, uses the title or registered application name in ledger memos, and exposes `/payments` alongside the unchanged `/game-payments` routes. The common browser confirmation page is `/payment`; `/game-payment` remains an alias. New application callbacks default to `reference` and the registration script supports `--reference-param`. Migration `20261208133000_generic_payment_metadata` preserves `challenge` for every existing application and leaves old payment metadata NULL. Existing rows and transfers are not rewritten.

The Misskey worker captures title/description at creation for new sessions only, uses the new payment URL/API for those sessions, and sends the original payload/URL for old sessions. This preserves idempotency when recovering an old ambiguous payment creation after restart. There is no game-engine or reward-rule change in this iteration.

Bank docs are in backend `docs/API.md` and frontend `/docs`, with downloadable OpenAPI files copied from the backend by `npm run docs:sync`. The public docs cover login, accounts, transfers, one-off approval, states, callbacks, limits, retries, refunds, and legacy URLs. A footer link exposes the docs from the bank UI.

PASS: 18 bank unit tests, seven normal bank frontend tests, real bank/Misskey worker recovery integration (including legacy ambiguous create), 14 Postman assertions across seven requests, backend/frontend builds, targeted lint, OpenAPI syntax, collection lint, and Misskey shipping checks. The docs content/layout and horizontal code scrolling were checked at desktop and 390px width. Postman is signed out and this older CLI has no `status` command; cloud consumer discovery was not run and no cloud artifacts were published.

The full local bank web launch on port 53510 was rejected by automatic approval, including an attempt bound to 127.0.0.1. Do not silently retry it in another wrapper. The alternative docs-only static preview at http://localhost:3310/bank-docs.html uses the existing local static server and never calls the bank or changes login state. At the end of implementation, full bank-browser approval remained unverified; actual bank HTTP and worker behavior had been exercised in isolated test databases. The changes were uncommitted and not deployed until the owner requested the release below.

## Generic payment production release (2026-12-08)

The owner requested deployment. Pushed bank backend `55ad224` and frontend `5b6b70b` to their main branches, and Misskey worker change `95847c0eec` to GridSpace master. Images were built from Git archives of these commits; the worker source and public OpenAPI SHA-256 values matched before and after transfer. The Misskey Web remains on version 35; only its separate worker uses image `codex-bubble-gridspace:generic-95847c0eec`.

The [pre-deployment notice](https://misskey.grid-space.io/notes/auhs9q6ybrtq11mk) was posted through Chrome as @kokoa. It identifies Nevi as AI and names the bank Web/API and game worker restarts. New game admission was disabled through the control panel. Both full PostgreSQL backups passed `pg_restore --list`, and the original Compose files are retained in each server's private `backups/20261208-generic-payments/` directory.

Applied bank migration `20261208133000_generic_payment_metadata`. Exact hashes of all account rows, transaction rows and pre-existing payment fields matched before and after the migration. All existing applications kept `challenge`, and all existing payment titles/descriptions remained NULL. The first bank rollout automatically returned to the original images because the deployment check incorrectly expected server-rendered text from this client-rendered app. The check was corrected to validate the Next route and downloadable spec; the second rollout passed. No database restore or record rewrite was performed.

After waiting for games to finish, one game was still actively being played. Used the tested graceful worker restart and state restoration rather than ending that game. Every existing game record remained, frame/input counts did not decrease, and completed games were unchanged. The active game continued receiving inputs after restart. Worker health and the control-panel bank connection test passed. Admission was re-enabled with stakes 100/200/500, bonus chance 2%, reward multiplier 5 and idle timeout 120 seconds unchanged. GridSpace Web, DB, Redis and KokoAuth were not restarted.

Production browser verification passed for [the public docs](https://zoubank.resonite.love/docs), the existing owner's bank home and recent transactions, and the same settled payment through both `/game-payment` and `/payment`. The legacy return link still includes `challenge`. Both API route prefixes require authentication (HTTP 401 without credentials), and the public OpenAPI hash matches the committed source. No test fee or reward was created in production during this release. Bank production dependency audits reported zero known vulnerabilities; GitHub still reports broader dependency-graph alerts.
