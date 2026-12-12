<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->
<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 700px;">
		<div class="_gaps_m">
			<MkInfo>{{ i18n.ts._bubbleChallenge.settingsHint }}</MkInfo>
			<template v-if="form">
				<MkSwitch v-model="form.enabled">{{ i18n.ts._bubbleChallenge.enabled }}</MkSwitch>
				<MkInput v-model="form.bankApiUrl" type="url"><template #label>{{ i18n.ts._bubbleChallenge.bankApiUrl }}</template></MkInput>
				<MkInput v-model="form.bankPageUrl" type="url"><template #label>{{ i18n.ts._bubbleChallenge.bankPageUrl }}</template></MkInput>
				<MkInput v-model="form.authUrl" type="url"><template #label>{{ i18n.ts._bubbleChallenge.authUrl }}</template></MkInput>
				<MkInput v-model="apiKey" type="password" autocomplete="new-password" :placeholder="keyConfigured ? i18n.ts._bubbleChallenge.keepKey : ''"><template #label>{{ i18n.ts._bubbleChallenge.apiKey }}</template></MkInput>
				<MkSwitch v-if="keyConfigured" v-model="clearKey">{{ i18n.ts._bubbleChallenge.clearKey }}</MkSwitch>
				<MkInput v-model="stakes"><template #label>{{ i18n.ts._bubbleChallenge.stakes }}</template></MkInput>
				<MkInput v-model="form.rewardMultiplier" type="number" :min="1" :max="10"><template #label>{{ i18n.ts._bubbleChallenge.multiplier }}</template></MkInput>
				<MkInput v-model="form.bonusChancePercent" type="number" :min="0" :max="100"><template #label>{{ i18n.ts._bubbleChallenge.elephantChance }}</template></MkInput>
				<MkInfo>{{ i18n.ts._bubbleChallenge.elephantClearRules }}</MkInfo>
				<MkInput v-model="form.idleSeconds" type="number" :min="30" :max="600"><template #label>{{ i18n.ts._bubbleChallenge.idleSeconds }}</template></MkInput>
				<MkSwitch v-model="form.flightEnabled">{{ i18n.ts._elephantFlight.adminEnabled }}</MkSwitch>
				<MkInput v-model="flightTiers"><template #label>{{ i18n.ts._elephantFlight.adminTiers }}</template><template #caption>{{ i18n.ts._elephantFlight.adminTiersDescription }}</template></MkInput>
				<MkInput v-model="form.flightRewardMultiplier" type="number" :min="1" :max="10"><template #label>{{ i18n.ts._elephantFlight.adminMultiplier }}</template></MkInput>
				<div class="_buttons"><MkButton primary :disabled="busy" @click="save">{{ i18n.ts.save }}</MkButton><MkButton :disabled="busy || !keyConfigured" @click="test">{{ i18n.ts._bubbleChallenge.testConnection }}</MkButton></div>
				<MkInfo v-if="connection">{{ i18n.ts._bubbleChallenge.connected }}: {{ connection }}</MkInfo>
			</template>
		</div>
	</div>
</PageWithHeader>
</template>
<script lang="ts" setup>
import { onMounted, ref, watch } from 'vue';
import type { entities } from 'misskey-js';
import MkInput from '@/components/MkInput.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import MkButton from '@/components/MkButton.vue';
import MkInfo from '@/components/MkInfo.vue';
import { i18n } from '@/i18n.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import * as os from '@/os.js';
import { definePage } from '@/page.js';

const form = ref<entities.AdminBubbleGameResponse['settings'] | null>(null);
const apiKey = ref('');
const clearKey = ref(false);
const keyConfigured = ref(false);
const stakes = ref('100, 200, 500');
const flightTiers = ref('100:3, 200:5, 500:8');
const formatTiers = (tiers: { stake: number; percent: number }[]) => tiers.map(tier => `${tier.stake}:${tier.percent}`).join(', ');
const parseTiers = (text: string) => text.split(/[,、\s]+/).filter(Boolean).map(item => { const [stake, percent] = item.split(/[:：]/).map(Number); return { stake, percent }; });
const busy = ref(false);
const connection = ref('');
watch(apiKey, value => { if (value) clearKey.value = false; });
watch(clearKey, value => { if (value) { apiKey.value = ''; if (form.value) { form.value.enabled = false; form.value.flightEnabled = false; } } });
onMounted(async () => {
	const result = await misskeyApi('admin/bubble-game', { action: 'get' });
	form.value = result.settings;
	stakes.value = result.settings.stakes.join(', ');
	flightTiers.value = formatTiers(result.settings.flightTiers);
	keyConfigured.value = result.apiKeyConfigured;
});

async function save() {
	if (!form.value || busy.value) return;
	busy.value = true;
	try {
		const result = await os.apiWithDialog('admin/bubble-game', {
			action: 'save', settings: { ...form.value, stakes: stakes.value.split(/[,、\s]+/).filter(Boolean).map(Number), flightTiers: parseTiers(flightTiers.value) },
			...(apiKey.value ? { apiKey: apiKey.value } : {}), clearApiKey: clearKey.value,
		});
		form.value = result.settings;
		flightTiers.value = formatTiers(result.settings.flightTiers);
		keyConfigured.value = result.apiKeyConfigured;
		apiKey.value = '';
		clearKey.value = false;
		connection.value = '';
	} finally { busy.value = false; }
}

async function test() {
	busy.value = true;
	try { connection.value = (await os.apiWithDialog('admin/bubble-game', { action: 'test' })).connection ?? ''; } finally { busy.value = false; }
}

definePage(() => ({ title: i18n.ts._bubbleChallenge.adminTitle, icon: 'ti ti-device-gamepad' }));
</script>
