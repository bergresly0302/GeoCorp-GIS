/* Injected only by the trusted project-volume host, before the app.
 *
 * localStorage becomes a synchronous view of the SQLite project volume, and
 * every open tab or device on the same volume is kept in sync:
 *   - writes are key-level: a write only conflicts when another tab/device
 *     changed the SAME key since this page last saw it;
 *   - on such a conflict the app-registered merger for that key combines both
 *     versions and the write is retried (other keys: this write wins);
 *   - a change feed is polled; newer values are applied and announced to the
 *     app with ordinary `storage` events, exactly like a second browser tab;
 *   - if the host becomes unreachable, writes fail visibly (nothing is claimed
 *     saved), the feed keeps retrying, and the app is told when it recovers.
 */
(() => {
  const token = __PROFILE_TOKEN__
  const api = '/api/profile/records'
  let bootFailed = false
  let unreachable = false
  let writeProblem = ''
  let badge
  let activeBadge
  let mirrorBadge
  let mirrorState = 'pending'
  let mirrorDetail = ''
  const isArabic = () => document.documentElement.lang === 'ar'
  const activeText = () => isArabic() ? 'وحدة تخزين المشروع نشطة · تُحفظ السجلات محليًا تلقائيًا' : 'Project volume active · records auto-save locally'
  const randomId = () => {
    const bytes = new Uint8Array(12)
    crypto.getRandomValues(bytes)
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  }
  const clientId = randomId()
  function deviceLabel() {
    const ua = navigator.userAgent || ''
    const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser'
    const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Device'
    return `${browser} · ${os}`
  }
  const label = deviceLabel()

  function renderProblem() {
    const message = bootFailed ? null : unreachable
      ? ['PROJECT VOLUME UNREACHABLE. Changes are NOT being saved right now. Keep this page open: GeoCorp keeps retrying and resumes saving automatically when the local program is running again. Check that the GeoCorp program is running and has disk space.',
        'تعذر الوصول إلى وحدة تخزين المشروع. لا يتم حفظ التغييرات الآن. أبقِ هذه الصفحة مفتوحة: يواصل GeoCorp المحاولة ويستأنف الحفظ تلقائيًا عند تشغيل البرنامج المحلي مجددًا. تحقق من تشغيل برنامج GeoCorp وتوفر مساحة على القرص.']
      : writeProblem
        ? ['PROJECT VOLUME SAVE FAILED. The last change was not saved (' + writeProblem + '). Check disk space and the GeoCorp program, then retry the change.',
          'فشل الحفظ في وحدة تخزين المشروع. لم يُحفظ التغيير الأخير (' + writeProblem + '). تحقق من مساحة القرص وبرنامج GeoCorp، ثم أعد المحاولة.']
        : null
    window.__GEOCORP_VOLUME_FAILED__ = Boolean(message) || undefined
    const show = () => {
      if (!message) {
        if (badge) { badge.remove(); badge = undefined }
        if (activeBadge && !activeBadge.isConnected && document.body) document.body.appendChild(activeBadge)
        return
      }
      if (activeBadge) activeBadge.remove()
      if (!badge) {
        badge = document.createElement('div')
        badge.setAttribute('role', 'alert')
        badge.style.cssText = 'position:fixed;bottom:12px;left:12px;right:12px;z-index:2147483647;background:#7f1d1d;color:white;padding:12px 16px;border:2px solid #fca5a5;border-radius:8px;font:14px sans-serif;box-shadow:0 4px 20px #0008'
        document.body.appendChild(badge)
      }
      badge.textContent = isArabic() ? message[1] : message[0]
    }
    if (document.body) show(); else document.addEventListener('DOMContentLoaded', show, { once: true })
  }
  function fatal(message, arabic) {
    bootFailed = true
    window.__GEOCORP_VOLUME_FAILED__ = true
    if (activeBadge) activeBadge.remove()
    const show = () => {
      if (!badge) {
        badge = document.createElement('div')
        badge.setAttribute('role', 'alert')
        badge.style.cssText = 'position:fixed;bottom:12px;left:12px;right:12px;z-index:2147483647;background:#7f1d1d;color:white;padding:12px 16px;border:2px solid #fca5a5;border-radius:8px;font:14px sans-serif;box-shadow:0 4px 20px #0008'
        document.body.appendChild(badge)
      }
      badge.textContent = isArabic() ? arabic : message
    }
    if (document.body) show(); else document.addEventListener('DOMContentLoaded', show, { once: true })
  }

  /* Synchronous request used by the Storage API surface. Network failures are
     reported as 'unreachable'; HTTP failures as 'failed'; 409 carries data. */
  function request(method, body) {
    const xhr = new XMLHttpRequest()
    xhr.open(method, api, false)
    xhr.setRequestHeader('X-GeoCorp-Profile-Token', token)
    if (body !== undefined) xhr.setRequestHeader('Content-Type', 'application/json')
    try {
      xhr.send(body === undefined ? null : JSON.stringify(body))
    } catch {
      const error = new Error('unreachable'); error.unreachable = true; throw error
    }
    if (xhr.status === 0) { const error = new Error('unreachable'); error.unreachable = true; throw error }
    if (xhr.status === 409) {
      const error = new Error('conflict'); error.conflict = true
      try { error.payload = JSON.parse(xhr.responseText) } catch { error.payload = null }
      throw error
    }
    if (xhr.status !== 200) {
      const error = new Error(xhr.status === 413 ? 'volume is full or the value is too large' : 'HTTP ' + xhr.status)
      throw error
    }
    return JSON.parse(xhr.responseText)
  }
  window.__GEOCORP_PROFILE_MODE__ = true
  try {
    const snapshot = request('GET')
    if (!/^[0-9a-f]{32}$/.test(snapshot.profileId) || !Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0 || !snapshot.entries || typeof snapshot.entries !== 'object' || Array.isArray(snapshot.entries)) throw new Error('invalid')
    // Hosts from before key-level sync omit keyRevisions: fall back to strict
    // whole-profile revisions (any foreign write conflicts) without live sync.
    const keyed = Boolean(snapshot.keyRevisions && typeof snapshot.keyRevisions === 'object' && !Array.isArray(snapshot.keyRevisions))
    let revision = snapshot.revision
    window.__GEOCORP_PROFILE_ID__ = snapshot.profileId
    const entries = new Map(Object.entries(snapshot.entries))
    for (const [key, value] of entries) if (!key.startsWith('geocorp.') || typeof value !== 'string') throw new Error('invalid')
    const keyRevs = new Map()
    if (keyed) for (const [key, rev] of Object.entries(snapshot.keyRevisions)) if (Number.isSafeInteger(rev) && rev >= 0) keyRevs.set(key, rev)

    /* ------------------------------ sync state ------------------------------ */
    const listeners = new Set()
    const mergers = []
    const sync = {
      state: 'live', // live | offline | failed
      revision,
      lastSyncAt: new Date().toISOString(),
      lastRemoteChangeAt: null,
      clients: [],
      merges: 0,
      remoteChanges: 0,
      lastError: '',
    }
    const notify = () => {
      sync.revision = revision
      sync.state = bootFailed ? 'failed' : unreachable ? 'offline' : 'live'
      for (const fn of Array.from(listeners)) { try { fn() } catch { /* listener errors never break sync */ } }
    }
    function findMerger(key) {
      for (const entry of mergers) { try { if (entry.test(key)) return entry.merge } catch { /* ignore */ } }
      return null
    }
    function dispatchChange(key, oldValue) {
      const newValue = entries.has(key) ? entries.get(key) : null
      if (oldValue === newValue) return
      try {
        window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue, url: location.href }))
      } catch { /* very old browsers: listeners re-read on next render */ }
    }

    // A second, asynchronous browser copy. It is not part of the volume
    // transaction: the visible state distinguishes queued, saved and failed.
    let mirrorDbPromise
    let mirrorQueue = Promise.resolve()
    let mirrorTimer
    function mirrorText() {
      const ar = isArabic()
      if (mirrorState === 'saved') return ar ? 'نسخة المتصفح محفوظة' : 'Browser copy saved'
      if (mirrorState === 'pending') return ar ? 'جارٍ حفظ نسخة المتصفح…' : 'Saving browser copy…'
      return ar ? 'تعذر حفظ نسخة المتصفح أو توجد نسخة أحدث. وحدة المشروع مستقلة؛ تحقق من مساحة المتصفح واحتفظ بنسخة احتياطية.' : 'Browser copy failed or is newer. Project volume is separate; check browser storage and keep a backup.'
    }
    function renderMirror() {
      if (!mirrorBadge) return
      mirrorBadge.textContent = mirrorText()
      mirrorBadge.setAttribute('role', mirrorState === 'failed' ? 'alert' : 'status')
      mirrorBadge.style.background = mirrorState === 'failed' ? '#991b1b' : mirrorState === 'pending' ? '#92400e' : '#1e3a8a'
      mirrorBadge.title = mirrorDetail
    }
    function openMirror() {
      if (!mirrorDbPromise) mirrorDbPromise = new Promise((resolve, reject) => {
        const request = indexedDB.open('geocorp-project-browser-mirror-v1', 1)
        request.onupgradeneeded = () => request.result.createObjectStore('profiles', { keyPath: 'profileId' })
        request.onsuccess = () => { const db = request.result; db.onversionchange = () => { db.close(); mirrorDbPromise = undefined }; resolve(db) }
        request.onerror = () => reject(request.error || new Error('Browser database unavailable'))
        request.onblocked = () => reject(new Error('Browser database blocked'))
      }).catch((error) => { mirrorDbPromise = undefined; throw error })
      return mirrorDbPromise
    }
    const sortedEntries = (data) => Object.fromEntries(Object.entries(data).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
    function saveMirror(rev, data) {
      return openMirror().then((db) => new Promise((resolve, reject) => {
        const tx = db.transaction('profiles', 'readwrite')
        const store = tx.objectStore('profiles')
        let conflict = false
        const existing = store.get(snapshot.profileId)
        existing.onsuccess = () => {
          const old = existing.result
          if (old && (!Number.isSafeInteger(old.revision) || !old.entries || typeof old.entries !== 'object' || Array.isArray(old.entries) || old.revision > rev || (old.revision === rev && JSON.stringify(sortedEntries(old.entries)) !== JSON.stringify(sortedEntries(data))))) {
            conflict = true; tx.abort(); return
          }
          store.put({ profileId: snapshot.profileId, revision: rev, entries: data, savedAt: new Date().toISOString() })
        }
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error || new Error('Browser copy failed'))
        tx.onabort = () => reject(new Error(conflict ? 'A newer or different browser copy was preserved' : 'Browser copy failed'))
      }))
    }
    function scheduleMirror() {
      mirrorState = 'pending'; mirrorDetail = ''; renderMirror()
      clearTimeout(mirrorTimer)
      mirrorTimer = setTimeout(() => {
        const rev = revision
        const data = Object.fromEntries(entries)
        mirrorQueue = mirrorQueue.catch(() => {}).then(() => saveMirror(rev, data)).then(() => {
          // A later volume commit may already be awaiting its own mirror write.
          if (rev === revision) { mirrorState = 'saved'; mirrorDetail = ''; renderMirror() }
        }).catch((error) => {
          mirrorState = 'failed'; mirrorDetail = String(error?.message || error); renderMirror()
        })
      }, 250)
    }
    scheduleMirror()
    window.addEventListener('beforeunload', (event) => { if (mirrorState !== 'saved') { event.preventDefault(); event.returnValue = '' } })

    /* ------------------------------ change feed ----------------------------- */
    let pullTimer
    let pulling = null
    let failures = 0
    function setUnreachable(value, detail) {
      if (bootFailed) return
      if (value === unreachable) { if (detail) sync.lastError = detail; return }
      unreachable = value
      sync.lastError = value ? (detail || 'Project volume is unreachable') : ''
      if (!value) {
        failures = 0
        writeProblem = ''
        // The app retries anything it could not save while the host was away.
        setTimeout(() => window.dispatchEvent(new Event('geocorp:volume-recovered')), 0)
      }
      renderProblem()
      notify()
    }
    function schedulePull(delay) {
      clearTimeout(pullTimer)
      if (bootFailed || !keyed) return
      const wait = delay !== undefined ? delay
        : unreachable ? Math.min(10000, 2000 * Math.max(1, failures))
          : document.visibilityState === 'hidden' ? 5000 : 1500
      pullTimer = setTimeout(() => { void pull() }, wait)
    }
    function pull() {
      if (bootFailed || !keyed) return Promise.resolve(false)
      if (pulling) return pulling
      const controller = typeof AbortController === 'function' ? new AbortController() : null
      const timeout = setTimeout(() => controller?.abort(), 8000)
      pulling = fetch(`/api/profile/changes?since=${revision}`, {
        cache: 'no-store',
        signal: controller?.signal,
        headers: { 'X-GeoCorp-Profile-Token': token, 'X-GeoCorp-Client': clientId, 'X-GeoCorp-Client-Label': label },
      }).then((response) => {
        if (response.status === 403) {
          // The program was restarted with a different access key: retrying cannot help.
          fatal('PROJECT VOLUME RESTARTED WITH A NEW ACCESS KEY. This page can no longer save. Copy any unsaved work, then reload the page.', 'أُعيد تشغيل وحدة تخزين المشروع بمفتاح وصول جديد. لم يعد بإمكان هذه الصفحة الحفظ. انسخ أي عمل غير محفوظ، ثم أعد تحميل الصفحة.')
          notify()
          return false
        }
        if (!response.ok) throw new Error('Change feed HTTP ' + response.status)
        return response.json()
      }).then((data) => {
        if (!data || data.profileId !== snapshot.profileId || !Number.isSafeInteger(data.revision) || !data.changes || typeof data.changes !== 'object' || !data.keyRevisions || typeof data.keyRevisions !== 'object') {
          if (data && typeof data.profileId === 'string' && data.profileId !== snapshot.profileId) {
            // A different volume is now served here: never mix two volumes.
            fatal('A DIFFERENT PROJECT VOLUME IS NOW RUNNING at this address. Nothing was saved into it from this page. Reload to open the running volume.', 'تعمل الآن وحدة تخزين مشروع مختلفة على هذا العنوان. لم يُحفظ شيء فيها من هذه الصفحة. أعد التحميل لفتح الوحدة العاملة.')
            notify()
            return false
          }
          throw new Error('Invalid change feed reply')
        }
        const changed = []
        for (const [key, value] of Object.entries(data.changes)) {
          const rev = data.keyRevisions[key]
          if (!key.startsWith('geocorp.') || (value !== null && typeof value !== 'string') || !Number.isSafeInteger(rev)) continue
          if ((keyRevs.get(key) || 0) >= rev) continue // already applied (e.g. this page's own write)
          const old = entries.has(key) ? entries.get(key) : null
          keyRevs.set(key, rev)
          if (old === value) continue
          if (value === null) entries.delete(key); else entries.set(key, value)
          changed.push([key, old])
        }
        const advanced = data.revision > revision
        revision = Math.max(revision, data.revision)
        sync.clients = Array.isArray(data.clients) ? data.clients.filter((c) => c && typeof c.id === 'string').map((c) => ({ id: c.id, label: String(c.label || ''), lastSeen: Number(c.lastSeen) || 0, self: c.id === clientId })) : []
        sync.lastSyncAt = new Date().toISOString()
        setUnreachable(false)
        if (changed.length) {
          sync.remoteChanges += changed.length
          sync.lastRemoteChangeAt = sync.lastSyncAt
          for (const [key, old] of changed) dispatchChange(key, old)
        }
        if (advanced || changed.length) scheduleMirror()
        notify()
        return changed.length > 0
      }).catch((error) => {
        failures += 1
        // One missed poll can be a hiccup; two in a row means the host is away.
        if (failures >= 2) setUnreachable(true, String(error?.message || error))
        notify()
        return false
      }).finally(() => {
        clearTimeout(timeout)
        pulling = null
        schedulePull()
      })
      return pulling
    }
    if (keyed) {
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') schedulePull(0) })
      window.addEventListener('focus', () => schedulePull(0))
      window.addEventListener('online', () => schedulePull(0))
      schedulePull(400)
    }

    /* --------------------------- Storage API surface ------------------------ */
    const storage = {
      get length() { return entries.size },
      key(index) { return Array.from(entries.keys())[Number(index)] ?? null },
      getItem(key) { return entries.get(String(key)) ?? null },
      setItem(key, value) { mutate(String(key), String(value)) },
      removeItem(key) { const name = String(key); if (entries.has(name)) mutate(name, null) },
      clear() {
        // Clear one key at a time; callers must handle partial failure. GeoCorp
        // never uses clear(), so this is only for Storage API compatibility.
        for (const key of Array.from(entries.keys())) mutate(key, null)
      },
    }
    function failWrite(error, message) {
      if (error && error.unreachable) setUnreachable(true, 'Project volume is unreachable')
      else { writeProblem = String(error?.message || error || 'write failed').slice(0, 120); sync.lastError = writeProblem; renderProblem(); notify() }
      throw new DOMException(message, 'InvalidStateError')
    }
    function mutate(key, value) {
      if (bootFailed) throw new DOMException('Project volume is unavailable', 'InvalidStateError')
      if (value !== null && entries.get(key) === value) return
      if (value === null && !entries.has(key)) return
      if (unreachable) {
        schedulePull(0)
        throw new DOMException('Project volume is unreachable; the change was not saved', 'InvalidStateError')
      }
      if (!keyed) return legacyMutate(key, value)
      const original = value
      const before = entries.has(key) ? entries.get(key) : null
      let base = before
      let ours = value
      let baseRev = keyRevs.get(key) || 0
      for (let attempt = 0; ; attempt += 1) {
        let reply
        try {
          reply = request('POST', { key, value: ours, base: baseRev })
        } catch (error) {
          if (error && error.conflict && error.payload && Number.isSafeInteger(error.payload.keyRevision) && attempt < 5) {
            const theirs = typeof error.payload.value === 'string' ? error.payload.value : null
            baseRev = error.payload.keyRevision
            keyRevs.set(key, baseRev)
            if (theirs === null) entries.delete(key); else entries.set(key, theirs)
            const merger = findMerger(key)
            let merged
            try { merged = merger ? merger(base, ours, theirs) : ours } catch { merged = undefined }
            if (merged === undefined || (merged !== null && typeof merged !== 'string')) {
              // Cannot combine safely: keep the newer stored value, tell the app.
              setTimeout(() => dispatchChange(key, before), 0)
              throw new DOMException('Changed on another device and could not be merged; nothing was overwritten', 'InvalidStateError')
            }
            sync.merges += 1
            base = theirs
            ours = merged
            if (ours === theirs) { setTimeout(() => dispatchChange(key, original), 0); notify(); return }
            continue
          }
          return failWrite(error, 'Project volume write failed; the change was not saved')
        }
        if (!Number.isSafeInteger(reply.revision) || !Number.isSafeInteger(reply.keyRevision)) return failWrite(new Error('invalid reply'), 'Project volume write failed')
        keyRevs.set(key, reply.keyRevision)
        if (ours === null) entries.delete(key); else entries.set(key, ours)
        if (writeProblem) { writeProblem = ''; renderProblem() }
        if (reply.revision === revision + 1) { revision = reply.revision; scheduleMirror() } else schedulePull(0)
        sync.lastSyncAt = new Date().toISOString()
        // The caller wrote `original`; if a merge changed it, announce the result.
        if (ours !== original) setTimeout(() => dispatchChange(key, original), 0)
        if (key === 'geocorp.lang.v1') { if (activeBadge) activeBadge.textContent = ours === 'ar' ? 'وحدة تخزين المشروع نشطة · تُحفظ السجلات محليًا تلقائيًا' : 'Project volume active · records auto-save locally'; renderMirror() }
        notify()
        return
      }
    }
    function legacyMutate(key, value) {
      try {
        const reply = request('POST', { revision, key, value })
        if (!Number.isSafeInteger(reply.revision) || reply.revision !== revision + 1) throw new Error('invalid')
        revision = reply.revision
        if (value === null) entries.delete(key); else entries.set(key, value)
        scheduleMirror()
      } catch (error) {
        if (error && error.conflict) {
          bootFailed = true
          fatal('PROJECT VOLUME CHANGED IN ANOTHER TAB. This older GeoCorp program cannot merge changes. Copy any unsaved work, then reload.', 'تغيّرت وحدة تخزين المشروع في علامة تبويب أخرى. لا يستطيع برنامج GeoCorp الأقدم دمج التغييرات. انسخ العمل غير المحفوظ ثم أعد التحميل.')
        }
        return failWrite(error, 'Project volume write failed or changed elsewhere')
      }
    }
    Object.defineProperty(window, 'localStorage', { configurable: false, value: storage })

    /* Public sync API for the app (status, manual sync, conflict mergers). */
    window.__GEOCORP_SYNC__ = {
      mode: keyed ? 'volume' : 'volume-legacy',
      clientId,
      label,
      status() { return { ...sync, clients: sync.clients.slice(), state: bootFailed ? 'failed' : unreachable ? 'offline' : 'live', revision } },
      subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
      syncNow() { return keyed ? pull() : Promise.resolve(false) },
      registerMerger(test, merge) {
        if (typeof test === 'function' && typeof merge === 'function') mergers.push({ test, merge })
      },
    }

    /* Photo bytes live beside the profile in the volume's SQLite media table,
       never inside the registry value, so uploads are not capped by the
       registry's per-value size. The browser copy of each image is written
       best-effort into IndexedDB by the app after a successful volume write. */
    const mediaPath = (id) => '/api/profile/media/' + encodeURIComponent(String(id))
    window.__GEOCORP_MEDIA__ = {
      async put(id, dataUrl) {
        const response = await fetch(mediaPath(id), { method: 'POST', headers: { 'X-GeoCorp-Profile-Token': token, 'Content-Type': 'application/json' }, body: JSON.stringify({ dataUrl }) })
        if (!response.ok) throw new Error(response.status === 413 ? 'Media storage is full' : 'Media write failed')
      },
      async get(id) {
        const response = await fetch(mediaPath(id), { headers: { 'X-GeoCorp-Profile-Token': token } })
        if (response.status === 404) return null
        if (!response.ok) throw new Error('Media read failed')
        const payload = await response.json()
        if (!payload || typeof payload.dataUrl !== 'string') throw new Error('Invalid media reply')
        return payload.dataUrl
      },
      async remove(id) {
        const response = await fetch(mediaPath(id), { method: 'DELETE', headers: { 'X-GeoCorp-Profile-Token': token } })
        if (!response.ok && response.status !== 404) throw new Error('Media delete failed')
      },
    }
    if (!keyed) {
      // Older host: keep the original health probe.
      let checking = false
      window.setInterval(() => {
        if (bootFailed || unreachable || checking) return
        checking = true
        fetch('/api/profile/health', { cache: 'no-store', headers: { 'X-GeoCorp-Profile-Token': token } })
          .then((response) => { if (!response.ok) throw new Error('unavailable') })
          .catch(() => setUnreachable(true, 'Project volume is unreachable'))
          .finally(() => { checking = false })
      }, 10000)
    }
    document.addEventListener('DOMContentLoaded', () => {
      if (bootFailed) return
      const status = document.createElement('div')
      activeBadge = status
      status.setAttribute('role', 'status')
      status.textContent = activeText()
      status.style.cssText = 'position:fixed;bottom:8px;right:8px;z-index:1000;background:#065f46;color:white;padding:5px 9px;border-radius:6px;font:12px sans-serif;pointer-events:none'
      if (!unreachable && !writeProblem) document.body.appendChild(status)
      mirrorBadge = document.createElement('div')
      mirrorBadge.style.cssText = 'position:fixed;bottom:38px;right:8px;z-index:1000;color:white;padding:5px 9px;border-radius:6px;font:12px sans-serif;max-width:min(90vw, 420px)'
      document.body.appendChild(mirrorBadge)
      renderMirror()
    }, { once: true })
  } catch (error) {
    window.__GEOCORP_PROFILE_BOOT_FAILED__ = true
    fatal('PROJECT VOLUME COULD NOT BE OPENED. The app was not started, and browser storage was not used as a fallback. Check the local program and project folder, then reload.', 'تعذر فتح وحدة تخزين المشروع. لم يبدأ التطبيق ولم يُستخدم تخزين المتصفح كبديل. تحقق من البرنامج المحلي ومجلد المشروع، ثم أعد التحميل.')
  }
})()
