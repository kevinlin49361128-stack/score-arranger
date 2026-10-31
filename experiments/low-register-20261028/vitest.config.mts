import{defineConfig}from'vitest/config';export default defineConfig({test:{include:['experiments/low-register-20261028/*.test.ts'],environment:'node',testTimeout:180000}});
