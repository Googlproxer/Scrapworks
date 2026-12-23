import { defineConfig, mergeConfig } from 'vitest/config';
import { coverageOptions } from './tools/coverage/config.ts';
import { nodeDefaults } from './tools/testing/vitest-node.ts';

export default mergeConfig(
  nodeDefaults,
  defineConfig({
    // Tuning the game must not break tests of its rules.
    resolve: { alias: { '@content/balance-tuning': '/src/testing/untuned-balance.ts' } },
    test: {
      include: ['src/**/*.test.ts'],
      coverage: coverageOptions('game-node'),
    },
  }),
);
