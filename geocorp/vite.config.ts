import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * The build targets two hosts: a normal developer machine and the sandboxed
 * preview environment (proxied under *.e2b.app). HMR is disabled so the module
 * graph does not depend on the socket client, and `allowedHosts` is open so the
 * proxied origin is accepted.
 */
export default defineConfig({
  plugins: [react()],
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
  },
  preview: { host: '0.0.0.0', port: 4173, allowedHosts: true },
})
