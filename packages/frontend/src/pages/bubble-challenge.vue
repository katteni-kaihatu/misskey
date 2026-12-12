<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->
<template>
<div class="_spacer" style="--MI_SPACER-w: 800px;">
	<div :class="$style.root" class="_gaps_s">
		<MkInfo v-if="error" warn>{{ error }} {{ i18n.ts._bubbleChallenge.reconnectHint }} <MkButton @click="refresh">{{ i18n.ts.reload }}</MkButton></MkInfo>
		<template v-if="!session || session.phase === 'pending' || session.phase === 'expired'">
			<div class="_woodenFrame"><div class="_woodenFrameInner" :class="$style.title"><img src="/client-assets/drop-and-fusion/logo.png" alt="Bubble Game"/><h2>🐘 {{ i18n.ts._bubbleChallenge.title }}</h2></div></div>
			<div v-if="settings" class="_woodenFrame">
				<div class="_woodenFrameInner" :class="$style.content">
					<div class="_gaps_s">
						<MkSelect v-model="gameMode" :items="gameModeDef" :disabled="busy"></MkSelect>
						<div>{{ i18n.ts._bubbleChallenge.stake }}</div>
						<div class="_buttonsCenter"><MkButton v-for="amount in settings.stakes" :key="amount" :primary="stake === amount" rounded @click="stake = amount">{{ amount.toLocaleString() }}🐘</MkButton></div>
						<MkButton primary rounded :disabled="busy || !enabled" @click="join">{{ i18n.ts._bubbleChallenge.join }}</MkButton>
						<MkInfo v-if="!enabled">{{ i18n.ts._bubbleChallenge.preparing }}</MkInfo>
						<div>{{ i18n.ts._bubbleChallenge.baseLimit }}: {{ (stake * settings.rewardMultiplier).toLocaleString() }}🐘</div>
					</div>
				</div>
			</div>
			<XRecent :gameMode="gameMode"/>
			<div class="_woodenFrame">
				<div class="_woodenFrameInner" :class="$style.content">
					<p>{{ i18n.ts._bubbleChallenge.multiplier }}: {{ settings?.rewardMultiplier }}</p>
					<p>{{ i18n.ts._bubbleChallenge.elephantClearRules }}</p>
					<p>{{ i18n.tsx._bubbleChallenge.elephantClearReward({ min: Math.floor(stake / 100), max: Math.floor(stake / 100) * 10 }) }}</p>
					<p>{{ i18n.ts._bubbleChallenge.elephantChance }}: {{ settings?.bonusChancePercent }}%</p>
					<p>{{ i18n.ts._bubbleChallenge.payoutHint }}</p><p>{{ i18n.ts._bubbleChallenge.idleHint }}</p>
					<MkA to="/bubble-game" class="_link">{{ i18n.ts.bubbleGame }}</MkA>
				</div>
			</div>
		</template>
		<MkModal v-if="session && (session.phase === 'pending' || session.phase === 'expired')" preferType="dialog" @esc="cancel">
			<section :class="$style.paymentDialog" role="dialog" aria-modal="true" :aria-label="i18n.ts._bankPayment.reviewTitle">
				<header :class="$style.paymentHeader">
					<div><div :class="$style.paymentBrand">{{ i18n.ts._bankPayment.bankName }}</div><h2>{{ i18n.ts._bankPayment.reviewTitle }}</h2></div>
					<MkButton transparent iconOnly :disabled="busy" :aria-label="i18n.ts.cancel" @click="cancel"><i class="ti ti-x" aria-hidden="true"></i></MkButton>
				</header>
				<div :class="$style.paymentBody" class="_gaps">
					<MkInfo v-if="error" warn>{{ error }}</MkInfo>
					<div :class="$style.paymentReceipt">
						<div :class="$style.paymentItem"><strong>{{ i18n.ts._bubbleChallenge.title }}</strong><span>{{ (session.gameMode ?? 'normal').toUpperCase() }}</span></div>
						<div :class="$style.paymentTotal"><span>{{ i18n.ts._bubbleChallenge.stake }}</span><strong>{{ session.stake.toLocaleString() }}<span>🐘</span></strong></div>
					</div>
					<template v-if="session.phase === 'pending'">
						<MkInfo v-if="popupBlocked" warn>{{ i18n.ts._bankPayment.popupBlocked }}</MkInfo>
						<div class="_gaps_s">
							<div v-if="session.authorization?.id" :class="$style.paymentCaption" role="status">{{ i18n.tsx._bankPayment.allowanceRemaining({ amount: session.authorization.remaining.toLocaleString() }) }}</div>
							<MkButton v-if="session.authorization?.ready" primary full :disabled="busy" :wait="busy" @click="confirmPayment">{{ i18n.tsx._bankPayment.payHere({ amount: session.stake.toLocaleString() }) }}</MkButton>
							<MkButton v-if="session.paymentUrl" :primary="!session.authorization?.ready" full :disabled="busy" :wait="busy" @click="openPayment(session.paymentUrl)">{{ i18n.tsx._bankPayment.payOnce({ amount: session.stake.toLocaleString() }) }}</MkButton>
						</div>
						<section :class="$style.paymentSettings" :aria-label="session.authorization?.id ? i18n.ts._bankPayment.extendEasyPayment : i18n.ts._bankPayment.setupEasyPayment">
							<h3>{{ session.authorization?.id ? i18n.ts._bankPayment.extendEasyPayment : i18n.ts._bankPayment.setupEasyPayment }}</h3>
							<p :class="$style.paymentCaption">{{ i18n.ts._bankPayment.allowanceRequired }}</p>
							<div class="_gaps_s">
								<MkInput v-model="authorizationAmount" type="number" :min="1" :max="1000000" :disabled="busy"><template #label>{{ session.authorization?.id ? i18n.ts._bankPayment.allowanceAmount : i18n.ts._bankPayment.initialAmount }}</template></MkInput>
								<div v-if="validAuthorizationAmount" :class="$style.paymentCaption">{{ i18n.tsx._bankPayment.limitPreview({ amount: ((session.authorization?.remaining ?? 0) + Number(authorizationAmount)).toLocaleString(), stake: session.stake.toLocaleString() }) }}</div>
								<MkButton :class="$style.paymentSetupButton" full :disabled="busy || !validAuthorizationAmount" :wait="busy" @click="addAuthorization">{{ i18n.tsx._bankPayment.addAllowance({ amount: session.stake.toLocaleString() }) }}</MkButton>
								<MkButton v-if="session.authorizationUrl" full small transparent :disabled="busy" @click="openPayment(session.authorizationUrl)">{{ i18n.ts._bankPayment.openAuthorization }}</MkButton>
							</div>
						</section>
					</template>
					<template v-else><MkInfo warn>{{ i18n.ts._bubbleChallenge.expired }}</MkInfo><MkButton full @click="newGame">{{ i18n.ts._bubbleChallenge.newGame }}</MkButton></template>
				</div>
				<footer v-if="session.phase === 'pending'" :class="$style.paymentFooter">
					<MkButton small transparent :disabled="busy" @click="refresh"><i class="ti ti-refresh" aria-hidden="true"></i> {{ i18n.ts.reload }}</MkButton>
					<MkButton small transparent :disabled="busy" @click="cancel">{{ i18n.ts.cancel }}</MkButton>
				</footer>
			</section>
		</MkModal>
		<template v-if="session && session.phase !== 'pending' && session.phase !== 'expired'">
			<XGame v-if="initialGame" ref="game" :gameMode="session.gameMode ?? 'normal'" :mute="muted" :title="i18n.ts._bubbleChallenge.title" :initialGame="initialGame" :stopped="session.phase !== 'playing'" :paused="networkPaused" @gameOver="settle" @fusion="onFusion" @bonusClear="onBonusClear" @end="newGame">
				<template #status>
					<div class="_woodenFrame">
						<div class="_woodenFrameInner">
							<div :class="$style.earned"><div>{{ i18n.ts._bubbleChallenge.earned }}<strong>{{ earned.toLocaleString() }}🐘</strong></div><div>{{ i18n.ts._bubbleChallenge.net }}<b>{{ net }}</b></div></div>
							<div :class="$style.breakdown"><span>{{ i18n.ts._bubbleChallenge.annihilations }} {{ annihilations }} / {{ session.rewardMultiplier }}</span><span v-if="session.gameVersion >= 6">{{ i18n.ts._bubbleChallenge.elephantBonus }}: {{ i18n.tsx._bubbleChallenge.elephantClearCount({ count: bonusClears, amount: bonusAmount }) }}</span><span v-else-if="session.gameVersion >= 5">{{ i18n.ts._bubbleChallenge.elephantBonus }}: {{ i18n.tsx._bubbleChallenge.elephantCount({ count: bonusPairs, amount: bonusAmount }) }}</span><span v-else>{{ i18n.ts._bubbleChallenge.fragments }} {{ fragments }} / {{ session.fragmentCap }}🐘</span></div>
							<MkSwitch v-model="muted">{{ i18n.ts.mute }}</MkSwitch>
						</div>
					</div>
				</template>
				<template #result><p role="status">{{ settlementText }}</p></template>
				<template #resultActions="{ replay, exportLog }">
					<MkButton rounded primary :disabled="!terminal" @click="newGame">{{ i18n.ts._bubbleChallenge.newGame }}</MkButton>
					<MkButton rounded @click="replay">{{ i18n.ts.showReplay }}</MkButton>
					<MkButton rounded @click="exportLog">{{ i18n.ts.copyReplayData }}</MkButton>
					<MkButton rounded :disabled="!terminal" @click="share">{{ i18n.ts._bubbleChallenge.share }}</MkButton>
				</template>
				<template #controls="{ isGameOver }">
					<div v-if="!isGameOver" class="_gaps_s"><div>{{ i18n.ts._bubbleChallenge.payoutHint }}</div><MkButton full danger :disabled="busy || session.phase !== 'playing'" @click="finish">{{ i18n.ts._bubbleChallenge.finish }}</MkButton></div>
					<MkButton v-else full :disabled="!terminal" @click="newGame">{{ i18n.ts._bubbleChallenge.newGame }}</MkButton>
				</template>
			</XGame>
			<MkLoading v-else/>
		</template>
	</div>
