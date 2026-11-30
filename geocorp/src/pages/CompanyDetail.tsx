import { useLocalAudit } from '../lib/localAudit'
import { useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  Badge, Button, Card, ConfirmDialog, EmptyState, Field, IconButton, Menu, Modal,
  Tabs, useToast,
} from '../components/ui/primitives'
import { HealthRing } from '../components/ui/charts'
import { Icon } from '../components/ui/Icon'
import { WorldMap } from '../components/map/WorldMap'
import { TileMap } from '../components/map/TileMap'
import { BasemapToggle } from '../components/map/BasemapToggle'
import { useManagedLayers } from '../components/map/useManagedLayers'
import { PhotoGallery } from '../components/map/PhotoGallery'
import { CompanyForm } from '../components/CompanyForm'
import { useStore } from '../lib/store'
import { coord, dateTime, money, num, relative } from '../lib/format'
import { statuses } from '../lib/seed'
import { useGuardedAction } from '../components/ui/PermissionGate'
import { useT } from '../lib/i18n'
import { categoryLabel } from '../lib/categoryLabels'
import { downloadBlob, EXPORT_SELECTION_KEY } from '../lib/dataExchange'
import { documentBytes, documentTotalBytes, MAX_DOCUMENT_BYTES, MAX_DOCUMENTS, MAX_DOCUMENT_TOTAL, readDocument, safeDocumentName } from '../lib/documents'
import type { AttachedFile } from '../lib/types'

type Tab = 'overview' | 'map' | 'contacts' | 'documents' | 'history'

