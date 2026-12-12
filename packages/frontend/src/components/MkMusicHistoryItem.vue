<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<article :class="$style.root" data-testid="music-history-entry">
	<MkAvatar :user="item.user" :class="$style.avatar" link preview/>
	<div :class="[$style.body, { [$style.compact]: iconOnly }]">
		<header :class="[$style.header, { [$style.iconOnly]: iconOnly }]">
			<MkA v-if="!iconOnly" :to="userPage(item.user)" :class="$style.name"><MkUserName :user="item.user"/></MkA>
			<MkA :to="`/music-history?entry=${item.id}`" :aria-label="i18n.ts._musicHistory.openEntry"><MkTime :time="item.playedAt"/></MkA>
			<i v-if="item.visibility === 'followers'" class="ti ti-lock" :title="i18n.ts._visibility.followers" :aria-label="i18n.ts._visibility.followers"></i>
		</header>
		<div :class="$style.track">
			<MkNowPlayingCover :imageUrl="item.track.imageUrl" :size="44"/>
			<div :class="$style.song"><a :href="item.track.url" :title="item.track.title" target="_blank" rel="noopener noreferrer">{{ item.track.title }}</a><span :title="item.track.artist">{{ item.track.artist }}</span></div>
		</div>
		<div :class="$style.actions">
			<button v-for="(count, reaction) in item.reactions" :key="reaction" class="_button" :class="[$style.reaction, { [$style.reacted]: item.myReaction === reaction }]" :aria-pressed="item.myReaction === reaction" :aria-label="i18n.tsx._musicHistory.reactionCount({ reaction, count })" :disabled="busy" @click="react(reaction)">
				<MkReactionIcon :reaction="reaction"/><span>{{ count }}</span>
			</button>
			<button class="_button" :class="$style.action" :disabled="busy" :aria-label="i18n.ts._musicHistory.react" @click="pick"><i class="ti ti-mood-plus" aria-hidden="true"></i></button>
			<button v-if="$i?.id === item.user.id" class="_button" :class="$style.action" :disabled="busy" :aria-label="i18n.ts.delete" @click="remove"><i class="ti ti-trash" aria-hidden="true"></i></button>
		</div>
	</div>
</article>
</template>

<script lang="ts" setup>
import { onScopeDispose, ref, shallowRef, watch } from 'vue';
import type { MusicHistoryListResponse } from 'misskey-js/entities.js';
import { userPage } from '@@/js/user.js';
import MkNowPlayingCover from '@/components/MkNowPlayingCover.vue';
import MkReactionIcon from '@/components/MkReactionIcon.vue';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import * as os from '@/os.js';

const props = defineProps<{ entry: MusicHistoryListResponse[number]; iconOnly?: boolean }>();
const emit = defineEmits<{ (event: 'deleted', id: string): void }>();
const item = shallowRef(props.entry);
watch(() => props.entry, value => { item.value = value; });
const busy = ref(false);
let disposed = false;
onScopeDispose(() => { disposed = true; });

async function react(reaction: string): Promise<void> {
	if (busy.value || !$i) return;
	busy.value = true;
	try {
		if (item.value.myReaction === reaction) await misskeyApi('music-history/reactions/delete', { entryId: item.value.id });
		else await misskeyApi('music-history/reactions/create', { entryId: item.value.id, reaction });
		const updated = await misskeyApi('music-history/show', { entryId: item.value.id });
		if (!disposed) item.value = updated;
	} catch (error) {
		if ((error as { code?: string }).code === 'NO_SUCH_MUSIC_HISTORY_ENTRY') emit('deleted', item.value.id);
		if (!disposed) await os.alert({ type: 'error', text: i18n.ts._musicHistory.fetchFailed });
	} finally { busy.value = false; }
}

async function pick(event: MouseEvent): Promise<void> {
	if (busy.value || !$i) return;
	const reaction = await os.pickEmoji(event.currentTarget as HTMLElement, { asReactionPicker: true });
	if (!disposed) await react(reaction);
}

async function remove(): Promise<void> {
	if (busy.value || !$i || (await os.confirm({ type: 'warning', text: i18n.ts._musicHistory.deleteConfirm })).canceled) return;
	busy.value = true;
	try { await misskeyApi('music-history/delete', { entryId: item.value.id }); emit('deleted', item.value.id); } catch { if (!disposed) await os.alert({ type: 'error', text: i18n.ts._musicHistory.fetchFailed }); } finally { busy.value = false; }
}
</script>

<style lang="scss" module>
.root { display: flex; align-items: flex-start; gap: 10px; min-width: 0; padding: 14px 16px; }
.avatar { flex-shrink: 0; width: 32px; height: 32px; }
.body { flex: 1; min-width: 0; }
.compact {
	display: grid;
	grid-template-columns: minmax(0, 1fr) max-content;
	column-gap: 8px;
	> .header { grid-column: 2; grid-row: 1; }
	> .track { grid-column: 1; grid-row: 1; margin-top: 0; }
	> .actions { grid-column: 1 / -1; margin-top: 6px; }
}
.header { display: flex; align-items: baseline; gap: 8px; font-size: 0.8em; > a:not(.name) { flex-shrink: 0; opacity: 0.7; } }
.iconOnly { justify-content: flex-end; }
.name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: bold; }
.track { display: grid; grid-template-columns: 44px minmax(0, 1fr); align-items: start; gap: 10px; margin-top: 8px; }
.song {
	min-width: 0;
	display: flex;
	flex-direction: column;
	gap: 4px;
	> a {
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		overflow: hidden;
		overflow-wrap: anywhere;
		font-weight: bold;
		line-height: 1.4;
	}
	> span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.8em; opacity: 0.7; }
}
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 8px; }
.action, .reaction { padding: 4px 8px; border-radius: 6px; &:disabled { opacity: 0.5; } &:not(:disabled):hover { background: var(--MI_THEME-buttonHoverBg); } }
.reaction { display: inline-flex; align-items: center; gap: 5px; background: var(--MI_THEME-buttonBg); font-size: 0.85em; border: 1px solid transparent; }
.reacted { border-color: var(--MI_THEME-accent); background: var(--MI_THEME-accentedBg); }
</style>
