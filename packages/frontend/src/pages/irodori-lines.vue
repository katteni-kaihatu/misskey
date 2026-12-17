<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader>
	<main :class="$style.game">
		<h1><img src="/client-assets/irodori-lines/logo.svg" :alt="t.title" width="400" height="116"/></h1>
		<div :class="$style.controls">
			<div :class="$style.tabs">
				<button class="_button" :aria-pressed="daily" :disabled="busy" @click="change(true)">{{ $i ? t.challenge : t.today }}</button>
				<button class="_button" :aria-pressed="!daily" :disabled="busy" @click="change(false)">{{ t.free }}</button>
			</div>
			<button class="_button" :class="$style.help" @click="open('rules')"><i class="ti ti-help-circle" aria-hidden="true"></i>{{ t.rules }}</button>
		</div>
		<div v-if="failure" :class="$style.notice" role="alert">
			{{ failure }}
			<button class="_button _link" :disabled="busy" @click="sync('show')">{{ t.reconnect }}</button>
		</div>
		<div v-else-if="online && !round" :class="$style.wait"><MkLoading/></div>
		<section v-else-if="over && !motion" :class="['_panel', $style.result]">
			<time v-if="daily" :datetime="day">{{ day }}</time>
			<h2>{{ daily ? t.total : t.freeResult }}</h2>
			<div :class="$style.finalScore"><i class="ti ti-trophy-filled" aria-hidden="true"></i>{{ board.score.toLocaleString() }}<small>{{ t.unit }}</small></div>
			<div v-if="board.history.length" :class="$style.parade">
				<span v-for="(color, i) of board.history" :key="i" :class="$style.ball" :style="paint(color)"></span>
			</div>
			<div :class="$style.stats">
				<div><small>{{ t.steps }}</small><strong>{{ board.moves }}</strong></div>
				<div><small>{{ t.cleared }}</small><strong>{{ board.removed }}</strong></div>
				<div><small>{{ t.stars }}</small><strong>×{{ board.bonuses }}</strong></div>
			</div>
			<div v-if="online && round" :class="$style.receipt" aria-live="polite">
				<template v-if="round.reward">
					<small>{{ t.earned }}</small>
					<strong>+{{ round.reward }}🐘</strong>
					<span><i :class="round.pending ? 'ti ti-clock' : 'ti ti-circle-check'" aria-hidden="true"></i> {{ round.pending ? t.pending : t.sent }}</span>
				</template>
				<span v-else>{{ round.hasWallet ? t.noPrize : t.noAccount }}</span>
			</div>
			<div :class="$style.actions">
				<button v-if="$i" class="_button" :class="$style.primary" :disabled="sharing" @click="postResult"><i class="ti ti-pencil" aria-hidden="true"></i> {{ t.shareNote }}</button>
				<button v-else class="_button" @click="share"><i class="ti ti-copy" aria-hidden="true"></i> {{ t.share }}</button>
				<button class="_button" :disabled="busy" @click="daily ? change(false) : restart()">{{ daily ? t.practice : t.retry }}</button>
			</div>
			<p v-if="message" aria-live="polite">{{ message }}</p>
		</section>
		<template v-else>
			<div :class="$style.stats">
				<div><small>{{ t.score }}</small><strong>{{ board.score.toLocaleString() }}</strong></div>
				<div>
					<small>{{ t.next }}</small>
					<div :class="$style.next">
						<span v-for="(color, i) of board.next" :key="i" role="img" :aria-label="colors[color - 1]" :class="$style.ball" :style="paint(color)"></span>
					</div>
				</div>
				<div><small><i class="ti ti-trophy" aria-hidden="true"></i> {{ t.best }}</small><strong>{{ best.toLocaleString() }}</strong></div>
			</div>
			<div :class="$style.frame">
				<div ref="grid" :class="$style.tray" role="group" :aria-label="t.board" @keydown="navigate" @pointerleave="hover = -1">
					<button
						v-for="(color, i) in shown" :key="i" type="button" class="_button" :class="$style.tile"
						:aria-label="label(i, color)" :aria-pressed="selected === i" :aria-disabled="busy || over"
						:tabindex="focus === i ? 0 : -1" :data-target="routesTo[i] >= 0 || undefined" :data-path="trace.has(i) || undefined"
						:data-star="board.star === i || undefined" :data-pop="popping.includes(i) || undefined" :data-new="arrivals.includes(i) || undefined"
						@focus="focus = i" @pointerenter="hover = i" @click="tap(i)"
					>
						<i v-if="board.star === i" class="ti ti-star-filled" aria-hidden="true"></i>
						<span v-if="color" :key="color" :class="$style.ball" :style="paint(color)"></span>
					</button>
				</div>
			</div>
			<template v-if="online && round">
				<div v-if="round.hasWallet" :class="$style.reward">
					<div><strong>{{ t.progress }} {{ round.reward }}🐘</strong><span>{{ round.reward >= 600 ? t.full : i18n.tsx._irodori.target({ points: 40 - board.score % 40 }) }}</span></div>
					<div aria-hidden="true"><span v-for="i in 6" :key="i"><b :style="{ width: Math.max(0, Math.min(100, (board.score - (i - 1) * 40) * 2.5)) + '%' }"></b></span></div>
				</div>
				<a v-else class="_link" :class="$style.notice" href="https://zoubank.resonite.love/login" target="_blank" rel="noopener noreferrer">{{ t.noWallet }}</a>
			</template>
			<small v-else-if="daily" :class="$style.notice">{{ t.guest }}</small>
			<p aria-live="polite" :class="$style.tip">{{ message || (over ? t.over : selected >= 0 ? t.move : board.moves === 0 ? t.lead : t.choose) }}</p>
			<div :class="$style.actions">
				<button v-if="!daily" class="_button" :disabled="!previous || busy" @click="undo"><i class="ti ti-arrow-back-up" aria-hidden="true"></i> {{ t.undo }}</button>
				<button v-if="online" class="_button" :disabled="busy || !board.moves" @click="open('finish')">
					<i class="ti ti-flag" aria-hidden="true"></i> {{ t.finishNow }}
				</button>
				<template v-else>
					<button class="_button" :disabled="busy" @click="open('reset')"><i class="ti ti-refresh" aria-hidden="true"></i> {{ t.restart }}</button>
					<button class="_button" :disabled="busy" @click="share"><i class="ti ti-copy" aria-hidden="true"></i> {{ t.share }}</button>
				</template>
			</div>
		</template>
		<small v-if="saveError">{{ t.saveError }}</small>
		<dialog ref="dialog" :class="$style.dialog" :aria-label="panelTitle">
			<h2>{{ panelTitle }}</h2>
			<template v-if="panel === 'rules'">
				<p>{{ t.route }}</p><p>{{ t.match }}</p><p>{{ t.points }}</p><p>{{ t.finish }}</p><p>{{ t.dailyRule }}</p><p>{{ t.freeRule }}</p>
			</template>
			<p v-else-if="panel === 'finish'">{{ t.finishCheck }}</p>
			<p v-else-if="panel === 'reset'">{{ t.confirm }}</p>
			<p v-else class="_selectable">{{ summary }}</p>
			<div :class="$style.actions">
				<button class="_button" @click="dialog?.close()">{{ panel === 'reset' || panel === 'finish' ? i18n.ts.cancel : i18n.ts.close }}</button>
				<button v-if="panel === 'finish'" class="_button" @click="finishToday">{{ t.finishYes }}</button>
				<button v-if="panel === 'reset'" class="_button" @click="restart">{{ t.retry }}</button>
			</div>
		</dialog>
	</main>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref, shallowRef, useTemplateRef } from 'vue';
