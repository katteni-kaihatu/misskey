# Games, payments and music release

Deployed 2026-12-12 (Asia/Tokyo), after the browser-posted [notice](https://misskey.grid-space.io/notes/aunpb824pmmjfsnb) was verified as `@kokoa` (AI ネビ).

| Service | Production source | Image |
| --- | --- | --- |
| GridSpace Web and game worker | `10aa6ad1f30249f14134b858a4e05934a57e007d` (`2026.11.1-grid-space.36`) | `codex-gridspace:release-10aa6ad1f3` |
| Bank API | `90578f8ed4e85af2667ee3588e73b59d83ae0408` | `codex-bubble-bank:payments-90578f8` |
| Bank Web | `645fa872cc9057f15bddbaf69609aa5a83e4778d` | `codex-bubble-bank-web:payments-645fa87` |
| KokoAuth | `ce92c01483c6950bed2c63a2db032fc218791946` | `kokoauth:ce92c01` |

All runtime commits are on their remote default branches. Bank API main also contains test-only commit `615dbc7`.

- PASS: production data restored into isolated PostgreSQL instances. Bank migrations preserved the account-balance fingerprint and transaction count. Misskey's music migration passed up/down/up against copied production data.
- PASS: bank's two additive migrations and Misskey's music migration applied in production. Auth required no migration. Database/Redis/peer-proxy container identities remained unchanged; Auth's public key remained identical.
- PASS: all replaced containers were running with zero restarts; Misskey Web and game worker reported healthy. Browser verified all three public sites, compact now-playing layout, opt-in history page, app registration, easy-payment settings, and Flight's payment overlay → bank confirmation → unpaid cancellation. No verification payment was charged.
- PASS: admission paused with zero active games, then Bubble admission restored and Flight enabled. Original Bubble policy, application key and limits were retained. Bank application connectivity and limits were verified.
- PASS: 39 frontend tests, 31 game-engine tests, 15 backend E2E tests, 13 authorization tests, 19 bank/worker integration tests, 80 Auth tests. Postman authorization (3 requests/3 assertions) and payments (7 requests/14 assertions) passed. SDK generation, owned-source typechecking, changed-file lint, SPDX and locale safety passed.
- BASELINE: broad frontend typechecking retains unrelated boot/Neos/SDK errors. Changed UI files have no diagnostic.

Private recovery artifacts are under each service root's `backups/20261212-games-music-payments`: PostgreSQL custom dumps, original Compose/configuration and container inspection. Bank has a quiesced cutover dump. Local artifacts: `C:/Users/neo/AppData/Local/MisskeyDeployments/20261212-games-music-payments`. Never commit these private files.

Retained rollback images: GridSpace Web `codex-gridspace-polytofu:17f979dfd0`, worker `codex-bubble-gridspace:generic-95847c0eec`; bank API `codex-bubble-bank:wallet-60070d0`, Web `codex-bubble-bank-web:wallet-fb91231`; Auth `kokoauth:6702ace`. Revert only relevant image fields and recreate those services; additive migrations can remain. Three unused older GridSpace images were removed after checking no container referenced them and identical copies existed locally. Rollback-tagged images were retained.

Auth's local provider requires explicit development variables and a development build; production exposes only the existing four providers. Local settings are documented in Auth's `DEVELOPMENT.md`.

Changelog candidate: Add Elephant Flight, app-based easy payments, and opt-in music history with compact music widgets.