</div>
</template>
<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue';
import { DropAndFusionGame } from 'misskey-bubble-game';
import XGame from './drop-and-fusion.game.vue';
import XRecent from './bubble-challenge.recent.vue';
import type { Channels, entities, IChannelConnection } from 'misskey-js';
import MkButton from '@/components/MkButton.vue';
import MkSelect from '@/components/MkSelect.vue';
import { useMkSelect } from '@/composables/use-mkselect.js';
import MkSwitch from '@/components/MkSwitch.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkInput from '@/components/MkInput.vue';
import MkModal from '@/components/MkModal.vue';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import * as os from '@/os.js';
import { definePage } from '@/page.js';
import { useStream } from '@/stream.js';

type Reply = entities.BubbleGameChallengeResponse;
type Session = NonNullable<Reply['session']>;
type InitialGame = NonNullable<Session['replay']> & { ended: boolean; gameVersion: number; bonusChancePercent: number; bonusUnit: number };
const session = shallowRef<Reply['session']>(null);
const initialGame = shallowRef<InitialGame | null>(null);
const game = ref<InstanceType<typeof XGame>>();
const settings = ref<Reply['settings'] | null>(null);
const enabled = ref(false);
const stake = ref(200);
const { model: gameMode, def: gameModeDef } = useMkSelect({
	items: [
		{ label: 'NORMAL', value: 'normal' },
		{ label: 'SQUARE', value: 'square' },
		{ label: 'YEN', value: 'yen' },
		{ label: 'SWEETS', value: 'sweets' },
	],
	initialValue: 'normal',
});
const busy = ref(false);
const popupBlocked = ref(false);
const authorizationAmount = ref(5000);
const validAuthorizationAmount = computed(() => Number.isSafeInteger(authorizationAmount.value) && Number(authorizationAmount.value) >= 1 && Number(authorizationAmount.value) <= 1000000);
let popup: Window | null = null;
const error = ref('');
const networkPaused = ref(false);
const muted = ref(false);
const localAnnihilations = ref(0);
const localFragments = ref(0);
const localBonusPairs = ref(0);
const localBonusClears = ref(0);
const localBonusUnits = ref(0);
let fragmentProgress = 0;
const terminal = computed(() => ['settled', 'refunded', 'expired'].includes(session.value?.phase ?? ''));
const annihilations = computed(() => session.value?.phase === 'playing' ? localAnnihilations.value : session.value?.annihilations ?? 0);
const fragments = computed(() => session.value?.phase === 'playing' ? localFragments.value : session.value?.fragments ?? 0);
const bonusPairs = computed(() => session.value?.phase === 'playing' ? localBonusPairs.value : session.value?.bonusPairs ?? 0);
const bonusClears = computed(() => session.value?.phase === 'playing' ? localBonusClears.value : session.value?.bonusClears ?? 0);
const bonusUnits = computed(() => session.value?.phase === 'playing' ? localBonusUnits.value : session.value?.bonusUnits ?? 0);
const bonusAmount = computed(() => (session.value?.gameVersion ?? 3) >= 6 ? bonusUnits.value * Math.floor((session.value?.stake ?? 0) / (session.value!.gameVersion >= 7 ? 100 : 20)) : bonusPairs.value * (session.value?.stake ?? 0) / 4);
const earned = computed(() => session.value?.phase === 'playing' ? Math.min(annihilations.value, session.value.rewardMultiplier) * session.value.stake + (session.value.gameVersion >= 5 ? bonusAmount.value : fragments.value) : session.value?.earned ?? 0);
const net = computed(() => { const amount = earned.value - (session.value?.stake ?? 0); return `${amount > 0 ? '+' : ''}${amount.toLocaleString()}🐘`; });
const settlementText = computed(() => session.value?.phase === 'refunded' ? i18n.ts._bubbleChallenge.refunded : terminal.value ? i18n.ts._bubbleChallenge.settled : i18n.ts._bubbleChallenge.settling);
const storageKey = `bubble-challenge:${$i!.id}`;
let disposed = false;
let timer: number | undefined;
let channel: IChannelConnection<Channels['bubbleChallenge']> | null = null;
let refreshTask: Promise<void> | null = null;
let settleTask: Promise<void> | null = null;
let generation = 0;
let acknowledgedFrame = 0;
let acknowledgedSequence = 0;
let lastHeartbeat = 0;
let lastAcknowledgement = Date.now();
let lastFallback = 0;
let fallbackTask: Promise<void> | null = null;
const phaseRank: Record<string, number> = { pending: 0, playing: 1, settling: 2, refunding: 2, settled: 3, refunded: 3, expired: 3 };

