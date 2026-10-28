import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['experiments/pitch-model-20261025/replay.probe.ts'], testTimeout: 60000 } });
