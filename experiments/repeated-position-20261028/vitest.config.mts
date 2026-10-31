import{defineConfig}from'vitest/config';export default defineConfig({test:{include:['experiments/repeated-position-20261028/holdout.test.ts'],environment:'node',testTimeout:240000}});
