import { useEffect, useState } from 'react'
import { Button, Card, IconButton, Segmented, useToast } from './ui/primitives'
import { Icon } from './ui/Icon'
import { navGroups } from './layout/nav'
import { useStore } from '../lib/store'
import { useT } from '../lib/i18n'
import { DEFAULT_INTERFACE_DESIGN, normalizeInterfaceDesign, orderNavigation, type InterfaceDesign, type ScaleChoice } from '../lib/interfaceDesign'

type Target = 'buttons' | 'cards' | 'tables' | 'navigation'
const protectedRoutes = new Set(['/', '/settings'])

/** Edits a draft of supported shared UI tokens and sidebar navigation. */
export function InterfaceStudio({ navigationOnly = false }: { navigationOnly?: boolean }) {
  const { interfaceDesign, applyInterfaceDesign, can } = useStore()
  const t = useT()
  const toast = useToast()
  const editable = can('settings.organization.manage')
  const [draft, setDraft] = useState<InterfaceDesign>(() => normalizeInterfaceDesign(interfaceDesign))
  const [baseline, setBaseline] = useState(() => JSON.stringify(interfaceDesign))
  const [target, setTarget] = useState<Target>('buttons')
  useEffect(() => { setTarget(navigationOnly ? 'navigation' : 'buttons') }, [navigationOnly])
  const [dragged, setDragged] = useState<{ group: string; route: string } | null>(null)
  const dirty = JSON.stringify(draft) !== baseline
  const stale = JSON.stringify(interfaceDesign) !== baseline
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  const resetDraft = () => { setDraft(normalizeInterfaceDesign(interfaceDesign)); setBaseline(JSON.stringify(interfaceDesign)) }
  const save = () => {
    if (!editable || stale) return
    const next = normalizeInterfaceDesign(draft)
    const result = applyInterfaceDesign(next)
    if (!result.ok) { toast(t(`studio.saveError.${result.reason}`), 'error'); return }
    setDraft(next)
    setBaseline(JSON.stringify(next))
    toast(t('studio.applied'))
  }
  const moveRoute = (groupId: string, source: string, targetRoute: string) => {
    if (!editable || source === targetRoute) return
    const group = navGroups.find((g) => g.id === groupId)
    if (!group) return
    setDraft((prev) => {
      const list = orderNavigation(group.items, prev.navOrder[groupId] ?? []).map((item) => item.to)
      const from = list.indexOf(source), to = list.indexOf(targetRoute)
      if (from < 0 || to < 0) return prev
      list.splice(to, 0, ...list.splice(from, 1))
      return { ...prev, navOrder: { ...prev.navOrder, [groupId]: list } }
    })
  }
  const setHidden = (route: string, hidden: boolean) => {
    if (!editable || protectedRoutes.has(route)) return
    setDraft((prev) => ({ ...prev, hiddenRoutes: hidden ? [...new Set([...prev.hiddenRoutes, route])] : prev.hiddenRoutes.filter((r) => r !== route) }))
  }
  const togglePinned = (route: string) => {
    if (!editable) return
    setDraft((prev) => ({ ...prev, pinnedRoutes: prev.pinnedRoutes.includes(route) ? prev.pinnedRoutes.filter((r) => r !== route) : [...prev.pinnedRoutes, route] }))
  }
  const scaleOptions: { value: ScaleChoice; label: string }[] = [
    { value: 'default', label: t('studio.default') }, { value: 'compact', label: t('studio.compact') }, { value: 'spacious', label: t('studio.spacious') },
  ]
  return (
    <Card title={navigationOnly ? t('studio.navigation') : t('studio.title')}>
      <div className="studio stack-4">
        <div className="designer__intro"><div><p className="t-sm t-muted">{t(navigationOnly ? 'studio.navigationDescription' : 'studio.description')}</p><p className="t-xs t-subtle">{t('studio.scope')}</p></div><span className="designer__status" role="status">{dirty ? t('designer.unsaved') : t('designer.upToDate')}</span></div>
        {!editable && <p className="banner" data-tone="warning">{t('studio.permission')}</p>}
        {stale && <div className="banner" data-tone="warning" role="alert">{t('studio.stale')} <Button size="sm" onClick={resetDraft}>{t('designer.reload')}</Button></div>}
        {!navigationOnly && <div className="studio__layout">
          <section className="studio__canvas" aria-label={t('studio.preview')}>
            <div className="designer__heading"><strong>{t('studio.preview')}</strong><span className="t-xs t-subtle">{t('studio.previewHint')}</span></div>
            <div className="studio__sample" data-ui-buttons={draft.buttonSize} data-ui-cards={draft.cardSpacing} data-ui-tables={draft.tableSpacing}>
              <button className="studio__target" type="button" data-selected={target === 'navigation' || undefined} aria-pressed={target === 'navigation'} onClick={() => setTarget('navigation')}><Icon name="list" size={16} /> {t('studio.navigation')}</button>
              <div className="studio__mock-card" data-selected={target === 'cards' || undefined}>
                <button className="studio__target" type="button" aria-pressed={target === 'cards'} onClick={() => setTarget('cards')}><Icon name="grid" size={16} /> {t('studio.cards')}</button>
                <div className="card__body studio__mock-body">
                  <button type="button" className="studio__target studio__target--inline" aria-pressed={target === 'buttons'} data-selected={target === 'buttons' || undefined} onClick={() => setTarget('buttons')}><span className="btn btn--primary" aria-hidden="true">{t('action.save')}</span><span>{t('studio.buttons')}</span></button>
                  <button type="button" className="studio__target studio__target--table" aria-pressed={target === 'tables'} data-selected={target === 'tables' || undefined} onClick={() => setTarget('tables')}>
                    <span>{t('studio.tables')}</span><span className="studio__mock-table" aria-hidden="true"><span>{t('common.company')}</span><span>{t('common.status')}</span><span>{t('common.company')}</span><span>{t('common.status')}</span></span>
                  </button>
                </div>
              </div>
            </div>
          </section>
          <section className="studio__inspector" aria-label={t('studio.properties')}>
            <div className="designer__heading"><strong>{t('studio.properties')}</strong><span className="t-xs t-subtle">{t(`studio.${target}`)}</span></div>
            <div className="studio__inspector-body">
              {target !== 'navigation' ? <>
                <p className="t-xs t-subtle">{t(target === 'buttons' ? 'studio.buttonsHint' : target === 'cards' ? 'studio.cardsHint' : 'studio.tablesHint')}</p>
                <fieldset className="studio__fieldset" disabled={!editable}>
                  <Segmented ariaLabel={t(`studio.${target}`)} value={target === 'buttons' ? draft.buttonSize : target === 'cards' ? draft.cardSpacing : draft.tableSpacing} options={scaleOptions} onChange={(value) => setDraft((d) => ({ ...d, [target === 'buttons' ? 'buttonSize' : target === 'cards' ? 'cardSpacing' : 'tableSpacing']: value }))} />
                </fieldset>
              </> : <p className="t-xs t-subtle">{t('studio.navigationHint')}</p>}
            </div>
          </section>
        </div>}
        {(target === 'navigation' || navigationOnly) && <section className="studio__navigation" aria-label={t('studio.navigation')}>
          <div className="designer__heading"><strong>{t('studio.navigation')}</strong><span className="t-xs t-subtle">{t('studio.navigationHelp')}</span></div>
          {navGroups.map((group) => {
            const items = orderNavigation(group.items, draft.navOrder[group.id] ?? [])
            return <div key={group.id} className="studio__nav-group"><h3>{t(group.i18n, group.label)}</h3><ul>
              {items.map((item, i) => <li key={item.to} draggable={editable} onDragStart={() => setDragged({ group: group.id, route: item.to })} onDragEnd={() => setDragged(null)} onDragOver={(e) => { if (editable && dragged?.group === group.id) e.preventDefault() }} onDrop={(e) => { e.preventDefault(); if (dragged?.group === group.id) moveRoute(group.id, dragged.route, item.to); setDragged(null) }}>
                <Icon name="sort" size={14} /><span className="studio__nav-name">{t(item.i18n, item.label)}</span>
                <button type="button" className="studio__pin" disabled={!editable} aria-pressed={draft.pinnedRoutes.includes(item.to)} aria-label={t(draft.pinnedRoutes.includes(item.to) ? 'studio.unpinRoute' : 'studio.pinRoute', { name: t(item.i18n, item.label) })} title={t(draft.pinnedRoutes.includes(item.to) ? 'studio.unpinRoute' : 'studio.pinRoute', { name: t(item.i18n, item.label) })} onClick={() => togglePinned(item.to)}><Icon name="pin" size={14} /></button>
                <label className="studio__visibility"><input type="checkbox" checked={!draft.hiddenRoutes.includes(item.to)} disabled={!editable || protectedRoutes.has(item.to)} onChange={(e) => setHidden(item.to, !e.target.checked)} /><span className="sr-only">{t('studio.showRoute', { name: t(item.i18n, item.label) })}</span></label>
                <IconButton name="chevronUp" size={13} label={t('fields.moveUp', { name: t(item.i18n, item.label) })} disabled={!editable || i === 0} onClick={() => moveRoute(group.id, item.to, items[i - 1].to)} />
                <IconButton name="chevronDown" size={13} label={t('fields.moveDown', { name: t(item.i18n, item.label) })} disabled={!editable || i === items.length - 1} onClick={() => moveRoute(group.id, item.to, items[i + 1].to)} />
              </li>)}
            </ul></div>
          })}
        </section>}
        <div className="designer__actions"><Button variant="ghost" disabled={!editable} onClick={() => setDraft(normalizeInterfaceDesign(DEFAULT_INTERFACE_DESIGN))}>{t('studio.restore')}</Button><span className="spacer" /><Button variant="secondary" disabled={!dirty} onClick={resetDraft}>{t('designer.discard')}</Button><Button variant="primary" icon="check" disabled={!editable || !dirty || stale} onClick={save}>{t('studio.apply')}</Button></div>
      </div>
    </Card>
  )
}
