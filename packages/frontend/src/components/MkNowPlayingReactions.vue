<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<span :class="$style.root">
	<button v-for="(count, reaction) in state.reactions" :key="reaction" class="_button" :class="[$style.reaction, { [$style.reacted]: state.myReaction === reaction }]" :aria-pressed="state.myReaction === reaction" :aria-label="i18n.tsx._musicHistory.reactionCount({ reaction, count })" :disabled="busy || !$i" @click="react(reaction)">
		<MkReactionIcon :reaction="reaction"/><span>{{ count }}</span>
	</button>
	<button class="_button" :class="$style.action" :disabled="busy || !$i" :aria-label="i18n.ts._musicHistory.react" @click="pick"><i class="ti ti-mood-plus" aria-hidden="true"></i></button>
</span>
</template>

<script lang="ts" setup>
import { onScopeDispose, ref, shallowRef, watch } from 'vue';
import type { UsersListeningResponse } from 'misskey-js/entities.js';
import MkReactionIcon from '@/components/MkReactionIcon.vue';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import * as os from '@/os.js';

const props = defineProps<{ item: UsersListeningResponse[number] }>();
const emit = defineEmits<{ (event: 'changed' | 'mutating' | 'mutated'): void }>();
const state = shallowRef({ reactions: props.item.reactions, myReaction: props.item.myReaction });
watch(() => props.item, item => { state.value = { reactions: item.reactions, myReaction: item.myReaction }; });
const busy = ref(false);
let disposed = false;
onScopeDispose(() => { disposed = true; });

async function react(reaction: string): Promise<void> {
	if (busy.value || !$i || !props.item.listeningId) return;
	const { user, listeningId } = props.item;
	busy.value = true;
	emit('mutating');
	try {
		const result = await misskeyApi('users/listening/react', { userId: user.id, listeningId, reaction: state.value.myReaction === reaction ? null : reaction });
		if (!disposed && listeningId === props.item.listeningId) state.value = result;
	} catch (error) {
		if (disposed) return;
		if ((error as { code?: string }).code === 'NOW_PLAYING_CHANGED') emit('changed');
		else await os.alert({ type: 'error', text: i18n.ts._musicHistory.fetchFailed });
	} finally { busy.value = false; if (!disposed) emit('mutated'); }
}

async function pick(event: MouseEvent): Promise<void> {
	if (busy.value || !$i) return;
	const id = props.item.listeningId;
	const reaction = await os.pickEmoji(event.currentTarget as HTMLElement, { asReactionPicker: true });
	if (!disposed && id === props.item.listeningId) await react(reaction);
}
</script>

<style lang="scss" module>
.root { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.action, .reaction { padding: 4px 8px; border-radius: 6px; &:disabled { opacity: 0.5; } &:not(:disabled):hover { background: var(--MI_THEME-buttonHoverBg); } }
.reaction { display: inline-flex; align-items: center; gap: 5px; background: var(--MI_THEME-buttonBg); font-size: 0.85em; border: 1px solid transparent; }
.reacted { border-color: var(--MI_THEME-accent); background: var(--MI_THEME-accentedBg); }
</style>
