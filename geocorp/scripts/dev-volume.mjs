/**
 * `npm run dev` — the whole stack in one command.
 *
 * Starts (or joins) the project-volume host that backs auto-save, then Vite
 * with the profile bootstrap injected and /api proxied same-origin, so the dev
 * app runs in full volume mode: records in volume/geocorp-profile.sqlite3,
 * synchronous auto-save, and the best-effort browser copy mirror — identical
 * to Start-GeoCorp-Volume.cmd, without starting it by hand.
 *
 * If a host is already listening on the standard port it is reused (token read
 * from its page, the same way a browser gets it). Otherwise a host is spawned
 * on the next free port and terminated with this process. With no Python on
 * PATH the command still starts Vite in honest browser-only mode.
 *
 * Environment: GEOCORP_DEV_VOLUME_PORT pins the spawned host port (tests);
 * every CLI argument is passed through to Vite (`npm run dev -- --port 3000`).
 */
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const viteArgs = process.argv.slice(2)
const pinnedPort = Number(process.env.GEOCORP_DEV_VOLUME_PORT || '') || 0
const JOIN_PORT = 43122

/** Same per-volume access key the host uses, so open pages survive restarts. */
function volumeToken() {
  const file = path.join(root, 'volume', 'host-token')
  try {
    const value = readFileSync(file, 'ascii').trim()
    if (/^[A-Za-z0-9_-]{20,512}$/.test(value)) return value
  } catch { /* first run */ }
  const value = randomBytes(32).toString('base64url')
  try { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, value, { mode: 0o600 }) } catch { /* read-only: still works for this run */ }
  return value
}

let host = null
let vite = null
let shuttingDown = false

function pythonCommand() {
  const candidates = process.platform === 'win32' ? ['python', 'python3', 'py'] : ['python3', 'python']
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ['--version'], { stdio: 'ignore' })
    if (!probe.error && probe.status === 0) return candidate
  }
  return null
}

/** A running host embeds its token in the page it serves; read it the same
 *  way a browser would (loopback GET, no Origin header → allowed). */
async function joinRunningHost(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/`)
    const html = await response.text()
    const match = html.match(/const token = ("[^"]+")/)
    if (match) return JSON.parse(match[1])
  } catch { /* not running, or not our host */ }
  return null
}

async function spawnHost(python, port, token) {
  const child = spawn(python, ['-u', 'sidecar/geocorp_profile_host.py', '--port', String(port), '--token', token], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] })
  let output = ''
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`volume host did not start on port ${port}`)), 15000)
    child.stdout.on('data', (chunk) => {
      output += String(chunk)
      if (output.includes('Project volume:')) { clearTimeout(timer); resolve() }
    })
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`volume host exited with ${code}: ${output.trim()}`)) })
    child.on('error', reject)
  })
  await ready
  return child
}

function startVite(env) {
  const child = spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), ...viteArgs], { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } })
  child.on('exit', (code) => shutdown(code ?? 0))
  return child
}

async function shutdown(exitCode) {
  if (shuttingDown) return
  shuttingDown = true
  for (const child of [vite, host]) {
    if (child && child.exitCode === null) {
      child.kill('SIGTERM')
      await new Promise((resolve) => {
        const timer = setTimeout(() => { child.kill('SIGKILL'); resolve() }, 5000)
        child.once('exit', () => { clearTimeout(timer); resolve() })
      })
    }
  }
  process.exit(exitCode)
}
process.on('SIGINT', () => shutdown(130))
process.on('SIGTERM', () => shutdown(143))

const python = pythonCommand()
let token = null
let hostPort = 0

if (python === null) {
  console.warn('[geocorp-dev] Python not found — starting Vite in browser-only mode.')
  console.warn('[geocorp-dev] Records will live in the browser and are lost if you clear browsing data. Install Python for project-volume auto-save.')
} else if (!pinnedPort) {
  token = await joinRunningHost(JOIN_PORT)
  if (token) {
    hostPort = JOIN_PORT
    console.log(`[geocorp-dev] Joined the running project-volume host on 127.0.0.1:${hostPort}.`)
  }
}

if (python !== null && !token) {
  token = volumeToken()
  const firstPort = pinnedPort || 43123
  const lastPort = pinnedPort || firstPort + 9
  for (let port = firstPort; port <= lastPort; port += 1) {
    try {
      host = await spawnHost(python, port, token)
      hostPort = port
      break
    } catch (error) {
      const reason = String(error.message || error).split('\n')[0]
      if (pinnedPort) {
        console.error(`[geocorp-dev] Could not start the project-volume host on port ${port}: ${reason}`)
        await shutdown(1)
      }
      console.log(`[geocorp-dev] Port ${port} unavailable (${reason}); trying ${port + 1}…`)
    }
  }
  if (!host) {
    console.error(`[geocorp-dev] No free port for the project-volume host (tried ${firstPort}–${lastPort}).`)
    await shutdown(1)
  }
  host.on('exit', (code) => {
    if (!shuttingDown) {
      console.error(`[geocorp-dev] Project-volume host exited (code ${code}). Auto-save is down — restarting npm run dev fixes it.`)
      shutdown(1)
    }
  })
  console.log(`[geocorp-dev] Project-volume host on 127.0.0.1:${hostPort} → volume/geocorp-profile.sqlite3 (auto-save + browser copy mirror active).`)
}

vite = startVite(token ? { GEOCORP_DEV_VOLUME_TOKEN: token, GEOCORP_DEV_VOLUME_PORT: String(hostPort) } : {})
console.log('[geocorp-dev] Vite dev server starting — open the printed URL. Ctrl+C stops everything.')