export function CompanyDetail() {
  const localAudit = useLocalAudit()
  const managed = useManagedLayers()
  const { activeLayer, referenceRaster, displayedVectors, displayedRasters, drawingStack, worldBaseVisible } = managed
  const t = useT()
  const { id } = useParams()
  const navigate = useNavigate()
  const toast = useToast()
  const guard = useGuardedAction()
  const { companies, categories, updateCompany, archiveCompany, duplicateCompany, saveCompanyDocuments } = useStore()
  const company = companies.find((c) => c.id === id)
  const [tab, setTab] = useState<Tab>('overview')
  const [confirmArchive, setConfirmArchive] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [contactOpen, setContactOpen] = useState(false)
  const documentInput = useRef<HTMLInputElement>(null)
  const [documentBusy, setDocumentBusy] = useState(false)
  const [removingDocument, setRemovingDocument] = useState<AttachedFile | null>(null)
  const [contact, setContact] = useState({ name: '', role: '', email: '', phone: '' })

  const peers = useMemo(
    () => companies.filter((c) => c.categoryId === company?.categoryId && c.id !== company?.id).slice(0, 4),
    [companies, company],
  )

  if (!company) {
    return (
      <main className="page">
        <EmptyState
          icon="search"
          title={t('detail.notFound')}
          text={t('detail.notFoundText')}
          action={<Button variant="primary" onClick={() => navigate('/companies')}>{t('detail.backToCompanies')}</Button>}
        />
      </main>
    )
  }

  const cat = categories.find((c) => c.id === company.categoryId)
  const st = statuses.find((s) => s.id === company.statusId)

  const openEdit = () => setEditOpen(true)
  const startExport = () => {
    try { sessionStorage.setItem(EXPORT_SELECTION_KEY, JSON.stringify({ ids: [company.id] })) }
    catch { toast(t('detail.selectionStorageError', 'Could not select this record for export. Select it on the export page.'), 'warning') }
    navigate('/import-export')
  }
  const copyLink = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable')
      await navigator.clipboard.writeText(new URL(`/companies/${encodeURIComponent(company.id)}`, window.location.origin).href)
      toast(t('detail.localLinkCopied', 'Link copied. This record is stored on this device and may not exist for other users.'))
    } catch { toast(t('detail.clipboardFailed', 'Could not copy the link. Check clipboard permissions.'), 'error') }
  }
  const saveContact = () => {
    const name = contact.name.trim()
    const email = contact.email.trim()
    if (!name || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
      toast(t('detail.contactInvalid', 'Enter a name and a valid email address if provided.'), 'error')
      return
    }
    updateCompany(company.id, { contacts: [...company.contacts, { name, role: contact.role.trim(), email, phone: contact.phone.trim() }] })
    setContact({ name: '', role: '', email: '', phone: '' })
    setContactOpen(false)
    toast(t('detail.contactSaved', 'Contact saved on this device.'))
  }
  const uploadDocument = async (file: File) => {
    if (!file.size || file.size > MAX_DOCUMENT_BYTES || company.documents.length >= MAX_DOCUMENTS || documentTotalBytes(company.documents) + file.size > MAX_DOCUMENT_TOTAL) {
      toast(t('detail.documentLimit', 'Choose a non-empty file up to 1 MiB. A record can hold at most 10 documents and 3 MiB total.'), 'error')
      return
    }
    setDocumentBusy(true)
    try {
      const document = await readDocument(file)
      guard('companies.edit', () => {
        if (saveCompanyDocuments(company.id, { add: document })) toast(t('detail.documentSaved', 'Document saved in this browser on this device.'))
        else toast(t('detail.documentSaveFailed', 'Could not save the document. Check storage space and document limits; the record was not changed.'), 'error')
      })
    } catch { toast(t('detail.documentReadFailed', 'Could not read the selected file.'), 'error') }
    finally { setDocumentBusy(false) }
  }
  const downloadDocument = (document: AttachedFile) => {
    const bytes = documentBytes(document.src)
    if (!bytes) { toast(t('detail.documentUnavailable', 'This document has no stored file contents.'), 'warning'); return }
    downloadBlob(new Blob([Uint8Array.from(bytes).buffer], { type: 'application/octet-stream' }), safeDocumentName(document.name))
  }
  const phoneLink = (phone: string) => `tel:${phone.replace(/[^+0-9*#]/g, '')}`
  const websiteLink = () => {
    try {
      const url = new URL(company.website)
      return ['http:', 'https:'].includes(url.protocol) ? url.href : null
    } catch { return null }
  }


  const detailRow = (label: string, value: React.ReactNode) => (
    <div className="detail-row">
      <span className="t-xs t-subtle">{label}</span>
      <span className="t-sm">{value || <span className="t-subtle">—</span>}</span>
    </div>
  )

  return (
    <main className="page">
      {removingDocument && <ConfirmDialog open tone="danger" title={t('detail.removeDocumentTitle', 'Remove this document?')}
        body={t('detail.removeDocumentBody', { name: removingDocument.name }, '“{name}” will be removed from this record on this device. This cannot be undone.')}
        confirmLabel={t('action.remove', 'Remove')} onCancel={() => setRemovingDocument(null)} onConfirm={() => guard('companies.edit', () => {
          if (saveCompanyDocuments(company.id, { removeId: removingDocument.id })) { setRemovingDocument(null); toast(t('detail.documentRemoved', 'Document removed from this device.'), 'warning') }
          else toast(t('detail.documentSaveFailed', 'Could not save the document. Check storage space and document limits; the record was not changed.'), 'error')
        })} />}
      <nav className="crumbs" aria-label={t('detail.breadcrumb')}>
        <button onClick={() => navigate('/companies')} className="crumbs__link">{t('nav.companies')}</button>
        <Icon name="chevronRight" size={12} />
        <span className="crumbs__current">{company.name}</span>
      </nav>

      <div className="detail-head">
        <div className="row" style={{ gap: 'var(--sp-4)', alignItems: 'flex-start' }}>
          <span
            className="detail-head__mark"
            style={{ background: `color-mix(in oklab, ${cat?.color} 16%, transparent)`, color: cat?.color }}
          >
            <Icon name={cat?.icon as 'building'} size={22} />
          </span>
          <div>
            <div className="row" style={{ gap: 'var(--sp-3)', flexWrap: 'wrap' }}>
              <h1 className="t-h1" style={{ margin: 0 }}>{company.name}</h1>
              <Badge tone={(st?.tone ?? 'neutral') as 'success'} dot>{t('status.' + (st?.id ?? ''), st?.name ?? '')}</Badge>
              {company.syncState !== 'synced' && (
                <Badge tone={company.syncState === 'conflict' ? 'danger' : 'warning'}>
                  {t(company.syncState === 'conflict' ? 'detail.conflict' : 'detail.pendingSync', company.syncState === 'conflict' ? 'Conflict' : 'Pending sync')}
                </Badge>
              )}
            </div>
            <div className="row t-sm t-muted" style={{ gap: 'var(--sp-4)', marginTop: 6, flexWrap: 'wrap' }}>
              <span className="row" style={{ gap: 5 }}><Icon name="pin" size={13} />{company.city}, {company.country}</span>
              <span className="row" style={{ gap: 5 }}><Icon name="tags" size={13} />{cat ? categoryLabel(t, cat) : ''}</span>
              <span className="row" style={{ gap: 5 }}><Icon name="clock" size={13} />{t('detail.lastUpdated', 'Updated {when}').replace('{when}', relative(company.updatedAt))}</span>
            </div>
          </div>
        </div>
        <div className="row" style={{ gap: 'var(--sp-2)', flexWrap: 'wrap' }}>
          <Button variant="secondary" icon="edit" onClick={() => guard('companies.edit', openEdit)}>{t('action.edit')}</Button>
          <Button variant="secondary" icon="pin" onClick={() => setTab('map')}>{t('detail.showOnMap')}</Button>
          <Button variant="primary" icon="download" onClick={() => guard('data.export', startExport)}>{t('action.export')}</Button>
          <Menu trigger={(p) => <IconButton name="more" label={t('detail.moreActions')} {...p} />}>
            {(close) => (
              <>
                <button className="menu__item" onClick={() => { close(); duplicateCompany(company.id); toast(t('list.duplicatedOne', 'Record duplicated')) }}>
                  <Icon name="copy" size={14} /> {t('detail.duplicateRecord', 'Duplicate record')}
                </button>
                <button className="menu__item" onClick={() => { close(); void copyLink() }}>
                  <Icon name="external" size={14} /> {t('detail.copyShareLink')}
                </button>
                <button className="menu__item" onClick={() => { close(); updateCompany(company.id, { statusId: 'pending' }); toast(t('detail.sentForReview')) }}>
                  <Icon name="eye" size={14} /> {t('detail.submitForReview')}
                </button>
                <div className="menu__sep" />
                <button className="menu__item menu__item--danger" onClick={() => { close(); guard('companies.archive', () => setConfirmArchive(true)) }}>
                  <Icon name="archive" size={14} /> {t('detail.archiveRecord')}
                </button>
              </>
            )}
          </Menu>
        </div>
      </div>

      <div className="detail-layout">
        <div className="stack-5">
          <Tabs
            value={tab}
            onChange={setTab}
            items={[
              { value: 'overview', label: t('detail.tab.overview') },
              { value: 'map', label: t('detail.tab.location') },
              { value: 'contacts', label: t('detail.tab.contacts'), count: company.contacts.length },
              { value: 'documents', label: t('detail.tab.documents'), count: company.documents.length },
              { value: 'history', label: t('detail.tab.history') },
            ]}
          />

          {tab === 'overview' && (
            <div className="stack-5">
              <Card title={t('detail.profile')}>
                <div className="detail-grid">
                  {detailRow(t('detail.legalName'), company.name)}
                  {detailRow(t('detail.category'), cat ? categoryLabel(t, cat) : undefined)}
                  {detailRow(t('common.status'), st ? t('status.' + st.id, st.name) : undefined)}
                  {detailRow(t('detail.registrationNo'), `BG-${company.id.replace('c-', '')}-2026`)}
                  {detailRow(t('detail.employees'), num(company.employees))}
                  {detailRow(t('detail.annualRevenue'), money(company.revenue))}
                  {detailRow(t('detail.revenuePerEmployee'), money(company.revenue / (company.employees || 1)))}
                  {detailRow(t('detail.formVersion'), `v${company.formVersion}`)}
                </div>
                <div className="divider" style={{ margin: 'var(--sp-4) 0' }} />
                <p className="t-sm t-muted" style={{ lineHeight: 1.65 }}>{company.description}</p>
                <div className="row" style={{ gap: 6, marginTop: 'var(--sp-4)', flexWrap: 'wrap' }}>
                  {company.tags.map((t) => <Badge key={t} tone="neutral">{t}</Badge>)}
                  <button className="tag-add" onClick={() => toast(t('detail.tagEditorOpened'))}>
                    <Icon name="plus" size={11} /> {t('detail.addTag')}
                  </button>
                </div>
              </Card>

              <Card title={t('detail.contactInfo')}>
                <div className="detail-grid">
                  {detailRow(t('detail.email'), <a href={`mailto:${company.email}`} style={{ color: 'var(--accent)' }}>{company.email}</a>)}
                  {detailRow(t('detail.phone'), company.phone)}
                  {detailRow(t('detail.website'), <a href={company.website} target="_blank" rel="noreferrer" style={{ color: 'var(--accent)' }}>{company.website.replace('https://', '')}</a>)}
                  {detailRow(t('detail.address'), company.address)}
                  {detailRow(t('detail.city'), company.city)}
                  {detailRow(t('detail.country'), company.country)}
                </div>
              </Card>

              <Card title={t('detail.similar')} actions={<Badge tone="neutral">{cat ? categoryLabel(t, cat) : ''}</Badge>}>
                <div className="stack-2">
                  {peers.map((p) => (
                    <button key={p.id} className="peer-row" onClick={() => navigate(`/companies/${p.id}`)}>
                      <span style={{ width: 6, height: 6, borderRadius: 999, background: cat?.color }} />
                      <span className="t-sm" style={{ flex: 1, textAlign: 'start' }}>{p.name}</span>
                      <span className="t-xs t-subtle">{p.city}</span>
                      <Icon name="chevronRight" size={13} style={{ color: 'var(--fg-subtle)' }} />
                    </button>
                  ))}
                </div>
              </Card>
            </div>
          )}

          {tab === 'map' && (
            <Card
              title={t('section.location')}
              actions={
                <Button size="sm" variant="secondary" icon="pin" onClick={() => guard('companies.edit', openEdit)}>
                  {t('detail.editCoordinates', 'Edit coordinates')}
                </Button>
              }
              flush
            >
              {company.lat !== null && company.lng !== null ? (
                <>
                  <div className="map-overlay-host">
                    {referenceRaster ? (
                      <TileMap
                        layer={referenceRaster}
                        anchorIsBase={Boolean(activeLayer)}
                        independentBackground={Boolean(activeLayer)}
                        preserveViewOnLayerChange
                        overlays={displayedVectors}
                        rasterOverlays={displayedRasters}
                        drawingStack={drawingStack}
                        companies={[company]}
                        categories={categories}
                        statuses={statuses}
                        selectedId={company.id}
                        onSelect={() => {}}
                        labels
                        height={380}
                        focusToken={1}
                        suppressPopup
                      />
                    ) : (
                      <WorldMap
                        overlays={displayedVectors}
                        showBaseMap={worldBaseVisible}
                        useCustomBasemap={false}
                        companies={[company]}
                        categories={categories}
                        statuses={statuses}
                        selectedId={company.id}
                        onSelect={() => {}}
                        labels
                        height={380}
                        focusToken={1}
                        suppressPopup
                      />
                    )}
                    <BasemapToggle className="basemap-toggle--overlay" />
                  </div>
                  <div className="detail-grid" style={{ padding: 'var(--sp-5)' }}>
                    {detailRow(t('detail.coordinates'), coord(company.lat, company.lng))}
                    {detailRow(t('detail.datum'), 'WGS 84')}
                    {detailRow(t('detail.streetAddress'), company.address)}
                    {detailRow(t('detail.geocoding'), <Badge tone="success" dot>{t('detail.verified')}</Badge>)}
                  </div>
                </>
              ) : (
                <EmptyState
                  icon="pin"
                  title={t('detail.noCoords')}
                  text={t('detail.addCoordsText')}
                  action={<Button variant="primary" icon="pin" onClick={() => guard('companies.edit', openEdit)}>{t('details.addCoordinates')}</Button>}
                />
              )}
            </Card>
          )}

          {tab === 'contacts' && (
            <Card
              title={t('detail.contactPersons')}
              actions={<Button size="sm" variant="primary" icon="plus" onClick={() => guard('companies.edit', () => setContactOpen(true))}>{t('detail.addContact')}</Button>}
              flush
            >
              <div className="stack-0">
                {company.contacts.map((p, index) => (
                  <div key={`${p.email}-${index}`} className="contact-row">
                    <span className="avatar avatar--md">{p.name.split(' ').map((x) => x[0]).join('')}</span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="t-sm" style={{ fontWeight: 560 }}>{p.name}</div>
                      <div className="t-xs t-subtle">{p.role}</div>
                    </div>
                    <a href={`mailto:${p.email}`} className="t-xs" style={{ color: 'var(--accent)' }}>{p.email}</a>
                    <span className="t-xs t-muted hide-sm">{p.phone}</span>
                    {p.phone && <a className="icon-btn" href={phoneLink(p.phone)} aria-label={t('detail.callPerson', { name: p.name })}><Icon name="phone" size={14} /></a>}
                  </div>
                ))}
              </div>
            </Card>
          )}

          {tab === 'documents' && (
            <div className="stack-5">
              <Card
                title={t('common.photographs')}
                actions={
                  <Button size="sm" variant="secondary" icon="upload" onClick={() => guard('companies.edit', openEdit)}>
                    {t('detail.editPhotos', 'Edit photos')}
                  </Button>
                }
              >
                <PhotoGallery photos={company.photos} name={company.name} compact />
                <p className="t-xs t-subtle" style={{ marginTop: 'var(--sp-3)' }}>
                  {t('detail.photosHint')}
                </p>
              </Card>

              <Card
                title={t('details.documents')}
                actions={<Button size="sm" variant="secondary" icon="upload" loading={documentBusy} onClick={() => guard('companies.edit', () => documentInput.current?.click())}>{t('detail.upload')}</Button>}
                flush
              >
                <p className="t-xs t-muted" style={{ padding: 'var(--sp-3) var(--sp-4)' }}>{t('detail.documentHint', 'Files are stored unencrypted in this browser. Maximum 1 MiB each, 10 documents and 3 MiB per record. Sample entries without file contents cannot be downloaded.')}</p>
                <input ref={documentInput} type="file" hidden aria-label={t('detail.upload')} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) guard('companies.edit', () => void uploadDocument(file)) }} />
                <div className="stack-0">
                  {company.documents.map((f) => (
                    <div key={f.id} className="doc-row">
                      <span className="doc-row__icon"><Icon name="file" size={15} /></span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="t-sm t-truncate" style={{ fontWeight: 540 }}>{f.name}</div>
                        <div className="t-xs t-subtle">{t('detail.documentKind')} · {f.size ?? '—'}{!documentBytes(f.src) && <> · {t('detail.documentMissing', 'File unavailable')}</>}</div>
                      </div>
                      <IconButton name="download" label={t('detail.downloadNamed', { name: f.name })} disabled={!documentBytes(f.src)} onClick={() => downloadDocument(f)} />
                      <IconButton name="trash" label={t('detail.deleteNamed', { name: f.name })} onClick={() => guard('companies.edit', () => setRemovingDocument(f))} />
                    </div>
                  ))}
                  {company.documents.length === 0 && (
                    <div style={{ padding: 'var(--sp-5)' }}>
                      <EmptyState icon="file" title={t('detail.noDocuments')} text={t('detail.noDocumentsText')} />
                    </div>
                  )}
                </div>
              </Card>
            </div>
          )}

          {tab === 'history' && (
            <Card title={t('detail.changeHistory')} flush>
              <p className="t-xs t-muted" style={{ padding: 'var(--sp-3) var(--sp-5)' }}>{t('audit.localDescription', 'Best-effort history on this browser only. It can be edited or cleared, starts when this feature is installed, and is not a secure or complete audit log.')}</p>
              {localAudit.error ? <p role="alert">{t('audit.localReadFailed', 'Local history could not be read. It has not been overwritten.')}</p> : <div className="timeline">
                {[...localAudit.events].reverse().filter((event) => event.companyId === company.id).map((event) => (
                  <div key={event.id} className="timeline__item"><span className="timeline__dot" data-tone="info" /><div style={{ flex: 1 }}>
                    <div className="t-sm"><strong>{event.actor}</strong> <span className="t-muted">{t(`audit.localAction.${event.action}`)}</span></div>
                    <div className="t-xs t-subtle" style={{ marginTop: 1 }}>{dateTime(event.at)}</div>
                  </div></div>
                ))}
                {!localAudit.events.some((event) => event.companyId === company.id) && <p className="t-xs t-muted">{t('audit.noLocalEvents', 'No local activity recorded yet')}</p>}
              </div>}
            </Card>
          )}
        </div>

        <aside className="detail-aside">
          <Card title={t('detail.dataHealth')}>
            <div className="row" style={{ gap: 'var(--sp-4)' }}>
              <HealthRing score={company.healthScore} size={62} />
              <div>
                <div className="t-sm" style={{ fontWeight: 600 }}>
                  {company.healthScore >= 80 ? t('detail.healthExcellent') : company.healthScore >= 60 ? t('detail.healthAttention') : t('detail.healthPoor')}
                </div>
                <div className="t-xs t-subtle" style={{ marginTop: 2 }}>
                  {company.healthScore >= 80 ? t('detail.healthFull') : t('detail.healthPartial')}
                </div>
              </div>
            </div>
            <div className="divider" style={{ margin: 'var(--sp-4) 0' }} />
            <div className="stack-2">
              {[
                { label: t('detail.healthMandatory'), done: true },
                { label: t('detail.healthCoords'), done: company.lat !== null },
                { label: t('detail.healthContact'), done: company.contacts.length > 0 },
                { label: t('detail.healthDocuments'), done: true },
              ].map((x) => (
                <div key={x.label} className="row t-xs" style={{ gap: 7 }}>
                  <Icon
                    name={x.done ? 'check' : 'x'}
                    size={12}
                    style={{ color: x.done ? 'var(--success)' : 'var(--danger)' }}
                  />
                  <span className={x.done ? 't-muted' : ''} style={{ color: x.done ? undefined : 'var(--danger)' }}>{x.label}</span>
                </div>
              ))}
            </div>
          </Card>

          <Card title={t('details.metadata')}>
            <div className="stack-3">
              {detailRow(t('detail.recordId'), <span className="t-num">{company.id}</span>)}
              {detailRow(t('detail.created'), dateTime(company.createdAt))}
              {detailRow(t('detail.lastModified'), dateTime(company.updatedAt))}
              {detailRow(t('field.syncState'), <Badge tone={company.syncState === 'synced' ? 'success' : company.syncState === 'conflict' ? 'danger' : 'warning'}>{t('sync.state.' + company.syncState, company.syncState)}</Badge>)}
              {detailRow(t('detail.owner'), 'Elena Petrova')}
            </div>
          </Card>

          <Card title={t('detail.quickActions')}>
            <div className="stack-2">
              {company.email && <a className="btn btn--secondary btn--block" href={`mailto:${encodeURIComponent(company.email)}`}><Icon name="mail" size={15} />{t('detail.emailCompany')}</a>}
              {company.phone && <a className="btn btn--secondary btn--block" href={phoneLink(company.phone)}><Icon name="phone" size={15} />{t('detail.callCompany')}</a>}
              {websiteLink() && <a className="btn btn--secondary btn--block" href={websiteLink()!} target="_blank" rel="noopener noreferrer"><Icon name="external" size={15} />{t('detail.openWebsite')}</a>}
              <Button block variant="ghost" icon="archive" onClick={() => guard('companies.archive', () => setConfirmArchive(true))}>{t('details.archiveConfirm')}</Button>
            </div>
          </Card>
        </aside>
      </div>

      <Modal open={contactOpen} onClose={() => setContactOpen(false)} title={t('detail.addContact')}
        footer={<><Button onClick={() => setContactOpen(false)}>{t('action.cancel')}</Button><Button variant="primary" onClick={() => guard('companies.edit', saveContact)}>{t('action.save')}</Button></>}>
        <div className="stack-3">
          <Field label={t('common.name')} required htmlFor="contact-name"><input id="contact-name" className="input" value={contact.name} onChange={(e) => setContact({ ...contact, name: e.target.value })} /></Field>
          <Field label={t('users.role')} htmlFor="contact-role"><input id="contact-role" className="input" value={contact.role} onChange={(e) => setContact({ ...contact, role: e.target.value })} /></Field>
          <Field label={t('common.email')} htmlFor="contact-email"><input id="contact-email" type="email" className="input" value={contact.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} /></Field>
          <Field label={t('common.phone')} htmlFor="contact-phone"><input id="contact-phone" type="tel" className="input" value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} /></Field>
        </div>
      </Modal>
      <CompanyForm open={editOpen} company={company} onClose={() => setEditOpen(false)} />

      <ConfirmDialog
        open={confirmArchive}
        title={t('detail.archiveTitle')}
        body={t('detail.archiveBody', { name: company.name })}
        confirmLabel={t('detail.archiveRecord')}
        onConfirm={() => {
          archiveCompany(company.id)
          setConfirmArchive(false)
          toast(t('detail.archivedToast', { name: company.name }))
          navigate('/companies')
        }}
        onCancel={() => setConfirmArchive(false)}
      />
    </main>
  )
}
