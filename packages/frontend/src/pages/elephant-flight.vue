<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div class="_spacer" style="--MI_SPACER-w: 800px;">
	<div :class="$style.root" class="_gaps_s">
		<MkInfo v-if="error" warn>{{ error }}</MkInfo>

		<template v-if="practice">
			<div class="_woodenFrame">
				<div class="_woodenFrameInner" :class="$style.status">
					<div>{{ i18n.ts._elephantFlight.practice }}<strong>{{ i18n.tsx._elephantFlight.passedCount({ count: score.toLocaleString() }) }}</strong></div>
					<div>{{ i18n.ts._elephantFlight.practiceHint }}</div>
				</div>
			</div>
			<XGame ref="game" :level="level" @start="score = 0" @pass="score = $event" @crash="crashed = true"/>
			<div class="_buttonsCenter">
				<MkButton v-if="crashed" primary rounded @click="retryPractice">{{ i18n.ts._elephantFlight.retry }}</MkButton>
				<MkButton rounded @click="leavePractice">{{ i18n.ts._bubbleChallenge.newGame }}</MkButton>
			</div>
		</template>

		<template v-else-if="!session || session.phase === 'pending' || session.phase === 'expired'">
			<div class="_woodenFrame">
				<div class="_woodenFrameInner" :class="$style.title">
					<h2><img src="/client-assets/elephant-flight/thumbnail.webp" :alt="i18n.ts._elephantFlight.title" width="1672" height="941" decoding="async"/></h2>
					<p>{{ i18n.ts._elephantFlight.lead }}</p>
				</div>
			</div>
			<div v-if="tier" class="_woodenFrame">
				<div class="_woodenFrameInner" :class="$style.content">
					<div class="_gaps_s">
						<div>{{ i18n.ts._bubbleChallenge.stake }}</div>
						<div class="_buttonsCenter"><MkButton v-for="(item, index) in tiers" :key="item.stake" :primary="stake === item.stake" rounded @click="stake = item.stake">{{ item.stake.toLocaleString() }}🐘<span :class="$style.difficultyLabel">{{ index === 0 ? i18n.ts._elephantFlight.easy : index === 1 ? i18n.ts._elephantFlight.normal : i18n.ts._elephantFlight.hard }}</span></MkButton></div>
						<div>{{ i18n.tsx._elephantFlight.perGate({ unit: unit.toLocaleString(), percent: tier.percent }) }}</div>
						<div>{{ i18n.tsx._elephantFlight.rewardLimit({ limit: (stake * rewardMultiplier).toLocaleString() }) }}</div>
						<div class="_buttonsCenter">
							<MkButton primary rounded :disabled="busy || !enabled" @click="join">{{ i18n.ts._bubbleChallenge.join }}</MkButton>
							<MkButton rounded @click="startPractice">{{ i18n.ts._elephantFlight.practiceStart }}</MkButton>
						</div>
						<MkInfo v-if="!enabled">{{ i18n.ts._bubbleChallenge.preparing }}</MkInfo>
					</div>
				</div>
			</div>
			<MkLoading v-else-if="!error"/>
			<XRecent/>
			<div class="_woodenFrame">
				<div class="_woodenFrameInner" :class="$style.content">
					<p>{{ i18n.ts._elephantFlight.howToPlay }}</p>
					<p>{{ i18n.ts._elephantFlight.difficulty }}</p>
					<p>{{ i18n.ts._bubbleChallenge.payoutHint }}</p>
					<p>{{ i18n.ts._bubbleChallenge.idleHint }}</p>
				</div>
			</div>
		</template>

		<MkModal v-if="!practice && session && (session.phase === 'pending' || session.phase === 'expired')" preferType="dialog" @esc="cancel">
			<section :class="$style.paymentDialog" role="dialog" aria-modal="true" :aria-label="i18n.ts._bankPayment.reviewTitle">
				<header :class="$style.paymentHeader">
					<div><div :class="$style.paymentBrand">{{ i18n.ts._bankPayment.bankName }}</div><h2>{{ i18n.ts._bankPayment.reviewTitle }}</h2></div>
					<MkButton transparent iconOnly :disabled="busy" :aria-label="i18n.ts.cancel" @click="cancel"><i class="ti ti-x" aria-hidden="true"></i></MkButton>
				</header>
				<div :class="$style.paymentBody" class="_gaps">
					<MkInfo v-if="error" warn>{{ error }}</MkInfo>
					<div :class="$style.paymentReceipt">
						<div :class="$style.paymentItem"><strong>{{ i18n.ts._elephantFlight.title }}</strong><span>{{ session.level === 0 ? i18n.ts._elephantFlight.easy : session.level === 1 ? i18n.ts._elephantFlight.normal : i18n.ts._elephantFlight.hard }}</span></div>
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
					<MkButton small transparent :disabled="busy" @click="cancel">{{ i18n.ts.cancel }}</MkButton>
				</footer>
			</section>
		</MkModal>

		<template v-if="!practice && session && session.phase !== 'pending' && session.phase !== 'expired'">
			<div class="_woodenFrame">
				<div class="_woodenFrameInner">
					<div :class="$style.status">
						<div>{{ i18n.ts._bubbleChallenge.earned }}<strong>{{ earned.toLocaleString() }}🐘</strong></div>
						<div>{{ i18n.tsx._elephantFlight.passedCount({ count: score.toLocaleString() }) }}<b>{{ i18n.ts._bubbleChallenge.net }} {{ net }}</b></div>
					</div>
				</div>
			</div>
			<template v-if="session.phase === 'playing' && !interrupted">
				<XGame ref="game" :level="session.level" :seed="session.seed" @start="markStarted" @pass="score = $event" @crash="finish"/>
				<MkButton v-if="!crashed" full danger :disabled="busy" @click="quit">{{ i18n.ts._elephantFlight.finish }}</MkButton>
			</template>
			<div v-else class="_woodenFrame">
				<div class="_woodenFrameInner _gaps_s" :class="$style.content">
					<p role="status">{{ resultText }}</p>
					<div class="_buttonsCenter">
						<MkButton v-if="session.phase === 'playing'" primary rounded :disabled="busy" @click="finish()">{{ i18n.ts._elephantFlight.settleInterrupted }}</MkButton>
						<MkButton v-if="terminal" primary rounded @click="newGame">{{ i18n.ts._bubbleChallenge.newGame }}</MkButton>
						<MkButton v-if="session.phase === 'settled'" rounded :disabled="sharing" @click="share">{{ i18n.ts._bubbleChallenge.share }}</MkButton>
					</div>
				</div>
			</div>
		</template>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref, shallowRef, useTemplateRef } from 'vue';
