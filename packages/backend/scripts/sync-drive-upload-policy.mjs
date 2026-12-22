/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { loadConfig } from '../built/config.js';

// Run after migrations and before workers cache the base policies.
const config = loadConfig();
if (config.syncDriveUploadPolicy) {
	const { default: source } = await import('../ormconfig.js');
	const sizeMb = config.maxDriveUploadSize / (1024 * 1024);
	await source.initialize();
	try {
		// A fresh instance uses the same singleton id as MetaService.fetch().
		await source.query(`
			INSERT INTO "meta" ("id", "policies")
			VALUES ('x', jsonb_build_object('maxFileSizeMb', $1::integer))
			ON CONFLICT ("id") DO UPDATE
			SET "policies" = "meta"."policies" || EXCLUDED."policies"
			WHERE "meta"."policies"->'maxFileSizeMb' IS DISTINCT FROM to_jsonb($1::integer)
		`, [sizeMb]);
		console.log(`Base Drive upload limit synchronized to ${sizeMb} MiB.`);
	} finally {
		await source.destroy();
	}
}
