import { defineConfig } from 'tsdown';

// One ESM bundle per entry. npm dependencies stay external (installed in the image);
// the workspace package @rotaie/shared is TypeScript source, so it is bundled in.
export default defineConfig({
  entry: { main: 'src/main.ts', 'build-rail-graph': 'scripts/build-rail-graph.ts' },
  format: 'esm',
  platform: 'node',
  target: 'node22',
  outDir: 'dist',
  clean: true,
  dts: false,
  sourcemap: true,
  noExternal: ['@rotaie/shared'],
});
