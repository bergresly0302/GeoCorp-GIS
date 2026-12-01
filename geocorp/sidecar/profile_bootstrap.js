/* Injected only by the trusted loopback project-volume host, before the app. */
(() => {
  const token = __PROFILE_TOKEN__
  const api = '/api/profile/records'
  let failed = false
  let badge
  let activeBadge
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
    if (!Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0 || !snapshot.entries || typeof snapshot.entries !== 'object' || Array.isArray(snapshot.entries)) throw new Error('invalid')
    let revision = snapshot.revision
    const entries = new Map(Object.entries(snapshot.entries))
    for (const [key, value] of entries) if (!key.startsWith('geocorp.') || typeof value !== 'string') throw new Error('invalid')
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
        if (key === 'geocorp.lang.v1' && activeBadge) activeBadge.textContent = value === 'ar' ? 'وحدة تخزين المشروع نشطة · تُحفظ السجلات محليًا تلقائيًا' : 'Project volume active · records auto-save locally'
      } catch (error) {
        saveFailed()
        throw new DOMException('Project volume write failed or changed elsewhere', 'InvalidStateError')
      }
    }
    Object.defineProperty(window, 'localStorage', { configurable: false, value: storage })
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
    }, { once: true })
  } catch (error) {
    window.__GEOCORP_PROFILE_BOOT_FAILED__ = true
    showProblem('PROJECT VOLUME COULD NOT BE OPENED. The app was not started, and browser storage was not used as a fallback. Check the local program and project folder, then reload.', 'تعذر فتح وحدة تخزين المشروع. لم يبدأ التطبيق ولم يُستخدم تخزين المتصفح كبديل. تحقق من البرنامج المحلي ومجلد المشروع، ثم أعد التحميل.')
  }
})()
