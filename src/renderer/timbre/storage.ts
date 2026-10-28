import type { Metrics } from "./analysis";
import type { TimbreCaptureInfo } from "./liveMicrophone";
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
	/** Missing in v1 history means A4=440 Hz. Original audio is never retuned. */
	tuningHz?: number;
	reference?: { source: string; license: string; attribution: string; kind: "sample" | "user"; sha256?: string };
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
	/** Optional actual microphone settings; old imported recordings remain valid. No device identifiers. */
	capture?: TimbreCaptureInfo;
	metrics: Metrics;
}
/** Validate a stored snapshot before rendering; never rewrite or delete damaged rows. */
export function checkedHistory(rows: unknown): Measurement[] {
 const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object";
 const finite = (value: unknown) => typeof value === "number" && Number.isFinite(value);
 const valid = (value: unknown) => {
  if (!object(value) || !["id", "created", "string", "pitch", "dynamic", "technique", "notes", "filename"].every(k => typeof value[k] === "string")) return false;
  if (!object(value.profile) || !["instrument", "strings", "changed", "bow", "microphone", "distance", "gain", "room"].every(k => typeof (value.profile as Record<string, unknown>)[k] === "string")) return false;
  if (!(value.original instanceof Blob) || !object(value.metrics)) return false;
  const m = value.metrics;
  return ["rms", "peak", "centroidHz", "start", "end"].every(k => finite(m[k]))
   && ["rmsDbfs", "peakDbfs"].every(k => m[k] === null || finite(m[k]))
   && Array.isArray(m.harmonics) && m.harmonics.every(finite)
   && Array.isArray(m.warnings) && m.warnings.every(v => typeof v === "string")
   && Array.isArray(m.spectrum) && m.spectrum.every(v => object(v) && finite(v.hz) && finite(v.power));
 };
 if (!Array.isArray(rows) || !rows.every(valid)) throw Error("測量歷史含損壞或不支援的紀錄；原始資料仍保留，未清空或覆寫。請保留資料並修復後重試。");
 return [...rows as Measurement[]].sort((a,b) => a.created.localeCompare(b.created));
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
	action: "list" | "put" | "putMany",
	value?: Measurement | Measurement[],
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
			if (action === "putMany" && Array.isArray(value)) {
				try { for (const record of value) store.put(record); }
				catch (error) { tx.abort(); reject(error); }
			}
			else if (action === "put" && value && !Array.isArray(value)) store.put(value);
			else {
				const req = store.getAll();
				req.onsuccess = () => {
					try { result = checkedHistory(req.result); }
                    catch (error) { reject(error); }
				};
			}
			tx.oncomplete = () => resolve(result);
			tx.onerror = () => reject(tx.error ?? new Error("本機資料交易失敗；原有紀錄未變更，請重試。"));
			tx.onabort = () => reject(tx.error ?? new Error("本機資料交易已取消；原有紀錄未變更，請重試。"));
		});
	} finally {
		db.close();
	}
}
