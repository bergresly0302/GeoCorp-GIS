import { useMemo, useState } from 'react'
import { Icon } from '../ui/Icon'
import { Badge, Button, IconButton, useToast } from '../ui/primitives'
import { PhotoGallery } from './PhotoGallery'
import { useStore } from '../../lib/store'
import {
  displayFieldLabel,
  fieldTypeMeta,
  formatFieldValue,
  groupFields,
  readField,
} from '../../lib/customFields'
import { money, num, relative } from '../../lib/format'
import type { Company, Category, StatusDef } from '../../lib/types'
import { formatCoord } from '../../lib/normalize'
import { useT } from '../../lib/i18n'
import { categoryLabel } from '../../lib/categoryLabels'
import { documentBytes, safeDocumentName } from '../../lib/documents'
import { downloadBlob } from '../../lib/dataExchange'

/**
 * Right-hand company details panel.
 *
 * The custom-field block is generated from the active form definition: it walks
 * the visible field definitions and renders their values without editing controls.
 * Adding a field therefore appears here with no code change.
 */
export function DetailsPanel({
  company,
  category,
  status,
  onClose,
  onCenter,
}: {
  company: Company
  category?: Category
  status?: StatusDef
  onClose: () => void
  onCenter: () => void
}) {
  const toast = useToast()
  const t = useT()
  const { online, fieldDefs } = useStore()
  const [tab, setTab] = useState<'overview' | 'media' | 'record'>('overview')

  /* The definition list is the source of truth: every visible field is shown,
     grouped by the same headings the create panel uses. */
  /* Same seven sections, same order, as the create panel. */
  const fieldGroups = useMemo(() => groupFields(fieldDefs, (d) => !d.hidden && d.key !== 'photos'), [fieldDefs])

  return (
    <aside className="details-panel" aria-label={company.name}>
      <header className="details-panel__head">
        <span className="map-popup__mark" style={{ background: category?.color ?? '#475569' }}>
          {company.name.charAt(0).toUpperCase()}
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <span className="badge badge--accent" style={{ fontSize: 10 }}>{categoryLabel(t, category)}</span>
          <h2 className="details-panel__title">{company.name}</h2>
        </div>
        <IconButton name="x" label={t('details.close')} onClick={onClose} />
      </header>

      <div className="details-panel__actions">
        <Button size="sm" variant="secondary" icon="center" onClick={onCenter}>{t('details.center')}</Button>
        <span className="t-xs t-muted">{t('details.readOnly', 'Read-only on the map')}</span>
      </div>

      <div className="details-panel__tabs" role="tablist" aria-label={t('details.overview')}>
        {([
          ['overview', t('details.overview')],
          ['media', `${t('details.media')} ${company.photos.length ? `(${company.photos.length})` : ''}`],
          ['record', t('details.record')],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className="details-panel__tab"
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="details-panel__body">
        {tab === 'overview' && (
          <>
            <section className="dp-section">
              <h3 className="dp-section__title">{t('details.companyOverview')}</h3>
              <p className="dp-text">{company.description || t('details.noDescription')}</p>
              <div className="dp-tags">
                {company.tags.map((t) => <Badge key={t} tone="neutral">{t}</Badge>)}
                {status && <Badge tone={(status.tone as 'success')} dot>{t('status.' + status.id, status.name)}</Badge>}
              </div>
            </section>

            <section className="dp-section">
              <h3 className="dp-section__title">{t('details.locationWgs')}</h3>
              <p className="dp-text">
                {[company.address, company.city, company.region, company.country].filter(Boolean).join(', ')}
              </p>
              <div className="dp-copy-row">
                <code className="dp-coords">
                  {formatCoord(company.lat)}, {formatCoord(company.lng)}
                </code>
                <Button
                  size="sm"
                  variant="ghost"
                  icon="copy"
                  onClick={() => {
                    void navigator.clipboard?.writeText(`${company.lat}, ${company.lng}`)
                    toast(t('details.coordsCopied'))
                  }}
                >
                  {t('action.copy')}
                </Button>
              </div>
            </section>

            {fieldGroups.map((group) => (
              <section key={group.id} className="dp-section">
                <div className="dp-section__bar">
                  <h3 className="dp-section__title">{t(`section.${group.id}`, group.title)}</h3>
                  <span className="t-2xs t-subtle">{t('details.fieldsCount', { n: group.fields.length })}</span>
                </div>
                <div className="dp-field-group">
                  {group.fields.map((def) => {
                    const value = readField(company, def)
                    if (def.type === 'logo') {
                      const logo = value as { src?: string } | null
                      return (
                        <div key={def.id} className="dp-field">
                          <span className="dp-field__label">{displayFieldLabel(def, (key, fallback) => t(key, fallback), true)}</span>
                          <span className="dp-field__value">
                            {logo?.src ? (
                              <img src={logo.src} alt={t('details.logoAlt', { name: company.name })} className="dp-logo" />
                            ) : '—'}
                          </span>
                        </div>
                      )
                    }
                    return (
                      <div key={def.id} className="dp-field">
                        <span className="dp-field__label">
                          {displayFieldLabel(def, (key, fallback) => t(key, fallback), true)}
                          <span className="dp-field__type">{t(`fieldType.${def.type}`, fieldTypeMeta(def.type).label)}</span>
                        </span>
                        <span className="dp-field__value">{formatFieldValue(def, value)}</span>
                      </div>
                    )
                  })}
                </div>
              </section>
            ))}

          </>
        )}

        {tab === 'media' && (
          <>
            <section className="dp-section">
              <div className="dp-section__bar">
                <h3 className="dp-section__title">{t('common.photographs')}</h3>
                <span className="t-2xs t-subtle t-num">{company.photos.length} {t('common.images')}</span>
              </div>
              <PhotoGallery photos={company.photos} name={company.name} compact />
            </section>

            <section className="dp-section">
              <h3 className="dp-section__title">{t('details.documents')}</h3>
              <div className="stack-2">
                {company.documents.map((d) => (
                  <div key={d.id} className="dp-doc">
                    <span className="doc-row__icon"><Icon name="file" size={14} /></span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="t-sm t-truncate" style={{ fontWeight: 540 }}>{d.name}</div>
                      <div className="t-2xs t-subtle">{d.size ?? t('common.documents')}</div>
                    </div>
                    <IconButton
                      name="download"
                      label={t('details.download', { name: d.name })}
                      size={14}
                      disabled={!documentBytes(d.src)}
                      onClick={() => {
                        const bytes = documentBytes(d.src)
                        if (!bytes) return
                        downloadBlob(new Blob([Uint8Array.from(bytes).buffer], { type: 'application/octet-stream' }), safeDocumentName(d.name))
                      }}
                    />
                  </div>
                ))}
                {company.documents.length === 0 && <p className="t-xs t-subtle">{t('details.noDocuments')}</p>}
              </div>
            </section>
          </>
        )}

        {tab === 'record' && (
          <section className="dp-section">
            <h3 className="dp-section__title">{t('details.metadata')}</h3>
            <div className="dp-meta">
              {[
                [t('details.recordId'), company.id],
                [t('field.formVersion'), `v${company.formVersion}`],
                [t('field.recordVersion'), `v${company.recordVersion}`],
                [t('field.syncState'), company.syncState === 'synced' ? t('header.syncedAgo', { when: '' }).trim() || t('header.online') : company.syncState === 'conflict' ? t('dash.conflicts') : t('dash.pendingSync')],
                [t('details.lastModified'), relative(company.updatedAt)],
                [t('field.healthScore'), `${company.healthScore}/100`],
                [t('field.employees'), num(company.employees)],
                [t('field.revenue'), money(company.revenue)],
              ].map(([k, v]) => (
                <div key={k} className="dp-meta__row">
                  <span className="t-xs t-subtle">{k}</span>
                  <span className="t-xs t-num" style={{ fontWeight: 550 }}>{v}</span>
                </div>
              ))}
            </div>
            {!online && (
              <p className="dp-offline">
                <Icon name="cloudOff" size={12} /> {t('details.localOnly', 'Changes are stored locally; automatic sync is not available.')}
              </p>
            )}
          </section>
        )}
      </div>

    </aside>
  )
}
