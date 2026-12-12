<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkContainer :showHeader="widgetProps.showHeader" data-testid="mkw-nowPlaying">
	<template #icon><i class="ti ti-music" aria-hidden="true"></i></template>
	<template #header>{{ i18n.ts._widgets.nowPlaying }}</template>
	<template #func="{ buttonStyleClass }">
		<button class="_button" :class="buttonStyleClass" :aria-label="i18n.ts.reload" :disabled="fetching" @click="refresh">
			<i class="ti ti-refresh" aria-hidden="true"></i>
		</button>
	</template>
	<div :class="$style.root">
		<MkLoading v-if="fetching && !loaded"/>
		<p v-else-if="failed" :class="$style.message" role="status">{{ i18n.ts._nowPlaying.fetchFailed }}</p>
		<p v-else-if="items.length === 0" :class="$style.message">{{ i18n.ts._nowPlaying.nobodyPlaying }}</p>
		<ul v-else :class="$style.list">
			<li v-for="item in items" :key="item.user.id" :class="$style.item">
				<MkAvatar :user="item.user" :class="$style.avatar" link preview nowPlaying/>
				<div :class="$style.body">
					<div :class="$style.track">
						<MkNowPlayingCover :imageUrl="item.track.imageUrl" :size="44"/>
						<div :class="$style.song"><a :href="item.track.url" :title="item.track.title" target="_blank" rel="noopener noreferrer">{{ item.track.title }}</a><span :title="item.track.artist">{{ item.track.artist }}</span></div>
					</div>
					<div :class="$style.actions">
						<MkNowPlayingReactions v-if="item.listeningId" :key="item.listeningId" :item="item" @changed="refreshAfterReaction" @mutating="invalidatePoll" @mutated="refreshAfterReaction"/>
						<button class="_button" :class="$style.share" :aria-label="i18n.tsx._nowPlaying.shareTrack({ title: item.track.title })" :title="i18n.ts.share" :disabled="sharingUserId !== null" @click="share(item.user.id, item.track)">
							<i :class="sharingUserId === item.user.id ? 'ti ti-loader' : 'ti ti-share'" aria-hidden="true"></i>
						</button>
					</div>
				</div>
			</li>
		</ul>
	</div>
</MkContainer>
</template>

<script lang="ts" setup>
import { onScopeDispose, ref, shallowRef } from 'vue';
import type { UsersListeningResponse } from 'misskey-js/entities.js';
import { useInterval } from '@@/js/use-interval.js';
import { useWidgetPropsManager } from './widget.js';
import type { WidgetComponentEmits, WidgetComponentExpose, WidgetComponentProps } from './widget.js';
import type { FormWithDefault, GetFormResultType } from '@/utility/form.js';
import MkContainer from '@/components/MkContainer.vue';
import MkNowPlayingCover from '@/components/MkNowPlayingCover.vue';
import MkNowPlayingReactions from '@/components/MkNowPlayingReactions.vue';
import { i18n } from '@/i18n.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { shareNowPlaying } from '@/utility/share-now-playing.js';
import type { NowPlayingTrack } from '@/utility/now-playing.js';

const name = 'nowPlaying';
const widgetPropsDef = {
	showHeader: { type: 'boolean', label: i18n.ts._widgetOptions.showHeader, default: true },
} satisfies FormWithDefault;
type WidgetProps = GetFormResultType<typeof widgetPropsDef>;
const props = defineProps<WidgetComponentProps<WidgetProps>>();
const emit = defineEmits<WidgetComponentEmits<WidgetProps>>();
const { widgetProps, configure } = useWidgetPropsManager(name, widgetPropsDef, props, emit);

const items = shallowRef<UsersListeningResponse>([]);
const fetching = ref(false);
const loaded = ref(false);
const failed = ref(false);
const sharingUserId = ref<string | null>(null);
let disposed = false;
let pollGeneration = 0;
let refreshQueued = false;
onScopeDispose(() => { disposed = true; });

function invalidatePoll(): void { pollGeneration++; }

function refreshAfterReaction(): void {
	pollGeneration++;
	if (fetching.value) refreshQueued = true;
	else void refresh();
}

async function share(userId: string, track: NowPlayingTrack): Promise<void> {
	if (sharingUserId.value !== null) return;
	sharingUserId.value = userId;
	try {
		await shareNowPlaying(track);
	} finally {
		sharingUserId.value = null;
	}
}

async function refresh(): Promise<void> {
	if (fetching.value) return;
	fetching.value = true;
	const generation = pollGeneration;
	try {
		const result = await misskeyApi('users/listening', { limit: 10 }, undefined, AbortSignal.timeout(8000));
		if (disposed || generation !== pollGeneration) return;
		items.value = result;
		failed.value = false;
	} catch {
		if (disposed || generation !== pollGeneration) return;
		items.value = [];
		failed.value = true;
	} finally {
		loaded.value = true;
		fetching.value = false;
		if (!disposed && refreshQueued) { refreshQueued = false; void refresh(); }
	}
}

useInterval(refresh, 5000, { immediate: true, afterMounted: true });
defineExpose<WidgetComponentExpose>({ name, configure, id: props.widget?.id ?? null });
</script>

<style lang="scss" module>
.root {
	container-type: inline-size;
}
.list {
	margin: 0;
	padding: 0;
	list-style: none;
}
.item {
	display: flex;
	align-items: flex-start;
	gap: 10px;
	padding: 14px 16px;
	& + & { border-top: 1px solid var(--MI_THEME-divider); }
}
.avatar {
	flex-shrink: 0;
	width: 32px;
	height: 32px;
}
.body {
	display: flex;
	flex: 1;
	flex-direction: column;
	align-items: flex-start;
	gap: 4px;
	min-width: 0;
}
.track { display: grid; grid-template-columns: 44px minmax(0, 1fr); align-items: start; gap: 10px; width: 100%; }
.song {
	min-width: 0;
	display: flex;
	flex-direction: column;
	gap: 4px;
	> a { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; font-weight: bold; line-height: 1.4; }
	> span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.8em; opacity: 0.7; }
}
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 2px; }
.share {
	flex-shrink: 0;
	padding: 4px 8px;
	border-radius: 4px;
	color: var(--MI_THEME-fg);
	&:hover { background: var(--MI_THEME-buttonHoverBg); }
	&:disabled { opacity: 0.5; }
}
.message {
	margin: 0;
	padding: 24px 16px;
	font-size: 0.9em;
	text-align: center;
	opacity: 0.7;
}
</style>
