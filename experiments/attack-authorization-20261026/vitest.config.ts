import {defineConfig} from 'vitest/config';
export default defineConfig({test:{include:['experiments/attack-authorization-20261026/probe.test.js'],environment:'node',testTimeout:240000}});
