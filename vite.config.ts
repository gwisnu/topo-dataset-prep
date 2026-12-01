import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
      // Serves sql.js WebAssembly binary as a lazy JS base64 module so GeoPackage
      // export never breaks on proxy/SPA HTML fallbacks or missing application/wasm MIME headers.
      {
        name: 'inline-sqljs-wasm',
        resolveId(id: string): string | null {
          if (id === 'virtual:sqljs-wasm-base64') {
            return '\0virtual:sqljs-wasm-base64';
          }
          return null;
        },
        load(id: string): string | null {
          if (id === '\0virtual:sqljs-wasm-base64') {
            const wasmPath = path.resolve(
              __dirname,
              'node_modules/sql.js/dist/sql-wasm-browser.wasm'
            );
            const b64 = fs.readFileSync(wasmPath).toString('base64');
            return `export default "${b64}";`;
          }
          return null;
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