import { isBoard, japanDay, play, routes, side, start } from './irodori-game.js';
import type { Board } from './irodori-game.js';
import type { Endpoints } from 'misskey-js';
import { $i } from '@/i.js';
import * as os from '@/os.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';
import { miLocalStorage } from '@/local-storage.js';

const t = i18n.ts._irodori;
const colors = [t.red, t.orange, t.yellow, t.green, t.blue, t.purple, t.pink];
const grid = useTemplateRef('grid');
const dialog = useTemplateRef('dialog');
const panel = ref<'rules' | 'reset' | 'finish' | 'copy'>('rules');
const panelTitle = computed(() => ({ rules: t.rules, reset: t.restart, finish: t.finishNow, copy: t.share })[panel.value]);
const daily = ref(true);
const online = computed(() => daily.value && !!$i);
const sending = ref(false);
const sharing = ref(false);
const failure = ref('');
const round = shallowRef<Endpoints['irodori-lines']['res']>();
const day = ref(japanDay());
const key = computed(() => `irodoriLines:${$i?.id ?? 'guest'}:${daily.value ? 'today' : 'free'}` as const);
const best = ref(0);
const saveError = ref(false);
const board = shallowRef<Board>(load());
const previous = shallowRef<Board>();
const selected = ref(-1);
const hover = ref(-1);
const focus = ref(0);
const message = ref('');
const motion = shallowRef<number[]>();
const popping = shallowRef<number[]>([]);
const arrivals = shallowRef<number[]>([]);
const busy = computed(() => sending.value || !!motion.value);
const shown = computed(() => motion.value ?? board.value.cells);
const over = computed(() => online.value ? !!round.value?.finished : board.value.cells.every(Boolean));
const routesTo = computed(() => routes(board.value.cells, selected.value));
const trace = computed(() => {
	const path = new Set<number>();
	for (let i = hover.value; routesTo.value[i] >= 0; i = routesTo.value[i]) path.add(i);
	return path;
});
const summary = computed(() => {
	const score = i18n.tsx._irodori.result({ score: board.value.score, moves: board.value.moves });
	return '#' + t.title + ' ' + (daily.value ? day.value : t.free) + ' ' + score;
});
let delayed: number | undefined;
let notice: number | undefined;

