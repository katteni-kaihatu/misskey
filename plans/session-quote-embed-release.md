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
