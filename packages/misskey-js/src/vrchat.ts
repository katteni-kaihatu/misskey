export type VrchatPreview = {
	author?: string;
	capacity?: number;
	recommendedCapacity?: number;
	visits?: number;
	favorites?: number;
	instance?: {
		number: string;
		region?: string;
		group: boolean;
		ageGate: boolean;
	};
};
