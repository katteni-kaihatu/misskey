<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div>
	<MkLoading v-if="loading && !items.length"/>
	<p v-if="error" :class="$style.message" role="status">{{ i18n.ts._musicHistory.fetchFailed }}</p>
	<p v-else-if="!loading && !items.length" :class="$style.message">{{ i18n.ts._musicHistory.empty }}</p>
	<div v-for="entry in items" :key="entry.id" :class="$style.row"><MkMusicHistoryItem :entry="entry" :iconOnly="iconOnly" @deleted="remove"/></div>
	<MkButton v-if="paginated && hasMore" full :disabled="loading || loadingMore" @click="loadMore">{{ i18n.ts.loadMore }}</MkButton>
</div>
</template>

<script lang="ts" setup>
import { onScopeDispose, ref, shallowRef, watch } from 'vue';
import { useInterval } from '@@/js/use-interval.js';
import type { MusicHistoryListResponse } from 'misskey-js/entities.js';
import MkMusicHistoryItem from '@/components/MkMusicHistoryItem.vue';
import MkButton from '@/components/MkButton.vue';
import { i18n } from '@/i18n.js';
import { misskeyApi } from '@/utility/misskey-api.js';

const props = withDefaults(defineProps<{ mode: 'global' | 'following'; paginated?: boolean; pageSize?: number; iconOnly?: boolean }>(), { paginated: false, pageSize: 10 });
const items = shallowRef<MusicHistoryListResponse>([]);
const loading = ref(false);
const loadingMore = ref(false);
const hasMore = ref(false);
const error = ref(false);
let generation = 0;
let disposed = false;
onScopeDispose(() => { disposed = true; generation++; });

async function refresh(force = false): Promise<void> {
	if (!force && (loading.value || loadingMore.value || window.document.hidden)) return;
	const current = ++generation;
	loading.value = true;
	loadingMore.value = false;
	try {
		const result = await misskeyApi('music-history/list', { mode: props.mode, limit: props.pageSize }, undefined, AbortSignal.timeout(8000));
		if (disposed || generation !== current) return;
		items.value = result; hasMore.value = result.length === props.pageSize; error.value = false;
	} catch { if (!disposed && generation === current) error.value = true; } finally { if (generation === current) loading.value = false; }
}

async function loadMore(): Promise<void> {
	if (loading.value || loadingMore.value || !hasMore.value || !items.value.length) return;
	const current = generation;
	loadingMore.value = true;
	try {
		const result = await misskeyApi('music-history/list', { mode: props.mode, limit: props.pageSize, untilId: items.value.at(-1)!.id }, undefined, AbortSignal.timeout(8000));
		if (disposed || generation !== current) return;
		items.value = [...items.value, ...result]; hasMore.value = result.length === props.pageSize; error.value = false;
	} catch { if (!disposed && generation === current) error.value = true; } finally { if (generation === current) loadingMore.value = false; }
}

function remove(id: string): void { items.value = items.value.filter(item => item.id !== id); }

watch(() => props.mode, () => { items.value = []; void refresh(true); }, { immediate: true });
useInterval(() => { if (!props.paginated) void refresh(); }, 15_000, { immediate: false, afterMounted: true });
defineExpose({ refresh });
</script>

<style lang="scss" module>
.row + .row { border-top: 1px solid var(--MI_THEME-divider); }
.message { padding: 20px 16px; margin: 0; text-align: center; font-size: 0.85em; opacity: 0.7; }
</style>
