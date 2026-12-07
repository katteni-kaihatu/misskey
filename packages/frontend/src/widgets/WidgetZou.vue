<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkContainer>
	<template #header>🐘銀</template>
	<div v-if="isUserRegistered">
		<div class="container">
			<div id="zandaka">
				残高:
			</div>
			<div id="balance">
				<span>{{ bankData?.balance ?? "---" }}</span>
			</div>
			<div>
				<span aria-hidden="true">🐘</span>
			</div>
		</div>
		<MkSpacer/>
		<div style="margin-left: 20px">えらいボタン</div>
		<div class="button-box">
			<MkButton v-if="!cooldown" :disabled="!furoData" @click="doFuro">お風呂🛀に入った</MkButton>
			<MkButton v-else>お風呂クールダウン中</MkButton>
		</div>
		<div class="switch-box">
			<MkSwitch v-model="skipNote">風呂キャンする（ノートしない）</MkSwitch>
		</div>
		<div class="button-box">
			<MkButton @click="doAnalytics">お風呂統計📈</MkButton>
		</div>
		<div style="text-align: center">
			<p>
				最後の🛀
				{{
					!furoData?.furos?.length ? "まだ" : new Date(furoData?.furos[0].time).toLocaleString()
				}}
			</p>
			<p>いまお風呂に入ると {{ furoData?.currentReward }}🐘もらえます</p>
			<p>お風呂に入るとホームに投稿されます</p>
		</div>
	</div>
	<div v-else>
		<div class="container2">
			<div>
				<p v-if="loading">{{ i18n.ts.loading }}</p>
				<p v-else-if="loadError">{{ i18n.ts._zouBank.loadFailed }}</p>
				<p v-else>{{ i18n.ts._zouBank.setupHint }}</p>
				<p><a class="_link" href="https://auth.resonite.love/" target="_blank" rel="noopener noreferrer">{{ i18n.ts._zouBank.linkAccount }}</a></p>
				<p><a class="_link" href="https://zoubank.resonite.love/login" target="_blank" rel="noopener noreferrer">{{ i18n.ts._zouBank.openBank }}</a></p>
			</div>
		</div>
	</div>
	<div class="button-box"><MkButton :disabled="loading" @click="loadAccount">{{ i18n.ts.reload }}</MkButton><a class="_link" href="https://zoubank.resonite.love/" target="_blank" rel="noopener noreferrer">{{ i18n.ts._zouBank.openBank }}</a></div>
</MkContainer>
</template>

<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { loadZouAccount } from './zou-bank.js';
import { useWidgetPropsManager } from './widget.js';
import type { ZouWallet, ZouFuro } from './zou-bank.js';
import type { WidgetComponentEmits, WidgetComponentExpose, WidgetComponentProps } from './widget.js';
import type { GetFormResultType } from '@/utility/form.js';
import MkContainer from '@/components/MkContainer.vue';
import MkButton from '@/components/MkButton.vue';
import MkSwitch from '@/components/MkSwitch.vue';

import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import * as os from '@/os.js';

const name = 'zou';

const bankData = ref<ZouWallet | null>(null);
const furoData = ref<ZouFuro | null>(null);
const rewardUserId = ref<string | null>(null);
const isUserRegistered = computed(() => bankData.value !== null);
const loading = ref(false);
const loadError = ref(false);

const cooldown = ref(false);
const skipNote = ref(false);

async function loadAccount() {
	if (!$i || loading.value) return;
	loading.value = true;
	loadError.value = false;
	try {
		const account = await loadZouAccount(window.location.origin, $i.id);
		bankData.value = account.wallet;
		furoData.value = account.furo;
		rewardUserId.value = account.rewardId;
	} catch {
		loadError.value = true;
	} finally {
		loading.value = false;
	}
}

onMounted(() => { void loadAccount(); window.addEventListener('focus', loadAccount); });
onUnmounted(() => window.removeEventListener('focus', loadAccount));

