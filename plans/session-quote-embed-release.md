# Session embed and quote release

Released to `https://misskey.grid-space.io` on 2026-12-03 (Asia/Tokyo).

| Item | Value |
| --- | --- |
| Version | `2026.11.1-grid-space.12` |
| Deployed source and image revision | `4c4c01b6ce4a2f1911f0ee5deb48c589bf0ea8ae` |
| Previous version | `2026.11.1-grid-space.11` |
| Pre-deployment browser announcement | https://misskey.grid-space.io/notes/auatmbwwotwr2obu |

Ended or unavailable Resonite sessions and XRift instance rooms now use compact cards while retaining a small button to open the original link. Quotes with the author's own content can be placed in the ordinary timeline and exactly one channel together. A viewer without access to a native quoted note sees a private-note placeholder while the author's comment remains visible. Source and destination channel external-renote restrictions remain enforced.

Focused validation passed: 62 backend unit cases, 67 frontend unit cases, and four selected backend HTTP/DB E2E cases. Changed-file ESLint, SPDX, locale safety and whitespace checks passed. The Linux/amd64 production image built from the committed Git archive, and its packaged and built versions and OCI revision matched the source. The isolated import probe reached application bootstrap; its database connection refusal was expected because the probe had no network. The wider frontend unit run passed 994/996 cases; the two failures in `note-article.test.ts` are unrelated existing fixture errors. Package-wide frontend and backend typechecking retain previously recorded baseline diagnostics; neither is claimed as passing.

Before switching, the existing healthy `.11` runtime was checked, its image was tagged `session-quotes-rollback-g:20261203`, and its Compose file was retained at `/home/neo/misskey/backups/20261203-session-quotes/compose-before.yaml`. A consistent online PostgreSQL custom dump, globals and configuration archive were stored privately at `C:/Users/neo/AppData/Local/MisskeyDeployments/20261203-session-quotes`. The 96,750,997-byte database dump was completely decoded by `pg_restore`; its SHA-256 is `03ec8b0dd490384a5a535bcbd03856a4a4f6be3348485b9afd4f14e78ab8894b`. No schema, Redis, external object storage or other site was changed.

After the browser announcement from `@kokoa` was verified, only the GridSpace `web` service was restarted. The new container is healthy with zero restarts. Public `/api/meta` returns `.12` with Multi Note and peer support enabled, `/healthz` returns HTTP 200, and the announcement remains readable as a local-only public note. The production browser loaded `.12`; a quote composer for the reported note offered both ordinary posting and selectable channels and showed the combined-destination summary. Read-only browser checks of [an unavailable Resonite session](https://misskey.grid-space.io/notes/au89nwzby7c01av3) and [an unavailable XRift instance](https://misskey.grid-space.io/notes/au8bls7qy7c01hfr) showed compact cards without the former empty visual region, with the original-link buttons still present. No production test quote was submitted.

The deployed revision was pushed to GridSpace `master` before rollout. Resonite.love was not part of this release; its remote `master` was `bdcb9c72d6c872d344d55d8e2cef2159c448a14b` at the final check.

Changelog candidate (not edited): 終了・非公開の Resonite / XRift セッション埋め込みをコンパクトにし、コメント付き引用を通常投稿とチャンネルに同時掲載できるようにしました。

## Channel quote notification follow-up

The [channel quote notification report](https://misskey.grid-space.io/notes/auad98pbotwr1yb5) exposed two paths that did not notify the local source author: placement-reference quotes have no `renoteId`, and Multi Note creation intentionally skips the legacy notification manager without adding quote or renote recipients to its dispatch path. The fix resolves local placement references to their source note and adds readable, non-self recipients to the idempotent Multi Note notification dispatch. Legacy channel reference quotes and reference-only renotes are covered as well. Notification preferences, mutes and the recipient's ability to read the new note still apply. Missing historical notifications were not backfilled.

GridSpace `2026.11.1-grid-space.13` was released on 2026-12-03 (Asia/Tokyo) from `5a744187364857130dd6cdabcd714258ac1e3517`, after a [browser-verified announcement from `@kokoa`](https://misskey.grid-space.io/notes/auaunx4h8lkf02mq). The announcement named AI Nebi, explained the notification behavior and Web restart, and was posted as a local-only public note before switching. Only the GridSpace `web` service was restarted; Resonite.love `master` remained at `bdcb9c72d6c872d344d55d8e2cef2159c448a14b`.

The 14 focused backend tests passed against isolated PostgreSQL and Redis containers, including legacy channel reference quotes, Multi Note reference quotes, combined ordinary-plus-channel native quotes, reference-only renotes, and persistent notification receipts. Backend source TypeScript, changed-file ESLint, SPDX, locale safety and whitespace checks passed. The wider backend test TypeScript project retains existing unrelated diagnostics; no new source diagnostic was reported. The production Linux/amd64 image matched the full committed revision and `.13` in both packaged and built metadata; its archive SHA-256 was `65275dc5470771d8ebd6c8c83d55b02af24bcbe1b081189926f95a8d47d4558e`.

Before switching, the healthy `.12` image was tagged `channel-quote-notify-rollback-g:20261203`, and Compose, configuration and PostgreSQL globals were retained under `/home/neo/misskey/backups/20261203-channel-quote-notifications`. The consistent PostgreSQL custom dump is 89,134,163 bytes, SHA-256 `7ed8bf4ee7557f083f21333eb61708d6182a212462325731f02b4ebe9c82c916`; `pg_restore` decoded the complete archive successfully. A private local copy is at `C:/Users/neo/AppData/Local/MisskeyDeployments/20261203-channel-quote-notifications`. After switching, `/api/meta` returned `.13`, `/healthz` returned HTTP 200, and the Web container was healthy with zero restarts. Production posting was not used as a test; the end-to-end notification behavior was verified in the isolated integration test.

Changelog candidate (not edited): チャンネルへの引用・リノートで、ぐりすぺ内の元ノートの投稿者へ通知が届かない問題を修正しました。
