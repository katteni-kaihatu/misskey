# ことば日和

Open `/daily-kana` from Misskey Games. A new shared five-kana puzzle starts at 00:00 and 12:00 JST. Each has six attempts paying 600, 500, 400, 300, 200 or 100 🐘 on success with a linked wallet, up to 1,200 🐘 per day. Missing all six pays nothing. Shared notes show 午前 or 午後 under the same hashtag. The server normalizes katakana and decomposed kana. Invalid and repeated guesses cost no turns.

Players without a linked wallet can still solve and share. The server checks for a wallet when they return or guess, and binds the first verified account for the rest of the round. A win without a wallet is final and pays nothing, even if the player links later. Service failures are retryable and do not consume guesses.

Gray tiles can show a hint for the answer at that position. ↔ means the same vowel (り and し), and ↕ means the same vertical kana column (だ and で). Voiced, semi-voiced and small kana have separate columns. Neither っ nor ん gives a hint. The server derives hints from recorded guesses. Shared notes use ↔️ and ↕️ for these hints and ⬜ for a miss without a hint. Matches stay 🟩 and misplaced kana stay 🟨.

## Local preview

Use Node 24.23.0, the pinned pnpm version and Docker. Pass the path to the zoubank-backend checkout with idempotent transfers. Run the following from this Misskey checkout in PowerShell. For a fresh checkout, install dependencies and build once.

```powershell
$bank = 'C:/Users/neo/GitHub/zoubank-backend'
npm --prefix $bank ci
npm --prefix $bank run build
pnpm install --frozen-lockfile
pnpm build
```

Start or restart the preview after stopping the previous launcher. On machines managed by Volta, use `volta run --node 24.23.0` before each node or pnpm command.

```powershell
node scripts/kana-local.mjs C:/Users/neo/GitHub/zoubank-backend
```

- Open http://127.0.0.1:3218/daily-kana and sign in with the two lines under the URL in `.config/kana-login.txt`. The launcher generates this local-only login. Keep the ignored configuration files private.
- The preview binds to loopback. It runs Misskey, the actual bank API (53518), a local KokoAuth lookup fixture (53418), PostgreSQL (55448) and Redis (56348). The fixture maps only the local test account. No external OAuth, production credentials or production wallet are needed.
- The launcher initializes or reuses its own Docker containers and databases, applies migrations and prints the local balance URL. The database trusts connections on the local machine. Use on an isolated development machine only.
- Local rounds follow the same half-day limit as production. Start with KANA_LOCAL_NO_WALLET=1 to simulate an unlinked player on a new puzzle. Run node scripts/kana-local-test.mjs to check the local endpoint without using an attempt.
- Stop the foreground launcher with Ctrl+C. Stop its databases with `docker stop kana-local-pg kana-local-redis`. These commands keep the local data.

## Configuration outside the preview

1. Install the bank migration and idempotent `POST /transaction` first. An old bank ignores the new field and can double-pay on retries. Stop the old game and reconcile any pending payouts against the old ledger before switching.
2. Apply the Misskey migration and configure `KANA_BANK_URL` (bank API base including /api when applicable), `KANA_AUTH_URL` (KokoAuth origin), `KANA_TRANSFER_KEY` (a server-only account key with just `transfer:write` on the game's BOT wallet) and `KANA_PUZZLE_SEED` (independent random secret shared by all workers). Roll out answer or seed changes at a JST day boundary.
3. Uniqueness by user or linked identity applies separately to each (day, afternoon) pair. Existing puzzles retain their original date and become morning rounds. Misskey computes the amount and commits a pending payout before sending it. Every retry uses the same `kana:<round UUID>` idempotency key and sender. The bank returns the original transaction number. Monitor outstanding rows with `SELECT id, day, afternoon FROM kana_round WHERE pending`. Correct bank configuration or account problems before retrying. Never issue a separate manual credit for an uncertain response.

Drain pending payouts and stop the old workers before switching APIs. The game binds the receiving wallet ID and enforces one round per wallet per puzzle, including across identity aliases. The migrations refuse rollback if it would discard wallet bindings or afternoon rounds. Keep the new schema and bank support once noon play starts. An older game server cannot distinguish the two rounds.

Rollback of the optional-wallet migration requires an empty set of unlinked rounds. PostgreSQL refuses to restore the old NOT NULL constraint if any remain. Preserve those rounds before reverting.

## Dictionary

The hand-selected answer list lives in `packages/backend/src/core/kana/answers.ts`. A keyed shuffle chooses each word once per cycle. The accepted guesses combine all answers with readings from [UniDic 2.1.2](https://clrd.ninjal.ac.jp/unidic/back_number.html). Small kana count separately. Long vowel marks are excluded. Retain the adjacent UniDic.BSD and UniDic.AUTHORS notices when distributing the dictionary.
