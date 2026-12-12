<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div class="_woodenFrame">
	<div class="_woodenFrameInner" :class="$style.content">
		<b>{{ i18n.ts._bubbleChallenge.recentResults }}</b>
		<div v-if="loading" :class="$style.message" role="status">{{ i18n.ts.loading }}</div>
		<div v-else-if="failed" :class="$style.message" role="status">{{ i18n.ts._bubbleChallenge.recentResultsUnavailable }}</div>
		<div v-else-if="records.length === 0" :class="$style.message">{{ i18n.ts._bubbleChallenge.noRecentResults }}</div>
		<div v-else :class="$style.records">
			<div v-for="record in records" :key="record.id" :class="$style.record">
				<MkAvatar :user="record.user" :link="false" :class="$style.avatar"/>
				<MkUserName :user="record.user" :nowrap="true" :class="$style.name"/>
				<span v-if="record.level != null" :class="$style.difficulty">{{ difficulty(record.level) }}</span>
				<span :class="$style.amounts" role="group" :aria-label="[record.level == null ? '' : difficulty(record.level), i18n.tsx._elephantFlight.recentResult({ score: record.score.toLocaleString(), stake: record.stake.toLocaleString(), earned: record.earned.toLocaleString(), net: signed(record.net) })].filter(Boolean).join(' / ')">
					<span :class="$style.reward">{{ i18n.tsx._elephantFlight.passedCount({ count: record.score.toLocaleString() }) }} / {{ record.stake.toLocaleString() }} → {{ record.earned.toLocaleString() }}🐘</span>
					<b :class="{ [$style.positive]: record.net > 0 }">{{ signed(record.net) }}🐘</b>
				</span>
			</div>
		</div>
	</div>
</div>
</template>

<script lang="ts" setup>
import { onMounted, ref, shallowRef } from 'vue';
import type { entities } from 'misskey-js';
import { i18n } from '@/i18n.js';
import { misskeyApiGet } from '@/utility/misskey-api.js';

const records = shallowRef<entities.FlightGameChallengeHistoryResponse>([]);
const loading = ref(true);
const failed = ref(false);
const signed = (amount: number) => `${amount > 0 ? '+' : ''}${amount.toLocaleString()}`;
const difficulty = (level: number) => level === 0 ? i18n.ts._elephantFlight.easy : level === 1 ? i18n.ts._elephantFlight.normal : i18n.ts._elephantFlight.hard;

onMounted(async () => {
	try {
		records.value = await misskeyApiGet('flight-game/challenge-history', {});
	} catch {
		failed.value = true;
	} finally {
		loading.value = false;
	}
});
</script>

<style lang="scss" module>
.content { padding: 16px; }
.message { margin-top: 10px; }
.records { margin-top: 10px; }
.record { display: flex; align-items: center; gap: 4px; line-height: 24px; padding-top: 4px; white-space: nowrap; }
.avatar { width: 24px; height: 24px; flex-shrink: 0; }
.name { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.difficulty { flex-shrink: 0; font-size: 85%; }
.amounts { display: flex; align-items: baseline; gap: 8px; margin-left: auto; padding-left: 4px; flex-shrink: 0; font-variant-numeric: tabular-nums; }
.reward { font-size: 85%; opacity: 0.75; }
.positive { color: var(--MI_THEME-success); }
</style>
