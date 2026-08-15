import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The six suites ported from the old repo's Jest setup use bare
    // describe/it/expect. Enabling globals lets them move across unchanged;
    // newly written suites still import explicitly from 'vitest'.
    globals: true,
    include: ['src/**/*.test.ts'],
  },
});
