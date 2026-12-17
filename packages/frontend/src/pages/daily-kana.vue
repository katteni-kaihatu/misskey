<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader>
	<div class="_spacer" :class="$style.spacer" style="--MI_SPACER-w: 530px;">
		<main class="_panel" :class="$style.game">
			<header>
				<div :class="$style.heading">
					<h1><i class="ti ti-sun" aria-hidden="true"></i>{{ t.title }}</h1>
					<time v-if="game" :class="$style.date" :datetime="game.day">{{ puzzleLabel }}</time>
				</div>
				<div>{{ t.lead }}</div>
			</header>
			<div v-if="error" role="alert">
				<p>{{ error }}</p>
				<MkButton inline :disabled="busy" @click="send('show')">{{ t.retry }}</MkButton>
			</div>
			<MkLoading v-if="!game && !error"/>
			<template v-if="game">
				<div v-if="!game.hasWallet" :class="$style.bankNotice">
					<div v-if="!finished">{{ t.noWallet }}</div>
					<a class="_link" href="https://zoubank.resonite.love/login" target="_blank" rel="noopener noreferrer">{{ finished ? t.nextLogin : t.login }} <i class="ti ti-external-link" aria-hidden="true"></i></a>
				</div>
				<div :class="$style.legend">
					<span v-for="(label, symbol) in labels" :key="symbol"><b :data-mark="symbol">{{ symbol }}</b> {{ label }}</span>
				</div>
				<div v-if="game.hints" :class="$style.legend">
					<span v-for="(hint, symbol) in directions" :key="symbol"><i :class="hint.icon" aria-hidden="true"></i> {{ hint.label }}</span>
				</div>
				<div :class="$style.track" aria-live="polite">
					<div v-for="(amount, row) in game.schedule" :key="row" :class="[$style.row, { [$style.current]: !finished && row === game.guesses.length, [$style.won]: game.won && row === game.guesses.length - 1 }]">
						<div :class="$style.prize">
							<small>{{ i18n.tsx._dailyKana.turn({ count: row + 1 }) }}</small>
							<strong v-if="game.hasWallet">{{ amount }}🐘</strong>
						</div>
						<div v-for="index in 5" :key="index" :class="$style.kana" :data-mark="game.marks[row]?.[index - 1]">
							{{ game.guesses[row]?.[index - 1] ?? (game.guesses.length === row ? preview[index - 1] : '') }}
							<i
								v-if="hints[row]?.[index - 1]" :class="[$style.arrow, hints[row][index - 1].icon]"
								role="img" :aria-label="hints[row][index - 1].label" :title="hints[row][index - 1].label"
							></i>
							<small v-if="game.marks[row]">{{ game.marks[row][index - 1] }}</small>
						</div>
					</div>
				</div>
				<div v-if="finished" :class="$style.result" role="status">
					<strong v-if="game.pending">{{ i18n.tsx._dailyKana.waiting({ amount: game.reward }) }}</strong>
					<strong v-else-if="game.reward">{{ i18n.tsx._dailyKana.paid({ amount: game.reward }) }}</strong>
					<strong v-else-if="game.won">{{ t.unpaidWin }}</strong>
					<strong v-else>{{ i18n.tsx._dailyKana.lost({ word: game.answer ?? '' }) }}</strong>
					<MkButton :class="$style.share" primary rounded :disabled="sharing" @click="share"><i class="ti ti-share" aria-hidden="true"></i> {{ i18n.ts.shareWithNote }}</MkButton>
				</div>
				<form v-else :class="$style.form" @submit.prevent="send('guess')">
					<div :class="$style.entry">
						<input ref="field" v-model="word" :class="$style.input" :placeholder="t.input" :aria-label="t.input" autocomplete="off" :readonly="busy" @input="invalid = false"/>
						<MkButton primary :disabled="busy || !ready" :wait="busy" type="submit">{{ t.submit }}</MkButton>
					</div>
					<div v-if="invalid" role="alert" :class="$style.invalid">{{ t.invalid }}</div>
					<div role="group" :aria-label="t.keyboard" :class="$style.keyboard">
						<div v-for="(keys, group) in keyGroups" :key="group" :class="$style.keys">
							<template v-for="(letter, index) in keys" :key="index">
								<span v-if="letter === ' '" aria-hidden="true"></span>
								<button
									v-else type="button" class="_button" :class="$style.key"
									:disabled="busy || preview.length >= 5" :data-mark="used.get(letter)"
									:aria-label="keyLabel(letter)" @click="edit(preview + letter)"
								>
									{{ letter }}<small v-if="used.has(letter)">{{ used.get(letter) }}</small>
								</button>
							</template>
							<template v-if="group === 1">
								<button type="button" class="_button" :class="$style.control" :disabled="busy || !word" @click="edit(preview.slice(0, -1))"><i class="ti ti-backspace" aria-hidden="true"></i> {{ t.erase }}</button>
								<button type="button" class="_button" :class="$style.control" :disabled="busy || !word" @click="edit('')">{{ t.clear }}</button>
							</template>
						</div>
					</div>
				</form>
				<footer>
					{{ t.hint }}<br/>{{ t.daily }}
					<template v-if="game.hasWallet">{{ t.rule }}</template>
					<a v-else class="_link" href="https://auth.resonite.love/" target="_blank" rel="noopener noreferrer">{{ t.linkAccount }}</a>
				</footer>
			</template>
		</main>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue';
