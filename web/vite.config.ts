import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { readBuildInfo } from './build-info';

// BASE_PATH lets you deploy under a sub-path, e.g. GitHub Pages: BASE_PATH=/medtrack/
const base = process.env.BASE_PATH ?? '/';

export default defineConfig({
  base,
  // Shown in Settings (see src/version.ts).
  define: { __BUILD_INFO__: JSON.stringify(readBuildInfo(fileURLToPath(new URL('..', import.meta.url)))) },
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      injectRegister: false,
      devOptions: { enabled: true, type: 'module' },
      includeAssets: ['icons/*.png', 'icons/*.svg'],
      manifest: {
        name: 'MedTrack',
        short_name: 'MedTrack',
        description: 'Personal medication schedule and reminders.',
        theme_color: '#0f766e',
        background_color: '#f8fafc',
        display: 'standalone',
        orientation: 'portrait',
        start_url: base,
        scope: base,
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
});
