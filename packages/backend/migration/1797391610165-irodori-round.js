/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
export class IrodoriRound1797391610165 {
	name = 'IrodoriRound1797391610165';

	async up(queryRunner) {
		await queryRunner.query(`CREATE TABLE "irodori_round" (
			"id" uuid NOT NULL, "userId" varchar(32) NOT NULL, "authId" varchar(128), "walletId" varchar(128),
			"day" date NOT NULL, "board" jsonb NOT NULL, "finished" boolean NOT NULL DEFAULT false,
			"pending" boolean NOT NULL DEFAULT false, "receipt" integer,
			CONSTRAINT "PK_irodori_round" PRIMARY KEY ("id"))`);
		await queryRunner.query('CREATE UNIQUE INDEX "IDX_irodori_user_day" ON "irodori_round" ("userId", "day")');
		await queryRunner.query('CREATE UNIQUE INDEX "IDX_irodori_wallet_day" ON "irodori_round" ("walletId", "day")');
		await queryRunner.query('CREATE UNIQUE INDEX "IDX_irodori_auth_day" ON "irodori_round" ("authId", "day")');
		await queryRunner.query('CREATE INDEX "IDX_irodori_open" ON "irodori_round" ("day") WHERE NOT finished OR pending');
	}

	async down(queryRunner) {
		if ((await queryRunner.query('SELECT 1 FROM "irodori_round" LIMIT 1')).length) {
			throw new Error('Archive daily progress and payments before reverting');
		}
		await queryRunner.query('DROP TABLE "irodori_round"');
	}
}