import type { Endpoints } from 'misskey-js';
import MkButton from '@/components/MkButton.vue';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';
import { definePage } from '@/page.js';
import { misskeyApi } from '@/utility/misskey-api.js';

const t = i18n.ts._dailyKana;
const keyGroups = [
	['あいうえお', 'かきくけこ', 'さしすせそ', 'たちつてと', 'なにぬねの', 'はひふへほ', 'まみむめも', 'や ゆ よ', 'らりるれろ', 'わ を ん'].join(''),
	['がぎぐげご', 'ざじずぜぞ', 'だぢづでど', 'ばびぶべぼ', 'ぱぴぷぺぽ', 'ぁぃぅぇぉ', 'ゃゅょっ '].join(''),
];
const labels: Record<string, string> = { '◎': t.exact, '△': t.present, '×': t.absent };
const directions: Record<string, { icon: string; label: string; emoji: string }> = {
	'↔': { icon: 'ti ti-arrows-horizontal', label: t.sameVowel, emoji: '↔️' },
	'↕': { icon: 'ti ti-arrows-vertical', label: t.sameColumn, emoji: '↕️' },
};
const game = ref<Endpoints['daily-kana']['res']>();
const puzzleLabel = computed(() => {
	const state = game.value;
	return state ? state.day + ' ' + (state.afternoon ? t.afternoon : t.morning) : '';
});
const nextPuzzle = computed(() => {
	const state = game.value;
	return state ? Date.parse(state.day + 'T00:00:00+09:00') + (state.afternoon ? 24 : 12) * 3600000 : Infinity;
});
const hints = computed(() => game.value?.hints?.map(row => [...row].map(symbol => directions[symbol])) ?? []);
const word = ref('');
const error = ref('');
const busy = ref(false);
const sharing = ref(false);
const invalid = ref(false);
const field = ref<HTMLInputElement>();
const preview = computed(() => word.value.trim().normalize('NFKC').replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 96)));
const ready = computed(() => /^[ぁ-ゖ]{5}$/.test(preview.value));
const finished = computed(() => game.value && (game.value.won || game.value.guesses.length === game.value.schedule.length));
const used = computed(() => {
	const letters = new Map<string, string>();
	const state = game.value;
	state?.guesses.forEach((guess, row) => {
		[...guess].forEach((letter, index) => {
			const mark = state.marks[row][index];
			if ('×△◎'.indexOf(mark) > '×△◎'.indexOf(letters.get(letter) ?? '?')) letters.set(letter, mark);
		});
	});
	return letters;
});

function keyLabel(letter: string): string {
	const mark = used.value.get(letter);
	return mark ? letter + ' ' + labels[mark] : letter;
}

function edit(value: string) {
	word.value = value;
	invalid.value = false;
}

