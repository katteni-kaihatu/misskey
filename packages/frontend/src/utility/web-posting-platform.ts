/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

type Browser = Pick<Navigator, 'userAgent' | 'maxTouchPoints'> & { userAgentData?: { platform?: string } };

// Send only a coarse display category. A desktop-mode iPad can report a Mac user agent.
export function webPostingPlatform(browser: Browser): string {
	const platform = browser.userAgentData?.platform;
	const ua = browser.userAgent;
	if (platform === 'Android' || /Android/i.test(ua)) return 'android';
	if (platform === 'iOS' || /iPhone|iPad|iPod/i.test(ua)) return 'ios';
	if (platform === 'macOS' || /Macintosh/i.test(ua)) {
		if (browser.maxTouchPoints > 1) return 'ios';
		return browser.maxTouchPoints === 0 ? 'mac' : 'web';
	}
	if (/Windows|Linux|Chrome OS|CrOS/i.test(platform || ua)) return 'pc';
	return 'web';
}
