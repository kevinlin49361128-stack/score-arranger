/* Causal input windows, isolated from the accompaniment output bus. */
class AccompanimentCapture extends AudioWorkletProcessor {
	constructor() {
		super();
		this.ring = new Float32Array(2048);
		this.position = 0;
		this.count = 0;
		this.sequence = 0;
		this.hop = Math.max(128, Math.round(sampleRate / 50));
		this.previousRms = 0;
		this.nextSample = null;
		this.discontinuity = false;
		this.sourceGap = undefined;
	}
	process(inputs) {
		const input = inputs[0]?.[0];
		if (!input || (this.nextSample !== null && this.nextSample !== currentFrame)) {
			if (this.sequence > 0) {
				this.discontinuity = true;
				this.sourceGap ??= {
					kind: !input ? "missing_input" : "clock_jump",
					expectedSample: this.nextSample,
					actualSample: currentFrame,
					inputLength: input?.length ?? 0,
				};
			}
			this.position = 0;
			this.count = 0;
			this.previousRms = 0;
		}
		if (!input) {
			this.nextSample = null;
			return true;
		}
		this.nextSample = currentFrame + input.length;
		for (let i = 0; i < input.length; i++) {
			this.ring[this.position] = input[i];
			this.position = (this.position + 1) % this.ring.length;
			this.count++;
			if (this.count < this.ring.length || (this.count - this.ring.length) % this.hop !== 0) continue;
			const samples = new Float32Array(this.ring.length);
			let energy = 0;
			for (let j = 0; j < samples.length; j++) {
				const sample = this.ring[(this.position + j) % samples.length];
				samples[j] = sample;
				energy += sample * sample;
			}
			const firstSample = currentFrame + i + 1 - samples.length;
			const rms = Math.sqrt(energy / samples.length);
			const onset = rms > 0.003 && rms > this.previousRms * 1.6;
			this.previousRms = rms;
			this.port.postMessage({
				samples, sampleRate, sequence: this.sequence++, firstSample,
				availableTime: (firstSample + samples.length) / sampleRate,
				centerTime: (firstSample + samples.length / 2) / sampleRate,
				rms, onset, discontinuity: this.discontinuity, sourceGap: this.sourceGap,
			}, [samples.buffer]);
			this.discontinuity = false;
			this.sourceGap = undefined;
		}
		return true;
	}
}
registerProcessor("score-accompaniment-capture", AccompanimentCapture);