function calculateAverageBathTime(data) {
	let totalTime = 0;
	let durations = [];

	for (let i = 0; i < data.length - 1; i += 2) {
		const startTime = new Date(data[i].time);
		const endTime = new Date(data[i + 1].time);

		// 時間の差をミリ秒で計算し、分単位に変換
		const duration = (endTime - startTime) / (1000 * 60); // ミリ秒 -> 分に変換

		// 0分は除外
		if (duration > 10) {
			durations.push(duration);
			totalTime += duration;
		}
	}

	const average = durations.length > 0 ? totalTime / durations.length : 0;
	const minTime = durations.length > 0 ? Math.min(...durations) : 0;
	const maxTime = durations.length > 0 ? Math.max(...durations) : 0;

	return {
		average,
		minTime,
		maxTime,
	};
}

// 2. 入浴頻度の計算
function calculateBathFrequency(data) {
	const frequencyByDay = {};

	data.forEach(entry => {
		const date = new Date(entry.time);

		// 年・月・日だけを取り出し、フォーマット (YYYY-MM-DD) に整える
		const year = date.getFullYear();
		const month = String(date.getMonth() + 1).padStart(2, '0'); // 月は0始まりのため +1
		const day = String(date.getDate()).padStart(2, '0');
		const formattedDate = `${year}-${month}-${day}`;

		// 日ごとの頻度をカウント
		if (!frequencyByDay[formattedDate]) {
			frequencyByDay[formattedDate] = 0;
		}
		frequencyByDay[formattedDate]++;
	});

	return frequencyByDay;
}

function calculateBathsPerHour(data) {
	const bathsPerHour = Array(8).fill(0); // 3時間ごとの入浴回数を格納する配列

	data.forEach(entry => {
		const date = new Date(entry.time);

		// タイムスタンプを日本時間に変換
		const japanTime = new Date(date.getTime() + 9 * 60 * 60 * 1000); // UTCから9時間を加算して日本時間に変換

		const hour = japanTime.getUTCHours(); // 日本時間の時刻を取得 (UTC+9)

		// 3時間ごとの入浴回数をカウント
		bathsPerHour[Math.floor(hour / 3)]++;
	});

	return bathsPerHour;
}

function displayBathsPerHour(bathsPerHour) {
	for (let i = 0; i < bathsPerHour.length; i++) {
		console.log(`${i}時: ${bathsPerHour[i]}回`);
	}
}

async function doAnalytics() {
	if (!rewardUserId.value) return;
	const furoUser = await window.fetch('https://qol.kokoa.dev/user/furo/' + rewardUserId.value);
	const furoResult = await furoUser.json();
	const data = furoResult.furos;

	// 平均入浴時間と最小・最大時間
	const averageBathTime = calculateAverageBathTime(data);
	console.log('平均入浴間隔:', averageBathTime.average, '分');
	console.log('最短入浴間隔:', averageBathTime.minTime, '分');
	console.log('最長入浴間隔:', averageBathTime.maxTime, '分');

	const bathsPerHour = calculateBathsPerHour(data);
	displayBathsPerHour(bathsPerHour);

	os.post({
		initialText: `
$[x2 🛀入浴統計📈]
${$i.name ?? $i.username}さんは人生で${data.length}回お風呂に入りました！🛀
平均入浴間隔: ${Math.floor(averageBathTime.average * 100) / 100}分 (${Math.floor(averageBathTime.average / 6) / 10}時間)
最短入浴間隔: ${Math.floor(averageBathTime.minTime * 100) / 100}分 (${Math.floor(averageBathTime.minTime / 6) / 10}時間)
最長入浴間隔: ${Math.floor(averageBathTime.maxTime * 100) / 100}分 (${Math.floor(averageBathTime.maxTime / 6) / 10}時間)

時間ごとの入浴頻度:
${bathsPerHour.map((count, hour) => `${hour * 3}時～${(hour * 3) + 2}時: ${count}回`).join('\n')}
		`,
		initialCw: false,
		initialVisibility: 'public',
		initialLocalOnly: true,
		instant: true,
	});
}

