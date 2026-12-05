import { defineConfig } from 'tsup';

// @ch/shared (TypeScript সোর্স) বান্ডেলের ভেতরে ঢোকে; বাকি প্যাকেজ node_modules থেকে
export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node22',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  noExternal: ['@ch/shared'],
});