function applySession(value: Reply['session']) {
	if (!value) return;
	if (session.value?.id === value.id) {
		if (phaseRank[value.phase] < phaseRank[session.value.phase]) return;
		if (phaseRank[value.phase] === phaseRank[session.value.phase] && (value.frame < session.value.frame || value.sequence < session.value.sequence)) return;
	}
	session.value = value;
	if (value.phase !== 'pending') closePopup();
	acknowledgedFrame = value.frame;
	acknowledgedSequence = value.sequence;
	lastAcknowledgement = Date.now();
	localStorage.setItem(storageKey, value.id);
	if (value.replay && !initialGame.value && value.phase !== 'pending' && value.phase !== 'expired') {
		initialGame.value = { ...value.replay, gameVersion: value.gameVersion ?? 3, bonusChancePercent: value.bonusChancePercent ?? 0, bonusUnit: value.gameVersion >= 6 ? Math.floor(value.stake / (value.gameVersion >= 7 ? 100 : 20)) : value.stake / 4, ended: value.phase !== 'playing' };
		localAnnihilations.value = value.annihilations;
		localFragments.value = value.fragments;
		localBonusPairs.value = value.bonusPairs ?? 0;
		localBonusClears.value = value.bonusClears ?? 0;
		localBonusUnits.value = value.bonusUnits ?? 0;
		fragmentProgress = value.fragmentProgress;
	}
}