async function share() {
	const state = game.value;
	if (!state || !finished.value || sharing.value) return;

	const score = `${state.won ? state.marks.length : 'X'}/${state.schedule.length}`;
	const prize = state.reward && !state.pending ? ` ${state.reward}🐘` : '';
	const grid = state.marks.map((row, rowIndex) => [...row].map((mark, column) => {
		if (mark === '◎') return '🟩';
		if (mark === '△') return '🟨';
		return hints.value[rowIndex]?.[column]?.emoji ?? '⬜';
	}).join('')).join('\n');
	const initialText = `#${t.title} ${puzzleLabel.value} ${score}${prize}\n\n${grid}\n\n${window.location.origin}/daily-kana`;
	sharing.value = true;
	try {
		await os.post({ initialText, instant: true });
	} finally {
		sharing.value = false;
	}
}

async function send(action: 'show' | 'guess') {
	if (busy.value || (action === 'guess' && !ready.value)) return;
	const typing = field.value === window.document.activeElement;
	busy.value = true;
	error.value = '';
	try {
		const before = game.value;
		const result = await misskeyApi('daily-kana', {
			action, id: before?.id, turn: before?.guesses.length, word: action === 'guess' ? word.value.trim() : undefined,
		});
		game.value = result;
		invalid.value = result.invalid;
		if (before?.id !== result.id || (action === 'guess' && !result.invalid) || finished.value) word.value = '';
	} catch (err) {
		error.value = (err as { code?: string }).code === 'KANA_LINK_REQUIRED' ? t.link : t.unavailable;
	} finally {
		busy.value = false;
	}
	if (action === 'guess' && typing) {
		await nextTick();
		field.value?.focus();
		field.value?.select();
	}
}

function refreshOnFocus() {
	if (Date.now() >= nextPuzzle.value || (game.value && !game.value.hasWallet && !finished.value)) void send('show');
}

let timer: number;
onMounted(() => {
	void send('show');
	window.addEventListener('focus', refreshOnFocus);
	timer = window.setInterval(() => {
		if (game.value?.pending || Date.now() >= nextPuzzle.value) void send('show');
	}, 10000);
});
onUnmounted(() => {
	window.removeEventListener('focus', refreshOnFocus);
	window.clearInterval(timer);
});

definePage(() => ({ title: t.title, icon: 'ti ti-sun' }));
</script>

<style lang="scss" module>
.game {
	display: grid;
	gap: 10px;
	padding: 14px 20px;
	text-align: center;
	background: radial-gradient(ellipse at top, var(--MI_THEME-accentedBg), transparent 50%), var(--MI_THEME-panel);

	h1 {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		margin: 0;
		letter-spacing: .08em;
		font-size: 1.32em;

		i { color: var(--MI_THEME-warn); }
	}

	footer, .date { font-size: .84em; line-height: 1.8; color: var(--MI_THEME-fg); }

	[data-mark="◎"] { background: var(--MI_THEME-accent); color: var(--MI_THEME-fgOnAccent); }
	[data-mark="△"] { background: color-mix(in srgb, var(--MI_THEME-warn) 25%, var(--MI_THEME-panel)); color: var(--MI_THEME-fg); }
	[data-mark="×"] { background: var(--MI_THEME-buttonBg); }
}

.heading { display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: center; justify-content: center; margin-bottom: 4px; }
.date { letter-spacing: .05em; font-variant-numeric: tabular-nums; }
.bankNotice {
	padding: 7px 10px;
	border-radius: var(--MI-radius);
	font-size: .86em;
	line-height: 1.6;
	background: var(--MI_THEME-accentedBg);
	text-wrap: balance;
}
.legend {
	display: flex;
	align-items: center;
	justify-content: center;
	flex-wrap: wrap;
	gap: 6px 12px;
	font-size: .84em;

	b { display: inline-block; padding: 2px 4px; border-radius: 5px; }
	i { font-size: 1.2em; vertical-align: middle; }
	& + .legend { margin-top: -4px; }
}

