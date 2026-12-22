/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineAsyncComponent } from 'vue';
import * as Misskey from 'misskey-js';
import { apiUrl } from '@@/js/config.js';
import type { UploaderFeatures } from '@/composables/use-uploader.js';
import * as os from '@/os.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { useStream } from '@/stream.js';
import { i18n } from '@/i18n.js';
import { prefer } from '@/preferences.js';
import { $i } from '@/i.js';
import { instance } from '@/instance.js';
import { globalEvents } from '@/events.js';
import { getProxiedImageUrl } from '@/utility/media-proxy.js';
import { DriveUploadError, uploadDriveFile } from '@/utility/drive-upload.js';
import type { UploadRecovery } from '@/utility/drive-upload.js';
import type { UploadTransfer } from '@/utility/drive-upload-meter.js';
import { genId } from '@/utility/id.js';

type UploadReturnType = {
	filePromise: Promise<Misskey.entities.DriveFile>;
	abort: () => void;
};

export class UploadAbortedError extends Error {
	constructor() {
		super('Upload aborted');
	}
}

export function uploadFile(file: File | Blob, options: {
	name?: string;
	autoName?: boolean;
	folderId?: string | null;
	isSensitive?: boolean;
	caption?: string | null;
	onRecovery?: (state: UploadRecovery) => void;
	onTransfer?: (transfer: UploadTransfer | null) => void;
	onProgress?: (ctx: { total: number; loaded: number; }) => void;
} = {}): UploadReturnType {
	const controller = new AbortController();
	const { signal } = controller;
	const filePromise = (async () => {
		if ($i == null) throw new Error('Not signed in');
		// A single part also needs an idempotent completion if the response is lost.
		const resumable = instance.maxDriveUploadSize != null && crypto.subtle != null && file.size > 0;
		const limit = resumable ? (instance.maxDriveUploadSize ?? instance.maxFileSize) : instance.maxFileSize;
		try {
			if (file.size > Math.min(limit, $i.policies.maxFileSizeMb * 1024 * 1024)) throw new DriveUploadError(413);
			const driveFile = await uploadDriveFile({
				url: apiUrl,
				userId: $i.id,
				token: $i.token,
				file,
				signal,
				autoName: options.autoName,
				metadata: {
					name: options.name ?? (file instanceof File ? file.name : 'untitled'),
					isSensitive: options.isSensitive ?? false,
					comment: options.caption,
					folderId: options.folderId,
					force: true,
				},
				onProgress: options.onProgress,
				onRecovery: options.onRecovery,
				onTransfer: options.onTransfer,
			}, resumable);
			globalEvents.emit('driveFileCreated', driveFile);
			return driveFile;
		} catch (err) {
			if (signal.aborted) throw new UploadAbortedError();
			const messages: Record<string, string> = {
				INAPPROPRIATE: i18n.ts.cannotUploadBecauseInappropriate,
				NO_FREE_SPACE: i18n.ts.cannotUploadBecauseNoFreeSpace,
				UNALLOWED_FILE_TYPE: i18n.ts.cannotUploadBecauseUnallowedFileType,
				NO_SUCH_FOLDER: i18n.ts.cannotUploadBecauseNoSuchFolder,
				MAX_FILE_SIZE_EXCEEDED: i18n.ts.cannotUploadBecauseExceedsFileSizeLimit,
			};
			const code = err instanceof DriveUploadError ? (err.status === 413 ? 'MAX_FILE_SIZE_EXCEEDED' : err.code) : null;
			const interrupted = resumable && err instanceof DriveUploadError && (err.status === 0 || err.status >= 500);
			const text = interrupted ? i18n.ts._uploader.resumeHint : (code && messages[code]) || (err instanceof Error && err.message) || i18n.ts.somethingHappened;
			os.alert({ type: 'error', title: i18n.ts.failedToUpload, text });
			throw err;
		}
	})();

	return { filePromise, abort: () => controller.abort() };
}

export function chooseFileFromPcAndUpload(
	options: {
		multiple?: boolean;
		features?: UploaderFeatures;
		folderId?: string | null;
	} = {},
): Promise<Misskey.entities.DriveFile[]> {
	return new Promise((res, rej) => {
		os.chooseFileFromPc({ multiple: options.multiple }).then(files => {
			if (files.length === 0) return;
			os.launchUploader(files, {
				folderId: options.folderId,
				features: options.features,
			}).then(driveFiles => {
				res(driveFiles);
			});
		});
	});
}

