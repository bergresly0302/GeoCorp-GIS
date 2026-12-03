import React from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { App } from './App'
import { ToastProvider } from './components/ui/primitives'
import { StoreProvider } from './lib/store'
import { I18nProvider } from './lib/i18n'
import { ErrorBoundary } from './components/ui/ErrorBoundary'
import './styles/index.css'
import { installSyncMergers } from './lib/syncEngine'

/* The service worker is production-only so local development never serves stale bundles. */
declare global { interface Window { __GEOCORP_PROFILE_MODE__?: boolean; __GEOCORP_PROFILE_ID__?: string; __GEOCORP_PROFILE_BOOT_FAILED__?: boolean; __GEOCORP_VOLUME_FAILED__?: boolean } }

if (import.meta.env.PROD && !window.__GEOCORP_PROFILE_MODE__ && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* offline shell is optional — the app still runs online */
    })
  })
}

// Merge simultaneous edits from other tabs/devices instead of rejecting them.
installSyncMergers()

createRoot(document.getElementById('root')!).render(
  window.__GEOCORP_PROFILE_BOOT_FAILED__ ? null : <React.StrictMode>
    <BrowserRouter>
      {/* Outermost boundary: a failure anywhere still leaves the user a way out. */}
      <ErrorBoundary scope="boundary.application">
        <I18nProvider>
          <ToastProvider>
            <StoreProvider>
              <App />
            </StoreProvider>
          </ToastProvider>
        </I18nProvider>
      </ErrorBoundary>
    </BrowserRouter>
  </React.StrictMode>,
)
