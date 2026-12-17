/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
// Local fixture for the two real HTTP servers. Only the KokoAuth lookup is simulated.
import { spawn, execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

if (!process.argv[2]) throw new Error('Pass the path to the built zoubank-backend checkout.');
const bank = resolve(process.argv[2]);
process.chdir(resolve(import.meta.dirname, '..'));
const root = process.cwd();
const requireBank = createRequire(resolve(bank, 'package.json'));
const host = '127.0.0.1';
const site = 'http://127.0.0.1:3218';
const bankUrl = 'http://127.0.0.1:53518';
const authUrl = 'http://127.0.0.1:53418';
const database = 'postgresql://postgres@127.0.0.1:55448/kana_bank';
const config = '.config/kana-local.json';
const random = () => randomBytes(36).toString('base64url');
if (!existsSync(config)) writeFileSync(config, JSON.stringify({
	username: 'kana', password: random().slice(0, 16), setup: random(), key: random(),
}, null, 2), { mode: 0o600, flag: 'wx' });
const { username, password, setup, key } = JSON.parse(readFileSync(config, 'utf8'));
writeFileSync('.config/kana-login.txt', 'http://127.0.0.1:3218/daily-kana\n' + username + '\n' + password + '\n', { mode: 0o600 });

function container(name, args) {
	const docker = (...params) => execFileSync('docker', params, { encoding: 'utf8' }).trim();
	if (docker('ps', '-a', '--filter', 'name=^/' + name + '$', '--format', '{{.Names}}') === name) {
		docker('start', name);
	} else {
		docker('run', '-d', '--name', name, ...args);
	}
}
container('kana-local-pg', ['-p', '127.0.0.1:55448:5432', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', 'POSTGRES_DB=kana_local', 'postgres:18-alpine']);
container('kana-local-redis', ['-p', '127.0.0.1:56348:6379', 'redis:7-alpine']);
const { Pool } = createRequire(resolve('packages/backend/package.json'))('pg');
const pool = new Pool({ host, port: 55448, user: 'postgres', database: 'kana_local' });
for (let n = 0; ; n++) {
	try {
		await pool.query('SELECT 1');
		break;
	} catch (error) {
		if (n === 60) throw error;
		await delay(500);
	}
}
if (!(await pool.query("SELECT 1 FROM pg_database WHERE datname='kana_bank'")).rowCount) await pool.query('CREATE DATABASE kana_bank');
writeFileSync('.config/kana.yml', `url: ${site}
port: 3218
setupPassword: ${setup}
db: { host: 127.0.0.1, port: 55448, db: kana_local, user: postgres, pass: '' }
redis: { host: 127.0.0.1, port: 56348 }
id: aidx
clusterLimit: 1
proxyRemoteFiles: true
`);
const env = { ...process.env, NODE_ENV: 'development' };
const transferKey = 'zbk_' + createHash('sha256').update('transfer:' + key).digest('base64url');
const irodoriKey = 'zbk_' + createHash('sha256').update('irodori:' + key).digest('base64url');
const mkEnv = { ...env, MISSKEY_CONFIG_YML: 'kana.yml', MK_DISABLE_CLUSTERING: '1', MK_ONLY_SERVER: '1',
	IRODORI_TRANSFER_KEY: irodoriKey,
	MK_LOOPBACK_ONLY: '1', KANA_PUZZLE_SEED: setup, KANA_TRANSFER_KEY: transferKey, KANA_AUTH_URL: authUrl, KANA_BANK_URL: bankUrl };
const backend = resolve('packages/backend');
const run = (cwd, args, variables) => execFileSync(process.execPath, args, { cwd, env: variables, stdio: 'inherit' });
run(bank, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { ...env, DATABASE_URL: database });
run(backend, ['node_modules/typeorm/cli.js', 'migration:run', '-d', 'ormconfig.js'], mkEnv);
const { PrismaClient } = requireBank('@prisma/client');
const db = new PrismaClient({ datasourceUrl: database });
const authId = 'kana-local-player';
const player = await db.user.upsert({ where: { authUserId: authId }, update: {},
	create: { authUserId: authId, branchName: 'かな', accountNumber: '1000001', accountName: 'かな' } });
const bot = await db.user.upsert({ where: { id: 'kana-local-bot' }, update: {},
	create: { id: 'kana-local-bot', role: 'BOT', branchName: 'かな', accountNumber: '1000002', accountName: 'ことば日和' } });
const tokenHash = createHash('sha256').update(transferKey).digest('hex');
await db.accountApiKey.upsert({ where: { tokenHash }, update: {},
	create: { accountId: bot.id, name: 'ことば日和', tokenHash, prefix: transferKey.slice(0, 12), scopes: ['transfer:write'] } });
const lines = await db.user.upsert({ where: { id: 'irodori-local-bot' }, update: {},
	create: { id: 'irodori-local-bot', role: 'BOT', branchName: 'かな', accountNumber: '1000003', accountName: 'いろ玉さんぽ' } });
const linesHash = createHash('sha256').update(irodoriKey).digest('hex');
await db.accountApiKey.upsert({ where: { tokenHash: linesHash }, update: {},
	create: { accountId: lines.id, name: 'いろ玉さんぽ', tokenHash: linesHash, prefix: irodoriKey.slice(0, 12), scopes: ['transfer:write'] } });
await db.$disconnect();

const publicKey = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' });
let userId;
const auth = createServer((req, res) => {
	const url = new URL(req.url, authUrl);
	res.setHeader('Content-Type', 'application/json');
	if (url.pathname === '/api/publickey') return res.end(JSON.stringify({ key: publicKey }));
	if (url.pathname === '/api/user/search' && url.searchParams.get('misskeyHost') === site) {
		if (!userId || url.searchParams.get('misskeyId') !== userId || process.env.KANA_LOCAL_NO_WALLET === '1') {
			return res.end(JSON.stringify({ success: false }));
		}
		return res.end(JSON.stringify({ success: true, data: { id: authId } }));
	}
	res.writeHead(404).end('{"success":false}');
});
await new Promise(resolveReady => auth.listen(53418, host, resolveReady));

const children = [];
function launch(cwd, path, variables) {
	const child = spawn(process.execPath, [path], { cwd, env: variables, stdio: 'inherit', windowsHide: true });
	children.push(child);
	child.once('exit', code => process.exit(code ?? 1));
}
process.on('exit', () => children.forEach(child => child.kill()));
process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
launch(bank, 'dist/main.js', {
	...env, PORT: '53518', HOST: host, DATABASE_URL: database,
	SESSION_SECRET: random(), REDIS_URL: 'redis://127.0.0.1:56348/3', AUTH_PUBLIC_KEY_URL: authUrl + '/api/publickey',
});
launch(backend, 'built/entry.js', mkEnv);
for (let i = 0; i < 150; i++) {
	try {
		if ((await fetch(site + '/api/ping', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).ok &&
			(await fetch(bankUrl + '/user/' + player.id + '/balance')).ok) break;
	} catch { /* Booting. */ }
	await delay(500);
}
userId = (await pool.query('SELECT id FROM "user" WHERE username = $1 AND host IS NULL', [username])).rows[0]?.id;
if (!userId) {
	const res = await fetch(site + '/api/admin/accounts/create', {
		method: 'POST', headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ username, password, setupPassword: setup }),
	});
	if (!res.ok) throw new Error('Local account setup failed ' + res.status);
	userId = (await res.json()).id;
}
await pool.end();
console.log('Ready:', site + '/daily-kana', 'Local login in', resolve(root, '.config/kana-login.txt'), 'Local balance:', bankUrl + '/user/' + player.id + '/balance');
