/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type ZouProfile = { id: string; resoniteUserId: string | null };
export type ZouWallet = { id: string; balance: string | number };
export type ZouFuro = { furos: { time: string }[]; currentReward: number };

export async function loadZouAccount(origin: string, userId: string, request: typeof fetch = window.fetch) {
	const query = new URLSearchParams({ misskeyHost: origin, misskeyId: userId });
	const auth = await request(`https://auth.resonite.love/api/user/search?${query}`);
	if (!auth.ok) throw new Error('Auth request failed');
	const result = await auth.json() as { success: boolean; data?: ZouProfile };
	if (!result.success || !result.data?.id) return { profile: null, wallet: null, furo: null, rewardId: null };
	const profile = result.data;
	let response = await request(`https://zoubank.resonite.love/api/user/auth/${encodeURIComponent(profile.id)}`);
	if (response.status === 404 && profile.resoniteUserId) {
		response = await request(`https://zoubank.resonite.love/api/user/${encodeURIComponent(profile.resoniteUserId)}`);
	}
	if (response.status === 404) return { profile, wallet: null, furo: null, rewardId: null };
	if (!response.ok) throw new Error('Bank request failed');
	const wallet = await response.json() as ZouWallet;
	if (!wallet.id) throw new Error('Invalid wallet');
	// QoL resolves both legacy Resonite IDs and bank IDs through the bank API.
	const rewardId = profile.resoniteUserId || wallet.id;
	let furoResponse: Response;
	try {
		furoResponse = await request(`https://qol.kokoa.dev/user/furo/${encodeURIComponent(rewardId)}`);
	} catch {
		return { profile, wallet, furo: null, rewardId };
	}
	if (!furoResponse.ok) return { profile, wallet, furo: null, rewardId };
	const raw = await furoResponse.json() as ZouFuro & { furoData?: ZouFuro['furos'] };
	const furo: ZouFuro = {
		...raw,
		furos: [...(raw.furoData ?? raw.furos ?? [])].sort((a, b) => Date.parse(b.time) - Date.parse(a.time)),
	};
	return { profile, wallet, furo, rewardId };
}
