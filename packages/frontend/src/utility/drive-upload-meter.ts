/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type UploadTransfer = {
	active: number;
	bytesPerSecond: number | null;
	secondsRemaining: number | null;
};

const sampleInterval = 500;
const windowMs = 5000;
const idleThreshold = 1500;

// One meter per file. Count payload bytes on the wire independently of the
// progress bar, which keeps the high-water mark of each retried part.
export class DriveUploadMeter {
	private active = 0;
	private transferred = 0;
	private samples: { time: number; bytes: number }[] = [];
	private timer?: number;
	private idleSince = 0;
	private lastProgress = 0;
	private rate: number | null = null;

	constructor(private remaining: number, private report?: (transfer: UploadTransfer | null) => void) {}

	private update(): void {
		const time = performance.now();
		const last = this.samples.at(-1);
		if (!last || time - last.time >= sampleInterval) {
			this.samples.push({ time, bytes: this.transferred });
			while (this.samples.length > 1 && this.samples[0].time < time - windowMs) this.samples.shift();
			const first = this.samples[0];
			this.rate = time > first.time ? (this.transferred - first.bytes) * 1000 / (time - first.time) : null;
			if (time - this.lastProgress >= idleThreshold) this.rate = 0;
		}
		this.report?.({
			active: this.active,
			bytesPerSecond: this.rate,
			secondsRemaining: this.rate && this.remaining > 0 ? Math.ceil(this.remaining / this.rate) : null,
		});
	}

	public async track<T>(size: number, progress: (fraction: number) => void, request: (update: (fraction: number) => void) => Promise<T>): Promise<T> {
		if (!this.report) {
			const result = await request(progress);
			progress(1);
			return result;
		}
		if (this.active++ === 0) {
			if (!this.samples.length || performance.now() - this.idleSince >= sampleInterval) {
				this.samples = [];
				this.rate = null;
				this.lastProgress = performance.now();
			}
			this.timer = window.setInterval(() => this.update(), sampleInterval);
		}
		this.update();
		let sent = 0;
		let finished = false;
		const finish = () => {
			if (finished) return;
			finished = true;
			if (--this.active === 0) {
				window.clearInterval(this.timer);
				this.idleSince = performance.now();
				this.report?.(null);
			} else {
				this.update();
			}
		};
		const update = (fraction: number) => {
			if (finished) return;
			const bytes = Math.floor(size * fraction);
			if (bytes > sent) this.lastProgress = performance.now();
			this.transferred += bytes - sent;
			this.remaining -= bytes - sent;
			sent = bytes;
			progress(fraction);
			// The body is sent. Waiting for the HTTP response is not a transfer.
			if (fraction >= 1) finish();
		};
		try {
			const result = await request(update);
			update(1);
			return result;
		} catch (err) {
			// A failed attempt has to resend its entire part.
			this.remaining += sent;
			throw err;
		} finally {
			finish();
		}
	}
}
