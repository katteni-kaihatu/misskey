# Elephant flight

The games page offers a paid flight game and a free practice mode. Difficulty follows the configured stake tiers (easy, normal, hard), and the control panel sets the reward per gate and maximum payout. Paid games use the same bank application and one-off/easy-payment approval flow as Bubble Challenge.

Physics and input response run entirely in the browser. During play, a lightweight request every 15 seconds keeps the session alive; it does not upload inputs or synchronize physics. At finish, the browser sends its frame count and flap log once. The worker checks the bounded log using the same seeded simulation and derives the reward, rather than treating a claimed score as authoritative. This is a basic integrity check, not a bot-detection system.

Gate layouts, fixed-step collision calculations and difficulty progression are shared in `packages/misskey-bubble-game/src/flight.ts`. Seeds are disclosed only after payment. Pausing a confirmation dialog stops local simulation time. A disconnected tab can finish using its local input log after reconnecting. If the tab is lost without a final log, only an already verified result can be settled. Existing unverified development flights are refunded during worker recovery.

The result includes difficulty and can share the final Canvas screenshot as a Drive attachment. Recent public results exclude suspended users and expose only the display user, fee, score, difficulty and payout.

Bank requests, payment references and settlement intents remain idempotent. Existing Bubble Challenge sessions keep their captured version and reward terms. Consent links retain their request reference while valid, and a definitively expired request can be replaced without changing or paying the original payment twice.

Changelog candidate: Add Elephant Flight, bank easy-payment integration, and opt-in music history with compact listening widgets.
