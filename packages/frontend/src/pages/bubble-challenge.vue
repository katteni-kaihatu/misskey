<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->
<template>
<div class="_spacer" style="--MI_SPACER-w: 800px;">
	<div :class="$style.root" class="_gaps_s">
		<MkInfo v-if="error" warn>{{ error }} {{ i18n.ts._bubbleChallenge.reconnectHint }} <MkButton @click="newGame">{{ i18n.ts._bubbleChallenge.newGame }}</MkButton></MkInfo>
		<template v-if="!session">
			<div class="_woodenFrame"><div class="_woodenFrameInner" :class="$style.title"><img src="/client-assets/drop-and-fusion/logo.png" alt="Bubble Game"/><h2>🐘 {{ i18n.ts._bubbleChallenge.title }}</h2></div></div>
			<div v-if="settings" class="_woodenFrame">
				<div class="_woodenFrameInner" :class="$style.content">
					<div class="_gaps_s">
						<div>{{ i18n.ts._bubbleChallenge.stake }}</div>
						<div class="_buttonsCenter"><MkButton v-for="amount in settings.stakes" :key="amount" :primary="stake === amount" rounded @click="stake = amount">{{ amount.toLocaleString() }}🐘</MkButton></div>
						<MkButton primary rounded :disabled="busy || !enabled" @click="join">{{ i18n.ts._bubbleChallenge.join }}</MkButton>
						<MkInfo v-if="!enabled">{{ i18n.ts._bubbleChallenge.preparing }}</MkInfo>
						<div>{{ i18n.ts._bubbleChallenge.totalLimit }}: {{ (stake * settings.rewardMultiplier + Math.floor(stake * settings.fragmentPercent / 100)).toLocaleString() }}🐘</div>
					</div>
				</div>
			</div>
			<div class="_woodenFrame">
				<div class="_woodenFrameInner" :class="$style.content">
					<p>{{ i18n.ts._bubbleChallenge.rules }}</p>
					<p>{{ i18n.ts._bubbleChallenge.multiplier }}: {{ settings?.rewardMultiplier }}</p>
					<p>{{ i18n.ts._bubbleChallenge.fragmentPercent }}: {{ settings?.fragmentPercent }}%</p>
					<p>{{ i18n.ts._bubbleChallenge.fragmentRule }} ({{ settings?.fragmentEvery }})</p>
					<p>{{ i18n.ts._bubbleChallenge.payoutHint }}</p><p>{{ i18n.ts._bubbleChallenge.idleHint }}</p>
					<MkA to="/bubble-game" class="_link">{{ i18n.ts.bubbleGame }}</MkA>
				</div>
			</div>
		</template>
		<template v-else-if="session.phase === 'pending' || session.phase === 'expired'">
			<div class="_woodenFrame"><div class="_woodenFrameInner _gaps_s"><b>{{ session.phase === 'expired' ? i18n.ts._bubbleChallenge.expired : i18n.ts._bubbleChallenge.pending }}</b><div>{{ i18n.ts._bubbleChallenge.stake }}: {{ session.stake }}🐘</div><a v-if="session.paymentUrl" :href="session.paymentUrl" class="_button _buttonPrimary" :class="$style.paymentLink">{{ i18n.ts._bubbleChallenge.pay }}</a><MkButton v-if="session.phase === 'expired'" @click="newGame">{{ i18n.ts._bubbleChallenge.newGame }}</MkButton><MkButton v-else :disabled="busy" @click="refresh">{{ i18n.ts.reload }}</MkButton></div></div>
		</template>
		<template v-else>
			<div :class="$style.header">
				<div class="_woodenFrame"><div class="_woodenFrameInner"><b>{{ i18n.ts._bubbleChallenge.title }}</b><div>NORMAL / {{ session.stake }}🐘</div></div></div>
				<div class="_woodenFrame" :class="$style.hold"><div class="_woodenFrameInner"><MkButton small :disabled="session.phase !== 'playing' || inputBusy" @click="input('hold')">{{ i18n.ts._bubbleGame.hold }}</MkButton><img v-if="session.hold" :src="texture(session.hold)" alt=""/></div><div class="_woodenFrameInner"><img v-for="(level, index) in session.next.slice(1)" :key="index" :src="texture(level)" alt=""/></div></div>
			</div>
			<div class="_woodenFrame"><div class="_woodenFrameInner"><div :class="$style.earned"><div>{{ i18n.ts._bubbleChallenge.earned }}<strong>{{ session.earned.toLocaleString() }}🐘</strong></div><div>{{ i18n.ts._bubbleChallenge.net }}<b>{{ net }}</b></div></div><div :class="$style.breakdown"><span>{{ i18n.ts._bubbleChallenge.annihilations }} {{ session.annihilations }} / {{ session.rewardMultiplier }}</span><span>{{ i18n.ts._bubbleChallenge.fragments }} {{ session.fragments }} / {{ session.fragmentCap }}🐘</span></div><div v-if="session.annihilations >= session.rewardMultiplier">{{ i18n.ts._bubbleChallenge.reached }}</div></div></div>
			<div :class="$style.board">
				<button ref="board" class="_button" :class="$style.boardButton" :disabled="session.phase !== 'playing'" :aria-label="i18n.ts._bubbleChallenge.title" @pointermove="move" @pointerdown="move" @click="input('drop')" @keydown.left.prevent="dropX = Math.max(25, dropX - 20)" @keydown.right.prevent="dropX = Math.min(425, dropX + 20)">
					<img :src="store.s.darkMode ? '/client-assets/drop-and-fusion/frame-dark.svg' : '/client-assets/drop-and-fusion/frame-light.svg'" alt=""/>
					<canvas ref="canvas" width="450" height="600"></canvas>
					<img v-if="session.phase === 'playing' && session.next[0]" :src="texture(session.next[0])" :class="$style.dropper" :style="{ left: `${dropX / 4.5}%`, width: `${size(session.next[0]) / 4.5}%` }" alt=""/>
				</button>
				<div v-if="session.phase !== 'playing'" :class="$style.gameOver" role="status"><img src="/client-assets/drop-and-fusion/gameover.png" alt="GAME OVER"/><strong>{{ session.earned.toLocaleString() }}🐘</strong><div>{{ net }}</div><div>{{ i18n.ts._bubbleGame._score.score }}: {{ session.score.toLocaleString() }}pt</div><div>{{ i18n.ts._bubbleGame._score.maxChain }}: {{ session.maxCombo }}</div></div>
			</div>
			<div v-if="session.phase !== 'playing'" class="_woodenFrame"><div class="_woodenFrameInner _gaps_s"><div>{{ settlementText }}</div><div>{{ i18n.ts._bubbleChallenge.stake }}: −{{ session.stake }}🐘</div><div>{{ i18n.ts._bubbleChallenge.net }}: {{ net }}</div><div class="_buttonsCenter"><MkButton rounded primary :disabled="!terminal" @click="newGame">{{ i18n.ts._bubbleChallenge.newGame }}</MkButton><MkButton rounded :disabled="!terminal" @click="share">{{ i18n.ts._bubbleChallenge.share }}</MkButton></div></div></div>
			<div class="_woodenFrame"><div class="_woodenFrameInner" :class="$style.score"><span>{{ i18n.ts._bubbleGame._score.score }}: {{ session.score.toLocaleString() }}pt</span><MkSwitch v-model="muted">{{ i18n.ts.mute }}</MkSwitch></div></div>
			<div class="_woodenFrame"><div class="_woodenFrameInner"><div>FUSION RECIPE</div><div :class="$style.recipe"><template v-for="level in 10" :key="level"><img :src="texture(level)" alt=""/><i v-if="level < 10" class="ti ti-arrow-big-right" aria-hidden="true"></i></template></div></div></div>
			<div v-if="session.phase === 'playing'" class="_woodenFrame"><div class="_woodenFrameInner _gaps_s"><div>{{ i18n.ts._bubbleChallenge.payoutHint }}</div><MkButton rounded :disabled="busy" @click="finish">{{ i18n.ts._bubbleChallenge.finish }}</MkButton></div></div>
		</template>
	</div>
