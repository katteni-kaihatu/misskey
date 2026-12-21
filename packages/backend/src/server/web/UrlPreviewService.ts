/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import type { SummalyResult } from '@misskey-dev/summaly';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import type Logger from '@/logger.js';
import { deepClone } from '@/misc/clone.js';
import { query } from '@/misc/prelude/url.js';
import { MemoryKVCache } from '@/misc/cache.js';
import { StatusError } from '@/misc/status-error.js';
import { LoggerService } from '@/core/LoggerService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { bindThis } from '@/decorators.js';
import { ApiError } from '@/server/api/error.js';
import { MiMeta } from '@/models/Meta.js';
import type { FastifyRequest, FastifyReply } from 'fastify';
import { createHash } from 'node:crypto';
import { fetchXriftSummary, getXriftResource, xriftImageUrl } from './xrift.js';
import type { XriftSummary } from './xrift.js';
import { fetchResoniteSummary, getResoniteResource } from './resonite.js';
import type { ResoniteSummary } from './resonite.js';
import { fetchVrchatSummary, getVrchatLink, vrchatWorldUrl } from './vrchat.js';
import type { VrchatSummary } from './vrchat.js';
import { getPolytofuResource, parsePolytofuSummary } from './polytofu.js';
import type { PolytofuSummary } from './polytofu.js';
import { getXPostId, parseXPost, type FxResponse } from './x-post-preview.js';

type XPost = ReturnType<typeof parseXPost>;