.track { display: grid; gap: 1px; }
.row {
	display: grid;
	grid-template-columns: 1.36fr repeat(5, 1fr);
	align-items: center;
	border-radius: var(--MI-radius);
	gap: clamp(3px, 1vw, 8px);
	padding: 3px;
}
.prize {
	display: grid;
	text-align: start;
	gap: 2px;
	padding-inline-start: 4px;
	font-size: clamp(.78em, 3.6vw, 1em);
	font-variant-numeric: tabular-nums;
	strong { white-space: nowrap; }
}
.kana {
	position: relative;
	display: grid;
	place-items: center;
	height: clamp(38px, 5vh, 50px);
	font-size: 1.35em;
	font-weight: bold;
	border-radius: 14px 14px 14px 4px;
	box-shadow: inset 0 0 0 1px var(--MI_THEME-divider);
	small { position: absolute; bottom: 2px; right: 4px; font-size: .55em; }
	&:has(.arrow) { padding-right: 9px; }
}
.arrow {
	position: absolute;
	top: 2px;
	right: 2px;
	font-size: 15px;
	line-height: 1;
}
.current, .won {
	background: var(--MI_THEME-accentedBg);
	.prize { color: var(--MI_THEME-accent); }
}
.current .kana { background: var(--MI_THEME-panel); box-shadow: inset 0 -2px var(--MI_THEME-accent); }
.form, .keyboard {
	display: grid;
	gap: 10px;
}
.entry {
	display: grid;
	grid-template-columns: minmax(0, 1fr) auto;
	gap: 10px;
	align-items: center;
}
.input {
	padding: 10px;
	min-width: 0;
	color: inherit;
	font-size: 16px;
	text-align: center;
	border: 1px solid var(--MI_THEME-inputBorder);
	border-radius: var(--MI-radius);
	background: var(--MI_THEME-panel);
	&:focus { outline: 2px solid var(--MI_THEME-focus); }
}
.invalid { color: var(--MI_THEME-error); font-size: .9em; }
.result { display: grid; gap: 5px; padding: 12px; background: var(--MI_THEME-accentedBg); border-radius: var(--MI-radius); }
.share { justify-self: center; margin-top: 5px; }
.keyboard {
	width: min(100%, 420px);
	justify-self: center;
	gap: 7px;
}
.keys {
	display: grid;
	grid-template-columns: repeat(10, minmax(0, 1fr));
	gap: clamp(3px, .75vw, 4px);
	grid-auto-flow: column;
	grid-template-rows: repeat(5, auto);
	direction: rtl;
}
.key, .control {
	direction: ltr;
	position: relative;
	display: grid;
	place-items: center;
	min-height: clamp(30px, 3.6vh, 36px);
	font-weight: 600;
	font-size: .96em;
	border-radius: 7px;
	background: var(--MI_THEME-panel);
	box-shadow: inset 0 0 0 1px var(--MI_THEME-inputBorder), 0 2px var(--MI_THEME-divider);
	touch-action: manipulation;
	user-select: none;

	&:focus-visible { outline: 2px solid var(--MI_THEME-focus); }
	&:enabled:active { transform: translateY(2px); box-shadow: inset 0 0 0 2px var(--MI_THEME-accent); }
	&:disabled { cursor: default; }
	@media (hover: hover) {
		&:enabled:hover { outline: 1px solid var(--MI_THEME-accent); }
	}
}
.key {
	&[data-mark="×"] {
		background: color-mix(in srgb, var(--MI_THEME-fg) 18%, var(--MI_THEME-panel));
		color: var(--MI_THEME-fg);
		box-shadow: none;
	}
	&[data-mark="△"] { box-shadow: inset 0 0 0 1px var(--MI_THEME-warn); }
	small { position: absolute; right: 1px; bottom: 0; font-size: 10px; line-height: 1; }
}
.control {
	display: flex;
	grid-column: span 3;
	grid-row: span 2;
	align-items: center;
	justify-content: center;
	gap: 4px;
	background: var(--MI_THEME-buttonBg);
	font-size: .86em;
	&:disabled { opacity: .55; }
}
@media (max-width: 600px) {
	.spacer { --MI_SPACER-max: 8px; }
	.game { padding: 10px 8px; gap: 8px; }
	.row { padding-block: 2px; }
	.kana { height: 37px; }
	.arrow { font-size: 13px; right: 1px; }
	.legend { gap: 4px 7px; font-size: .78em; }
	.form { gap: 7px; }
	.key { min-height: clamp(28px, 3.35vh, 32px); }
}
@container (max-width: 320px) {
	.row { padding-inline: 0; gap: 3px; }
	.kana {
		font-size: 16px;
		border-radius: 10px 10px 10px 4px;
		small { bottom: 1px; right: 2px; font-size: 9px; line-height: 1; }
	}
	.arrow { top: 0; right: 1px; font-size: 12px; }
}
</style>
