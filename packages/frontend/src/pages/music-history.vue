<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 700px;">
		<div class="_gaps">
			<div :class="$style.intro"><p>{{ i18n.ts._musicHistory.description }}</p><MkA to="/settings/profile" class="_link">{{ i18n.ts._musicHistory.setup }}</MkA></div>
			<template v-if="entryId">
				<MkInfo v-if="failed" warn>{{ i18n.ts._musicHistory.fetchFailed }}</MkInfo>
				<div v-else-if="entry" class="_panel"><MkMusicHistoryItem :entry="entry" @deleted="entry = null"/></div>
				<MkLoading v-else-if="loading"/>
				<MkA to="/music-history" class="_link">{{ i18n.ts._musicHistory.more }}</MkA>
			</template>
			<template v-else>
				<div class="_buttons" role="group" :aria-label="i18n.ts._musicHistory.feed">
					<MkButton :primary="mode === 'global'" :aria-pressed="mode === 'global'" @click="mode = 'global'">{{ i18n.ts._musicHistory.global }}</MkButton>
					<MkButton :primary="mode === 'following'" :aria-pressed="mode === 'following'" @click="mode = 'following'">{{ i18n.ts._musicHistory.following }}</MkButton>
					<MkButton transparent :aria-label="i18n.ts.reload" @click="feed?.refresh(true)"><i class="ti ti-refresh" aria-hidden="true"></i></MkButton>
				</div>
				<div class="_panel"><MkMusicHistoryFeed ref="feed" :mode="mode" paginated :pageSize="20"/></div>
			</template>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { onScopeDispose, ref, shallowRef, useTemplateRef, watch } from 'vue';
import type { MusicHistoryShowResponse } from 'misskey-js/entities.js';
import MkMusicHistoryFeed from '@/components/MkMusicHistoryFeed.vue';
import MkMusicHistoryItem from '@/components/MkMusicHistoryItem.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkButton from '@/components/MkButton.vue';
import { i18n } from '@/i18n.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { definePage } from '@/page.js';

const props = defineProps<{ entryId?: string }>();
const mode = ref<'global' | 'following'>('global');
const feed = useTemplateRef('feed');
const entry = shallowRef<MusicHistoryShowResponse | null>(null);
const failed = ref(false);
const loading = ref(false);
let generation = 0;
onScopeDispose(() => { generation++; });
watch(() => props.entryId, async id => {
	const current = ++generation;
	entry.value = null; failed.value = false; loading.value = !!id;
	if (!id) return;
	try { const result = await misskeyApi('music-history/show', { entryId: id }); if (generation === current) entry.value = result; } catch { if (generation === current) failed.value = true; } finally { if (generation === current) loading.value = false; }
}, { immediate: true });
definePage(() => ({ title: i18n.ts._musicHistory.title, icon: 'ti ti-disc' }));
</script>

<style lang="scss" module>
.intro { font-size: 0.9em; line-height: 1.6; p { margin: 0 0 8px; } }
</style>