import type { entities } from 'misskey-js';
import XGame from './elephant-flight.game.vue';
import XRecent from './elephant-flight.recent.vue';
import MkButton from '@/components/MkButton.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkInput from '@/components/MkInput.vue';
import MkModal from '@/components/MkModal.vue';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { uploadFile, UploadAbortedError } from '@/utility/drive.js';
import { prefer } from '@/preferences.js';
import * as os from '@/os.js';
import { definePage } from '@/page.js';

type Reply = entities.FlightGameChallengeResponse;
type Session = NonNullable<Reply['session']>;

const session = shallowRef<Session | null>(null);
const tiers = ref<Reply['tiers']>([]);
const rewardMultiplier = ref(5);
const enabled = ref(false);
const stake = ref(0);
const busy = ref(false);
const error = ref('');
const practice = ref(false);
const crashed = ref(false);
/** 再読み込みなどで、支払い済みの飛行を画面側が続けられなくなった状態。 */
const interrupted = ref(false);
const popupBlocked = ref(false);
const authorizationAmount = ref(5000);
const validAuthorizationAmount = computed(() => Number.isSafeInteger(authorizationAmount.value) && Number(authorizationAmount.value) >= 1 && Number(authorizationAmount.value) <= 1000000);
const score = ref(0);
const resultImage = ref<string | null>(null);
const sharing = ref(false);
const sharedImageFile = shallowRef<entities.DriveFile | null>(null);
let shareUpload: ReturnType<typeof uploadFile> | null = null;
const game = useTemplateRef('game');

