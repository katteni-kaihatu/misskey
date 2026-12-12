<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<section class="_gaps_m">
	<div>{{ i18n.ts._musicHistory.settingsDescription }}</div>
	<MkInfo v-if="failed" warn>{{ i18n.ts._musicHistory.fetchFailed }} <MkButton small @click="load">{{ i18n.ts.reload }}</MkButton></MkInfo>
	<MkInfo v-if="!lastFmUsername">{{ i18n.ts._musicHistory.needsLastFm }}</MkInfo>
	<MkSelect v-model="visibility" :items="options" :disabled="!loaded || busy"><template #label>{{ i18n.ts._musicHistory.visibility }}</template></MkSelect>
	<div :class="$style.caption">{{ i18n.ts._musicHistory.privacyHint }}</div>
	<MkButton primary :disabled="!loaded || busy || (visibility !== 'off' && !lastFmUsername)" @click="save">{{ i18n.ts.save }}</MkButton>
</section>
</template>

<script lang="ts" setup>
import { computed, onMounted, onScopeDispose, ref } from 'vue';
import MkSelect from '@/components/MkSelect.vue';
import MkButton from '@/components/MkButton.vue';
import MkInfo from '@/components/MkInfo.vue';
import { useMkSelect } from '@/composables/use-mkselect.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';

const props = defineProps<{ lastFmUsername: string }>();
const { model: visibility, def: options } = useMkSelect({
	items: computed(() => [
		{ value: 'off', label: i18n.ts._musicHistory.off },
		...(props.lastFmUsername ? [
			{ value: 'public', label: i18n.ts._visibility.public },
			{ value: 'followers', label: i18n.ts._visibility.followers },
		] as const : []),
	] as const), initialValue: 'off',
});
const busy = ref(false);
const loaded = ref(false);
const failed = ref(false);
let disposed = false;
onScopeDispose(() => { disposed = true; });

async function load(): Promise<void> {
	try { const setting = await misskeyApi('music-history/settings', {}); if (!disposed) { visibility.value = setting.visibility; loaded.value = true; failed.value = false; } } catch { if (!disposed) failed.value = true; }
}

async function save(): Promise<void> {
	if (busy.value || !loaded.value) return;
	busy.value = true;
	try { await misskeyApi('music-history/settings/update', { visibility: visibility.value }); if (!disposed) os.success(); } catch { if (!disposed) await os.alert({ type: 'error', text: i18n.ts._musicHistory.fetchFailed }); } finally { busy.value = false; }
}

onMounted(load);
</script>

<style lang="scss" module>
.caption { font-size: 0.85em; line-height: 1.6; opacity: 0.75; }
</style>
