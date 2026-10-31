import{defineConfig}from'vitest/config';export default defineConfig({test:{include:['experiments/tuning-consistency-20261028/matrix.test.ts'],environment:'node',testTimeout:60000}});
