/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { webPostingPlatform } from '@/utility/web-posting-platform.js';

describe('webPostingPlatform', () => {
	test.each([
		['iPhone; CPU iPhone OS 18 like Mac OS X', 5, 'ios'],
		['iPad; CPU OS 18 like Mac OS X', 5, 'ios'],
		['Macintosh; Intel Mac OS X 10_15_7', 5, 'ios'],
		['Macintosh; Intel Mac OS X 10_15_7', 0, 'mac'],
		['Linux; Android 10; K', 5, 'android'],
		['Windows NT 10.0; Win64', 10, 'pc'],
		['X11; Linux x86_64', 0, 'pc'],
		['X11; CrOS', 0, 'pc'],
		['unknown', 0, 'web'],
	] as const)('%s with %i touch points → %s', (userAgent, maxTouchPoints, expected) => {
		expect(webPostingPlatform({ userAgent, maxTouchPoints })).toBe(expected);
	});

	test('uses the platform hint on a reduced user agent', () => {
		expect(webPostingPlatform({ userAgent: 'Linux', userAgentData: { platform: 'Android' }, maxTouchPoints: 5 })).toBe('android');
	});
});
