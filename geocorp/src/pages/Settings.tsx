import { useState } from 'react'
import { CompanyFormDesigner } from '../components/CompanyFormDesigner'
import { InterfaceStudio } from '../components/InterfaceStudio'
import { Badge, Button, Card, ConfirmDialog, Field, PageHeader, Segmented, ToggleRow, useToast } from '../components/ui/primitives'
import { Icon } from '../components/ui/Icon'
import { useStore, DEFAULT_APPEARANCE, DEFAULT_FORM_LAYOUT } from '../lib/store'
import { useGuardedAction } from '../components/ui/PermissionGate'
import { useI18n, LANGS } from '../lib/i18n'

type Section = 'appearance' | 'interface' | 'formLayout' | 'organization' | 'offline' | 'notifications' | 'security' | 'about'

const sections: { id: Section; label: string; i18n: string; icon: Parameters<typeof Icon>[0]['name'] }[] = [
  { id: 'appearance', label: 'Appearance', i18n: 'settings.appearance', icon: 'sun' },
  { id: 'interface', label: 'Interface studio', i18n: 'studio.title', icon: 'grid' },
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
    theme, setTheme, density, setDensity, online, setOnline, companies,
    formLayout, setFormLayout, appearance, setAppearance,
  } = useStore()
  const { t, lang, setLang, dir } = useI18n()
  const [section, setSection] = useState<Section>('appearance')
  const [org, setOrg] = useState({ name: 'Acme Holding', country: 'Bulgaria', currency: 'EUR', units: 'metric' as 'metric' | 'imperial', dateFormat: 'DD MMM YYYY' })
  const [storage, setStorage] = useState({ autoCache: true, limit: 78 })
  const [confirmClear, setConfirmClear] = useState(false)
  const [prefs, setPrefs] = useState({
    syncOnWifi: true, backgroundSync: true, conflictNotify: true, digest: false,
    twoFactor: true, sessionTimeout: '30' as '15' | '30' | '60' | 'never',
  })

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
            <button key={s.id} className="settings-nav__item" data-active={section === s.id} onClick={() => setSection(s.id)}>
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

          <div hidden={section !== 'interface'} className="designer-container"><InterfaceStudio /></div>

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
                  <div className="row" style={{ gap: 'var(--sp-3)' }}>
                    <Button variant="primary" icon="check" onClick={() => guard('settings.organization.manage', () => toast(t('settings.saved')))}>{t('action.saveChanges')}</Button>
                    <Button variant="ghost" onClick={() => toast(t('settings.discarded'), 'info')}>{t('action.reset')}</Button>
                  </div>
                </div>
              </Card>
              <Card title={t('settings.registrySummary')}>
                <div className="stack-3">
                  {[
                    [t('common.companies'), String(companies.filter((c) => !c.archived).length)],
                    [t('nav.categories'), '6'],
                    [t('settings.formDefinition'), t('settings.formVersion')],
                    [t('settings.residency'), t('settings.residencyValue')],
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
                  <ToggleRow title={t('settings.wifiOnly')} description={t('settings.wifiOnlyDesc')} checked={prefs.syncOnWifi} onChange={(v) => setPrefs({ ...prefs, syncOnWifi: v })} />
                  <ToggleRow title={t('settings.backgroundSync')} description={t('settings.backgroundSyncDesc')} checked={prefs.backgroundSync} onChange={(v) => setPrefs({ ...prefs, backgroundSync: v })} />
                </div>
              </Card>
              <Card title={t('settings.storage')}>
                <div className="stack-4">
                  <div>
                    <div className="row-between" style={{ marginBottom: 6 }}>
                      <span className="t-xs t-muted">{t('settings.storageUsed')}</span>
                      <span className="t-xs t-num">{t('settings.storageAmount', { percent: storage.limit })}</span>
                    </div>
                    <div className="form-progress">
                      <span style={{ width: `${storage.limit}%`, background: storage.limit > 85 ? 'var(--danger)' : undefined }} />
                    </div>
                  </div>
                  <div className="storage-breakdown">
                    {[
                      { label: t('settings.companyRecords'), mb: 24, color: 'var(--accent)' },
                      { label: t('settings.mapPackages'), mb: 108, color: '#60a5fa' },
                      { label: t('settings.attachments'), mb: 176, color: '#a78bfa' },
                      { label: t('settings.formsCache'), mb: 12, color: '#fbbf24' },
                    ].map((s) => (
                      <div key={s.label} className="row-between t-xs">
                        <span className="row" style={{ gap: 7 }}>
                          <span style={{ width: 7, height: 7, borderRadius: 2, background: s.color }} />
                          <span className="t-muted">{s.label}</span>
                        </span>
                        <span className="t-num">{s.mb} MB</span>
                      </div>
                    ))}
                  </div>
                  <div className="row" style={{ gap: 'var(--sp-3)' }}>
                    <Button variant="secondary" icon="trash" onClick={() => guard('settings.map.manage', () => setConfirmClear(true))}>{t('settings.clearCache')}</Button>
                    <Button variant="ghost" icon="database" onClick={() => toast(t('settings.storageAudit'))}>{t('settings.storageAudit')}</Button>
                  </div>
                </div>
              </Card>
            </>
          )}

          {section === 'notifications' && (
            <Card title={t('settings.notifications')}>
              <div className="stack-2">
                <ToggleRow title={t('settings.syncConflicts')} description={t('settings.syncConflictsDesc')} checked={prefs.conflictNotify} onChange={(v) => setPrefs({ ...prefs, conflictNotify: v })} />
                <ToggleRow title={t('settings.dailyDigest')} description={t('settings.dailyDigestDesc')} checked={prefs.digest} onChange={(v) => setPrefs({ ...prefs, digest: v })} />
                <ToggleRow title={t('settings.importCompletion')} description={t('settings.importCompletionDesc')} checked={true} onChange={() => toast(t('settings.saved'))} />
                <ToggleRow title={t('settings.storageWarnings')} description={t('settings.storageWarningsDesc', 'Warn at 80% of the device quota')} checked={true} onChange={() => toast(t('settings.saved'))} />
              </div>
            </Card>
          )}

          {section === 'security' && (
            <>
              <Card title={t('settings.session')}>
                <div className="stack-4">
                  <ToggleRow title={t('settings.twoFactor')} description={t('settings.twoFactorDesc')} checked={prefs.twoFactor} onChange={(v) => { setPrefs({ ...prefs, twoFactor: v }); toast(v ? t('settings.twoFactorOn', 'Two-factor enabled') : t('settings.twoFactorOff', 'Two-factor disabled'), v ? 'success' : 'warning') }} />
                  <Field label={t('settings.autoSignout')} hint={t('settings.autoSignoutDesc')}>
                    <Segmented
                      ariaLabel={t('settings.sessionTimeout', 'Session timeout')}
                      value={prefs.sessionTimeout}
                      onChange={(v) => setPrefs({ ...prefs, sessionTimeout: v })}
                      options={[
                        { value: '15', label: t('settings.minutes', { n: 15 }) }, { value: '30', label: t('settings.minutes', { n: 30 }) },
                        { value: '60', label: t('settings.hour') }, { value: 'never', label: t('reports.never') },
                      ]}
                    />
                  </Field>
                </div>
              </Card>
              <Card title={t('settings.activeSessions')} flush>
                {[
                  { device: 'MacBook Pro · Sofia', ip: '84.12.44.10', at: t('settings.activeNow'), current: true },
                  { device: 'iPad · Milan', ip: '151.20.8.77', at: t('settings.hoursAgo'), current: false },
                  { device: 'Chrome · Rotterdam', ip: '213.56.99.14', at: t('common.yesterday'), current: false },
                ].map((s) => (
                  <div key={s.device} className="doc-row">
                    <span className="doc-row__icon"><Icon name="command" size={15} /></span>
                    <div style={{ flex: 1 }}>
                      <div className="t-sm" style={{ fontWeight: 540 }}>{s.device}</div>
                      <div className="t-xs t-subtle">{s.ip} · {s.at}</div>
                    </div>
                    {s.current
                      ? <Badge tone="success" dot>{t('settings.thisDevice')}</Badge>
                      : <Button size="sm" variant="ghost" onClick={() => toast(t('settings.signedOutDevice', 'Signed out {device}').replace('{device}', s.device))}>{t('header.signOutCta')}</Button>}
                  </div>
                ))}
              </Card>
            </>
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
                    <Button variant="secondary" icon="download" onClick={() => toast(t('settings.diagnosticsDone', 'Diagnostic bundle generated'))}>{t('settings.downloadDiagnostics')}</Button>
                    <Button variant="ghost" icon="refresh" onClick={() => toast(t('settings.testConnectionDone', 'Connectivity re-tested'), 'info')}>{t('settings.testConnection')}</Button>
                  </div>
                  <div className="row-between t-xs">
                    <span className="t-subtle">{t('settings.specCompliance')}</span>
                    <Badge tone="success">{t('settings.specCovered', 'F-01 … F-60 covered')}</Badge>
                  </div>
                </div>
              </Card>
            </>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmClear}
        title={t('settings.clearCacheTitle')}
        body={t('settings.clearCacheBody')}
        confirmLabel={t('settings.clearCache')}
        onConfirm={() => { setStorage((s) => ({ ...s, limit: 41 })); setConfirmClear(false); toast(t('settings.cacheCleared')) }}
        onCancel={() => setConfirmClear(false)}
      />
    </main>
  )
}