</div>
</template>
<script lang="ts" setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import type { entities } from 'misskey-js';
import MkButton from '@/components/MkButton.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import MkInfo from '@/components/MkInfo.vue';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import { store } from '@/store.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import * as os from '@/os.js';
import { definePage } from '@/page.js';

type Reply = entities.BubbleGameChallengeResponse;
const session = ref<Reply['session']>(null);
const settings = ref<Reply['settings'] | null>(null);
const enabled = ref(false);
const stake = ref(200);
const busy = ref(false);
const inputBusy = ref(false);
const error = ref('');
const muted = ref(true);
const canvas = ref<HTMLCanvasElement>();
const board = ref<HTMLButtonElement>();
const dropX = ref(225);
const terminal = computed(() => session.value?.phase === 'settled' || session.value?.phase === 'refunded' || session.value?.phase === 'expired');
const net = computed(() => { const amount = (session.value?.earned ?? 0) - (session.value?.stake ?? 0); return `${amount > 0 ? '+' : ''}${amount.toLocaleString()}🐘`; });
const settlementText = computed(() => session.value?.phase === 'refunded' ? i18n.ts._bubbleChallenge.refunded : terminal.value ? i18n.ts._bubbleChallenge.settled : i18n.ts._bubbleChallenge.settling);
const storageKey = `bubble-challenge:${$i!.id}`;
const names = ['heart_suit', 'smiling_face_with_hearts', 'grinning_squinting_face', 'smiling_face_with_sunglasses', 'face_with_open_mouth', 'pleading_face', 'zany_face', 'cold_face', 'face_with_symbols_on_mouth', 'exploding_head'];
const texture = (level: number) => `/client-assets/drop-and-fusion/normal_monos/${names[level - 1]}.png`;
const size = (level: number) => 32 * 1.25 ** (level - 1) * 1.12;
let images: HTMLImageElement[] = [];
let disposed = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let animation = 0;
let bgm: HTMLAudioElement | null = null;
let previous: Reply['session'] = null;
let receivedAt = 0;
let generation = 0;
const phaseRank: Record<string, number> = { pending: 0, playing: 1, settling: 2, refunding: 2, settled: 3, refunded: 3, expired: 3 };

