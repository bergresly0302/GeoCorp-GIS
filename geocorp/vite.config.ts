import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * Dev-only project volume. When the dev orchestrator (scripts/dev-volume.mjs)
 * exports GEOCORP_DEV_VOLUME_TOKEN/PORT, the page behaves exactly like the
 * Start-GeoCorp-Volume program: the profile bootstrap is injected before the
 * app (localStorage becomes a synchronous view of the SQLite volume) and every
 * /api request is proxied same-origin to the loopback host, with the Origin
 * header rewritten to the host's own origin so its checks pass. Without those
 * variables (`vite` alone, production builds) nothing changes: browser mode.
 */
const volumeToken = process.env.GEOCORP_DEV_VOLUME_TOKEN || ''
const volumePort = Number(process.env.GEOCORP_DEV_VOLUME_PORT || '')

function volumeBootstrap(): Plugin | undefined {
  if (!volumeToken) return undefined
  const source = fs.readFileSync(fileURLToPath(new URL('./sidecar/profile_bootstrap.js', import.meta.url)), 'utf8')
  return {
    name: 'geocorp-volume-bootstrap',
    transformIndexHtml() {
      return [{
        tag: 'script',
        children: source.replace('__PROFILE_TOKEN__', JSON.stringify(volumeToken)),
        injectTo: 'head',
      }]
    },
  }
}

/**
 * The build targets two hosts: a normal developer machine and the sandboxed
 * preview environment (proxied under *.e2b.app). HMR is disabled so the module
 * graph does not depend on the socket client, and `allowedHosts` is open so the
 * proxied origin is accepted.
 */
export default defineConfig({
  plugins: [react(), volumeBootstrap()].filter((plugin): plugin is Plugin => plugin !== undefined),
  // Keep the SQLite module next to its WASM during development. Vite's
  // dependency pre-bundler otherwise rewrites its relative URL into .vite/deps,
  // where the WASM is not copied.
  optimizeDeps: { exclude: ['@journeyapps/wa-sqlite/dist/wa-sqlite-async.mjs'] },
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    allowedHosts: true,
    hmr: false,
    watch: { usePolling: true, interval: 400 },
    ...(volumePort ? {
      proxy: {
        '/api': {
          target: `http://127.0.0.1:${volumePort}`,
          changeOrigin: true,
          headers: { Origin: `http://127.0.0.1:${volumePort}` },
        },
      },
    } : {}),
  },
  preview: { host: '0.0.0.0', port: 4173, allowedHosts: true },
})
