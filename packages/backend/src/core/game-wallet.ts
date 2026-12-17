/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
type Settings = { auth: string; bank: string };

async function findWallet(settings: Settings, authId: string) {
	const response = await fetch(settings.bank + '/user/auth/' + encodeURIComponent(authId), { signal: AbortSignal.timeout(5000) });
	if (response.status === 404) return null;
	if (!response.ok) throw new Error();
	const wallet = await response.json() as { id?: string; role?: string };
	if (!wallet.id || typeof wallet.id !== 'string' || wallet.id.length > 128) throw new Error();
	return wallet.role === 'BOT' ? null : wallet.id;
}

export async function resolveGameWallet(settings: Settings, host: string, userId: string, previous?: string | null) {
	const query = new URLSearchParams({ misskeyId: userId, misskeyHost: host });
	if (previous) {
		const walletId = await findWallet(settings, previous);
		return walletId ? { authId: previous, walletId } : null;
	}
	const r = await fetch(settings.auth + '/api/user/search?' + query, { signal: AbortSignal.timeout(5000) });
	if (!r.ok) throw new Error();
	const identity = await r.json() as { success: boolean; data?: { id?: string } };
	if (identity.success === false) return null;
	const id = identity.data?.id;
	if (!identity.success || typeof id !== 'string' || !id || id.length > 128) throw new Error();
	const walletId = await findWallet(settings, id);
	return walletId ? { authId: id, walletId } : null;
}