function fresh() {
	return start(daily.value ? Number(day.value.replaceAll('-', '')) : crypto.getRandomValues(new Uint32Array(1))[0]);
}

function load(): Board {
	best.value = 0;
	try {
		const saved: unknown = miLocalStorage.getItemAsJson(key.value);
		if (saved && typeof saved === 'object' && 'board' in saved && isBoard(saved.board)) {
			if ('best' in saved && typeof saved.best === 'number' && Number.isSafeInteger(saved.best)) best.value = Math.max(0, saved.best);
			if (!online.value && (!daily.value || ('day' in saved && saved.day === day.value))) return saved.board;
		}
	} catch {
		saveError.value = true;
	}
	return fresh();
}

function save() {
	best.value = Math.max(best.value, board.value.score);
	try {
		miLocalStorage.setItemAsJson(key.value, { day: day.value, board: board.value, best: best.value });
		saveError.value = false;
	} catch {
		saveError.value = true;
	}
}

function open(which: typeof panel.value) {
	panel.value = which;
	dialog.value?.showModal();
}

function paint(color: number) {
	return { backgroundPosition: (color - 1) * 100 / 6 + '% 50%' };
}

function label(i: number, color: number) {
	const hintText = !color && selected.value >= 0 ? (routesTo.value[i] >= 0 ? t.reachable : t.unreachable) : '';
	const piece = [color ? colors[color - 1] : t.empty, board.value.star === i ? t.star : '', hintText].filter(Boolean).join(' ');
	return i18n.tsx._irodori.cell({ row: Math.floor(i / side) + 1, column: i % side + 1, piece });
}

function hint(text: string) {
	window.clearTimeout(notice);
	message.value = text;
	if (text) notice = window.setTimeout(() => { message.value = ''; }, 2200);
}

function replace(value: Board) {
	board.value = value;
	previous.value = undefined;
	selected.value = -1;
	arrivals.value = [];
	hint('');
	save();
}

async function sync(action: 'show' | 'move' | 'finish', from?: number, to?: number) {
	if (sending.value || !online.value) return false;
	sending.value = true;
	const before = round.value;
	try {
		const res = await misskeyApi('irodori-lines', {
			action, id: before?.id, turn: before?.board.moves, from, to,
		});
		failure.value = '';
		round.value = res;
		day.value = res.day;
		replace(res.board);
		return res.moved;
	} catch (err) {
		failure.value = (err as { code?: string }).code === 'IRODORI_LINKED' ? t.duplicate : t.unavailable;
		return false;
	} finally {
		sending.value = false;
	}
}

function finishToday() {
	dialog.value?.close();
	void sync('finish');
}

