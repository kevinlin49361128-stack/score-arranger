import { analyze } from "./analysis";
import { suggestSegment } from "./segment";
self.onmessage = (event: MessageEvent) => {
	try {
		const { samples, rate, start, end, fundamental, kind } = event.data;
		self.postMessage({
			result:
				kind === "suggest"
					? suggestSegment(samples, rate, event.data.windowSeconds)
					: analyze(samples, rate, start, end, fundamental),
		});
	} catch (error) {
		self.postMessage({
			error: error instanceof Error ? error.message : String(error),
		});
	}
};