function apply(result: Reply) {
	settings.value = result.settings;
	enabled.value = result.enabled;
	applySession(result.session);
	if (!result.settings.stakes.includes(stake.value)) stake.value = result.settings.stakes[0];
}

function refresh(): Promise<void> {
	if (disposed) return Promise.resolve();
	if (refreshTask) return refreshTask;
	const current = generation;
	refreshTask = (async () => {
		try {
			const id = session.value?.id ?? new URLSearchParams(window.location.search).get('challenge') ?? localStorage.getItem(storageKey);
			const result = await misskeyApi('bubble-game/challenge', id ? { action: initialGame.value ? 'poll' : 'resume', id } : { action: 'config' });
			if (current !== generation || disposed) return;
			apply(result);
			error.value = '';
		} catch (err) {
			if (current === generation) error.value = err instanceof Error ? err.message : String((err as { message?: string }).message ?? i18n.ts._bubbleChallenge.synchronizing);
		} finally { refreshTask = null; }
	})();
	return refreshTask;
}

async function ensureInitialGame() {
	// 支払い前の取得が残っていても、その完了後に新しい開始状態を取得する。
	await refreshTask;
	if (!disposed && session.value && !['pending', 'expired'].includes(session.value.phase) && !initialGame.value) await refresh();
}

