import { defineConfig } from 'vite';
import angular from '@analogjs/vite-plugin-angular';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  base: '/d/',
  plugins: [
    angular({
      tsconfig: './tsconfig.json',
      // Analog's component HMR requests a relative @ng/component URL that 404s under base '/d/'.
      liveReload: false,
    }),
    tailwindcss(),
  ],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
  },
  server: {
    // codecs/ts lives at the repository root, outside app/.
    fs: { allow: ['..'] },
  },
  resolve: {
    mainFields: ['module'],
  },
});
