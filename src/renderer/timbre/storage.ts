import type { Metrics } from "./analysis";
export interface Profile {
	instrument: string;
	strings: string;
	changed: string;
	bow: string;
	microphone: string;
	distance: string;
	gain: string;
	room: string;
}
export interface Measurement {
	/** Optional fields preserve all v1 history without migration. */
	sessionLabel?: string;
	stage?: "baseline" | "before" | "after";
	id: string;
	created: string;
	profile: Profile;
	string: string;
	pitch: string;
	dynamic: string;
	technique: string;
	notes: string;
	filename: string;
	original: Blob;
	metrics: Metrics;
}
export function openHistory(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open("score-arranger-timbre-v1", 1);
		request.onupgradeneeded = () =>
			request.result.createObjectStore("measurements", { keyPath: "id" });
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}
export async function history(
	action: "list" | "put",
	value?: Measurement,
): Promise<Measurement[]> {
	const db = await openHistory();
	try {
		return await new Promise((resolve, reject) => {
			const tx = db.transaction(
				"measurements",
				action === "list" ? "readonly" : "readwrite",
			);
			const store = tx.objectStore("measurements");
			let result: Measurement[] = [];
			if (action === "put" && value) store.put(value);
			else {
				const req = store.getAll();
				req.onsuccess = () => {
					result = (req.result as Measurement[]).sort((a, b) =>
						a.created.localeCompare(b.created),
					);
				};
			}
			tx.oncomplete = () => resolve(result);
			tx.onerror = () => reject(tx.error);
			tx.onabort = () => reject(tx.error);
		});
	} finally {
		db.close();
	}
}
