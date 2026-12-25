/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class AiAgents1798114653618 {
	name = 'AiAgents1798114653618';

	/**
	 * @param {QueryRunner} queryRunner
	 */
	async up(queryRunner) {
		await queryRunner.query(`CREATE TABLE "agent" ("id" character varying(32) NOT NULL, "ownerId" character varying(32) NOT NULL, "clientId" character varying NOT NULL, "redirect" character varying NOT NULL, "settings" jsonb NOT NULL, "policy" character varying NOT NULL DEFAULT 'owner', "state" character varying NOT NULL DEFAULT 'active', "connection" character varying NOT NULL, "tokenDigest" character varying, "expiresAt" TIMESTAMP WITH TIME ZONE NOT NULL, "lastUsedAt" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_1000e989398c5d4ed585cf9a46f" PRIMARY KEY ("id"))`);
		await queryRunner.query(`CREATE INDEX "IDX_bd023b044232bc5e4f21b8e94c" ON "agent"  ("ownerId") `);
		await queryRunner.query(`CREATE UNIQUE INDEX "IDX_8a95cbaa919a11d3b383d4851f" ON "agent"  ("tokenDigest") `);
		await queryRunner.query(`CREATE TABLE "agent_grant" ("id" character varying NOT NULL, "expiresAt" TIMESTAMP WITH TIME ZONE NOT NULL, "request" jsonb NOT NULL, "codeDigest" character varying, "approval" jsonb, "usedConnection" character varying, CONSTRAINT "PK_fe06f3d4703b274217f7a1c3c65" PRIMARY KEY ("id"))`);
		await queryRunner.query(`CREATE INDEX "IDX_1f566daac405abb83cb307cebc" ON "agent_grant"  ("expiresAt") `);
		await queryRunner.query(`CREATE UNIQUE INDEX "IDX_88b4a2961941f09f88b06da6ce" ON "agent_grant"  ("codeDigest") `);
		await queryRunner.query(`CREATE TABLE "agent_operation" ("id" character varying(32) NOT NULL, "agentId" character varying(32) NOT NULL, "connection" character varying NOT NULL, "requestId" character varying NOT NULL, "digest" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL, "scope" character varying NOT NULL, "status" character varying NOT NULL, "payload" jsonb, "noteId" character varying, "read" boolean NOT NULL DEFAULT false, "notify" boolean NOT NULL DEFAULT false, CONSTRAINT "PK_7ce853839123217bfd264259733" PRIMARY KEY ("id"))`);
		await queryRunner.query(`CREATE INDEX "IDX_7d417c237395e9de29e692e34d" ON "agent_operation"  ("agentId", "id") `);
		await queryRunner.query(`CREATE UNIQUE INDEX "IDX_8c9aa480e419c5ca91627b7512" ON "agent_operation"  ("connection", "requestId") `);
		await queryRunner.query(`CREATE TABLE "agent_mute" ("viewerId" character varying(32) NOT NULL, "target" character varying NOT NULL, CONSTRAINT "PK_931c3a4bf34e607aa3f8344a41f" PRIMARY KEY ("viewerId", "target"))`);
		await queryRunner.query(`CREATE TABLE "agent_mention" ("eventId" character varying, "wakeAt" TIMESTAMP WITH TIME ZONE, "attempts" integer NOT NULL DEFAULT 0, "noteId" character varying(32) NOT NULL, "agentId" character varying(32) NOT NULL, "state" character varying NOT NULL, CONSTRAINT "PK_9cc25976b03a4d5d845ca501ec6" PRIMARY KEY ("noteId"))`);
		await queryRunner.query(`CREATE INDEX "IDX_agent_mention_wake" ON "agent_mention" ("wakeAt")`);
		await queryRunner.query(`CREATE INDEX "IDX_d41c9f73f33866845e556f008e" ON "agent_mention"  ("agentId", "state", "noteId") `);
		await queryRunner.query(`ALTER TABLE "note" ADD "agent" jsonb`);
		await queryRunner.query(`ALTER TABLE "note" ADD "agentTarget" jsonb`);
		await queryRunner.query(`ALTER TABLE "agent" ADD CONSTRAINT "FK_bd023b044232bc5e4f21b8e94cf" FOREIGN KEY ("ownerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
		await queryRunner.query(`ALTER TABLE "agent_operation" ADD CONSTRAINT "FK_f2d4c547511792c482bbe435365" FOREIGN KEY ("agentId") REFERENCES "agent"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
		await queryRunner.query(`ALTER TABLE "agent_mute" ADD CONSTRAINT "FK_9444c44d5bd80f786636bb31ff2" FOREIGN KEY ("viewerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
		await queryRunner.query(`ALTER TABLE "agent_mention" ADD CONSTRAINT "FK_d102f8864b5735f2b76e4d47c6e" FOREIGN KEY ("agentId") REFERENCES "agent"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
	}

	/**
	 * @param {QueryRunner} queryRunner
	 */
	async down(queryRunner) {
		await queryRunner.query(`ALTER TABLE "agent_mention" DROP CONSTRAINT "FK_d102f8864b5735f2b76e4d47c6e"`);
		await queryRunner.query(`ALTER TABLE "agent_mute" DROP CONSTRAINT "FK_9444c44d5bd80f786636bb31ff2"`);
		await queryRunner.query(`ALTER TABLE "agent_operation" DROP CONSTRAINT "FK_f2d4c547511792c482bbe435365"`);
		await queryRunner.query(`ALTER TABLE "agent" DROP CONSTRAINT "FK_bd023b044232bc5e4f21b8e94cf"`);
		await queryRunner.query(`ALTER TABLE "note" DROP COLUMN "agentTarget"`);
		await queryRunner.query(`ALTER TABLE "note" DROP COLUMN "agent"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_d41c9f73f33866845e556f008e"`);
		await queryRunner.query(`DROP TABLE "agent_mention"`);
		await queryRunner.query(`DROP TABLE "agent_mute"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_8c9aa480e419c5ca91627b7512"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_7d417c237395e9de29e692e34d"`);
		await queryRunner.query(`DROP TABLE "agent_operation"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_88b4a2961941f09f88b06da6ce"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_1f566daac405abb83cb307cebc"`);
		await queryRunner.query(`DROP TABLE "agent_grant"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_8a95cbaa919a11d3b383d4851f"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_bd023b044232bc5e4f21b8e94c"`);
		await queryRunner.query(`DROP TABLE "agent"`);
	}
}