function batch() {
	const checkpoint = game.value?.getCheckpoint();
	if (!checkpoint) return null;
	let frame = Math.min(checkpoint.frame, acknowledgedFrame + 2400);
	const inputs = checkpoint.inputs.filter(input => input.sequence > acknowledgedSequence && input.frame <= frame).slice(0, 256);
	if (inputs.length === 256) frame = inputs[inputs.length - 1].frame;
	return { frame, inputs };
}

function synchronize() {
	if (!session.value || terminal.value) return;
	if (session.value.phase === 'pending' && popup?.closed) {
		popup = null;
		const id = session.value.id;
		void (async () => {
			await refreshTask;
			if (!disposed && session.value?.id === id && session.value.phase === 'pending') await refresh();
		})();
	}
	if (Date.now() - lastAcknowledgement > (session.value.phase === 'pending' ? 20000 : 5000)) onStreamUnavailable();
	if (networkPaused.value && !fallbackTask && Date.now() - lastFallback > 3000 && !settleTask) {
		lastFallback = Date.now();
		const current = generation;
		fallbackTask = (async () => {
			try {
				const data = session.value?.phase === 'playing' ? batch() : null;
				const result = await misskeyApi('bubble-game/challenge', data ? { action: 'sync', id: session.value!.id, ...data } : { action: initialGame.value ? 'poll' : 'resume', id: session.value!.id });
				if (current !== generation || disposed) return;
				apply(result); networkPaused.value = false; error.value = '';
			} catch { onStreamUnavailable(); } finally { fallbackTask = null; }
		})();
	}
	if (session.value.phase === 'playing' && initialGame.value && !settleTask) {
		const data = batch();
		if (data) channel?.send('sync', { id: session.value.id, ...data });
	} else if (Date.now() - lastHeartbeat >= 15000) {
		lastHeartbeat = Date.now();
		channel?.send('heartbeat', { id: session.value.id });
	}
}

function onStreamState(value: Session) {
	if (disposed || session.value?.id !== value.id) return;
	applySession(value);
	networkPaused.value = false;
	error.value = '';
	if (!['pending', 'expired'].includes(value.phase) && !initialGame.value) void ensureInitialGame();
}

function onStreamUnavailable() { networkPaused.value = true; error.value = i18n.ts._bubbleChallenge.synchronizing; }

function onStreamConnected() { synchronize(); }

function onStreamDisconnected() { if (session.value && !terminal.value) onStreamUnavailable(); }

async function join() {
	if (busy.value || !enabled.value) return;
	busy.value = true;
	const current = generation;
	try {
		const result = await misskeyApi('bubble-game/challenge', { action: 'create', stake: stake.value, gameMode: gameMode.value, gameVersion: DropAndFusionGame.LATEST_GAME_VERSION });
		if (current === generation && !disposed) {
			apply(result);
			if (result.session?.phase === 'pending' && result.session.authorization?.ready) await confirmPayment();
			await refresh();
			await ensureInitialGame();
		}
	} catch (err) {
		error.value = err instanceof Error ? err.message : String((err as { message?: string } | null)?.message ?? i18n.ts._bubbleChallenge.synchronizing);
		closePopup();
	} finally { busy.value = false; }
}

function closePopup() {
	if (popup && !popup.closed) popup.close();
	popup = null;
}

function openPayment(url: string) {
	const target = new URL(url);
	target.searchParams.set('popup', '1');
	if (popup && !popup.closed) { popup.location.href = target.href; popup.focus(); } else popup = window.open(target.href, 'zoubank-payment', 'popup,width=480,height=760');
	popupBlocked.value = !popup;
}