function apply(result: Reply) {
	settings.value = result.settings;
	enabled.value = result.enabled;
	if (result.session && session.value?.id === result.session.id) {
		if (phaseRank[result.session.phase] < phaseRank[session.value.phase]) return;
		if (phaseRank[result.session.phase] === phaseRank[session.value.phase] && (result.session.frame < session.value.frame || result.session.sequence < session.value.sequence)) return;
	}
	previous = session.value;
	session.value = result.session;
	receivedAt = performance.now();
	if (session.value) localStorage.setItem(storageKey, session.value.id);
	if (!result.settings.stakes.includes(stake.value)) stake.value = result.settings.stakes[0];
}

async function refresh() {
	if (busy.value || disposed) return;
	busy.value = true;
	const requestGeneration = generation;
	try {
		const id = session.value?.id ?? new URLSearchParams(window.location.search).get('challenge') ?? localStorage.getItem(storageKey);
		const result = await misskeyApi('bubble-game/challenge', id ? { action: 'poll', id } : { action: 'config' });
		if (requestGeneration !== generation || disposed) return;
		apply(result);
		error.value = '';
	} catch (e) { if (requestGeneration === generation) error.value = e instanceof Error ? e.message : String((e as { message?: string }).message ?? i18n.ts._bubbleChallenge.synchronizing); } finally { busy.value = false; }
}

async function loop() {
	const loopGeneration = generation;
	await refresh();
	if (!disposed && loopGeneration === generation && !terminal.value) timer = window.setTimeout(() => { void loop(); }, session.value?.phase === 'playing' ? 100 : 1500);
}

async function join() {
	if (busy.value || !enabled.value) return;
	busy.value = true;
	const requestGeneration = generation;
	try { const result = await os.apiWithDialog('bubble-game/challenge', { action: 'create', stake: stake.value }); if (requestGeneration === generation && !disposed) apply(result); } finally { busy.value = false; }
}

async function input(operation: 'drop' | 'hold') {
	if (inputBusy.value || session.value?.phase !== 'playing') return;
	inputBusy.value = true;
	const requestGeneration = generation;
	try { const result = await misskeyApi('bubble-game/challenge', { action: 'input', id: session.value.id, sequence: session.value.sequence + 1, operation, x: dropX.value }); if (requestGeneration === generation && !disposed) apply(result); } catch { await refresh(); } finally { inputBusy.value = false; }
}

function move(event: PointerEvent) {
	const bounds = board.value?.getBoundingClientRect();
	if (bounds) dropX.value = Math.max(25, Math.min(425, (event.clientX - bounds.left) / bounds.width * 450));
}

