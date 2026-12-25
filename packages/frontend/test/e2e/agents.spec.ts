/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createHash, randomBytes } from 'node:crypto';
import { test, expect } from './fixtures.js';
import { BASE_URL, closeUserSetupDialog, registerUser, resetState, signIn } from './utils.js';

// Uses the isolated Playwright database. Never follow a callback to Meta in a test.
test.use({ locale: 'ja-JP', trace: 'off' });

test.describe('AI connector', () => {
	test.skip(process.env.MISSKEY_AGENTS !== '1', 'Requires the agent feature on the local test server');

	test('authorize a connector and use enabled tools from a mobile notification', async ({ page, request }) => {
		await resetState();
		await registerUser('admin', 'pass', true);
		await registerUser('alice', 'alice1234');
		await signIn(page, 'alice', 'alice1234');
		await closeUserSetupDialog(page);
		await expect(page.getByTestId('user-setup-dialog')).toBeHidden();
		const verifier = randomBytes(32).toString('base64url');
		const redirect = 'https://agent.meta.ai/api/hatch/oauth/callback';
		const client = { client_id: 'muse', redirect_uri: redirect };
		const state = randomBytes(24).toString('base64url');
		const params = new URLSearchParams({
			...client, state, response_type: 'code', agent_name: '提案された名前',
			agent_avatar: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', code_challenge_method: 'S256',
			code_challenge: createHash('sha256').update(verifier).digest('base64url'),
		});
		await page.route(redirect + '**', route => route.fulfill({ status: 200, body: 'Test callback' }));
		await page.goto(BASE_URL + '/agent/authorize?' + params.toString());
		await expect(page.getByText('自分だけにノートを送る', { exact: true })).toBeVisible();
		await expect(page.getByText(/許可したらAIとのチャットに戻りましょう/)).toBeVisible();
		await expect(page.getByText('@alice', { exact: true }).first()).toBeAttached();
		await expect(page.getByText('提案された名前', { exact: true }).first()).toBeVisible();
		await expect(page.locator('img[src^="data:image/webp;base64,"]').first()).toBeVisible();
		await page.getByText('AIが自分の名前と画像を設定する', { exact: true }).click();
		const readHome = page.getByText('自分のホームタイムラインを読む', { exact: true });
		await expect(readHome).toBeVisible();
		await expect(page.getByText(/外部のAIが確認するたびに/)).toBeVisible();
		await readHome.click();
		const publish = process.env.MISSKEY_AGENT_PUBLISH === '1';
		if (publish) {
			await page.getByText('Bot自身の名義で投稿する', { exact: true }).click();
			await page.getByText('ノートに画像を添付する', { exact: true }).click();
			await page.getByText('Bot名義でリアクションする', { exact: true }).click();
			await page.getByText('タイムラインに投稿する', { exact: true }).click();
			await page.getByText('パブリック投稿も許可する', { exact: true }).click();
		}
		const questions = publish && process.env.MISSKEY_AGENT_QUESTIONS === '1';
		if (questions) await page.getByText('呼びかけを受け取る', { exact: true }).click();
		const about = page.getByRole('button', { name: 'わかった', exact: true });
		if (await about.isVisible()) await about.click();
		const callback = page.waitForRequest(r => r.url().startsWith(redirect));
		await page.getByRole('button', { name: '許可して追加' }).click();
		const query = new URL((await callback).url()).searchParams;
		expect(query.get('state')).toBe(state);
		// Optional second worker with the same public origin and database.
		const exchange = process.env.MISSKEY_AGENT_TEST_SECOND_WORKER === '1' ? 'http://127.0.0.1:61813' : BASE_URL;
		const response = await request.post(exchange + '/agent/token', {
			form: { ...client, code: query.get('code')!, code_verifier: verifier, grant_type: 'authorization_code' },
		});
		expect(response.ok()).toBe(true);
		const { access_token: token } = await response.json();
		const intro = await request.post('/agent/mcp', {
			headers: { Authorization: 'Bearer ' + token },
			data: { jsonrpc: '2.0', id: 0, method: 'tools/call', params: { name: 'getConnection' } },
		});
		const { onboarding, homeTimeline } = (await intro.json()).result.structuredContent;
		expect(homeTimeline).toEqual({ visibility: ['public', 'home'], delivery: 'onCheck' });
		expect(onboarding.offerNow).toBe(true);
		expect(onboarding.topics[0].id).toBe(publish ? 'botId' : 'direct');
		const change = await request.post('/agent/mcp', {
			headers: { Authorization: 'Bearer ' + token },
			data: { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'updateProfile', arguments: { requestId: 'rename', name: 'Muse' } } },
		});
		expect((await change.json()).result.structuredContent.status).toBe('done');
		const text = '集合まであと15分です。';
		const receipt = await request.post('/agent/mcp', {
			headers: { Authorization: 'Bearer ' + token },
			data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'sendOwnerNote', arguments: { requestId: 'sample', text } } },
		});
		const { noteId: directId } = (await receipt.json()).result.structuredContent;
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto(BASE_URL + '/my/notifications');
		const notice = page.getByRole('link', { name: 'AIエージェントからノートが届きました' }).first();
		await expect(notice).toHaveAttribute('href', '/notes/' + directId);
		await expect(page.getByText(text)).not.toBeAttached();
		await notice.click();
		await expect(page.getByText(text)).toBeVisible();
		await expect(page.locator('img[alt="Muse"][src^="data:image/webp;base64,"]').first()).toBeVisible();
		await page.getByRole('button', { name: 'Muse にダイレクトで返信' }).first().click();
		await page.getByRole('textbox').last().fill('了解！');
		const sent = page.waitForResponse(r => r.url().endsWith('/api/i/agents') && r.request().postDataJSON().action === 'reply');
		await page.getByRole('button', { name: 'OK', exact: true }).last().click();
		const { noteId: replyId } = await (await sent).json();
		await expect(page.getByText('了解！', { exact: true }).first()).toBeVisible();
		const replies = await request.post('/agent/v1/listOwnerReplies', {
			headers: { Authorization: 'Bearer ' + token }, data: {},
		});
		expect((await replies.json()).replies).toEqual([{ id: replyId, replyId: directId, text: '了解！' }]);
		await page.goto(BASE_URL + '/settings/agents');
		await expect(page.getByRole('button', { name: '使い方を相談する文をコピー' })).toBeVisible();
		if (publish) {
			const pending = await request.post('/agent/v1/createNote', {
				headers: { Authorization: 'Bearer ' + token },
				data: { text: '投稿の確認', visibility: 'public', requestId: 'public' },
			});
			expect(pending.status()).toBe(202);
			await page.getByRole('button', { name: '承認待ち' }).click();
			await expect(page.getByText('投稿の確認', { exact: true })).toBeVisible();
			const approved = page.waitForResponse(r => r.url().endsWith('/api/i/agents') && r.request().postDataJSON().action === 'accept');
			await page.getByRole('button', { name: 'この内容で投稿' }).click();
			const { noteId } = await (await approved).json();
			await page.goto(BASE_URL + '/notes/' + noteId);
			await expect(page.getByText('投稿の確認', { exact: true }).first()).toBeVisible();
			await expect(page.getByText(/Muse.*AI代理投稿/).first()).toBeVisible();
			if (questions) {
				await page.locator('article button .ti-dots').first().click();
				await page.getByText('Muse に聞く', { exact: true }).click();
				await page.getByRole('textbox').last().fill('今日はどうだった？');
				await page.getByRole('button', { name: 'OK', exact: true }).last().click();
				const send = page.waitForResponse(r => r.url().endsWith('/api/i/agents') && r.request().postDataJSON().action === 'ask');
				await page.getByRole('button', { name: 'OK', exact: true }).last().click();
				const { noteId: questionId } = await (await send).json();
				await page.goto(BASE_URL + '/notes/' + questionId);
				await expect(page.getByText('今日はどうだった？', { exact: true }).first()).toBeVisible();
				await expect(page.locator('header').filter({ hasText: /→\s*Muse/ }).getByRole('link', { name: '@alice' }).first()).toBeVisible();
			}
			const headers = { Authorization: 'Bearer ' + token };
			const proposal = await request.post('/agent/v1/proposeBotIds', {
				headers, data: { username: 'alice', alternative: 'nebi_test' },
			});
			await page.goto((await proposal.json()).setupUrl);
			await expect(page.getByText(/このIDは使えません/)).toBeVisible();
			const create = page.getByRole('button', { name: 'このIDでBotを作成' });
			await expect(create).toBeDisabled();
			await page.getByRole('button', { name: '@nebi_test', exact: true }).click();
			await expect(create).toBeEnabled();
			await create.click();
			await expect(page.getByText(/@nebi_test を作成しますか/)).toBeVisible();
			await page.getByRole('button', { name: 'OK', exact: true }).last().click();
			await expect(page.getByRole('link', { name: '@nebi_test', exact: true })).toBeVisible();
			const linked = await request.post('/agent/v1/getConnection', { headers, data: {} });
			expect(await linked.json()).toMatchObject({ botUsername: 'nebi_test', canAttachImages: true });
			const image = await request.post('/agent/v1/createNote', {
				headers, data: {
					requestId: 'image', actor: 'bot', text: '添付の確認', visibility: 'home',
					images: [{ src: params.get('agent_avatar'), alt: '小さな点', sensitive: true }],
				},
			});
			expect(image.status()).toBe(202);
			await page.goto(BASE_URL + '/settings/agents');
			await page.getByRole('button', { name: '承認待ち' }).click();
			await expect(page.getByText(/投稿名義.*@nebi_test/)).toBeVisible();
			const preview = page.getByAltText('小さな点', { exact: true });
			await expect(preview).toBeHidden();
			await expect(page.getByRole('button', { name: 'この内容で投稿' })).toBeDisabled();
			await page.getByText('センシティブな画像を表示', { exact: true }).click();
			await expect(preview).toBeVisible();
			await expect(preview).toHaveJSProperty('naturalWidth', 1);
			const publishBot = page.waitForResponse(r => r.url().endsWith('/api/i/agents') && r.request().postDataJSON().action === 'accept');
			await page.getByRole('button', { name: 'この内容で投稿' }).click();
			const botNote = await (await publishBot).json();
			await page.goto(BASE_URL + '/notes/' + botNote.noteId);
			await expect(page.getByText('添付の確認', { exact: true }).first()).toBeVisible();
			await expect(page.getByText('AI代理投稿', { exact: true })).not.toBeVisible();
		}
	});

	test('manage Bot readership from privacy, a profile and a note on mobile', async ({ page, request }) => {
		await resetState();
		await registerUser('admin', 'pass', true);
		const alice = await registerUser('alice', 'alice1234');
		const bot = await registerUser('robot', 'robot1234');
		const profile = await request.post('/api/i/update', { data: { i: bot.token, isBot: true } });
		expect((await profile.json()).isBot).toBe(true);
		const created = await request.post('/api/notes/create', { data: { i: bot.token, text: 'Bot profile test' } });
		const { createdNote } = await created.json();
		await signIn(page, 'alice', 'alice1234');
		await closeUserSetupDialog(page);
		await expect(page.getByTestId('user-setup-dialog')).toBeHidden();
		await page.setViewportSize({ width: 390, height: 844 });
		const privacy = async () => (await request.post('/api/i/bot-privacy', { data: { i: alice.token } })).json();
		const shortcut = page.getByText('AI・Botのプライバシー設定', { exact: true });
		const mentions = page.locator('input[name="botPrivacy"][value="mentions"]');
		await page.goto(BASE_URL + '/settings/agents');
		await shortcut.click();
		await expect(page.locator('input[name="botPrivacy"][value="all"]')).toBeChecked();
		await expect(mentions).toBeInViewport();
		await mentions.check();
		await expect.poll(async () => (await privacy()).mode).toBe('mentions');
		await expect(page.getByRole('button', { name: 'Botを追加' })).toBeVisible();
		await page.goto(BASE_URL + '/@robot');
		await page.locator('button.menu .ti-dots').first().click();
		await page.getByText('このBotにノートの閲覧を許可', { exact: true }).click();
		await page.getByRole('button', { name: 'OK', exact: true }).last().click();
		await expect.poll(async () => (await privacy()).allowed.map((u: { username: string }) => u.username)).toEqual(['robot']);
		await page.goto(BASE_URL + '/notes/' + createdNote.id);
		await page.locator('article button .ti-dots').first().click();
		await shortcut.click();
		await expect(mentions).toBeChecked();
		await expect(page.getByRole('link', { name: /@robot/ }).first()).toBeVisible();
		await page.getByRole('button', { name: '例外から外す' }).click();
		await expect.poll(async () => (await privacy()).allowed).toEqual([]);
		await page.locator('input[name="botPrivacy"][value="none"]').check();
		await expect.poll(async () => (await privacy()).mode).toBe('none');
	});
});