const tier = computed(() => tiers.value.find(item => item.stake === stake.value) ?? null);
const level = computed(() => Math.max(0, tiers.value.findIndex(item => item.stake === stake.value)));
const unit = computed(() => tier.value ? Math.floor(stake.value * tier.value.percent / 100) : 0);
const terminal = computed(() => ['settled', 'refunded', 'expired'].includes(session.value?.phase ?? ''));
const earned = computed(() => {
	if (!session.value) return 0;
	return session.value.phase === 'playing' ? Math.min(score.value * session.value.unit, session.value.rewardLimit) : session.value.earned;
});
const net = computed(() => {
	const amount = earned.value - (session.value?.stake ?? 0);
	return `${amount > 0 ? '+' : ''}${amount.toLocaleString()}🐘`;
});
const resultText = computed(() => {
	switch (session.value?.phase) {
		case 'playing': return i18n.ts._elephantFlight.interrupted;
		case 'refunded': return i18n.ts._bubbleChallenge.refunded;
		case 'settled': return i18n.ts._bubbleChallenge.settled;
		default: return i18n.ts._bubbleChallenge.settling;
	}
});

const storageKey = `elephant-flight:${$i!.id}`;
const resultImageKey = `${storageKey}:result-image`;
/** 飛び始めた試合のID。支払い直後でまだ飛んでいない試合は、再読み込みしても遊べる。 */
const startedKey = `${storageKey}:started`;
let disposed = false;
let timer: number | undefined;
let popup: Window | null = null;
let lastReport = 0;
let reportedScore = 0;
let requesting = false;
/** 墜落後、サーバーへ届くまで送り続ける最終の通過数。 */
let finalScore: number | null = null;
const phaseRank: Record<Session['phase'], number> = { pending: 0, playing: 1, settling: 2, refunding: 2, settled: 3, refunded: 3, expired: 3 };

function apply(result: Reply) {
	tiers.value = result.tiers;
	rewardMultiplier.value = result.rewardMultiplier;
	enabled.value = result.enabled;
	if (!tiers.value.some(item => item.stake === stake.value)) stake.value = tiers.value[0]?.stake ?? 0;
	if (!result.session) return;
	const previous = session.value;
	// 遅れて届いた古い応答で、進んだ状態を巻き戻さない。
	if (previous?.id === result.session.id && phaseRank[result.session.phase] < phaseRank[previous.phase]) return;
	const started = previous?.id === result.session.id && previous.phase === 'pending' && result.session.phase === 'playing';
	if (previous?.id === result.session.id && previous.phase === 'playing' && result.session.phase !== 'playing') captureResult(previous.id);
	session.value = result.session;
	window.localStorage.setItem(storageKey, result.session.id);
	if (previous?.id !== result.session.id) {
		resultImage.value = readResultImage(result.session.id);
		sharedImageFile.value = null;
		// 別の試合に切り替わったら、前の試合や練習の数字を持ち越さない。
		score.value = result.session.score;
		reportedScore = result.session.score;
		lastReport = Date.now();
		finalScore = null;
		crashed.value = false;
		popupBlocked.value = false;
		// すでに飛び始めていた試合は、画面側で続きを飛べない。
		interrupted.value = result.session.phase === 'playing' && window.localStorage.getItem(startedKey) === result.session.id;
	}
	if (started) {
		score.value = 0;
		reportedScore = 0;
		lastReport = Date.now();
		closePopup();
	}
	if (result.session.phase !== 'playing') {
		score.value = result.session.score;
		if (result.session.phase !== 'pending') closePopup();
	}
}

function readResultImage(id: string): string | null {
	try {
		const saved: unknown = JSON.parse(window.sessionStorage.getItem(resultImageKey) ?? 'null');
		if (!saved || typeof saved !== 'object' || !('id' in saved) || saved.id !== id || !('image' in saved)) return null;
		return typeof saved.image === 'string' && saved.image.startsWith('data:image/png;base64,') && saved.image.length <= 2000000 ? saved.image : null;
	} catch {
		return null;
	}
}

function captureResult(id: string) {
	if (resultImage.value) return;
	const image = game.value?.capture();
	if (!image) return;
	resultImage.value = image;
	try {
		window.sessionStorage.setItem(resultImageKey, JSON.stringify({ id, image }));
	} catch {
		// 保存できなくても、現在の結果画面と精算はそのまま使える。
	}
}

function markStarted() {
	if (session.value) window.localStorage.setItem(startedKey, session.value.id);
}

function closePopup() {
	if (popup && !popup.closed) popup.close();
	popup = null;
}

