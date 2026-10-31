import{defineConfig}from'vitest/config';export default defineConfig({test:{include:['experiments/authorization-20261028/*.test.ts'],environment:'node',testTimeout:180000}});
