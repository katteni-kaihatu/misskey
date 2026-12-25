/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class AgentBots1798170778939 {
	name = 'AgentBots1798170778939';

	async up(queryRunner) {
		await queryRunner.query('ALTER TABLE "agent" ADD "botUserId" character varying(32)');
		await queryRunner.query('CREATE UNIQUE INDEX "IDX_agent_bot_user" ON "agent" ("botUserId")');
		await queryRunner.query('ALTER TABLE "agent" ADD CONSTRAINT "FK_agent_bot_user" FOREIGN KEY ("botUserId") REFERENCES "user"("id") ON DELETE CASCADE');
		await queryRunner.query('ALTER TABLE "agent_mention" DROP CONSTRAINT "PK_9cc25976b03a4d5d845ca501ec6", ADD PRIMARY KEY ("noteId", "agentId")');
	}

	async down(queryRunner) {
		await queryRunner.query('DELETE FROM "agent_mention" a USING "agent_mention" b WHERE a."noteId" = b."noteId" AND a."agentId" > b."agentId"');
		await queryRunner.query('ALTER TABLE "agent_mention" DROP CONSTRAINT "agent_mention_pkey", ADD CONSTRAINT "PK_9cc25976b03a4d5d845ca501ec6" PRIMARY KEY ("noteId")');
		await queryRunner.query('ALTER TABLE "agent" DROP COLUMN "botUserId"');
	}
}