function openPayment(url: string) {
	const target = new URL(url);
	// 銀行の確認画面は、小窓で開かれたときだけ支払い後に自動で閉じる。
	target.searchParams.set('popup', '1');
	if (popup && !popup.closed) {
		popup.location.href = target.href;
		popup.focus();
	} else {
		popup = window.open(target.href, 'zoubank-payment', 'popup,width=480,height=760');
	}
	// ブロックされたときは支払い待ちの画面に残り、ボタンからもう一度開いてもらう。
	popupBlocked.value = !popup;
}

async function request(params: entities.FlightGameChallengeRequest) {
	const result = await misskeyApi('flight-game/challenge', params);
	if (!disposed) apply(result);
}

async function tick() {
	if (disposed || requesting || practice.value) return;
	const current = session.value;
	if (!current) {
		// 読み込みに失敗したままのときは、保存してある試合をもう一度取りに行く。
		if (error.value && window.localStorage.getItem(storageKey)) { requesting = true; try { await load(); } finally { requesting = false; } }
		return;
	}
	if (terminal.value) return;
	requesting = true;
	try {
		if (current.phase === 'playing') {
			if (finalScore != null) {
				await request({ action: 'finish', id: current.id, ...game.value?.proof() });
				finalScore = null;
			} else if (!interrupted.value && Date.now() - lastReport >= 15000) {
				// Keep the session alive without synchronizing physics or input during play.
				lastReport = Date.now();
				await request({ action: 'poll', id: current.id });
			}
		} else {
			await request({ action: 'poll', id: current.id });
		}
		error.value = '';
	} catch (err) {
		error.value = message(err);
	} finally {
		requesting = false;
	}
}

function message(err: unknown) {
	return err instanceof Error ? err.message : String((err as { message?: string } | null)?.message ?? i18n.ts._bubbleChallenge.synchronizing);
}

async function join() {
	if (busy.value || !enabled.value) return;
	busy.value = true;
	try {
		const result = await misskeyApi('flight-game/challenge', { action: 'create', stake: stake.value });
		if (disposed) return;
		apply(result);
		if (result.session?.phase === 'pending' && result.session.authorization?.ready) await confirmPayment();
	} catch (err) {
		error.value = message(err);
		closePopup();
	} finally {
		busy.value = false;
	}
}

async function confirmPayment() {
	const current = session.value;
	if (!current || current.phase !== 'pending' || !current.authorization?.ready) return;
	busy.value = true;
	try {
		const confirmation = await os.confirm({ type: 'question', text: i18n.tsx._bankPayment.confirmPayment({ amount: current.stake.toLocaleString(), account: current.authorization.accountName ?? '', remaining: current.authorization.remaining.toLocaleString() }) });
		if (confirmation.canceled || disposed || session.value?.id !== current.id || session.value.phase !== 'pending') return;
		if (!current.authorization.id) return;
		await request({ action: 'pay', id: current.id, authorizationId: current.authorization.id });
	} catch (err) { error.value = message(err); } finally { busy.value = false; }
}

async function addAuthorization() {
	const current = session.value;
	if (busy.value || !validAuthorizationAmount.value || !current || current.phase !== 'pending') return;
	busy.value = true;
	popup = window.open('', 'zoubank-payment', 'popup,width=480,height=760');
	try {
		await request({ action: 'authorize', id: current.id, additionalAmount: Number(authorizationAmount.value) });
		if (session.value?.authorizationUrl && !disposed) openPayment(session.value.authorizationUrl);
		else closePopup();
	} catch (err) { closePopup(); error.value = message(err); } finally { busy.value = false; }
}

async function cancel() {
	if (session.value?.phase === 'expired') { newGame(); return; }
	if (busy.value || requesting || session.value?.phase !== 'pending') return;
	busy.value = true;
	requesting = true;
	try {
		await request({ action: 'cancel', id: session.value.id });
		error.value = '';
		if (terminal.value) newGame();
	} catch (err) {
		error.value = message(err);
	} finally {
		busy.value = false;
		requesting = false;
	}
}

/** 墜落、または自分でやめたときの精算。届かなければ tick が送り直す。 */
function finish(value?: number) {
	if (session.value?.phase !== 'playing') return;
	captureResult(session.value.id);
	crashed.value = true;
	finalScore = Math.max(value ?? score.value, reportedScore);
	void tick();
}

