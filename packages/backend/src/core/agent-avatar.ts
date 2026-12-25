/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { isIP } from 'node:net';
import sharp from 'sharp';
import type { HttpRequestService } from './HttpRequestService.js';
import { AgentError, checkAgent } from './agent-protocol.js';

const formats = ['png', 'jpeg', 'webp'];

// Only a small, static, metadata-free image is stored. Viewers never contact
// an external image host and a later profile change cannot rewrite old posts.
export async function agentAvatar(value: string, http?: HttpRequestService): Promise<string> {
	try {
		let bytes: Buffer;
		if (value.startsWith('data:')) {
			checkAgent(value.length <= 262144 && /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/]+={0,2}$/i.test(value));
			bytes = Buffer.from(value.slice(value.indexOf(',') + 1), 'base64');
		} else {
			checkAgent(http && http.canFetchPublicAgentAvatar() && value.length <= 4096);
			const url = new URL(value);
			checkAgent(url.protocol === 'https:' && !url.port && !url.username && !url.password && !url.hash);
			checkAgent(!isIP(url.hostname) && !url.hostname.startsWith('[') && url.hostname.includes('.'));
			const response = await http.send(url.href, { size: 2 * 1024 * 1024, timeout: 4500, redirect: 'error', isLocalAddressAllowed: false });
			bytes = Buffer.from(await response.arrayBuffer());
		}
		// Check magic before the decoder sees input, including disguised SVG and PDF documents.
		checkAgent(bytes.length > 12 && (bytes.readUInt32BE(0) === 0x89504e47 ||
			(bytes.readUInt16BE(0) === 0xffd8 && bytes[2] === 0xff) ||
			(bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP')));
		const image = sharp(bytes, { limitInputPixels: 8388608, failOn: 'error' });
		const metadata = await image.metadata();
		checkAgent(metadata.format && formats.includes(metadata.format) && (metadata.pages ?? 1) === 1);
		const thumbnail = await image.rotate().resize(96, 96, { fit: 'cover', position: 'centre' })
			.webp({ quality: 80, alphaQuality: 75 }).toBuffer();
		checkAgent(thumbnail.length <= 12000);
		return 'data:image/webp;base64,' + thumbnail.toString('base64');
	} catch {
		throw new AgentError(400, 'invalid_avatar');
	}
}