function doFuro() {
	if (!rewardUserId.value || !furoData.value) return;
	if (cooldown.value) {
		void os.alert({ type: 'info', text: '１分おきにお風呂に入れます' });
		return;
	}

	cooldown.value = true;

	window.setTimeout(() => {
		cooldown.value = false;
	}, 60 * 1000);

	window.fetch('https://qol.kokoa.dev/user/furo/' + rewardUserId.value, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
		},
	}).then(async res => {
		if (!res.ok) throw new Error('Bath request failed');
		const furoResult = await res.json();

		const failedFuroCan = skipNote.value && Math.random() < 0.3;

		if (!skipNote.value || failedFuroCan) {
			if (furoResult.message === 'First time furo') {
				const postData = {
					text: `${$i.name ?? $i.username}は初めてお風呂に入りました！！🎉🎉🎉🎉`,
					visibility: 'home',
				};
				await misskeyApi('notes/create', postData);
			} else {
				const postData = {
					text: `${$i.name ?? $i.username}は${secondsToHms(furoResult.span)}ぶりにお風呂に入りました🛀
今回のお風呂で${furoResult.reward}🐘を獲得しました！`,
					visibility: 'home',
				};
				//
				await misskeyApi('notes/create', postData);
			}
		}

		if (failedFuroCan) {
			os.alert({
				type: 'warning',
				title: '風呂キャン失敗！',
				text: '残念！投稿されちゃった！',
			});
		}

		await loadAccount();
	}).catch(() => {
		cooldown.value = false;
		void os.alert({ type: 'error', text: i18n.ts._zouBank.loadFailed });
	});
}

// 秒を時分秒に変換(日本語
const secondsToHms = (d: number) => {
	d = Number(d) / 1000;
	const h = Math.floor(d / 3600);
	const m = Math.floor(d % 3600 / 60);
	const s = Math.floor(d % 3600 % 60);
	const hDisplay = h > 0 ? h + (h === 1 ? '時間' : '時間') : '';
	const mDisplay = m > 0 ? m + (m === 1 ? '分' : '分') : '';
	const sDisplay = s > 0 ? s + (s === 1 ? '秒' : '秒') : '';
	return hDisplay + mDisplay + sDisplay;
};

// const saveSettings = () => {
// 	defaultStore.set('widgetZou', {
// 	});
// };
// watch(() => toggleValue.value, () => {
// 	saveSettings();
// });
// watch(() => defaultStore.reactiveState.morse, newSettings => {
// 	toggleValue.value = newSettings.toggle.value;
// 	rangeValue.value = newSettings.freq.value;
// 	volume.value = newSettings.volume.value;
// });

const widgetPropsDef = {
	sound: {
		type: 'boolean' as const,
		default: true,
	},
};

type WidgetProps = GetFormResultType<typeof widgetPropsDef>;

const props = defineProps<WidgetComponentProps<WidgetProps>>();
const emit = defineEmits<WidgetComponentEmits<WidgetProps>>();

const { widgetProps, configure } = useWidgetPropsManager(name,
	widgetPropsDef,
	props,
	emit,
);

defineExpose<WidgetComponentExpose>({
	name,
	configure,
	id: props.widget ? props.widget.id : null,
});
</script>

<style scoped>
.container {
	width: 90%;
	margin: 0 auto;
	display: flex;
	flex-direction: row;
}

.container2 {
	width: 90%;
	margin: 0 auto;
	display: flex;
	flex-direction: row;
}

.container2 > div {
	padding-bottom: 1em;
}

.container > div {
	height: 80px;
}

.container > #zandaka {
	height: 80px;
	display: flex;
	align-items: end;
	justify-content: space-evenly;
	font-weight: bold;
}

.container > div > img {
	height: 80px;
}

.container > #balance {
	height: 80px;
	display: flex;
	align-items: center;
	justify-content: end;
	padding-right: 10px;
	flex-grow: 1;
}

.container > div > span {
	margin-top: auto;
	font-size: 50px;
	font-weight: bold;
}

.container > div > div > div {
	margin-top: auto;
	margin-bottom: 10px;
}

.button-box {
	display: flex;
	flex-wrap: wrap;
	flex-direction: row;
	justify-content: space-evenly;
	gap: 10px;
	margin: 10px;
}

.switch-box {
	display: flex;
	justify-content: center;
	margin: 10px;
}

</style>