async function postResult() {
	if (!over.value || sharing.value) return;
	const b = board.value;
	const row = b.history.map(c => ['', '🔴', '🟠', '🟡', '🟢', '🔵', '🟣', '🩷'][c]).join('');
	const reward = online.value && round.value?.reward && !round.value.pending ? '　+' + round.value.reward + '🐘' : '';
	const stats = i18n.tsx._irodori.noteStats({ count: b.removed, stars: b.bonuses });
	const title = '#' + t.title + '　' + (daily.value ? day.value : t.free);
	const result = i18n.tsx._irodori.result({ score: b.score, moves: b.moves });
	const initialText = [title, result + reward, stats, row, '', window.location.origin + '/irodori-lines'].join('\n');
	sharing.value = true;
	try {
		await os.post({ initialText, instant: true });
	} finally {
		sharing.value = false;
	}
}

function change(today: boolean) {
	if (busy.value || today === daily.value) return;
	daily.value = today;
	round.value = undefined;
	failure.value = '';
	day.value = japanDay();
	replace(load());
	if (online.value) void sync('show');
}

function restart() {
	if (online.value) return;
	dialog.value?.close();
	replace(fresh());
}

function undo() {
	if (previous.value && !busy.value) replace(previous.value);
}

async function share() {
	try {
		await navigator.clipboard.writeText(summary.value);
		hint(t.copied);
	} catch {
		open('copy');
	}
}

function navigate(event: KeyboardEvent) {
	const delta: Record<string, number> = { ArrowUp: -side, ArrowDown: side, ArrowLeft: -1, ArrowRight: 1 };
	if (event.key === 'Escape') selected.value = -1;
	if (!Object.hasOwn(delta, event.key)) return;
	event.preventDefault();
	const target = focus.value + delta[event.key];
	if (Math.abs(target % side - focus.value % side) > 1) return;
	grid.value?.querySelectorAll('button')[target]?.focus();
}

async function tap(i: number) {
	if (daily.value && day.value !== japanDay()) return checkDate();
	if (busy.value || over.value) return;
	hint('');
	focus.value = i;
	const old = board.value;
	if (old.cells[i]) {
		selected.value = selected.value === i ? -1 : i;
		return;
	}
	const from = selected.value;
	if (from < 0) return hint(t.choose);
	const turn = play(old, from, i);
	if (!turn) return hint(t.blocked);
	selected.value = -1;
	previous.value = daily.value ? undefined : old;
	if (online.value) {
		if (!await sync('move', from, i)) return;
	} else {
		board.value = turn.board;
		save();
	}
	arrivals.value = [];
	const finish = () => {
		motion.value = undefined;
		popping.value = [];
		arrivals.value = turn.added;
		if (turn.cleared.length) hint((turn.bonus ? t.bonus + ' ' : '') + '+' + (turn.board.score - old.score));
		checkDate();
	};
	if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return finish();
	const frame = [...old.cells];
	let n = 0;
	const walk = () => {
		frame[turn.path[n]] = 0;
		n++;
		frame[turn.path[n]] = old.cells[from];
		motion.value = [...frame];
		if (n < turn.path.length - 1) {
			delayed = window.setTimeout(walk, Math.min(44, 350 / turn.path.length));
		} else if (turn.cleared.length) {
			motion.value = turn.beforeClear;
			popping.value = turn.cleared;
			delayed = window.setTimeout(finish, 285);
		} else {
			delayed = window.setTimeout(finish, 65);
		}
	};
	walk();
}

function checkDate() {
	if (!daily.value || busy.value) return;
	if (day.value === japanDay()) {
		if (round.value?.pending) void sync('show');
		return;
	}
	dialog.value?.close();
	if (online.value) {
		void sync('show');
	} else {
		day.value = japanDay();
		replace(load());
	}
}

function focusWindow() {
	if (online.value && !busy.value && (!round.value?.hasWallet || failure.value)) void sync('show');
	else checkDate();
}

let timer: number;
onMounted(() => {
	if (online.value) void sync('show');
	else save();
	window.addEventListener('focus', focusWindow);
	timer = window.setInterval(checkDate, 15000);
});
onUnmounted(() => {
	window.removeEventListener('focus', focusWindow);
	window.clearInterval(timer);
	window.clearTimeout(delayed);
	window.clearTimeout(notice);
});

definePage(() => ({ title: t.title, icon: 'ti ti-circles' }));
</script>

