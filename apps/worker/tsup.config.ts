import { defineConfig } from 'tsup';

// Bundling (rather than emitting raw tsc output) is deliberate: it resolves
// extensionless relative imports and workspace `@cwy/*` TypeScript sources at
// build time, so ~10k lines of ported code need no `.js` suffix rewriting.
export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  // Prisma's generated client and its query engine cannot be bundled.
  external: ['@prisma/client', '.prisma/client'],
  noExternal: [/^@cwy\//],
});
