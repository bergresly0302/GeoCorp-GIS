import { useCallback, useEffect, useState } from 'react'
import { CompanyFormDesigner } from '../components/CompanyFormDesigner'
import { InterfaceStudio } from '../components/InterfaceStudio'
import { Button, Card, ConfirmDialog, Field, PageHeader, Segmented, ToggleRow, useToast } from '../components/ui/primitives'
import { Icon } from '../components/ui/Icon'
import { useStore, DEFAULT_APPEARANCE, DEFAULT_FORM_LAYOUT } from '../lib/store'
import { useGuardedAction } from '../components/ui/PermissionGate'
import { useI18n, LANGS } from '../lib/i18n'
import { downloadBlob } from '../lib/dataExchange'

type OrgProfile = { name: string; country: string; currency: string; units: 'metric' | 'imperial'; dateFormat: string }
const ORG_KEY = 'geocorp.organization.v1'
const DEFAULT_ORG: OrgProfile = { name: 'Acme Holding', country: 'Bulgaria', currency: 'EUR', units: 'metric', dateFormat: 'DD MMM YYYY' }
function readOrganization(): OrgProfile {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(ORG_KEY) || 'null')
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...DEFAULT_ORG }
    const p = value as Partial<OrgProfile>
    return {
      name: typeof p.name === 'string' ? p.name : DEFAULT_ORG.name,
      country: typeof p.country === 'string' ? p.country : DEFAULT_ORG.country,
      currency: ['EUR', 'USD', 'GBP', 'CHF'].includes(p.currency ?? '') ? p.currency! : DEFAULT_ORG.currency,
      units: p.units === 'imperial' ? 'imperial' : 'metric',
      dateFormat: ['DD MMM YYYY', 'YYYY-MM-DD', 'MM/DD/YYYY'].includes(p.dateFormat ?? '') ? p.dateFormat! : DEFAULT_ORG.dateFormat,
    }
  } catch { return { ...DEFAULT_ORG } }
}

type Section = 'appearance' | 'interface' | 'navigation' | 'formLayout' | 'organization' | 'offline' | 'notifications' | 'security' | 'about'

const sections: { id: Section; label: string; i18n: string; icon: Parameters<typeof Icon>[0]['name'] }[] = [
  { id: 'appearance', label: 'Appearance', i18n: 'settings.appearance', icon: 'sun' },
  { id: 'interface', label: 'Interface studio', i18n: 'studio.title', icon: 'grid' },
  { id: 'navigation', label: 'Navigation', i18n: 'studio.navigation', icon: 'list' },
  { id: 'formLayout', label: 'Form layout', i18n: 'settings.formLayout', icon: 'grid' },
  { id: 'organization', label: 'Organization', i18n: 'settings.organization', icon: 'building' },
  { id: 'offline', label: 'Offline & storage', i18n: 'settings.offline', icon: 'database' },
  { id: 'notifications', label: 'Notifications', i18n: 'nav.notifications', icon: 'bell' },
  { id: 'security', label: 'Security & session', i18n: 'settings.security', icon: 'shield' },
  { id: 'about', label: 'About', i18n: 'settings.about', icon: 'info' },
]

