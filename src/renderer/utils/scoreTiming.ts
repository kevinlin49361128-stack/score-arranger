export interface TimemapEntry {
	tstamp: number;
	on?: string[];
	off?: string[];
}
/** Preserve every visit of a repeated note rather than only its first timestamp. */
export function visitsAtTime(
	map: TimemapEntry[],
	milliseconds: number,
): string[] {
	const active = new Set<string>();
	for (const entry of map) {
		if (entry.tstamp > milliseconds) break;
		for (const id of entry.off ?? []) active.delete(id);
		for (const id of entry.on ?? []) active.add(id);
	}
	return [...active];
}
