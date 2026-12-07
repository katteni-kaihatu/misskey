/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
export class BubbleChallenge1796709600000 {
	name = 'BubbleChallenge1796709600000';
	async up(queryRunner) {
		await queryRunner.query(`ALTER TABLE "meta" ADD "bubbleGameSettings" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "bubbleGameApiKey" text`);
		await queryRunner.query(`CREATE TABLE "bubble_game_session" ("id" uuid NOT NULL, "userId" character varying(32) NOT NULL, "active" boolean NOT NULL DEFAULT true, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "data" jsonb NOT NULL DEFAULT '{}', CONSTRAINT "PK_bubble_game_session" PRIMARY KEY ("id"))`);
		await queryRunner.query(`CREATE UNIQUE INDEX "IDX_bubble_game_session_active_user" ON "bubble_game_session" ("userId") WHERE "active" = true`);
	}
	async down(queryRunner) {
		await queryRunner.query(`DROP TABLE "bubble_game_session"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "bubbleGameApiKey", DROP COLUMN "bubbleGameSettings"`);
	}
}
