<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div :class="$style.root">
	<canvas
		ref="canvas"
		:class="$style.canvas"
		tabindex="0"
		role="button"
		:aria-label="i18n.ts._elephantFlight.canvasLabel"
		@pointerdown.prevent="flap"
		@keydown.space.prevent="onKey"
		@keydown.up.prevent="onKey"
		@keydown.enter.prevent="onKey"
	></canvas>
	<div v-if="state === 'ready'" :class="$style.hint">{{ i18n.ts._elephantFlight.tapToStart }}</div>
</div>
</template>

<script lang="ts" setup>
import { onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue';
import { ElephantFlightGame } from './elephant-flight.engine.js';
import type { ElephantFlightState } from './elephant-flight.engine.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 難易度。参加額の安い順に 0 から。 */
	level: number;
	seed?: string;
}>();

const emit = defineEmits<{
	(ev: 'start'): void;
	(ev: 'pass', score: number): void;
	(ev: 'crash', score: number): void;
}>();

const canvas = useTemplateRef('canvas');
const state = ref<ElephantFlightState>('ready');
let game: ElephantFlightGame | null = null;

function flap() {
	canvas.value?.focus();
	game?.flap();
}

function onKey(ev: KeyboardEvent) {
	if (!ev.repeat) flap();
}

function reset() {
	game?.reset(props.level);
	state.value = 'ready';
	canvas.value?.focus();
}

/** 墜落を待たずに飛行を打ち切る。crash は発火しない。 */
function stop() {
	game?.stop();
	state.value = 'crashed';
}

onMounted(() => {
	if (!canvas.value) return;
	game = new ElephantFlightGame(canvas.value, {
		onStart: () => { state.value = 'flying'; emit('start'); },
		onPass: score => emit('pass', score),
		onCrash: score => { state.value = 'crashed'; emit('crash', score); },
	}, undefined, props.seed);
	reset();
});

watch(() => props.level, reset);

onUnmounted(() => game?.dispose());

function pause() {
	game?.pause();
}

function resume() {
	game?.resume();
	canvas.value?.focus();
}

function capture() {
	return game?.capture() ?? null;
}

function proof() {
	return game ? { frame: game.frame, flaps: game.flaps.filter(frame => frame < game!.frame) } : undefined;
}

defineExpose({ reset, stop, pause, resume, capture, proof });
</script>

<style lang="scss" module>
.root {
	position: relative;
	width: min(360px, 100%);
	margin: 0 auto;
}

.canvas {
	display: block;
	width: 100%;
	aspect-ratio: 2 / 3;
	border-radius: var(--MI-radius);
	touch-action: manipulation;
	cursor: pointer;
	user-select: none;

	&:focus-visible {
		outline: 2px solid var(--MI_THEME-focus);
		outline-offset: 2px;
	}
}

.hint {
	position: absolute;
	left: 0;
	right: 0;
	top: 62%;
	text-align: center;
	font-weight: bold;
	font-size: 1.2em;
	// 色を固定した Canvas の空に重ねる文字なので、テーマの色変数は使わない。
	color: #fff;
	text-shadow: 0 1px 4px rgba(0, 0, 0, 0.6);
	pointer-events: none;
}
</style>
