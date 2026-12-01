/* Injected only by the trusted loopback project-volume host, before the app. */
(() => {
  const token = __PROFILE_TOKEN__
  const api = '/api/profile/records'
  let failed = false
  let badge
  let activeBadge
  let mirrorBadge
  let mirrorState = 'pending'
  let mirrorDetail = ''
  const isArabic = () => document.documentElement.lang === 'ar'
  const activeText = () => isArabic() ? 'وحدة تخزين المشروع نشطة · تُحفظ السجلات محليًا تلقائيًا' : 'Project volume active · records auto-save locally'
  function showProblem(message, arabic) {
    failed = true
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
  function saveFailed() {
    showProblem('PROJECT VOLUME SAVE FAILED OR CHANGED IN ANOTHER TAB. Changes may not be saved. Copy any unsaved work, check that the local GeoCorp program is running and has disk space, then reload. Do not assume the last change was saved.', 'فشل الحفظ في وحدة تخزين المشروع أو تغيّرت البيانات في علامة تبويب أخرى. قد لا تُحفظ التغييرات. انسخ العمل غير المحفوظ، وتحقق من تشغيل GeoCorp المحلي وتوفر مساحة على القرص، ثم أعد التحميل. لا تفترض حفظ التغيير الأخير.')
  }
  function request(method, body) {
    const xhr = new XMLHttpRequest()
    xhr.open(method, api, false)
    xhr.setRequestHeader('X-GeoCorp-Profile-Token', token)
    if (body !== undefined) xhr.setRequestHeader('Content-Type', 'application/json')
    xhr.send(body === undefined ? null : JSON.stringify(body))
    if (xhr.status !== 200) throw new Error(xhr.status === 409 ? 'conflict' : 'unavailable')
    return JSON.parse(xhr.responseText)
  }
  window.__GEOCORP_PROFILE_MODE__ = true
  try {
    const snapshot = request('GET')
    if (!/^[0-9a-f]{32}$/.test(snapshot.profileId) || !Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0 || !snapshot.entries || typeof snapshot.entries !== 'object' || Array.isArray(snapshot.entries)) throw new Error('invalid')
    let revision = snapshot.revision
    window.__GEOCORP_PROFILE_ID__ = snapshot.profileId
    const entries = new Map(Object.entries(snapshot.entries))
    for (const [key, value] of entries) if (!key.startsWith('geocorp.') || typeof value !== 'string') throw new Error('invalid')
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
    function mutate(key, value) {
      if (failed) throw new DOMException('Project volume is unavailable', 'InvalidStateError')
      if (value !== null && entries.get(key) === value) return
      try {
        const reply = request('POST', { revision, key, value })
        if (!Number.isSafeInteger(reply.revision) || reply.revision !== revision + 1) throw new Error('invalid')
        revision = reply.revision
        if (value === null) entries.delete(key); else entries.set(key, value)
        scheduleMirror()
        if (key === 'geocorp.lang.v1') { if (activeBadge) activeBadge.textContent = value === 'ar' ? 'وحدة تخزين المشروع نشطة · تُحفظ السجلات محليًا تلقائيًا' : 'Project volume active · records auto-save locally'; renderMirror() }
      } catch (error) {
        saveFailed()
        throw new DOMException('Project volume write failed or changed elsewhere', 'InvalidStateError')
      }
    }
    Object.defineProperty(window, 'localStorage', { configurable: false, value: storage })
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
    let checking = false
    window.setInterval(() => {
      if (failed || checking) return
      checking = true
      fetch('/api/profile/health', { cache: 'no-store', headers: { 'X-GeoCorp-Profile-Token': token } })
        .then((response) => { if (!response.ok) throw new Error('unavailable') })
        .catch(() => { if (!failed) saveFailed() })
        .finally(() => { checking = false })
    }, 10000)
    document.addEventListener('DOMContentLoaded', () => {
      if (failed) return
      const label = document.createElement('div')
      activeBadge = label
      label.setAttribute('role', 'status')
      label.textContent = activeText()
      label.style.cssText = 'position:fixed;bottom:8px;right:8px;z-index:1000;background:#065f46;color:white;padding:5px 9px;border-radius:6px;font:12px sans-serif;pointer-events:none'
      document.body.appendChild(label)
      mirrorBadge = document.createElement('div')
      mirrorBadge.style.cssText = 'position:fixed;bottom:38px;right:8px;z-index:1000;color:white;padding:5px 9px;border-radius:6px;font:12px sans-serif;max-width:min(90vw, 420px)'
      document.body.appendChild(mirrorBadge)
      renderMirror()
    }, { once: true })
  } catch (error) {
    window.__GEOCORP_PROFILE_BOOT_FAILED__ = true
    showProblem('PROJECT VOLUME COULD NOT BE OPENED. The app was not started, and browser storage was not used as a fallback. Check the local program and project folder, then reload.', 'تعذر فتح وحدة تخزين المشروع. لم يبدأ التطبيق ولم يُستخدم تخزين المتصفح كبديل. تحقق من البرنامج المحلي ومجلد المشروع، ثم أعد التحميل.')
  }
})()