async function paymentRequest(params: entities.BubbleGameChallengeRequest) {
	const current = generation;
	const result = await misskeyApi('bubble-game/challenge', params);
	if (current !== generation || disposed) return;
	apply(result);
	error.value = '';
	if (result.session && !['pending', 'expired'].includes(result.session.phase) && !initialGame.value) await ensureInitialGame();
}

async function confirmPayment() {
	const current = session.value;
	if (!current || current.phase !== 'pending' || !current.authorization?.ready) return;
	busy.value = true;
	try {
		const confirmation = await os.confirm({ type: 'question', text: i18n.tsx._bankPayment.confirmPayment({ amount: current.stake.toLocaleString(), account: current.authorization.accountName ?? '', remaining: current.authorization.remaining.toLocaleString() }) });
		if (confirmation.canceled || disposed || session.value?.id !== current.id || session.value.phase !== 'pending' || !current.authorization.id) return;
		await paymentRequest({ action: 'pay', id: current.id, authorizationId: current.authorization.id });
	} catch (err) { error.value = err instanceof Error ? err.message : String((err as { message?: string }).message ?? i18n.ts._bubbleChallenge.synchronizing); } finally { busy.value = false; }
}

async function addAuthorization() {
	const current = session.value;
	if (busy.value || !validAuthorizationAmount.value || !current || current.phase !== 'pending') return;
	busy.value = true;
	popup = window.open('', 'zoubank-payment', 'popup,width=480,height=760');
	try {
		await paymentRequest({ action: 'authorize', id: current.id, additionalAmount: Number(authorizationAmount.value) });
		if (!disposed && session.value?.id === current.id && session.value.phase === 'pending' && session.value.authorizationUrl) openPayment(session.value.authorizationUrl);
		else closePopup();
	} catch (err) { closePopup(); error.value = err instanceof Error ? err.message : i18n.ts._bubbleChallenge.synchronizing; } finally { busy.value = false; }
}

async function cancel() {
	if (session.value?.phase === 'expired') { await newGame(); return; }
	if (busy.value || session.value?.phase !== 'pending') return;
	busy.value = true;
	try {
		await paymentRequest({ action: 'cancel', id: session.value.id });
		if (session.value?.phase === 'expired') await newGame();
	} catch (err) { error.value = err instanceof Error ? err.message : i18n.ts._bubbleChallenge.synchronizing; } finally { busy.value = false; }
}

function onBonusClear(level: number) {
	if (!session.value || session.value.phase !== 'playing' || level <= 0) return;
	localBonusClears.value++;
	localBonusUnits.value += level;
}

function onFusion(level: number | null, combo: number, isBonus: boolean) {
	if (!session.value || session.value.phase !== 'playing') return;
	if (isBonus) { localBonusPairs.value++; return; }
	if (level === null) localAnnihilations.value++;
	if (session.value.gameVersion >= 5) return;
	if (level !== null && level < 4) return;
	fragmentProgress++;
	if (fragmentProgress % session.value.fragmentEvery === 0) localFragments.value = Math.min(session.value.fragmentCap, localFragments.value + (combo >= 5 ? 2 : 1));
}

function settle(): Promise<void> {
	if (settleTask) return settleTask;
	if (!session.value || session.value.phase !== 'playing') return Promise.resolve();
	busy.value = true;
	const current = generation;
	const id = session.value.id;
	settleTask = (async () => {
		try {
			while (current === generation && !disposed && session.value?.phase === 'playing') {
				const data = batch();
				if (!data) break;
				const final = data.frame === game.value?.getCheckpoint().frame && data.inputs.length < 256;
				const result = await misskeyApi('bubble-game/challenge', { action: final ? 'finish' : 'sync', id, ...data });
				if (current !== generation || disposed) return;
				apply(result);
			}
			error.value = '';
		} catch { onStreamUnavailable(); } finally { busy.value = false; settleTask = null; }
	})();
	return settleTask;
}

async function finish() {
	if (busy.value || session.value?.phase !== 'playing') return;
	busy.value = true;
	try {
		if ((await os.confirm({ type: 'warning', text: i18n.ts._bubbleChallenge.finishConfirm })).canceled) return;
		game.value?.stop();
		await settle();
	} finally { busy.value = false; }
}

