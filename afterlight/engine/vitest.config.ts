import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // Single worker pool keeps memory low on the 8 GB development machine.
    pool: 'threads',
    poolOptions: { threads: { singleThread: true } },
  },
});
