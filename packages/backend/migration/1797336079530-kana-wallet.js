/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
export class KanaWallet1797336079530 {
	name = 'KanaWallet1797336079530';

	async up(queryRunner) {
		if ((await queryRunner.query('SELECT 1 FROM "kana_round" WHERE pending LIMIT 1')).length) {
			throw new Error('Settle prior kana rewards before switching payment APIs');
		}
		await queryRunner.query('ALTER TABLE "kana_round" ADD COLUMN "walletId" varchar(128)');
		await queryRunner.query('CREATE UNIQUE INDEX "IDX_kana_wallet_puzzle" ON "kana_round" ("walletId", "day", "afternoon")');
	}

	async down(queryRunner) {
		if ((await queryRunner.query('SELECT 1 FROM "kana_round" WHERE "walletId" IS NOT NULL LIMIT 1')).length) {
			throw new Error('Cannot discard bound kana wallets');
		}
		await queryRunner.query('DROP INDEX "IDX_kana_wallet_puzzle"');
		await queryRunner.query('ALTER TABLE "kana_round" DROP COLUMN "walletId"');
	}
}
