/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
export class KanaOptionalWallet1797275098570 {
	name = 'KanaOptionalWallet1797275098570';

	async up(queryRunner) {
		await queryRunner.query('ALTER TABLE "kana_round" ALTER COLUMN "authId" DROP NOT NULL');
	}

	async down(queryRunner) {
		// Do not invent payout identities or discard non-rewarded attempts on rollback.
		await queryRunner.query('ALTER TABLE "kana_round" ALTER COLUMN "authId" SET NOT NULL');
	}
}
