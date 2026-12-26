import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Emits a deterministic sw-assets.json listing the versioned entry JS, CSS,
 * and required lazy Scorecard chunks so the offline Service Worker precaches
 * everything needed for a cold offline scorecard reload (B1).
 */
function swAssetManifestPlugin(): Plugin {
  return {
    name: 'krikbuzz-sw-asset-manifest',
    apply: 'build',
    closeBundle() {
      const distDir = path.resolve(process.cwd(), 'dist');
      const assetsDir = path.join(distDir, 'assets');
      if (!fs.existsSync(assetsDir)) return;

      const files = fs.readdirSync(assetsDir).filter((f) => {
        if (f.endsWith('.css')) return true;
        if (!f.endsWith('.js')) return false;
        return (
          f.startsWith('index-') ||
          f.startsWith('react-vendor-') ||
          f.startsWith('zod-vendor-') ||
          f.startsWith('icons-vendor-') ||
          f.startsWith('ContextualMatchStrip-') ||
          f.startsWith('Scorecard')
        );
      });

      const urls = files.sort().map((f) => `/assets/${f}`);
      fs.writeFileSync(
        path.join(distDir, 'sw-assets.json'),
        JSON.stringify({ generatedAt: new Date().toISOString(), assets: urls }, null, 2),
      );
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), swAssetManifestPlugin()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://localhost:3001',
        ws: true,
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react') || id.includes('node_modules/scheduler')) {
            return 'react-vendor';
          }
          if (id.includes('node_modules/zod')) {
            return 'zod-vendor';
          }
          if (id.includes('node_modules/lucide-react')) {
            return 'icons-vendor';
          }
          return undefined;
        },
      },
    },
  },
});