export function Settings() {
  const toast = useToast()
  const guard = useGuardedAction()
  const {
    theme, setTheme, density, setDensity, online, setOnline, companies, categories, form,
    formLayout, setFormLayout, appearance, setAppearance, registrySaveStatus, retryRegistrySave,
  } = useStore()
  const { t, lang, setLang, dir } = useI18n()
  const [section, setSection] = useState<Section>('appearance')
  const [savedOrg, setSavedOrg] = useState<OrgProfile>(readOrganization)
  const [org, setOrg] = useState<OrgProfile>(() => ({ ...savedOrg }))
  const orgDirty = JSON.stringify(org) !== JSON.stringify(savedOrg)
  const saveOrganization = () => guard('settings.organization.manage', () => {
    if (!org.name.trim()) { toast(t('settings.orgNameRequired', 'Enter an organization name.'), 'warning'); return }
    const next = { ...org, name: org.name.trim(), country: org.country.trim() }
    try {
      localStorage.setItem(ORG_KEY, JSON.stringify(next))
      setSavedOrg(next)
      setOrg(next)
      toast(t('settings.orgSaved', 'Organization profile saved on this device.'))
    } catch { toast(t('settings.orgSaveFailed', 'Could not save the profile on this device.'), 'error') }
  })
  const [storage, setStorage] = useState<{ usage: number; quota: number } | null>(null)
  const [storageLoading, setStorageLoading] = useState(false)
  const [cacheBusy, setCacheBusy] = useState(false)
  const [persistence, setPersistence] = useState<'unknown' | 'granted' | 'denied' | 'unsupported'>('unknown')
  const [persistenceBusy, setPersistenceBusy] = useState(false)
  const requestPersistence = async () => {
    if (!navigator.storage?.persist) { setPersistence('unsupported'); return }
    setPersistenceBusy(true)
    try { setPersistence(await navigator.storage.persist() ? 'granted' : 'denied') }
    catch { setPersistence('denied') }
    finally { setPersistenceBusy(false); void refreshStorage() }
  }
  const refreshStorage = useCallback(async () => {
    setStorageLoading(true)
    try {
      const estimate = await navigator.storage?.estimate?.()
      setStorage(typeof estimate?.usage === 'number' && typeof estimate.quota === 'number' && estimate.quota > 0
        ? { usage: estimate.usage, quota: estimate.quota } : null)
    } catch { setStorage(null) }
    finally { setStorageLoading(false) }
  }, [])
  useEffect(() => { if (section === 'offline' || section === 'about') void refreshStorage() }, [section, refreshStorage])
  useEffect(() => {
    if (section !== 'offline') return
    let mounted = true
    if (!navigator.storage?.persisted) { setPersistence('unsupported'); return }
    void navigator.storage.persisted().then((value) => { if (mounted) setPersistence(value ? 'granted' : 'unknown') }).catch(() => { if (mounted) setPersistence('unsupported') })
    return () => { mounted = false }
  }, [section])
  const clearShellCache = async () => {
    setCacheBusy(true)
    try {
      if (!('caches' in window)) throw new Error('unavailable')
      const names = (await window.caches.keys()).filter((name) => name.startsWith('geocorp-shell-'))
      await Promise.all(names.map((name) => window.caches.delete(name)))
      setConfirmClear(false)
      toast(t('settings.shellCleared', 'App shell cache cleared. Connect to the network before reloading; offline startup may be unavailable.'), 'warning')
      await refreshStorage()
    } catch { toast(t('settings.cacheClearFailed', 'Could not clear the app shell cache.'), 'error') }
    finally { setCacheBusy(false) }
  }
  const downloadDiagnostics = () => {
    const data = { generatedAt: new Date().toISOString(), browserOnlineHint: navigator.onLine, demoOnlineMode: online,
      siteStorageEstimate: storage, serviceWorkerSupported: 'serviceWorker' in navigator, cacheStorageSupported: 'caches' in window,
      registryRecordCount: companies.length, note: 'Local diagnostic only; no record contents, credentials, map data or personal information included. Browser estimates and online hints are not guarantees.' }
    downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `geocorp-diagnostics-${new Date().toISOString().slice(0, 10)}.json`)
  }
  const formatStorage = (bytes: number) => bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GiB` : `${(bytes / 1024 ** 2).toFixed(1)} MiB`
  const [confirmClear, setConfirmClear] = useState(false)


  return (
    <main className="page">
      <PageHeader
        eyebrow={t('nav.system')}
        title={t('settings.title')}
        description={t('settings.description')}
      />

      <div className="settings-layout">
        <nav className="settings-nav" aria-label={t('settings.sections')}>
          {sections.map((s) => (
            <button key={s.id} className="settings-nav__item" aria-current={section === s.id ? 'page' : undefined} data-active={section === s.id} onClick={() => setSection(s.id)}>
              <Icon name={s.icon} size={15} />
              {t(s.i18n, s.label)}
            </button>
          ))}
          <div className="divider" style={{ margin: 'var(--sp-3) 0' }} />
          <div className="t-2xs t-subtle" style={{ padding: '0 10px', lineHeight: 1.6 }}>
            {t('app.name')} 1.4.0 · {t('settings.platform')}
          </div>
        </nav>

        <div className="stack-5">
          {section === 'appearance' && (
            <>
              <Card title={t('settings.language')}>
                <div className="stack-4">
                  <p className="t-xs t-subtle">{t('settings.languageHint')}</p>
                  <div className="lang-cards" role="radiogroup" aria-label={t('settings.language')}>
                    {LANGS.map((l) => (
                      <button
                        key={l.id}
                        type="button"
                        role="radio"
                        aria-checked={lang === l.id}
                        className="lang-card"
                        data-active={lang === l.id || undefined}
                        onClick={() => setLang(l.id)}
                      >
                        <span className="lang-card__native" dir={l.dir}>{l.native}</span>
                        <span className="lang-card__label">{t(`lang.${l.id}`, l.label)}</span>
                        {lang === l.id && <Icon name="check" size={14} style={{ color: 'var(--accent)' }} />}
                      </button>
                    ))}
                  </div>
                  <div className="row-2 t-xs t-subtle">
                    <span>{t('settings.direction')}:</span>
                    <span className="badge badge--soft">{dir === 'rtl' ? t('settings.directionRtl') : t('settings.directionLtr')}</span>
                  </div>
                </div>
              </Card>

              <Card title={t('settings.theme')}>
                <div className="stack-4">
                  <div className="theme-picker">
                    {(['dark', 'light'] as const).map((mode) => (
                      <button key={mode} className="theme-card" data-active={theme === mode} onClick={() => setTheme(mode)}>
                        <span className="theme-card__preview" data-theme-preview={mode}>
                          <span className="theme-card__bar" />
                          <span className="theme-card__body">
                            <span className="theme-card__side" />
                            <span className="theme-card__main">
                              <span /><span /><span />
                            </span>
                          </span>
                        </span>
                        <span className="row-between">
                          <span className="t-sm" style={{ fontWeight: 560 }}>{mode === 'dark' ? t('settings.themeDark') : t('settings.themeLight')}</span>
                          {theme === mode && <Icon name="check" size={13} style={{ color: 'var(--accent)' }} />}
                        </span>
                      </button>
                    ))}
                  </div>
                  <ToggleRow title={t('settings.followSystem')} description={t('settings.followSystemDesc')} checked={appearance.followSystem} onChange={(v) => setAppearance({ followSystem: v })} />
                </div>
              </Card>
              <Card title={t('settings.customize')}>
                <div className="stack-4">
                  <p className="t-xs t-subtle">{t('settings.customizeHint')}</p>

                  <div className="stack-2">
                    <span className="t-xs" style={{ fontWeight: 620, color: 'var(--fg-muted)' }}>{t('settings.accent')}</span>
                    <div className="accent-swatches" role="radiogroup" aria-label={t('settings.accent')}>
                      {([
                        { id: 'teal', color: '#2dd4bf', label: t('settings.accentTeal', 'Teal') },
                        { id: 'ocean', color: '#38bdf8', label: t('settings.accentOcean', 'Ocean') },
                        { id: 'violet', color: '#a78bfa', label: t('settings.accentViolet', 'Violet') },
                        { id: 'amber', color: '#fbbf24', label: t('settings.accentAmber', 'Amber') },
                        { id: 'rose', color: '#fb7185', label: t('settings.accentRose', 'Rose') },
                        { id: 'emerald', color: '#34d399', label: t('settings.accentEmerald', 'Emerald') },
                      ] as const).map((a) => (
                        <button
                          key={a.id}
                          type="button"
                          className="accent-swatch"
                          role="radio"
                          aria-checked={appearance.accent === a.id}
                          aria-label={a.label}
                          title={a.label}
                          data-active={appearance.accent === a.id}
                          style={{ background: a.color }}
                          onClick={() => setAppearance({ accent: a.id })}
                        />
                      ))}
                    </div>
                  </div>

                  <div className="form-grid-2">
                    <div className="stack-2">
                      <span className="t-xs" style={{ fontWeight: 620, color: 'var(--fg-muted)' }}>{t('settings.radius')}</span>
                      <Segmented
                        ariaLabel={t('settings.radius')}
                        value={appearance.radius}
                        onChange={(v) => setAppearance({ radius: v })}
                        options={[
                          { value: 'sharp', label: t('settings.radiusSharp', 'Sharp') },
                          { value: 'default', label: t('settings.radiusDefault', 'Default') },
                          { value: 'round', label: t('settings.radiusRound', 'Round') },
                        ]}
                      />
                    </div>
                    <div className="stack-2">
                      <span className="t-xs" style={{ fontWeight: 620, color: 'var(--fg-muted)' }}>{t('settings.uiscale')}</span>
                      <Segmented
                        ariaLabel={t('settings.uiscale')}
                        value={appearance.uiscale}
                        onChange={(v) => setAppearance({ uiscale: v })}
                        options={[
                          { value: 'sm', label: t('settings.formSizeSm', 'Small') },
                          { value: 'md', label: t('settings.formSizeMd', 'Medium') },
                          { value: 'lg', label: t('settings.formSizeLg', 'Large') },
                        ]}
                      />
                      <span className="t-2xs t-subtle">{t('settings.uiscaleHint')}</span>
                    </div>
                    <div className="stack-2">
                      <span className="t-xs" style={{ fontWeight: 620, color: 'var(--fg-muted)' }}>{t('settings.motion')}</span>
                      <Segmented
                        ariaLabel={t('settings.motion')}
                        value={appearance.motion}
                        onChange={(v) => setAppearance({ motion: v })}
                        options={[
                          { value: 'full', label: t('settings.motionFull', 'Full') },
                          { value: 'reduced', label: t('settings.motionReduced', 'Reduced') },
                        ]}
                      />
                    </div>
                    <div className="stack-2">
                      <span className="t-xs" style={{ fontWeight: 620, color: 'var(--fg-muted)' }}>{t('settings.elevation')}</span>
                      <Segmented
                        ariaLabel={t('settings.elevation')}
                        value={appearance.elevation}
                        onChange={(v) => setAppearance({ elevation: v })}
                        options={[
                          { value: 'flat', label: t('settings.elevationFlat', 'Flat') },
                          { value: 'default', label: t('settings.elevationDefault', 'Default') },
                          { value: 'deep', label: t('settings.elevationDeep', 'Deep') },
                        ]}
                      />
                    </div>
                  </div>

                  <div className="row" style={{ justifyContent: 'flex-end' }}>
                    <Button size="sm" variant="ghost" icon="x" onClick={() => { setAppearance({ ...DEFAULT_APPEARANCE }); toast(t('settings.saved')) }}>
                      {t('settings.resetAppearance')}
                    </Button>
                  </div>
                </div>
              </Card>

              <Card title={t('settings.density')}>
                <Segmented
                  ariaLabel={t('settings.density')}
                  value={density}
                  onChange={setDensity}
                  options={[{ value: 'comfortable', label: t('settings.densityComfortable') }, { value: 'compact', label: t('settings.densityCompact') }]}
                />
                <p className="t-xs t-subtle" style={{ marginTop: 'var(--sp-3)' }}>
                  {t('settings.densityHint')}
                </p>
              </Card>
              <Card title={t('settings.accessibility')}>
                <div className="stack-2">
                  <ToggleRow title={t('settings.reduceMotion')} description={t('settings.reduceMotionDesc')} checked={appearance.motion === 'reduced'} onChange={(v) => setAppearance({ motion: v ? 'reduced' : 'full' })} />
                  <ToggleRow title={t('settings.contrast')} description={t('settings.contrastDesc')} checked={appearance.contrast} onChange={(v) => setAppearance({ contrast: v })} />
                  <ToggleRow title={t('settings.touchTargets')} description={t('settings.touchTargetsDesc')} checked={appearance.touch} onChange={(v) => setAppearance({ touch: v })} />
                </div>
              </Card>
            </>
          )}

          <div hidden={section !== 'interface' && section !== 'navigation'} className="designer-container"><InterfaceStudio navigationOnly={section === 'navigation'} /></div>

          <div hidden={section !== 'formLayout'} className="stack-5 designer-container">
              <CompanyFormDesigner />
              <Card
                title={t('settings.formLayout')}
                actions={
                  <Button size="sm" variant="ghost" icon="x" onClick={() => guard('fields.edit', () => { setFormLayout({ ...DEFAULT_FORM_LAYOUT, sections: formLayout.sections }); toast(t('settings.saved')) })}>
                    {t('settings.formLayoutReset')}
                  </Button>
                }
              >
                <div className="stack-4">
                  <p className="t-xs t-subtle">{t('settings.formLayoutDesc')}</p>
                  <div className="stack-2">
                    <span className="t-xs" style={{ fontWeight: 620, color: 'var(--fg-muted)' }}>{t('settings.formColumns')}</span>
                    <Segmented
                      ariaLabel={t('settings.formColumns')}
                      value={String(formLayout.columns) as '1' | '2' | '3'}
                      onChange={(v) => guard('fields.edit', () => setFormLayout({ columns: Number(v) as 1 | 2 | 3 }))}
                      options={[
                        { value: '1', label: t('settings.formCols1', '1 column') },
                        { value: '2', label: t('settings.formCols2', '2 columns') },
                        { value: '3', label: t('settings.formCols3', '3 columns') },
                      ]}
                    />
                  </div>
                  <div className="form-grid-2">
                    <div className="stack-2">
                      <span className="t-xs" style={{ fontWeight: 620, color: 'var(--fg-muted)' }}>{t('settings.formSize')}</span>
                      <Segmented
                        ariaLabel={t('settings.formSize')}
                        value={formLayout.fieldSize}
                        onChange={(v) => guard('fields.edit', () => setFormLayout({ fieldSize: v }))}
                        options={[
                          { value: 'sm', label: t('settings.formSizeSm', 'Small') },
                          { value: 'md', label: t('settings.formSizeMd', 'Medium') },
                          { value: 'lg', label: t('settings.formSizeLg', 'Large') },
                        ]}
                      />
                    </div>
                    <div className="stack-2">
                      <span className="t-xs" style={{ fontWeight: 620, color: 'var(--fg-muted)' }}>{t('settings.formSpacing')}</span>
                      <Segmented
                        ariaLabel={t('settings.formSpacing')}
                        value={formLayout.spacing}
                        onChange={(v) => guard('fields.edit', () => setFormLayout({ spacing: v }))}
                        options={[
                          { value: 'compact', label: t('settings.formSpacingCompact', 'Compact') },
                          { value: 'comfortable', label: t('settings.formSpacingComfortable', 'Comfortable') },
                          { value: 'relaxed', label: t('settings.formSpacingRelaxed', 'Relaxed') },
                        ]}
                      />
                    </div>
                  </div>
                  <div className="stack-2">
                    <span className="t-xs" style={{ fontWeight: 620, color: 'var(--fg-muted)' }}>{t('settings.formLabels')}</span>
                    <Segmented
                      ariaLabel={t('settings.formLabels')}
                      value={formLayout.labelPosition}
                      onChange={(v) => guard('fields.edit', () => setFormLayout({ labelPosition: v }))}
                      options={[
                        { value: 'top', label: t('settings.formLabelTop', 'Top') },
                        { value: 'inline', label: t('settings.formLabelInline', 'Inline') },
                      ]}
                    />
                  </div>
                  <div className="stack-2">
                    <span className="t-xs" style={{ fontWeight: 620, color: 'var(--fg-muted)' }}>{t('settings.formFieldOrder', 'Field order')}</span>
                    <Segmented
                      ariaLabel={t('settings.formFieldOrder', 'Field order')}
                      value={formLayout.fieldOrder}
                      onChange={(v) => guard('fields.edit', () => setFormLayout({ fieldOrder: v }))}
                      options={[
                        { value: 'builder', label: t('settings.formOrderBuilder', 'Form order') },
                        { value: 'required', label: t('settings.formOrderRequired', 'Required first') },
                        { value: 'alphabetical', label: t('settings.formOrderAlpha', 'Alphabetical') },
                      ]}
                    />
                    <span className="t-2xs t-subtle">{t('settings.formFieldOrderHint', 'Applied to the fields in the Add / edit company panel.')}</span>
                  </div>
                  <div className="divider" />
                  <div className="stack-2">
                    <ToggleRow
                      title={t('settings.formRequiredMarkers', 'Required markers')}
                      description={t('settings.formRequiredMarkersDesc', 'Show an asterisk next to mandatory fields.')}
                      checked={formLayout.showRequired}
                      onChange={(v) => guard('fields.edit', () => setFormLayout({ showRequired: v }))}
                    />
                    <ToggleRow
                      title={t('settings.formHints', 'Helper text')}
                      description={t('settings.formHintsDesc', 'Show the helper hint under each field when one is defined.')}
                      checked={formLayout.showHints}
                      onChange={(v) => guard('fields.edit', () => setFormLayout({ showHints: v }))}
                    />
                  </div>
                </div>
              </Card>
          </div>

          {section === 'organization' && (
            <>
              <Card title={t('settings.orgProfile')}>
                <div className="stack-4">
                  <Field label={t('settings.orgName')} htmlFor="org-name">
                    <input id="org-name" className="input" value={org.name} onChange={(e) => setOrg({ ...org, name: e.target.value })} />
                  </Field>
                  <div className="form-grid-2">
                    <Field label={t('common.country')} htmlFor="org-country">
                      <input id="org-country" className="input" value={org.country} onChange={(e) => setOrg({ ...org, country: e.target.value })} />
                    </Field>
                    <Field label={t('settings.currency')} htmlFor="org-cur">
                      <select id="org-cur" className="select" value={org.currency} onChange={(e) => setOrg({ ...org, currency: e.target.value })}>
                        {['EUR', 'USD', 'GBP', 'CHF'].map((c) => <option key={c}>{c}</option>)}
                      </select>
                    </Field>
                  </div>
                  <div className="form-grid-2">
                    <Field label={t('settings.units')}>
                      <Segmented ariaLabel={t('settings.units')} value={org.units} onChange={(v) => setOrg({ ...org, units: v })} options={[{ value: 'metric', label: t('settings.metric') }, { value: 'imperial', label: t('settings.imperial') }]} />
                    </Field>
                    <Field label={t('settings.dateFormat')} htmlFor="org-date">
                      <select id="org-date" className="select" value={org.dateFormat} onChange={(e) => setOrg({ ...org, dateFormat: e.target.value })}>
                        {['DD MMM YYYY', 'YYYY-MM-DD', 'MM/DD/YYYY'].map((d) => <option key={d}>{d}</option>)}
                      </select>
                    </Field>
                  </div>
                  <p className="t-xs t-subtle">{t('settings.orgLocalScope', 'Saved only in this browser. These profile preferences are not yet applied to formatting throughout the app.')}</p>
                  <div className="row" style={{ gap: 'var(--sp-3)', flexWrap: 'wrap' }}>
                    <Button variant="primary" icon="check" disabled={!orgDirty} onClick={saveOrganization}>{t('action.saveChanges')}</Button>
                    <Button variant="ghost" disabled={!orgDirty} onClick={() => setOrg({ ...savedOrg })}>{t('action.reset')}</Button>
                    {orgDirty && <span className="t-xs t-subtle" role="status">{t('designer.unsaved')}</span>}
                  </div>
                </div>
              </Card>
              <Card title={t('settings.registrySummary')}>
                <div className="stack-3">
                  {[
                    [t('common.companies'), String(companies.filter((c) => !c.archived).length)],
                    [t('nav.categories'), String(categories.length)],
                    [t('settings.formDefinition'), `v${form.version}`],
                    [t('settings.residency'), window.__GEOCORP_PROFILE_MODE__ ? t('settings.projectVolume', 'Project volume') : t('settings.localResidency', 'This browser')],
                  ].map(([k, v]) => (
                    <div key={k} className="row-between t-xs">
                      <span className="t-subtle">{k}</span>
                      <span style={{ fontWeight: 550 }}>{v}</span>
                    </div>
                  ))}
                </div>
              </Card>
            </>
          )}

          {section === 'offline' && (
            <>
              <Card title={t('settings.connectivity')}>
                <div className="stack-2">
                  <ToggleRow
                    title={t('settings.offlineMode')}
                    description={t('settings.offlineModeDesc')}
                    checked={!online}
                    onChange={(v) => setOnline(!v)}
                  />
                  <p className="t-xs t-muted">{t('settings.syncUnavailableHint', 'This local demo has no remote sync, Wi-Fi scheduling or background synchronization. The offline switch only changes the app’s local mode.')}</p>
                </div>
              </Card>
              <Card title={t('settings.autoSaveTitle', 'Automatic saving')}>
                <div className="stack-3">
                  <p className="t-sm">{t('settings.autoSaveScope', 'Changes to saved company records are written automatically to the active local store. A new or edited company form is committed only when you select Create company or Save changes; unfinished drafts are not automatically recovered.')}</p>
                  <p className="t-xs" role="status">{registrySaveStatus === 'saved' ? t('settings.registrySaved', 'Company registry: saved to the active local store.') : registrySaveStatus === 'failed' ? t('settings.registrySaveFailed', 'Company changes could not be saved. They may be lost on reload. Check storage space, then retry.') : t('settings.registryConflict', 'Company records changed elsewhere or could not be read. Do not reload until you have copied unsaved work; the app did not overwrite the stored records.')}</p>
                  {registrySaveStatus === 'failed' && <div><Button variant="secondary" size="sm" icon="refresh" onClick={retryRegistrySave}>{t('settings.retryRegistry', 'Retry saving')}</Button></div>}
                  <p className="t-xs t-muted">{t('settings.autoSaveLimits', 'Automatic saving is not a backup or synchronization. Other data and settings have separate save paths; failures may be reported separately. Keep independent backups.')}</p>
                </div>
              </Card>
              <Card title={t('settings.storage')}>
                <div className="stack-4">
                  {window.__GEOCORP_PROFILE_MODE__ ? (
                    <p className="banner" data-tone="info" role="status">{t('settings.durabilityVolume', 'Project volume active: companies are stored in a SQLite file in your project folder on this device. Clearing browser data (Ctrl+Shift+Delete) does not delete them — after clearing, log in again and your records return.')}</p>
                  ) : (
                    <p className="banner" data-tone="warning" role="alert">{t('settings.durabilityBrowser', 'Warning: this browser stores companies only in browser storage. Clearing browsing data (Ctrl+Shift+Delete) permanently deletes them, and the app cannot recover them. For storage in a project file that survives clearing, run the local GeoCorp program (Start-GeoCorp-Volume.cmd on Windows). Download regular snapshots from Settings → Backup.')}</p>
                  )}
                  {storage ? <div>
                    <div className="row-between" style={{ marginBottom: 6 }}>
                      <span className="t-xs t-muted">{t('settings.storageUsed')}</span>
                      <span className="t-xs t-num">{formatStorage(storage.usage)} / {formatStorage(storage.quota)}</span>
                    </div>
                    <div className="form-progress"><span style={{ width: `${Math.min(100, storage.usage / storage.quota * 100)}%` }} /></div>
                  </div> : <p className="t-xs t-muted">{storageLoading ? t('settings.measuringStorage', 'Measuring storage…') : t('maps.storageUnavailable', 'Browser storage estimates are unavailable on this device.')}</p>}
                  <p className="t-xs t-muted">{t('maps.storageCaveat', 'Estimates include all data for this site and may change; they are not a guarantee of free disk space or persistent storage.')}</p>
                  <p className="t-xs t-muted">{t('settings.browserStorageLimits', 'Browser quotas are controlled by the browser and device. Requesting persistent storage may reduce automatic eviction, but does not increase the company registry limit or protect against clearing site data.')}</p>
                  <p className="t-xs" role="status">{persistence === 'granted' ? t('settings.persistenceGranted', 'Persistent browser storage granted for this site.') : persistence === 'denied' ? t('settings.persistenceDenied', 'The browser did not grant persistent storage.') : persistence === 'unsupported' ? t('settings.persistenceUnsupported', 'This browser does not offer a persistent-storage request.') : t('settings.persistenceUnknown', 'Persistent browser storage is not granted.')}</p>
                  <div className="row" style={{ gap: 'var(--sp-3)', flexWrap: 'wrap' }}>
                    <Button variant="secondary" icon="trash" disabled={cacheBusy || !('caches' in window)} onClick={() => guard('settings.map.manage', () => setConfirmClear(true))}>{t('settings.clearShellCache', 'Clear app shell cache')}</Button>
                    <Button variant="secondary" icon="database" loading={persistenceBusy} disabled={persistence === 'granted' || persistence === 'unsupported'} onClick={() => void requestPersistence()}>{t('settings.requestPersistence', 'Request persistent browser storage')}</Button>
                    <Button variant="ghost" icon="refresh" loading={storageLoading} onClick={() => void refreshStorage()}>{t('maps.storageRefresh', 'Refresh')}</Button>
                  </div>
                </div>
              </Card>
            </>
          )}

          {section === 'notifications' && (
            <Card title={t('settings.notifications')}>
              <div className="stack-2">
                <p className="banner" data-tone="warning" role="status">{t('settings.notificationsUnavailable', 'Notification delivery preferences are not available in this local demo. Sync conflict, digest, import completion and storage warning controls are not active.')}</p>
                <p className="t-xs t-muted">{t('settings.notificationsLocal', 'The in-app notification list can still show local account and company events.')}</p>
              </div>
            </Card>
          )}

          {section === 'security' && (
            <Card title={t('settings.session')}>
              <div className="stack-3">
                <p className="t-sm" role="status">{t('settings.securityUnavailable', 'This local demo does not provide two-factor authentication, automatic session expiry, remote-session tracking or remote sign-out. Do not rely on it for secure access control.')}</p>
                <p className="t-xs t-muted">{t('settings.localPasswordHint', 'You can change your own local demo password from the account menu. Browser storage is not a secure credential store.')}</p>
              </div>
            </Card>
          )}

          {section === 'about' && (
            <>
              <Card title={t('settings.application')}>
                <div className="stack-3">
                  {[
                    [t('common.version'), '1.4.0 (build 20261122)'],
                    [t('settings.runtime'), t('settings.runtimeValue')],
                    [t('settings.engine'), 'React 18 + TypeScript'],
                    [t('settings.offlineStorage'), t('settings.offlineStorageValue')],
                    [t('settings.mapData'), t('settings.mapDataValue')],
                  ].map(([k, v]) => (
                    <div key={k} className="row-between t-xs">
                      <span className="t-subtle">{k}</span>
                      <span style={{ fontWeight: 550 }}>{v}</span>
                    </div>
                  ))}
                </div>
              </Card>
              <Card title={t('settings.diagnostics')}>
                <div className="stack-3">
                  <div className="row" style={{ gap: 'var(--sp-3)', flexWrap: 'wrap' }}>
                    <Button variant="secondary" icon="download" onClick={downloadDiagnostics}>{t('settings.downloadDiagnostics')}</Button>
                    <Button variant="ghost" icon="refresh" onClick={() => toast(navigator.onLine ? t('settings.browserOnlineHint', 'Browser reports a network connection; service availability is not verified.') : t('settings.browserOfflineHint', 'Browser reports no network connection.'), 'info')}>{t('settings.testConnection')}</Button>
                  </div>
                  <p className="t-xs t-muted">{t('settings.diagnosticsPrivacy', 'The JSON report includes browser capabilities, an approximate site storage estimate and a record count—not record contents, credentials or map data. It is not a compliance assessment.')}</p>
                </div>
              </Card>
            </>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmClear}
        title={t('settings.clearShellTitle', 'Clear the app shell cache?')}
        body={t('settings.clearShellBody', 'This removes cached app files and bundled map assets, not saved records or imported maps. Offline startup may stop working until the app files are fetched again online. Continue?')}
        confirmLabel={t('settings.clearShellCache', 'Clear app shell cache')}
        onConfirm={() => guard('settings.map.manage', () => { if (!cacheBusy) void clearShellCache() })}
        onCancel={() => setConfirmClear(false)}
      />
    </main>
  )
}
