/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { isIP } from 'node:net';
import sharp from 'sharp';
import type { AgentImage } from '@/models/Agent.js';
import type { HttpRequestService } from './HttpRequestService.js';
import { AgentError, checkAgent } from './agent-protocol.js';

const formats = ['png', 'jpeg', 'webp'];

export const maxImageSourceLength = 6990532;
export const maxAgentImages = 4;
export type AgentImageInput = { src: string; alt: string; sensitive: boolean };

async function decode(value: string, http: HttpRequestService | undefined, maxLength: number, maxBytes: number, limitInputPixels: number) {
	let bytes: Buffer;
	if (value.startsWith('data:')) {
		checkAgent(value.length <= maxLength && /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/]+={0,2}$/i.test(value));
		bytes = Buffer.from(value.slice(value.indexOf(',') + 1), 'base64');
	} else {
		checkAgent(http && http.canFetchPublicAgentAvatar() && value.length <= 4096);
		const url = new URL(value);
		checkAgent(url.protocol === 'https:' && !url.port && !url.username && !url.password && !url.hash);
		checkAgent(!isIP(url.hostname) && !url.hostname.startsWith('[') && url.hostname.includes('.'));
		const response = await http.send(url.href, { size: maxBytes, timeout: 4500, redirect: 'error', isLocalAddressAllowed: false });
		bytes = Buffer.from(await response.arrayBuffer());
	}
	// Check magic before the decoder sees input, including disguised SVG and PDF documents.
	checkAgent(bytes.length <= maxBytes && bytes.length > 12 && (bytes.readUInt32BE(0) === 0x89504e47 ||
		(bytes.readUInt16BE(0) === 0xffd8 && bytes[2] === 0xff) ||
		(bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP')));
	const image = sharp(bytes, { limitInputPixels, failOn: 'error' });
	const metadata = await image.metadata();
	checkAgent(metadata.format && formats.includes(metadata.format) && (metadata.pages ?? 1) === 1);
	return image;
}

// Only a small, static, metadata-free image is stored. Viewers never contact
// an external image host and a later profile change cannot rewrite old posts.
export async function agentAvatar(value: string, http?: HttpRequestService): Promise<string> {
	try {
		const image = await decode(value, http, 262144, 2 * 1024 * 1024, 8388608);
		const thumbnail = await image.rotate().resize(96, 96, { fit: 'cover', position: 'centre' })
			.webp({ quality: 80, alphaQuality: 75 }).toBuffer();
		checkAgent(thumbnail.length <= 12000);
		return 'data:image/webp;base64,' + thumbnail.toString('base64');
	} catch {
		throw new AgentError(400, 'invalid_avatar');
	}
}

// Snapshot the bytes once. Pending operations never retain upstream URLs or expose Drive files.
export async function agentImages(inputs: AgentImageInput[], http: HttpRequestService): Promise<AgentImage[]> {
	const images: AgentImage[] = [];
	let remaining = 2 * 1024 * 1024;
	for (const { src, alt, sensitive } of inputs) {
		try {
			const image = await decode(src, http, maxImageSourceLength, 5 * 1024 * 1024, 20000000);
			const webp = await image.rotate().resize(2048, 2048, { fit: 'inside', withoutEnlargement: true })
				.webp({ quality: 85 }).toBuffer();
			remaining -= webp.length;
			if (remaining < 0) throw new AgentError(400, 'images_too_large');
			images.push({ data: 'data:image/webp;base64,' + webp.toString('base64'), alt, sensitive });
		} catch (err) {
			if (err instanceof AgentError && err.message === 'images_too_large') throw err;
			throw new AgentError(400, 'invalid_image');
		}
	}
	return images;
}
