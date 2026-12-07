/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { afterEach, expect, test, vi } from 'vitest';
import { render } from '@testing-library/vue';
import { defineComponent, h, nextTick } from 'vue';
import locales from 'i18n';
import { updateI18n } from '@/i18n.js';
import Game from '@/pages/drop-and-fusion.game.vue';

const mocks = vi.hoisted(() => ({ api: vi.fn(), post: vi.fn(), loadAudio: vi.fn().mockResolvedValue(null) }));
vi.mock('@/os.js', () => ({ popup: vi.fn(() => ({ dispose: vi.fn() })), confirm: vi.fn(), promiseDialog: vi.fn(), post: mocks.post }));
vi.mock('@/page.js', () => ({ definePage: vi.fn() }));
vi.mock('@/i.js', () => ({ $i: { id: 'testuser' } }));
vi.mock('@/store.js', () => ({ store: { s: { darkMode: false } } }));
vi.mock('@/preferences.js', () => ({ prefer: { s: { 'game.dropAndFusion': { bgmVolume: 0.2, sfxVolume: 0.2 } }, commit: vi.fn() } }));
vi.mock('@/utility/achievements.js', () => ({ claimAchievement: vi.fn() }));
vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: mocks.api }));
vi.mock('@/utility/sound.js', () => ({ loadAudio: mocks.loadAudio, createSourceNode: vi.fn(), playUrl: vi.fn() }));
vi.mock('@/components/MkButton.vue', () => ({ default: { template: '<button><slot/></button>' } }));
vi.mock('@/components/MkRange.vue', () => ({ default: { template: '<div/>' } }));
vi.mock('@/components/MkNumber.vue', () => ({ default: { template: '<span/>' } }));
vi.mock('@/components/MkRippleEffect.vue', () => ({ default: { template: '<span/>' } }));
vi.mock('@/components/MkPlusOneEffect.vue', () => ({ default: { template: '<span/>' } }));
vi.mock('matter-js', async (original) => {
	const real = await original<typeof import('matter-js')>();
	return { ...real, Render: { create: () => ({ textures: {} }), lookAt: vi.fn(), run: vi.fn(), stop: vi.fn() } };
});
let view: ReturnType<typeof render> | undefined;
afterEach(() => { view?.unmount(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

test('the shared game applies input locally and preserves legacy rejected-drop sequence numbers on resume', async () => {
	vi.useFakeTimers(); updateI18n(locales['ja-JP']);
	vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
	vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
	vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 450, height: 600, left: 0, top: 0, right: 450, bottom: 600, x: 0, y: 0, toJSON: () => ({}) });
	vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ blob: async () => new Blob(['image']) }));
	vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
	let instance!: InstanceType<typeof Game>;
	const gameOver = vi.fn();
	const props = { gameMode: 'normal', mute: true, initialGame: { seed: 'legacy-input', frame: 60, ended: false, inputs: [
			{ frame: 30, sequence: 1, operation: 'drop', x: 225 },
			{ frame: 31, sequence: 2, operation: 'drop', x: 225 },
		] } };
	view = render(defineComponent({ setup: () => () => h(Game, { ...props, gameMode: 'normal', onGameOver: gameOver, ref: (value) => { instance = value as InstanceType<typeof Game>; } }) }), {
		global: { stubs: { MkButton: { template: '<button @click="$emit(\'click\')"><slot/></button>' }, MkRange: true, MkNumber: true, MkEllipsis: true, I18n: true } },
	});
	for (let i = 0; i < 20; i++) await Promise.resolve();
	await nextTick(); await vi.advanceTimersByTimeAsync(1000);
	const canvas = view.container.querySelector('canvas')!;
	canvas.parentElement!.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 170 }));
	const checkpoint = instance.getCheckpoint();
	expect(checkpoint.frame).toBe(60);
	expect(checkpoint.inputs).toHaveLength(3);
	expect(checkpoint.inputs[2]).toMatchObject({ sequence: 3, frame: 60, operation: 'drop', x: 170 });
	expect(mocks.api).not.toHaveBeenCalled();
	instance.stop();
	expect(instance.getCheckpoint().inputs.at(-1)).toMatchObject({ sequence: 4, operation: 'surrender' });
	expect(gameOver).toHaveBeenCalledTimes(1);

	const file = { id: 'result-image', type: 'image/png' };
	const drawImage = vi.fn();
	vi.stubGlobal('Image', class {
		src = '';
		width = 100;
		height = 100;
		addEventListener(_type: string, callback: () => void) { queueMicrotask(callback); }
	});
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage, fillRect: vi.fn(), fillText: vi.fn() } as unknown as CanvasRenderingContext2D);
	vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(callback => callback(new Blob(['png'], { type: 'image/png' })));
	vi.mocked(window.fetch).mockResolvedValue({ json: async () => file } as Response);
	await instance.share('バブルチャレンジ: 12🐘獲得');
	expect(drawImage).toHaveBeenCalledTimes(3); // frame, played board, logo
	expect(mocks.post).toHaveBeenCalledWith({ initialText: 'バブルチャレンジ: 12🐘獲得', initialFiles: [file], instant: true });
});
