/** Metadata attached to an XRift URL preview by the server. */
export type XriftPreview = {
	type: 'world' | 'instance' | 'user' | 'item' | 'event';
	state: 'available' | 'unavailable' | 'error';
	creator: string | null;
	worldUrl?: string;
	totalVisits?: number;
	acquireCount?: number;
	visitsLast7Days?: number;
	publicInstances?: number;
	currentUsers?: number;
	maxCapacity?: number;
	participantAvatars?: (string | null)[];
	createdAt?: string;
	startAt?: string;
	endAt?: string;
	eventStatus?: 'upcoming' | 'live' | 'ended' | 'cancelled';
	eventUrl?: string;
	totalWorlds?: number;
	worlds?: { url: string; title: string; thumbnail: string | null }[];
};
