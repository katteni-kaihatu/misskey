export type PolytofuUserPreview = {
	username: string;
	avatar: string | null;
	items: {
		url: string;
		title: string;
		thumbnail: string | null;
	}[];
	totalItems: number | null;
	hasMoreItems: boolean;
};

export type PolytofuItemPreview = {
	category: string | null;
	license: string | null;
	author: {
		url: string;
		name: string;
		username: string;
		avatar: string | null;
	} | null;
};