<style lang="scss" module>
.game {
	--rim: color-mix(in srgb, var(--MI_THEME-fg) 48%, var(--MI_THEME-panel));
	--gold: gold;
	--glow: lightcyan;
	container-type: inline-size;
	box-sizing: border-box;
	width: min(100%, clamp(380px, 100dvh - 335px, 510px));
	margin: 0 auto;
	padding: 8px 10px max(18px, env(safe-area-inset-bottom));
	color: var(--MI_THEME-fg);
	font-family: 'Hiragino Maru Gothic ProN', 'Yu Gothic', sans-serif;
	text-align: center;
	touch-action: manipulation;

	h1 { margin: 0 auto 8px; width: min(78%, 310px, 39dvh); }
	h1 img { display: block; width: 100%; height: auto; }
	button { cursor: pointer; font: inherit; }
	button:disabled { opacity: .5; cursor: default; }
	button:focus-visible { outline: 3px solid var(--MI_THEME-focus); outline-offset: 1px; }
}
.controls, .actions, .tabs, .help {
	display: flex;
	align-items: center;
	justify-content: center;
	gap: 5px;
	font-size: 14px;
	font-weight: bold;
}
.controls { justify-content: space-between; }
.tabs {
	gap: 0;
	border-radius: 100px;
	padding: 3px;
	background: var(--MI_THEME-buttonBg);

	button { min-width: 6.4em; padding: 7px 14px; border-radius: inherit; }
	[aria-pressed=true] { color: var(--MI_THEME-fgOnAccent); background: var(--MI_THEME-accent); }
}
.help { padding: 9px; i { font-size: 1.25em; } }
.stats {
	display: grid;
	grid-template-columns: repeat(3, 1fr);
	align-items: center;
	padding: 9px 0;
	background: var(--MI_THEME-panel);
	border: 1px solid var(--MI_THEME-divider);
	border-radius: 18px;
	margin: 10px auto;

	> div + div { border-inline-start: 1px solid var(--MI_THEME-divider); }
	small { display: block; font-size: 12px; font-weight: bold; margin-bottom: 3px; }
	strong { font: 900 clamp(22px, 6cqw, 28px)/30px ui-rounded, system-ui, sans-serif; font-variant-numeric: tabular-nums; }
}
.next {
	display: flex;
	align-items: center;
	justify-content: center;
	gap: 3px;
	height: 30px;
	.ball { width: min(8cqw, 30px); }
}
.frame {
	padding: clamp(5px, 1.6cqw, 8px);
	border-radius: 5cqw;
	background: linear-gradient(145deg, var(--glow), var(--rim) 48%, var(--glow));
	box-shadow: 0 3px 0 var(--rim), 0 7px 15px var(--MI_THEME-divider);
}
.tray {
	display: grid;
	grid-template-columns: repeat(9, 1fr);
	grid-template-rows: repeat(9, 1fr);
	aspect-ratio: 1;
	border-radius: 3.7cqw;
	background: url('/client-assets/irodori-lines/tray.svg') center / cover;
	user-select: none;
	-webkit-tap-highlight-color: transparent;
}
.ball {
	display: block;
	width: 88%;
	aspect-ratio: 1;
	background: url('/client-assets/irodori-lines/marbles.svg') no-repeat;
	background-size: 700% 100%;
	filter: drop-shadow(0 2px 1px color-mix(in srgb, black 32%, transparent));
}
.tile {
	position: relative;
	display: grid;
	place-items: center;
	min-width: 0;
	min-height: 0;
	border-radius: 17%;

	&[data-target]::before {
		content: '';
		position: absolute;
		width: 13%;
		aspect-ratio: 1;
		border-radius: 50%;
		background: var(--glow);
		opacity: .55;
	}
	&[data-path]::before { width: 23%; opacity: 1; }
	&[data-star] {
		background: color-mix(in srgb, var(--gold) 16%, transparent);
		box-shadow: inset 0 0 0 2px var(--gold);
		&::before { display: none; }
		&[data-target] { box-shadow: inset 0 0 0 3px var(--glow); }
		i { position: absolute; font-size: 6cqw; color: var(--gold); filter: drop-shadow(0 1px 3px darkgoldenrod); }
		&:has(.ball) i { z-index: 1; font-size: 3.3cqw; top: 0; right: 0; }
	}
	&:focus-visible { z-index: 1; outline-color: var(--glow); outline-offset: -2px; }
	&[aria-pressed=true] {
		box-shadow: inset 0 0 0 2px var(--glow);
		background: color-mix(in srgb, var(--glow) 26%, transparent);
		.ball { transform: translateY(-8%) scale(1.1); }
	}
}
.tip { font-size: clamp(12px, 3.7cqw, 15px); margin: 16px 0 10px; font-weight: bold; }
.actions {
	flex-wrap: wrap;
	gap: 6px;
	font-size: clamp(12px, 3.6cqw, 14px);
	button { padding: 11px 3cqw; background: var(--MI_THEME-buttonBg); border-radius: 30px; }
	button:hover:enabled { background: var(--MI_THEME-buttonHoverBg); }
}
.wait { min-height: 300px; display: grid; place-items: center; }
.notice { display: block; padding: 10px 4px; font-size: .86em; line-height: 1.6; }
.reward {
	margin: 14px 3px 0;
	font-size: clamp(12px, 3.6cqw, 14px);
	> div { display: flex; align-items: center; justify-content: space-between; gap: 5px; }
	> div:last-child { margin-top: 7px; }
	> div:last-child span { flex: 1; height: 7px; border-radius: 10px; overflow: hidden; background: var(--MI_THEME-buttonBg); }
	b { display: block; height: 100%; background: var(--MI_THEME-accent); }
}
.result {
	margin: 14px auto;
	padding: 26px 4cqw;
	background: radial-gradient(ellipse at top, var(--MI_THEME-accentedBg), transparent 52%), var(--MI_THEME-panel);
	border: 1px solid var(--MI_THEME-divider);
	border-radius: 22px;

	time { font-size: .85em; font-weight: bold; letter-spacing: .08em; }
	h2 { margin: 6px auto; font-size: 1.25em; }
	.stats { margin: 18px 0; border: 0; background: none; }
	.actions { gap: 10px; flex-direction: column; }
	button { width: 100%; padding: 13px; }
	button.primary { color: var(--MI_THEME-fgOnAccent); background: var(--MI_THEME-accent); font-size: 1.12em; }
	button.primary:hover:enabled { background: var(--MI_THEME-accent); filter: brightness(1.08); }
}
.finalScore {
	display: flex;
	align-items: baseline;
	justify-content: center;
	gap: 8px;
	font: 900 15cqw/1.25 ui-rounded, system-ui, sans-serif;
	i { color: var(--MI_THEME-warn); font-size: .65em; }
	small { font-size: .34em; }
}
.parade {
	display: flex;
	gap: 2px;
	justify-content: center;
	margin-top: 10px;
	.ball { width: 8cqw; }
}
.receipt {
	display: grid;
	justify-items: center;
	gap: 5px;
	margin-bottom: 20px;
	padding: 15px;
	border-radius: 16px;
	background: var(--MI_THEME-accentedBg);
	small { font-weight: bold; }
	strong { font: 900 9cqw/1.2 ui-rounded, system-ui, sans-serif; }
	span { font-size: .86em; }
}
.dialog {
	width: min(78vw, 340px);
	padding: 20px;
	color: var(--MI_THEME-fg);
	background: var(--MI_THEME-panel);
	border: 1px solid var(--MI_THEME-divider);
	border-radius: 20px;
	font-size: 14px;
	h2 { font-size: 18px; margin: 0; }
	p { text-align: start; line-height: 1.7; }
	&::backdrop { background: var(--MI_THEME-modalBg); }
}
@media (prefers-reduced-motion: no-preference) {
	.tile[data-new] .ball { animation: appear .26s ease-out; }
	.tile[data-pop] .ball { animation: pop .29s ease-in forwards; }
	.tile[aria-pressed=true] .ball { animation: hop .58s ease-in-out infinite alternate; }
}
@keyframes appear { from { transform: scale(.18); } 70% { transform: scale(1.1); } }
@keyframes pop { 35% { transform: scale(1.18); } to { transform: scale(.25); opacity: 0; } }
@keyframes hop { to { transform: translateY(-18%) scale(1.05); } }
@media (max-height: 730px) {
	.game h1 { width: 185px; margin-bottom: 0; }
	.stats { padding: 5px 0; margin: 6px 0; }
}
</style>