async function finish() {
	if (!session.value || (await os.confirm({ type: 'warning', text: i18n.ts._bubbleChallenge.finishConfirm })).canceled) return;
	const requestGeneration = generation;
	const result = await os.apiWithDialog('bubble-game/challenge', { action: 'finish', id: session.value.id });
	if (requestGeneration === generation && !disposed) apply(result);
}

function newGame() {
	generation++;
	localStorage.removeItem(storageKey);
	const url = new URL(window.location.href); url.searchParams.delete('challenge'); window.history.replaceState(null, '', url.href);
	session.value = null; previous = null; error.value = '';
	if (timer) window.clearTimeout(timer);
	void loop();
}

function share() {
	if (!session.value || !terminal.value) return;
	void os.post({ initialText: `${i18n.ts._bubbleChallenge.title}: ${session.value.annihilations}回対消滅 / ${session.value.earned}🐘獲得 (${i18n.ts._bubbleChallenge.net} ${net.value})\n${window.location.origin}/bubble-challenge` });
}

function draw() {
	if (disposed) return;
	const ctx = canvas.value?.getContext('2d');
	if (ctx && session.value) {
		ctx.clearRect(0, 0, 450, 600);
		const blend = Math.min(1, (performance.now() - receivedAt) / 100);
		for (const body of session.value.bodies) {
			const image = images[body.level - 1];
			if (!image?.complete || image.naturalWidth === 0) continue;
			const before = previous?.bodies.find(x => x.id === body.id);
			const x = before ? before.x + (body.x - before.x) * blend : body.x;
			const y = before ? before.y + (body.y - before.y) * blend : body.y;
			const width = size(body.level);
			ctx.save(); ctx.translate(x, y); ctx.rotate(body.angle); ctx.drawImage(image, -width / 2, -width / 2, width, width); ctx.restore();
		}
	}
	animation = requestAnimationFrame(draw);
}

watch([muted, () => session.value?.phase], () => {
	if (!bgm) return;
	if (!muted.value && session.value?.phase === 'playing') void bgm.play().catch(() => {});
	else bgm.pause();
});
onMounted(async () => {
	images = names.map((_name, index) => { const image = new Image(); image.src = texture(index + 1); return image; });
	bgm = new Audio('/client-assets/drop-and-fusion/bgm_1.mp3'); bgm.loop = true; bgm.volume = 0.25;
	await nextTick(); draw(); void loop();
});
onUnmounted(() => { disposed = true; if (timer) window.clearTimeout(timer); cancelAnimationFrame(animation); bgm?.pause(); });
definePage(() => ({ title: i18n.ts._bubbleChallenge.title, icon: 'ti ti-device-gamepad' }));
</script>
<style lang="scss" module>
.root { max-width: 600px; margin: auto; }
.content { padding: 16px; }
.title { text-align: center; img { width: 320px; max-width: 100%; } h2 { font-size: 1.2em; } }
.header { display: grid; grid-template-columns: 1fr auto; gap: 8px; @media(max-width: 500px) { grid-template-columns: 1fr; } }
.hold { display: flex; gap: 6px; > div { display: flex; align-items: center; gap: 4px; margin-top: 0; flex: 1; justify-content: center; } img { width: 32px; } }
.earned { display: flex; align-items: center; justify-content: space-between; gap: 10px; strong { display: block; font-size: 2em; } b { display: block; text-align: right; } }
.breakdown { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; padding-top: 8px; border-top: 1px solid var(--MI_THEME-divider); }
.board { position: relative; }
.boardButton { position: relative; display: block; width: 100%; aspect-ratio: 450 / 600; &:disabled { opacity: 1; } > img:first-child, canvas { position: absolute; width: 100%; height: 100%; inset: 0; } canvas { pointer-events: none; } }
.dropper { position: absolute; top: 8%; transform: translateX(-50%); pointer-events: none; }
.gameOver { position: absolute; width: calc(100% - 70px); max-width: 320px; box-sizing: border-box; top: 40%; left: 50%; transform: translateX(-50%); border-radius: var(--MI-radius); padding: 16px; text-align: center; background: color-mix(in srgb, var(--MI_THEME-panel) 95%, transparent); color: var(--MI_THEME-fg); img { width: 200px; max-width: 100%; } strong { display: block; font-size: 2em; } }
.score { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.recipe { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; img { width: 32px; } }
.paymentLink { display: block; border-radius: var(--MI-radius); padding: 12px; text-align: center; }
</style>