async function quit() {
	if (busy.value || session.value?.phase !== 'playing') return;
	busy.value = true;
	try {
		// 確認している間に墜落して、答える前に精算されないよう止めておく。
		game.value?.pause();
		if ((await os.confirm({ type: 'warning', text: i18n.ts._bubbleChallenge.finishConfirm })).canceled) {
			game.value?.resume();
			return;
		}
		game.value?.stop();
		finish();
	} finally {
		busy.value = false;
	}
}

function newGame() {
	if (session.value && !terminal.value) return;
	window.localStorage.removeItem(storageKey);
	window.localStorage.removeItem(startedKey);
	resultImage.value = null;
	sharedImageFile.value = null;
	try { window.sessionStorage.removeItem(resultImageKey); } catch { /* 保存できない環境でも次の試合へ進める。 */ }
	popupBlocked.value = false;
	session.value = null;
	interrupted.value = false;
	crashed.value = false;
	finalScore = null;
	score.value = 0;
	error.value = '';
	void load();
}

function startPractice() {
	score.value = 0;
	crashed.value = false;
	practice.value = true;
}

function leavePractice() {
	practice.value = false;
	score.value = session.value?.score ?? 0;
	crashed.value = false;
}

function retryPractice() {
	score.value = 0;
	crashed.value = false;
	game.value?.reset();
}

async function share() {
	const current = session.value;
	if (current?.phase !== 'settled' || sharing.value) return;
	const image = resultImage.value;
	const difficulty = current.level === 0 ? i18n.ts._elephantFlight.easy : current.level === 1 ? i18n.ts._elephantFlight.normal : i18n.ts._elephantFlight.hard;
	const text = `${i18n.tsx._elephantFlight.shareText({ difficulty, score: current.score.toLocaleString(), earned: current.earned.toLocaleString(), net: net.value })}\n${window.location.origin}/elephant-flight`;
	sharing.value = true;
	try {
		if (!image && (await os.confirm({ type: 'question', text: i18n.ts._elephantFlight.shareWithoutImage })).canceled) return;
		if (disposed || session.value?.id !== current.id) return;
		if (image && !sharedImageFile.value) {
			const blob = await (await window.fetch(image)).blob();
			if (disposed || session.value?.id !== current.id) return;
			shareUpload = uploadFile(blob, { name: `elephant-flight-${current.id}.png`, folderId: prefer.s.uploadFolder, isSensitive: false, caption: i18n.ts._elephantFlight.resultImage });
			const file = await os.promiseDialog(shareUpload.filePromise, null, err => {
				if (!disposed && !(err instanceof UploadAbortedError)) error.value = i18n.ts.failedToUpload;
			});
			if (disposed || session.value?.id !== current.id) return;
			sharedImageFile.value = file;
		}
		await os.post({ initialText: text, initialFiles: sharedImageFile.value ? [sharedImageFile.value] : [], instant: true });
	} catch {
		if (!disposed && session.value?.id === current.id) error.value = i18n.ts.failedToUpload;
	} finally {
		shareUpload = null;
		sharing.value = false;
	}
}

async function load() {
	try {
		const id = window.localStorage.getItem(storageKey);
		try {
			await request(id ? { action: 'poll', id } : { action: 'config' });
		} catch (err) {
			// 保存していた試合が無いと分かったときだけ、参加画面からやり直す。通信や銀行の一時的な失敗ではIDを残す。
			if (!id || (err as { code?: string } | null)?.code !== 'BUBBLE_GAME_NOT_FOUND') throw err;
			window.localStorage.removeItem(storageKey);
			await request({ action: 'config' });
		}
		error.value = '';
	} catch (err) {
		error.value = message(err);
	}
}

onMounted(() => {
	timer = window.setInterval(() => { void tick(); }, 1500);
	void load();
});

onUnmounted(() => {
	disposed = true;
	closePopup();
	shareUpload?.abort();
	if (timer) window.clearInterval(timer);
});

definePage(() => ({ title: i18n.ts._elephantFlight.title, icon: 'ti ti-device-gamepad' }));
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
.difficultyLabel { margin-inline-start: 8px; font-size: 0.85em; font-weight: normal; }
.title { padding: 16px; text-align: center; h2 { margin: 0 0 12px; font-size: 1.4em; } img { display: block; width: auto; height: auto; max-width: 100%; max-height: 150px; margin: auto; } p { margin: 0; } }
.status { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 16px; strong { display: block; font-size: 2em; } b { display: block; text-align: right; } }
</style>
