import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {defineConfig} from 'vite';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(() => {
  const port = Number(process.env.PORT) || 3000;
  const appUrl = process.env.APP_URL || '';
  const isHttpsProxy = appUrl.startsWith('https://');
  // HMR and Vite's standalone WebSocket server remain disabled by default in the hosted
  // AI Studio Cloud Run preview environment (where Nginx proxies port 443 -> 3000 without
  // forwarding standalone Vite HMR ports). Set ENABLE_HMR=true in local dev to activate HMR.
  const enableHmr =
    process.env.ENABLE_HMR === 'true' && process.env.DISABLE_HMR !== 'true';

  const hmrConfig = enableHmr
    ? {
        protocol: isHttpsProxy ? ('wss' as const) : ('ws' as const),
        clientPort: isHttpsProxy ? 443 : port,
      }
    : false;

  return {
    plugins: [
      react(),
      tailwindcss(),
      // When HMR/WS is disabled in preview mode, omit the /@vite/client script tag so the
      // browser never attempts an unreachable Vite HMR WebSocket handshake.
      {
        name: 'strip-vite-hmr-client-when-disabled',
        apply: 'serve',
        transformIndexHtml: {
          order: 'post',
          handler(html: string): string {
            if (enableHmr) return html;
            return html.replace(
              /\s*<script type="module" src="\/@vite\/client"><\/script>\s*/gi,
              '\n'
            );
          },
        },
      },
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
          const distDir = path.resolve(rootDir, 'dist');
          const srcAssets = path.resolve(rootDir, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(rootDir, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port,
      ws: enableHmr ? {} : false,
      hmr: hmrConfig,
      watch: enableHmr ? {} : null,
    },
  };
});
