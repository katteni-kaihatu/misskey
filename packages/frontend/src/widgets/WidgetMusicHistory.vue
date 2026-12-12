<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkContainer :showHeader="widgetProps.showHeader" data-testid="mkw-musicHistory">
	<template #icon><i class="ti ti-disc" aria-hidden="true"></i></template>
	<template #header>{{ i18n.ts._widgets.musicHistory }}</template>
	<template #func="{ buttonStyleClass }"><button v-if="$i" class="_button" :class="buttonStyleClass" :aria-label="i18n.ts.settings" aria-haspopup="menu" :aria-expanded="menuOpened" @click="openSettings"><i class="ti ti-settings" aria-hidden="true"></i></button></template>
	<template v-if="$i">
		<div :class="$style.history" role="region" :aria-label="i18n.ts._widgets.musicHistory" tabindex="0">
			<MkMusicHistoryFeed ref="feed" :mode="mode" iconOnly/>
		</div>
	</template>
	<p v-else :class="$style.footer">{{ i18n.ts.signinRequired }}</p>
</MkContainer>
</template>

<script lang="ts" setup>
import { computed, ref, useTemplateRef } from 'vue';
import { useWidgetPropsManager } from './widget.js';
import type { WidgetComponentEmits, WidgetComponentExpose, WidgetComponentProps } from './widget.js';
import type { FormWithDefault, GetFormResultType } from '@/utility/form.js';
import MkContainer from '@/components/MkContainer.vue';
import MkMusicHistoryFeed from '@/components/MkMusicHistoryFeed.vue';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import * as os from '@/os.js';

const name = 'musicHistory';
const widgetPropsDef = {
	showHeader: { type: 'boolean', label: i18n.ts._widgetOptions.showHeader, default: true },
	mode: { type: 'string', default: 'global' as 'global' | 'following', hidden: true },
} satisfies FormWithDefault;
type WidgetProps = GetFormResultType<typeof widgetPropsDef>;
const props = defineProps<WidgetComponentProps<WidgetProps>>();
const emit = defineEmits<WidgetComponentEmits<WidgetProps>>();
const { widgetProps, configure, save } = useWidgetPropsManager(name, widgetPropsDef, props, emit);
const mode = computed(() => widgetProps.mode === 'following' ? 'following' : 'global');
const feed = useTemplateRef('feed');
const menuOpened = ref(false);

function setMode(value: 'global' | 'following'): void { widgetProps.mode = value; save(); }

async function openSettings(event: MouseEvent): Promise<void> {
	if (menuOpened.value) return;
	menuOpened.value = true;
	try {
		await os.popupMenu([
			{ type: 'label', text: i18n.ts._musicHistory.feed },
			{ type: 'radioOption', text: i18n.ts._musicHistory.global, active: computed(() => mode.value === 'global'), action: () => setMode('global') },
			{ type: 'radioOption', text: i18n.ts._musicHistory.following, active: computed(() => mode.value === 'following'), action: () => setMode('following') },
			{ type: 'divider' },
			{ type: 'link', text: i18n.ts._musicHistory.more, icon: 'ti ti-history', to: '/music-history' },
			{ text: i18n.ts.reload, icon: 'ti ti-refresh', action: () => { void feed.value?.refresh(true); } },
		], event.currentTarget as HTMLElement);
	} finally { menuOpened.value = false; }
}

defineExpose<WidgetComponentExpose>({ name, configure, id: props.widget?.id ?? null });
</script>

<style lang="scss" module>
.history { max-height: 330px; overflow-y: auto; overscroll-behavior: contain; }
.footer { padding: 12px 16px; margin: 0; text-align: center; font-size: 0.85em; border-top: 1px solid var(--MI_THEME-divider); }
</style>
