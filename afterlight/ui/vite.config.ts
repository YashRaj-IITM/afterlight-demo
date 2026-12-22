import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `base: './'` — Forge serves Custom UI from a sub-path, so asset URLs must be relative.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    outDir: process.env.AFTERLIGHT_UI_OUT ?? 'dist',
    emptyOutDir: true,
    sourcemap: false,
  },
  server: { fs: { allow: ['..'] } },
});