async function newGame() {
	if (session.value && !terminal.value) return;
	generation++;
	closePopup();
	popupBlocked.value = false;
	localStorage.removeItem(storageKey);
	const url = new URL(window.location.href); url.searchParams.delete('challenge'); window.history.replaceState(null, '', url.href);
	session.value = null; initialGame.value = null; error.value = '';
	networkPaused.value = false;
	acknowledgedFrame = 0; acknowledgedSequence = 0;
	await refreshTask;
	void refresh();
}

function share() {
	if (!session.value || !terminal.value) return;
	void game.value?.share(`${i18n.ts._bubbleChallenge.title} (${(session.value.gameMode ?? 'normal').toUpperCase()}): ${session.value.annihilations}回対消滅 / ${session.value.earned}🐘獲得 (${i18n.ts._bubbleChallenge.net} ${net.value})\n${window.location.origin}/bubble-challenge`);
}

onMounted(() => {
	const stream = useStream();
	channel = stream.useChannel('bubbleChallenge');
	channel.on('state', onStreamState);
	channel.on('unavailable', onStreamUnavailable);
	stream.on('_connected_', onStreamConnected);
	stream.on('_disconnected_', onStreamDisconnected);
	timer = window.setInterval(synchronize, 1000);
	void refresh();
});
onUnmounted(() => {
	disposed = true;
	closePopup();
	if (timer) window.clearInterval(timer);
	channel?.dispose();
	useStream().off('_connected_', onStreamConnected);
	useStream().off('_disconnected_', onStreamDisconnected);
});
definePage(() => ({ title: i18n.ts._bubbleChallenge.title, icon: 'ti ti-device-gamepad' }));
</script>
<style lang="scss" module>
.root { max-width: 600px; margin: auto; }
.content { padding: 16px; }
.paymentDialog { box-sizing: border-box; width: 480px; max-width: 100%; max-height: calc(100dvh - 64px); margin: auto; overflow-y: auto; background: var(--MI_THEME-panel); color: var(--MI_THEME-fg); border: 1px solid var(--MI_THEME-divider); border-radius: var(--MI-radius); }
.paymentHeader { display: flex; align-items: center; justify-content: space-between; gap: var(--MI-margin); padding: 20px 24px; border-bottom: 1px solid var(--MI_THEME-divider); h2 { margin: 6px 0 0; font-size: 1.2em; } }
.paymentBrand { font-size: 0.85em; color: var(--MI_THEME-fgTransparentWeak); }
.paymentBody { padding: 24px; }
.paymentReceipt { border-bottom: 1px dashed var(--MI_THEME-divider); padding-bottom: 20px; }
.paymentItem { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; font-size: 0.9em; span { color: var(--MI_THEME-fgTransparentWeak); font-size: 0.85em; } }
.paymentTotal { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-top: 16px; > span { font-size: 0.9em; } strong { font-size: 2.2em; font-variant-numeric: tabular-nums; line-height: 1.2; span { margin-left: 8px; font-size: 0.6em; } } }
.paymentCaption { font-size: 0.85em; line-height: 1.65; color: var(--MI_THEME-fgTransparentWeak); }
.paymentSettings { padding: var(--MI-margin); border: 1px solid var(--MI_THEME-divider); border-radius: var(--MI-radius); background: var(--MI_THEME-bg); h3 { margin: 0; font-size: 0.95em; } p { margin: 8px 0 16px; } }
.paymentFooter { display: flex; justify-content: flex-end; align-items: center; gap: var(--MI-marginHalf); padding: 10px 16px; border-top: 1px solid var(--MI_THEME-divider); }
.paymentSettings .paymentSetupButton {
	border: 1px solid var(--MI_THEME-accent);
	background: var(--MI_THEME-accentedBg);
	color: var(--MI_THEME-fg);
	font-weight: bold;
	padding-block: 10px;
	&:not(:disabled):hover { background: color-mix(in srgb, var(--MI_THEME-accent) 22%, var(--MI_THEME-panel)); }
}
@media (max-width: 500px) { .paymentHeader { padding: 16px; } .paymentBody { padding: 16px; } }
.title { text-align: center; img { width: 320px; max-width: 100%; } h2 { font-size: 1.2em; } }
.earned { display: flex; align-items: center; justify-content: space-between; gap: 10px; strong { display: block; font-size: 2em; } b { display: block; text-align: right; } }
.breakdown { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; padding-top: 8px; border-top: 1px solid var(--MI_THEME-divider); }
</style>
