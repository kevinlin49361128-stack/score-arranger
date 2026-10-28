// Existing pitchy dependency; no devices, network, PCM modification or output.
import fs from 'node:fs';
import { PitchDetector } from 'pitchy';

const [input, output] = process.argv.slice(2);
if (!input || !output || fs.existsSync(output)) throw new Error('new output path required');
const source = fs.readFileSync(input);
if (source.length % 4) throw new Error('invalid float32 size');
const pcm = new Float32Array(source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength));
const detector = PitchDetector.forFloat32Array(3200);
const rows = [];
for (let end = 3200; end <= pcm.length; end += 1600) {
  const window = pcm.slice(end - 3200, end); // Only this causal window is exposed.
  const [hz, clarity] = detector.findPitch(window, 48000);
  const rms = Math.sqrt(window.reduce((sum, value) => sum + value * value, 0) / window.length);
  rows.push({endSample: end, center: (end - 1600) / 48000, available: end / 48000,
    midi: hz > 0 ? 69 + 12 * Math.log2(hz / 440) : null, hz, clarity, rms});
}
fs.writeFileSync(output, JSON.stringify(rows));
console.log(JSON.stringify({frames: rows.length, source: input, output}));
