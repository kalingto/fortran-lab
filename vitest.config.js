import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['shared/test/**/*.test.js', 'server/test/**/*.test.js', 'client/test/**/*.test.js', 'mcp/test/**/*.test.js', 'test/**/*.test.js'],
          exclude: ['**/*.integration.test.js', '**/node_modules/**'],
        },
      },
      {
        test: {
          name: 'integration',
          include: ['server/test/**/*.integration.test.js', 'mcp/test/**/*.integration.test.js'],
          testTimeout: 60000,
          hookTimeout: 180000,
          fileParallelism: false,
        },
      },
    ],
  },
});
