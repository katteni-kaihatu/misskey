/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
export class KanaHalfDay1797335135277 {
	name = 'KanaHalfDay1797335135277';

	async up(queryRunner) {
		await queryRunner.query('ALTER TABLE "kana_round" ADD COLUMN "afternoon" boolean NOT NULL DEFAULT false');
		await queryRunner.query('CREATE UNIQUE INDEX "IDX_kana_user_puzzle" ON "kana_round" ("userId", "day", "afternoon")');
		await queryRunner.query('CREATE UNIQUE INDEX "IDX_kana_auth_puzzle" ON "kana_round" ("authId", "day", "afternoon")');
		await queryRunner.query('DROP INDEX "IDX_kana_user_day"');
		await queryRunner.query('DROP INDEX "IDX_kana_auth_day"');
	}

	async down(queryRunner) {
		// Never discard a noon payout reference or turn it into a midnight one.
		if ((await queryRunner.query('SELECT 1 FROM "kana_round" WHERE "afternoon" LIMIT 1')).length) {
			throw new Error('Cannot revert while afternoon kana rounds exist');
		}
		await queryRunner.query('CREATE UNIQUE INDEX "IDX_kana_user_day" ON "kana_round" ("userId", "day")');
		await queryRunner.query('CREATE UNIQUE INDEX "IDX_kana_auth_day" ON "kana_round" ("authId", "day")');
		await queryRunner.query('DROP INDEX "IDX_kana_user_puzzle"');
		await queryRunner.query('DROP INDEX "IDX_kana_auth_puzzle"');
		await queryRunner.query('ALTER TABLE "kana_round" DROP COLUMN "afternoon"');
	}
}