@Injectable()
export class UrlPreviewService implements OnApplicationShutdown {
	private logger: Logger;
	private summaryCache: MemoryKVCache<PolytofuSummary>;
	private xriftSummaryCache = new MemoryKVCache<XriftSummary | null>(1000 * 60 * 5, 100);
	private xriftInFlight = new Map<string, Promise<XriftSummary | null>>();
	private xriftRateLimit: { keyVersion: string; until: number } | null = null;
	private resoniteSummaryCache = new MemoryKVCache<ResoniteSummary | null>(60_000, 100);
	private resoniteInFlight = new Map<string, Promise<ResoniteSummary | null>>();
	private vrchatCache = new MemoryKVCache<Promise<VrchatSummary | null>>(300_000, 200);
	private vrchatRetryAt = 0;
	private vrchatRequests: number[] = [];
	private polytofuUserSummaryCache = new MemoryKVCache<PolytofuSummary>(5 * 60_000, 100);
	private readonly xPosts = new MemoryKVCache<NonNullable<XPost>>(10 * 60_000, 256);
	private readonly xRequests = new MemoryKVCache<Promise<XPost>>(60_000, 256);
	private readonly summalyDefaultUserAgent: string;

	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.meta)
		private meta: MiMeta,

		private httpRequestService: HttpRequestService,
		private utilityService: UtilityService,
		private loggerService: LoggerService,
	) {
		this.logger = this.loggerService.getLogger('url-preview');
		this.summaryCache = new MemoryKVCache<PolytofuSummary>(1000 * 60 * 60, 100); // 1h, 100件
		this.summalyDefaultUserAgent = `SummalyBot/${_SUMMALY_VERSION_} (${this.config.url}; +https://github.com/misskey-dev/summaly/blob/master/README.md)`;
	}

	@bindThis
	private wrap(url?: string | null, preview: boolean | 'static' = true): string | null {
		return url != null
			? `${this.config.mediaProxy}/preview.webp?${query({
				url,
				preview: preview === true ? '1' : undefined,
				static: preview === 'static' ? '1' : undefined,
			})}`
			: null;
	}

	@bindThis
	public async handle(
		request: FastifyRequest<{ Querystring: { url: string; lang?: string; xVideo?: string; } }>,
		reply: FastifyReply,
	): Promise<object | undefined> {
		const url = request.query.url;
		if (typeof url !== 'string') {
			reply.code(400);
			return;
		}

		const lang = request.query.lang;
		if (Array.isArray(lang)) {
			reply.code(400);
			return;
		}

		if (!this.meta.urlPreviewEnabled) {
			reply.code(403);
			return {
				error: new ApiError({
					message: 'URL preview is disabled',
					code: 'URL_PREVIEW_DISABLED',
					id: '58b36e13-d2f5-0323-b0c6-76aa9dabefb8',
				}),
			};
		}

		// Respect installations that route all preview requests through their own proxy.
		const postId = this.meta.urlPreviewSummaryProxyUrl ? null : getXPostId(url);
		const videoIndex = request.query.xVideo;
		if (videoIndex != null && (!postId || typeof videoIndex !== 'string' || !/^[0-3]$/.test(videoIndex))) {
			reply.code(400);
			return;
		}
		const vrchatLink = getVrchatLink(url);
		const logUrl = vrchatLink ? 'VRChat' : postId ? 'X' : url;
		this.logger.info(this.meta.urlPreviewSummaryProxyUrl
			? `(Proxy) Getting preview of ${logUrl}@${lang} ...`
			: `Getting preview of ${logUrl}@${lang} ...`);

		try {
			if (postId) {
				const post = await this.fetchXPost(postId);
				if (!post) throw new Error('Unavailable X post');
				const sensitive = post.sensitive || [url, post.url].some(target =>
					this.utilityService.isKeyWordIncluded(target, this.meta.urlPreviewSensitiveList));
				if (videoIndex != null) {
					// Only redirect to a validated video from this post. The CDN rejects cross-site referrers.
					const video = post.xPost.media[Number(videoIndex)]?.video;
					if (sensitive || !video) {
						reply.code(404);
						return;
					}
					reply.header('Referrer-Policy', 'no-referrer');
					reply.header('Cache-Control', 'no-store');
					return reply.redirect(video);
				}
				reply.header('Cache-Control', 'max-age=300');
				return {
					...post,
					sensitive,
					icon: this.wrap(post.icon),
					thumbnail: sensitive ? null : this.wrap(post.thumbnail),
					xPost: {
						...post.xPost,
						media: sensitive ? [] : post.xPost.media.map((item, index) => ({
							...item,
							image: this.wrap(item.image, 'static'),
							video: item.video ? `/url?${query({ url: post.url, xVideo: String(index) })}` : null,
						})),
					},
				};
			}

			let vrchat: VrchatSummary | null = null;
			if (vrchatLink && (this.meta.urlPreviewAllowRedirect || !('shortName' in vrchatLink))) {
				const key = JSON.stringify(vrchatLink);
				let pending = this.vrchatCache.get(key);
				if (!pending) {
					pending = fetchVrchatSummary(vrchatLink, (endpoint, redirect) => this.requestVrchat(endpoint, redirect))
						.catch(() => null);
					this.vrchatCache.set(key, pending);
				}
				vrchat = await pending;
			}
			const resoniteResource = getResoniteResource(url);
			const resonite = resoniteResource ? await this.resoniteSummaryCache.fetchMaybe(resoniteResource.url, () => {
				const pending = this.resoniteInFlight.get(resoniteResource.url);
				if (pending) return pending;
				const request = fetchResoniteSummary(resoniteResource.url, apiUrl => this.fetchResoniteJson(apiUrl))
					.finally(() => this.resoniteInFlight.delete(resoniteResource.url));
				this.resoniteInFlight.set(resoniteResource.url, request);
				return request;
			}) : null;
			const apiKey = this.meta.xriftApiKey;
			const resource = getXriftResource(url);
			let xrift: XriftSummary | null | undefined;
			if (resource && apiKey) {
				const keyVersion = createHash('sha256').update(apiKey).digest('hex');
				const cacheKey = `${resource.url}@${keyVersion}`;
				try {
					xrift = await this.xriftSummaryCache.fetchMaybe(cacheKey, () => {
						const pending = this.xriftInFlight.get(cacheKey);
						if (pending) return pending;
						const request = fetchXriftSummary(resource.url, apiKey, (apiUrl, headers) => this.fetchXriftJson(apiUrl, headers, keyVersion))
							.then(async result => {
								if (result?.xrift.state !== 'available') return result;
								// Public API does not promise world thumbnails. Only reuse the
								// OGP image, never its title or arbitrary provider metadata.
								const thumbnailFor = async (worldUrl: string): Promise<string | null> => {
									try {
										const ogp = await this.summaryCache.fetchMaybe(`${worldUrl}@_DEFAULT_`, () => this.meta.urlPreviewSummaryProxyUrl
											? this.fetchSummaryFromProxy(worldUrl) : this.fetchSummary(worldUrl));
										return xriftImageUrl(ogp?.thumbnail);
									} catch { return null; }
								};
								await Promise.all([
									result.xrift.worldUrl && !result.thumbnail ? thumbnailFor(result.xrift.worldUrl).then(image => { result.thumbnail = image; }) : null,
									// Bound extra HTML requests when a profile has many worlds.
									...(result.xrift.worlds ?? []).slice(0, 6).map(async world => { world.thumbnail ??= await thumbnailFor(world.url); }),
								]);
								return result;
							})
							.catch(() => {
								this.logger.warn('Failed to get XRift preview');
								return null;
							})
							.finally(() => this.xriftInFlight.delete(cacheKey));
						this.xriftInFlight.set(cacheKey, request);
						return request;
					});
				} catch {
					this.logger.warn('Failed to get XRift preview');
				}
			}
			const polytofu = getPolytofuResource(url);
			const isPolytofuUser = polytofu?.kind === 'user';
			const summaryUrl = vrchatLink && 'worldId' in vrchatLink ? vrchatWorldUrl(vrchatLink.worldId) : polytofu?.url ?? url;
			const fetcher = async () => {
				let result = polytofu && await this.fetchPolytofuSummary(polytofu);
				if (!result) {
					result = await (this.meta.urlPreviewSummaryProxyUrl
						? this.fetchSummaryFromProxy(summaryUrl, lang)
						: this.fetchSummary(summaryUrl, lang));
					delete result.polytofuItem;
					delete result.polytofuUser;
					Reflect.deleteProperty(result, 'xPost');
					Reflect.deleteProperty(result, 'vrchat');
				}

				if (!result.url.startsWith('http://') && !result.url.startsWith('https://')) {
					return undefined;
				}

				if (result.player.url && !result.player.url.startsWith('http://') && !result.player.url.startsWith('https://')) {
					return undefined;
				}

				return result;
			};

			const cache = isPolytofuUser ? this.polytofuUserSummaryCache : this.summaryCache;
			const summary = deepClone(vrchat ?? resonite ?? xrift ?? await cache.fetchMaybe(`${summaryUrl}@${lang ?? '_DEFAULT_'}`, fetcher));

			if (summary == null) {
				throw new Error('Invalid summary');
			}

			this.logger.succ(`Got preview of ${logUrl}: ${summary.title}`);

			summary.icon = this.wrap(summary.icon);
			summary.thumbnail = this.wrap(summary.thumbnail, !resonite && !vrchat);
			if (isPolytofuUser && 'polytofuUser' in summary && summary.polytofuUser) {
				const profile = summary.polytofuUser;
				profile.avatar = this.wrap(profile.avatar);
				for (const item of profile.items) {
					item.thumbnail = this.utilityService.isKeyWordIncluded(item.url, this.meta.urlPreviewSensitiveList) ? null : this.wrap(item.thumbnail);
				}
			}
			if (polytofu?.kind === 'item' && 'polytofuItem' in summary && summary.polytofuItem?.author) {
				const author = summary.polytofuItem.author;
				author.avatar = this.utilityService.isKeyWordIncluded(author.url, this.meta.urlPreviewSensitiveList) ? null : this.wrap(author.avatar);
			}
			if (xrift && 'xrift' in summary) {
				for (const world of (summary as XriftSummary).xrift.worlds ?? []) world.thumbnail = this.wrap(world.thumbnail);
				const preview = (summary as XriftSummary).xrift;
				if (preview.participantAvatars) preview.participantAvatars = preview.participantAvatars.map(avatar => this.wrap(avatar));
			}

			if (summary.sensitive !== true) {
				summary.sensitive = this.utilityService.isKeyWordIncluded(summary.url, this.meta.urlPreviewSensitiveList) ||
					(!!vrchatLink && this.utilityService.isKeyWordIncluded(url, this.meta.urlPreviewSensitiveList));
			}

			reply.header('Cache-Control', resoniteResource ? 'max-age=60' : resource || isPolytofuUser || vrchatLink ? 'max-age=300' : 'max-age=86400, immutable');

			return summary;
		} catch (err) {
			this.logger.warn(vrchatLink ? 'Failed to get VRChat preview' : `Failed to get preview of ${logUrl}: ${err}`);

			reply.code(422);
			reply.header('Cache-Control', vrchatLink || postId ? 'max-age=60' : 'max-age=86400, immutable');
			return {
				error: new ApiError({
					message: 'Failed to get preview',
					code: 'URL_PREVIEW_FAILED',
					id: '09d01cb5-53b9-4856-82e5-38a50c290a3b',
				}),
			};
		}
	}

	private async fetchPolytofuSummary(resource: NonNullable<ReturnType<typeof getPolytofuResource>>): Promise<PolytofuSummary | null> {
		try {
			const size = Math.min(this.meta.urlPreviewMaximumContentLength, 256 * 1024);
			if (size <= 0) return null;

			const response = await this.httpRequestService.send(`${resource.url}.json`, {
				headers: {
					Accept: 'application/json',
					'User-Agent': this.meta.urlPreviewUserAgent ?? this.summalyDefaultUserAgent,
				},
				timeout: this.meta.urlPreviewTimeout,
				size,
				redirect: 'error',
			});
			if (this.meta.urlPreviewRequireContentLength && !response.headers.has('content-length')) return null;

			return parsePolytofuSummary(resource, await response.json());
		} catch {
			return null;
		}
	}

	private async requestVrchat(url: string, redirect: boolean): Promise<unknown> {
		const now = Date.now();
		this.vrchatRequests = this.vrchatRequests.filter(time => time > now - 10_000);
		if (now < this.vrchatRetryAt || this.vrchatRequests.length >= 10) return null;
		this.vrchatRequests.push(now);
		const response = await this.httpRequestService.send(url, {
			headers: {
				Accept: redirect ? 'text/html' : 'application/json',
				'User-Agent': `GridSpacePreview/${this.config.version} https://github.com/katteni-kaihatu/misskey`,
			},
			redirect: 'manual', timeout: 5000, size: 512 * 1024,
		}, { throwErrorWhenResponseNotOk: false });
		if (response.status === 429 || response.status >= 500) {
			const retry = response.headers.get('retry-after');
			const until = retry && !Number.isFinite(Number(retry)) ? Date.parse(retry) : Date.now() + Number(retry) * 1000;
			this.vrchatRetryAt = Math.max(Date.now() + 60_000, until || 0);
		}
		if (!response.ok || redirect) {
			await response.text().catch(() => undefined);
			return redirect && response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
		}
		return response.json();
	}

	private async fetchResoniteJson(url: string): Promise<unknown> {
		const response = await this.httpRequestService.send(url, {
			// Public world records include asset manifests even though we only keep metadata.
			method: 'GET', headers: { Accept: 'application/json' }, timeout: 5000, size: 4 * 1024 * 1024, redirect: 'error',
		}, { throwErrorWhenResponseNotOk: false });
		if (!response.ok) {
			await response.text().catch(() => undefined);
			throw new StatusError('Resonite request failed', response.status);
		}
		return response.json();
	}

	private async fetchXriftJson(url: string, headers: Record<string, string>, keyVersion: string): Promise<unknown> {
		if (this.xriftRateLimit?.keyVersion === keyVersion && this.xriftRateLimit.until > Date.now()) {
			throw new StatusError('XRift rate limit', 429);
		}
		const response = await this.httpRequestService.send(url, {
			method: 'GET', headers: { Accept: 'application/json', ...headers }, timeout: 5000, size: 1024 * 256, redirect: 'error',
		}, { throwErrorWhenResponseNotOk: false, validators: [] });
		if (response.status === 429) {
			const reset = Number(response.headers.get('X-RateLimit-Reset')) * 1000;
			this.xriftRateLimit = { keyVersion, until: reset > Date.now() && Number.isFinite(reset) ? reset : Date.now() + 60 * 60 * 1000 };
		}
		if (!response.ok) {
			await response.text().catch(() => undefined);
			throw new StatusError('XRift request failed', response.status);
		}
		return response.json();
	}

	@bindThis
	private fetchXPost(id: string): Promise<XPost> {
		const cached = this.xPosts.get(id);
		if (cached) return Promise.resolve(cached);
		const pending = this.xRequests.get(id);
		if (pending) return pending;

		// Share in-flight requests and keep failures briefly to avoid retry storms.
		const request = this.httpRequestService.send(`https://api.fxtwitter.com/2/status/${id}`, {
			headers: { Accept: 'application/json' },
			redirect: 'error',
			timeout: Math.min(6000, this.meta.urlPreviewTimeout),
			size: Math.min(512 * 1024, this.meta.urlPreviewMaximumContentLength),
		}).then(async response => {
			if (this.meta.urlPreviewRequireContentLength && !response.headers.has('content-length')) return null;
			const post = parseXPost(await response.json() as FxResponse, id);
			if (post) this.xPosts.set(id, post);
			return post;
		});
		this.xRequests.set(id, request);
		return request;
	}

	@bindThis
	private async fetchSummary(url: string, lang?: string): Promise<SummalyResult> {
		const { summaly } = await import('@misskey-dev/summaly');

		return summaly(url, {
			followRedirects: this.meta.urlPreviewAllowRedirect,
			lang: lang ?? 'ja-JP',
			agent: {
				http: this.httpRequestService.httpAgent,
				https: this.httpRequestService.httpsAgent,
			},
			userAgent: this.meta.urlPreviewUserAgent ?? this.summalyDefaultUserAgent,
			operationTimeout: this.meta.urlPreviewTimeout,
			contentLengthLimit: this.meta.urlPreviewMaximumContentLength,
			contentLengthRequired: this.meta.urlPreviewRequireContentLength,
		});
	}

	@bindThis
	private fetchSummaryFromProxy(url: string, lang?: string): Promise<SummalyResult> {
		const proxy = this.meta.urlPreviewSummaryProxyUrl!;
		const queryStr = query({
			url: url,
			lang: lang ?? 'ja-JP',
			followRedirects: this.meta.urlPreviewAllowRedirect,
			userAgent: this.meta.urlPreviewUserAgent ?? this.summalyDefaultUserAgent,
			operationTimeout: this.meta.urlPreviewTimeout,
			contentLengthLimit: this.meta.urlPreviewMaximumContentLength,
			contentLengthRequired: this.meta.urlPreviewRequireContentLength,
		});

		return this.httpRequestService.getJson<SummalyResult>(`${proxy}?${queryStr}`, 'application/json, */*', undefined, true);
	}

	@bindThis
	public dispose(): void {
		this.xPosts.dispose();
		this.xRequests.dispose();
		this.summaryCache.dispose();
		this.xriftSummaryCache.dispose();
		this.resoniteSummaryCache.dispose();
		this.vrchatCache.dispose();
		this.polytofuUserSummaryCache.dispose();
	}

	@bindThis
	public onApplicationShutdown(): void {
		this.dispose();
	}
}