export function chooseDriveFile(options: {
	multiple?: boolean;
	excludeSensitive?: boolean;
} = {}): Promise<Misskey.entities.DriveFile[]> {
	return new Promise((resolve, rej) => {
		let dispose: () => void;
		os.popupAsyncWithDialog(import('@/components/MkDriveFileSelectDialog.vue').then(x => x.default), {
			multiple: options.multiple ?? false,
			excludeSensitive: options.excludeSensitive ?? false,
		}, {
			done: files => {
				if (files) {
					resolve(files);
				}
			},
			closed: () => dispose(),
		}).then((d) => dispose = d.dispose, rej);
	});
}

export function chooseFileFromUrl(): Promise<Misskey.entities.DriveFile> {
	return new Promise((res, rej) => {
		os.inputText({
			title: i18n.ts.uploadFromUrl,
			type: 'url',
			placeholder: i18n.ts.uploadFromUrlDescription,
		}).then(({ canceled, result: url }) => {
			if (canceled || url == null) return;

			const marker = genId();

			// TODO: no websocketモード対応
			const connection = useStream().useChannel('main');
			connection.on('urlUploadFinished', urlResponse => {
				if (urlResponse.marker === marker) {
					res(urlResponse.file);
					connection.dispose();
				}
			});

			misskeyApi('drive/files/upload-from-url', {
				url: url,
				folderId: prefer.s.uploadFolder,
				marker,
			});

			os.alert({
				title: i18n.ts.uploadFromUrlRequested,
				text: i18n.ts.uploadFromUrlMayTakeTime,
			});
		});
	});
}

function select(anchorElement: HTMLElement | EventTarget | null, label: string | null, multiple: boolean, features?: UploaderFeatures): Promise<Misskey.entities.DriveFile[]> {
	return new Promise((res, rej) => {
		os.popupMenu([label ? {
			text: label,
			type: 'label',
		} : null, {
			text: i18n.ts.upload,
			icon: 'ti ti-upload',
			action: () => chooseFileFromPcAndUpload({ multiple, features }).then(files => res(files)),
		}, {
			text: i18n.ts.fromDrive,
			icon: 'ti ti-cloud',
			action: () => chooseDriveFile({ multiple }).then(files => res(files)),
		}, {
			text: i18n.ts.fromUrl,
			icon: 'ti ti-link',
			action: () => chooseFileFromUrl().then(file => res([file])),
		}], anchorElement);
	});
}

type SelectFileOptions<M extends boolean> = {
	anchorElement: HTMLElement | EventTarget | null;
	multiple: M;
	label?: string | null;
	features?: UploaderFeatures;
};

export async function selectFile<
	M extends boolean,
	MR extends M extends true ? Misskey.entities.DriveFile[] : Misskey.entities.DriveFile,
>(opts: SelectFileOptions<M>): Promise<MR> {
	const files = await select(opts.anchorElement, opts.label ?? null, opts.multiple ?? false, opts.features);
	return opts.multiple ? (files as MR) : (files[0]! as MR);
}

export async function createCroppedImageDriveFileFromImageDriveFile(imageDriveFile: Misskey.entities.DriveFile, options: {
	aspectRatio: number | null;
}): Promise<Misskey.entities.DriveFile> {
	return new Promise((resolve, reject) => {
		const imgUrl = getProxiedImageUrl(imageDriveFile.url, undefined, true);
		const image = new Image();
		image.src = imgUrl;
		image.onload = () => {
			const canvas = window.document.createElement('canvas');
			const ctx = canvas.getContext('2d')!;
			canvas.width = image.width;
			canvas.height = image.height;
			ctx.drawImage(image, 0, 0);
			canvas.toBlob(blob => {
				if (blob == null) {
					reject();
					return;
				}

				os.cropImageFile(blob, {
					aspectRatio: options.aspectRatio,
				}).then(croppedImageFile => {
					const { filePromise } = uploadFile(croppedImageFile, {
						name: imageDriveFile.name,
						folderId: imageDriveFile.folderId,
					});

					filePromise.then(driveFile => {
						resolve(driveFile);
					});
				});
			});
		};
	});
}

export async function selectDriveFolder(initialFolder: Misskey.entities.DriveFolder['id'] | null): Promise<{
	canceled: false;
	folders: (Misskey.entities.DriveFolder | null)[];
} | {
	canceled: true;
	folders: undefined;
}> {
	return new Promise((resolve, reject) => {
		let dispose: () => void;
		os.popupAsyncWithDialog(import('@/components/MkDriveFolderSelectDialog.vue').then(x => x.default), {
			initialFolder,
		}, {
			done: folders => {
				resolve(folders == null ? {
					canceled: true,
					folders: undefined,
				} : {
					canceled: false,
					folders,
				});
			},
			closed: () => dispose(),
		}).then(d => dispose = d.dispose, reject);
	});
}
