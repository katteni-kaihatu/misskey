/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { StoryObj } from '@storybook/vue3';
import MkUploaderItems from './MkUploaderItems.vue';
import type { UploaderItem } from '@/composables/use-uploader.js';

const mib = 1024 * 1024;
const file = new File([], 'video.mp4', { type: 'video/mp4' });
Object.defineProperty(file, 'size', { value: 512 * mib });

const uploading: UploaderItem = {
	id: 'upload',
	name: 'video',
	suffix: '.mp4',
	file,
	objectUrl: '',
	thumbnail: null,
	progress: { value: 128 * mib, max: file.size },
	transfer: { active: 3, bytesPerSecond: 3 * mib, secondsRemaining: 128 },
	uploading: true,
	uploaded: null,
	uploadFailed: false,
	aborted: false,
	preprocessing: false,
	preprocessProgress: null,
	compressionLevel: 0,
	watermarkPreset: null,
	watermarkLayers: null,
	imageFrameParams: null,
};

export const Default = {
	args: { items: [uploading] },
} satisfies StoryObj<typeof MkUploaderItems>;

export const Measuring = {
	args: { items: [{ ...uploading, transfer: { active: 1, bytesPerSecond: null, secondsRemaining: null } }] },
} satisfies StoryObj<typeof MkUploaderItems>;

export const Offline = {
	args: { items: [{ ...uploading, recovery: 'offline', transfer: null }] },
} satisfies StoryObj<typeof MkUploaderItems>;
