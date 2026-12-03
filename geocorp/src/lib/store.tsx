import { renameImportedImages, type ImageNaming } from './dataExchange'
import { getMedia, isMediaStored, mediaRef, mediaRefId, referencedMediaIds, releaseUnusedMedia, rememberMedia, trackMedia } from './mediaStore'
import { documentBytes, documentTotalBytes, MAX_DOCUMENT_BYTES, MAX_DOCUMENTS, MAX_DOCUMENT_TOTAL } from './documents'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { AttachedFile, Category, Company, FormDef } from './types'
import { companies as seedCompanies, seedForm, categories as TAXONOMY_CATEGORIES, statuses as TAXONOMY_STATUSES } from './seed'
import { useToast } from '../components/ui/primitives'
import { normalizeCompany, registerCategoryId, unregisterCategoryId } from './normalize'
import { markCategoryCustomized, unmarkCategoryCustomized } from './categoryLabels'
import {
  SEED_FIELD_DEFS,
  mergeFieldDesign,
  moveField,
  type CustomFieldDef,
  type CompanyFormSection,
  type FieldDraft,
  makeField,
  withOption,
  withoutOption,
} from './customFields'
import {
  SEEDED_ROLES, PERMISSION_CODES,
  canAny,
  permissionsFor,
  type Actor,
  type PermissionCode,
  type RoleDef,
} from './permissions'
import {
  approveAccount,
  countPendingAccounts,
  rejectAccount,
  getSession, subscribeSession,
  subscribeAccounts,
} from './auth'
import { currentLang, translate } from './i18n'
import { DEFAULT_INTERFACE_DESIGN, normalizeInterfaceDesign, type InterfaceDesign } from './interfaceDesign'
import { appendLocalAudit, type LocalAuditAction, type LocalAuditEvent } from './localAudit'
import { parseFormVersions, validForm, type FormVersionSnapshot, type FormVersionResult } from './formVersions'
import { canonicalCompany, mergeJsonList, mergeJsonObject, mergeRegistry } from './syncMerge'
import { dismissSyncConflict, readSyncConflicts, recordSyncConflicts, useSyncConflicts } from './syncConflicts'
import { getSyncStatus, syncNow as pullFromVolume, useSyncStatus } from './syncEngine'

const tx = (key: string, fallback: string, vars?: Record<string, string | number>) =>
  translate(currentLang(), key, vars, fallback)

/* --------------------------- Persisted preferences ------------------------- */
export type Theme = 'dark' | 'light'

/** Add / edit company panel layout — columns, field size, spacing, label position,
 *  field ordering and the visibility of required markers and helper text. */
export interface FormLayout {
  columns: 1 | 2 | 3
  fieldSize: 'sm' | 'md' | 'lg'
  spacing: 'compact' | 'comfortable' | 'relaxed'
  labelPosition: 'top' | 'inline'
  /** Field display order in the panel: definition order, required-first, or A–Z. */
  fieldOrder: 'builder' | 'required' | 'alphabetical'
  /** Show the asterisk next to mandatory fields. */
  showRequired: boolean
  /** Show the helper hint under each field when one is defined. */
  showHints: boolean
  sections: CompanyFormSection[]
}

/** App-wide customization — every element reads these through CSS custom properties. */
export interface AppearanceSettings {
  accent: 'teal' | 'ocean' | 'violet' | 'amber' | 'rose' | 'emerald'
  radius: 'sharp' | 'default' | 'round'
  uiscale: 'sm' | 'md' | 'lg'
  motion: 'full' | 'reduced'
  elevation: 'flat' | 'default' | 'deep'
  contrast: boolean
  touch: boolean
  followSystem: boolean
}

interface Prefs {
  theme: Theme
  sidebarCollapsed: boolean
  density: 'comfortable' | 'compact'
  formLayout: FormLayout
  appearance: AppearanceSettings
  interfaceDesign: InterfaceDesign
}

export const DEFAULT_FORM_LAYOUT: FormLayout = {
  columns: 1, fieldSize: 'md', spacing: 'comfortable', labelPosition: 'top',
  fieldOrder: 'builder', showRequired: true, showHints: true, sections: [],
}
export const DEFAULT_APPEARANCE: AppearanceSettings = {
  accent: 'teal', radius: 'default', uiscale: 'md', motion: 'full', elevation: 'default',
  contrast: false, touch: false, followSystem: false,
}

const PREFS_KEY = 'geocorp.prefs.v1'
/** The actor always comes from the validated signed-in session, never a role preview. */
function readActor(): Actor {
  const session = getSession()
  return session ? { name: session.name, email: session.email, roleId: session.roleId } : { name: '', email: '', roleId: '' }
}
const DATA_KEY = 'geocorp.records.v1'
const defaultPrefs: Prefs = {
  theme: 'dark',
  sidebarCollapsed: false,
  density: 'comfortable',
  formLayout: DEFAULT_FORM_LAYOUT,
  appearance: DEFAULT_APPEARANCE,
  interfaceDesign: DEFAULT_INTERFACE_DESIGN,
}

function readPrefs(): Prefs {
  try { return parsePrefs(localStorage.getItem(PREFS_KEY)) ?? defaultPrefs } catch { return defaultPrefs }
}
function parsePrefs(raw: string | null): Prefs | null {
  try {
    if (!raw) return defaultPrefs
    const parsed = JSON.parse(raw) as Partial<Prefs>
    /* Deep-merge the nested preference blocks so older stored prefs pick up new keys. */
    return {
      ...defaultPrefs,
      ...parsed,
      formLayout: { ...DEFAULT_FORM_LAYOUT, ...(parsed.formLayout ?? {}), sections: Array.isArray(parsed.formLayout?.sections) ? parsed.formLayout.sections.filter((s) => s && typeof s.id === 'string' && typeof s.titleEn === 'string' && typeof s.titleAr === 'string') : [] },
      appearance: { ...DEFAULT_APPEARANCE, ...(parsed.appearance ?? {}) },
      interfaceDesign: normalizeInterfaceDesign(parsed.interfaceDesign),
    }
  } catch {
    return null
  }
}

/**
 * Records live in localStorage so the registry survives a reload — the same
 * guarantee the specification gives for the desktop build's IndexedDB store.
 * Any failure (private mode, quota) degrades to in-memory state.
 */
const FIELD_KEY = 'geocorp.fields.v1'

/**
 * Field definitions are part of the user's data, not of the build: a field the
 * user adds in the Add Company panel must be there after a reload, and must
 * follow the same storage rules as the records themselves.
 */
function parseFieldDefs(raw: string | null): CustomFieldDef[] | null {
  try {
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed) || !parsed.length || parsed.some((d) => !d || typeof d.id !== 'string' || typeof d.key !== 'string')) return null
    return parsed as CustomFieldDef[]
  } catch { return null }
}
function readFields(): CustomFieldDef[] {
  try {
    const raw = localStorage.getItem(FIELD_KEY)
    if (!raw) return SEED_FIELD_DEFS
    const parsed = JSON.parse(raw) as CustomFieldDef[]
    if (!Array.isArray(parsed) || !parsed.length) return SEED_FIELD_DEFS
    return parsed.filter((d) => d && typeof d.id === 'string' && typeof d.key === 'string')
  } catch {
    return SEED_FIELD_DEFS
  }
}

/* Category is store-managed (rename / add / remove from the form's field or the
   Categories screen) and persisted like the records. Status stays a closed
   taxonomy: a patch carrying an unknown id (hand-edited storage, a stale
   import) is dropped rather than written — the badge depends on it. */
const STATUS_IDS = new Set(TAXONOMY_STATUSES.map((s) => s.id))

const CAT_KEY = 'geocorp.categories.v1'
type CategorySaveResult = { ok: true } | { ok: false; reason: 'denied' | 'stale' | 'storage' | 'invalid' | 'inUse' }
const categoryData = (items: Category[]) => items.map(({ count: _count, ...item }) => item)
function validCategories(value: unknown): value is Category[] {
  if (!Array.isArray(value) || !value.length) return false
  const ids = new Set<string>()
  for (const cat of value) {
    if (!cat || typeof cat.id !== 'string' || !cat.id || ids.has(cat.id) || typeof cat.name !== 'string' || !cat.name.trim() || typeof cat.color !== 'string' || typeof cat.icon !== 'string' || (cat.description !== undefined && typeof cat.description !== 'string')) return false
    ids.add(cat.id)
  }
  return true
}


/**
 * The user's category list. Stored as the full list (not a diff) so a category
 * created, renamed or reordered anywhere survives a reload; absent or corrupt
 * storage falls back to the bundled taxonomy. Stored ids are registered with
 * the normalize registry so records referencing them survive load.
 */
function readCategories(): Category[] {
  try {
    const raw = localStorage.getItem(CAT_KEY)
    if (!raw) return TAXONOMY_CATEGORIES
    const parsed = JSON.parse(raw) as Category[]
    if (!validCategories(parsed)) return TAXONOMY_CATEGORIES
    const clean = parsed
    for (const c of clean) {
      registerCategoryId(c.id)
      const seed = TAXONOMY_CATEGORIES.find((s) => s.id === c.id)
      if (!seed || seed.name !== c.name || (seed.description ?? '') !== (c.description ?? '')) {
        markCategoryCustomized(c.id)
      }
    }
    return clean
  } catch {
    return TAXONOMY_CATEGORIES
  }
}

type RegistryData = { companies: Company[]; form: FormDef; formVersions: unknown }
/** Collision-resistant record ids: records created on different devices must never share an id. */
export const newCompanyId = () => `c-${globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`}`
function readData(): RegistryData | null {
  try {
    return parseRegistryValue(localStorage.getItem(DATA_KEY))
  } catch {
    return null
  }
}
function parseRegistryValue(raw: string | null): RegistryData | null {
  try {
    if (!raw) return null
    const parsed = JSON.parse(raw) as { companies?: Company[]; form?: FormDef; formVersions?: unknown }
    if (!Array.isArray(parsed.companies) || !validForm(parsed.form)) return null
    /* Older builds (and hand-edited storage) may hold rows the current model
       cannot render — normalise before anything reads them. */
    return {
      companies: parsed.companies.map((c, i) => normalizeCompany(c, c?.id ?? `c-stored-${i}`)),
      form: parsed.form,
      formVersions: parsed.formVersions === undefined ? [] : parsed.formVersions,
    }
  } catch {
    return null
  }
}

/* --------------------- Media-backed photo persistence ----------------------
   Photo bytes live outside the registry JSON (see lib/mediaStore.ts), so the
   number of photos is not bounded by browser quotas or the profile's
   per-value cap. Saves write `geocorp-media://<id>` references for images
   whose bytes are already stored; everything else stays inline exactly as
   before, so small registries and older data behave unchanged. */

/** Photos whose bytes are confirmed in a media store persist as references. */
function stubCompanies(companies: Company[]): Company[] {
  let changed = false
  const out = companies.map((company) => {
    const photos = company.photos.map((photo) =>
      photo.src.startsWith('data:') && isMediaStored(photo.id) ? { ...photo, src: mediaRef(photo.id) } : photo)
    const logo = company.logo && company.logo.src.startsWith('data:') && isMediaStored(company.logo.id)
      ? { ...company.logo, src: mediaRef(company.logo.id) }
      : company.logo
    if (logo === company.logo && photos.every((photo, index) => photo === company.photos[index])) return company
    changed = true
    return { ...company, photos, logo }
  })
  return changed ? out : companies
}

const serializeRegistry = (companies: Company[], form: FormDef, formVersions: unknown): string =>
  JSON.stringify({ companies: stubCompanies(companies), form, formVersions })

const mediaCanonicalSrc = (src: string) => (src.startsWith('data:') || mediaRefId(src) !== null ? '<media>' : src)

/**
 * Same-tab divergence check that ignores whether photo bytes are inline or
 * referenced: migrating an image into the media store is not a foreign write.
 * Any real foreign change still alters the exact token string checked first.
 */
function registryCompaniesEqual(stored: Company[] | undefined, current: Company[]): boolean {
  const canonical = (list: Company[] | undefined) => JSON.stringify((list ?? []).map((company) => ({
    ...company,
    photos: company.photos.map((photo) => ({ ...photo, src: mediaCanonicalSrc(photo.src) })),
    logo: company.logo ? { ...company.logo, src: mediaCanonicalSrc(company.logo.src) } : company.logo,
  })))
  return canonical(stored) === canonical(current)
}

/* -------------------------------- Store API ------------------------------- */
interface Store {
  /* preferences */
  theme: Theme
  setTheme: (t: Theme) => void
  toggleTheme: () => void
  sidebarCollapsed: boolean
  setSidebarCollapsed: (v: boolean) => void
  density: Prefs['density']
  setDensity: (d: Prefs['density']) => void
  formLayout: FormLayout
  setFormLayout: (patch: Partial<FormLayout>) => void
  appearance: AppearanceSettings
  setAppearance: (patch: Partial<AppearanceSettings>) => void
  interfaceDesign: InterfaceDesign
  applyInterfaceDesign: (design: InterfaceDesign) => { ok: true } | { ok: false; reason: 'denied' | 'stale' | 'storage' }

  /* connectivity & synchronization */
  /** Browser network state (informational; the app itself works offline). */
  online: boolean
  syncing: boolean
  lastSyncAt: string | null
  /** Resolve a set-aside version from a simultaneous edit: restore it or dismiss it. */
  resolveSyncConflict: (id: string, choice: 'restore' | 'dismiss') => boolean
  registrySaveStatus: 'saved' | 'failed' | 'conflict'
  retryRegistrySave: () => void

  /* data */
  companies: Company[]
  updateCompany: (id: string, patch: Partial<Company>) => void
  commitCompanyImport: (operations: CompanyImportOperation[], expected: Company[]) => ImportCommitResult
  saveCompanyForm: (input: Partial<Company>, expected?: { id: string; snapshot: string }) => CompanySaveResult
  saveCompanyDocuments: (id: string, change: { add: AttachedFile } | { removeId: string }) => boolean
  addPhoto: (id: string, photo: AttachedFile) => void
  removePhoto: (id: string, photoId: string) => void
  createCompany: (input: Partial<Company>, opts?: { silent?: boolean }) => Company
  /** Revert the registry to a captured snapshot (used to roll back a failed import). */
  restoreCompanies: (snapshot: Company[]) => void
  archiveCompany: (id: string) => void
  restoreCompany: (id: string) => void
  commitArchiveAction: (targets: { id: string; snapshot: string }[], mode: 'delete' | 'restore') => ArchiveActionResult
  duplicateCompany: (id: string) => void
  categories: Category[]
  /** Saves all category changes as one checked write, or leaves them unchanged. */
  saveCategories: (next: Category[], expected: Category[]) => CategorySaveResult
  pendingCount: number
  conflictCount: number

  /* forms */
  form: FormDef
  formVersions: FormVersionSnapshot[] | null
  publishForm: (draft: FormDef) => FormVersionResult
  restoreFormVersion: (version: number) => FormVersionResult

  /* company fields — one ordered definition list drives every screen */
  fieldDefs: CustomFieldDef[]
  addField: (draft: FieldDraft) => void
  updateField: (id: string, patch: Partial<CustomFieldDef>) => void
  removeField: (id: string) => void
  reorderField: (id: string, delta: number) => void
  addOption: (fieldId: string, option: string) => void
  removeOption: (fieldId: string, option: string) => void
  setFieldHidden: (id: string, hidden: boolean) => void
  applyFieldDesign: (draft: CustomFieldDef[]) => void
  applyFieldDraft: (baseline: CustomFieldDef[], draft: CustomFieldDef[]) => FieldDraftResult

  /* access control */
  actor: Actor
  roles: RoleDef[]
  setRolePermissions: (roleId: string, permissions: PermissionCode[]) => void
  can: (code: PermissionCode) => boolean
  canAny: (codes: PermissionCode[]) => boolean
  permissions: Set<PermissionCode>

  /** Pull the latest changes from other tabs/devices and retry unsaved changes. */
  syncNow: () => Promise<void>

  /* notifications */
  notifications: NotificationItem[]
  markAllRead: () => void
  clearNotification: (id: string) => void
  pushNotification: (n: { title: string; body: string; action?: NotificationAction; audience?: 'admin' }) => void
  /** Pending self-registration accounts awaiting administrator review. */
  pendingUsers: number
  /** Approve or reject a pending registration; keeps bell notifications in step. */
  reviewAccount: (accountId: string, decision: 'approve' | 'reject') => { ok: boolean; name?: string }
}

export type CompanyImportOperation = ({ kind: 'create'; input: Partial<Company> } | { kind: 'update'; id: string; input: Partial<Company> }) & { importedPhotoIds?: string[]; naming?: ImageNaming }
export type ImportCommitResult = { ok: true } | { ok: false; reason: 'denied' | 'stale' | 'storage' | 'invalid' | 'naming' }

export type FieldDraftResult = { ok: true; fields: CustomFieldDef[] } | { ok: false; reason: 'denied' | 'stale' | 'storage' | 'invalid' }
export type ArchiveActionResult = { ok: true; count: number } | { ok: false; reason: 'denied' | 'stale' | 'storage' | 'invalid' }
export type CompanySaveResult = { ok: true; company: Company } | { ok: false; reason: 'denied' | 'stale' | 'storage' | 'invalid' }

export type NotificationAction =
  | { kind: 'account-approval'; accountId: string; name: string; email: string; roleId: string }
  | { kind: 'company-added'; companyId: string; name: string }

export interface NotificationItem {
  id: string
  title: string
  body: string
  at: string
  read: boolean
  /** Present while an action is pending (e.g. account approval); cleared once resolved. */
  action?: NotificationAction
  /** 'admin' = addressed to administrators (hidden from other roles). Absent = everyone. */
  audience?: 'admin'
}

const NOTIFICATIONS_KEY = 'geocorp.notifications.v1'
const ROLES_KEY = 'geocorp.rolePermissions.v1'

function readRoles(): RoleDef[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(ROLES_KEY) || '{}')
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return SEEDED_ROLES
    const values = stored as Record<string, unknown>
    return SEEDED_ROLES.map((role) => {
      const saved = values[role.id]
      return Array.isArray(saved) && saved.every((code) => typeof code === 'string' && PERMISSION_CODES.includes(code as PermissionCode))
        ? { ...role, permissions: [...new Set(saved)] as PermissionCode[] } : role
    })
  } catch { return SEEDED_ROLES }
}

const StoreCtx = createContext<Store | null>(null)

export const useStore = () => {
  const ctx = useContext(StoreCtx)
  if (!ctx) throw new Error('useStore must be used inside <StoreProvider>')
  return ctx
}

/** Construct the same normalized company for regular imports and confirmed form saves. */
function makeCompany(input: Partial<Company>, actorSnapshot: Actor, id: string): Company {
  return normalizeCompany({
      id,
      name: input.name || 'Untitled company',
      categoryId: input.categoryId || 'technology',
      statusId: input.statusId || 'active',
      country: input.country || '',
      region: input.region || '',
      city: input.city || '',
      address: input.address || '',
      lat: input.lat ?? null,
      lng: input.lng ?? null,
      phone: input.phone || '',
      email: input.email || '',
      website: input.website || '',
      employees: input.employees ?? 0,
      revenue: input.revenue ?? 0,
      description: input.description || '',
      tags: input.tags || [],
      contacts: input.contacts || [],
      formVersion: 3,
      syncState: 'pending',
      updatedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      createdBy: actorSnapshot.name,
      healthScore: 60,
      photos: input.photos ?? [],
      primaryPhotoId: input.primaryPhotoId ?? null,
      documents: input.documents ?? [],
      recordVersion: 1,
      customFields: input.customFields ?? {},
      summary: input.summary || '',
      governorate: input.governorate || '',
      port: input.port || '',
      ipAddress: input.ipAddress || '',
      username: input.username || '',
      password: input.password || '',
      importance: input.importance || '',
      type: input.type || '',
      note: input.note || '',
      number: input.number || '',
      serialNumber: input.serialNumber || '',
      registerCode: input.registerCode || '',
      logo: input.logo ?? null,
    }, id)
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const toast = useToast()
  const [prefs, setPrefs] = useState<Prefs>(readPrefs)
  const prefsRef = useRef(prefs)
  prefsRef.current = prefs
  const prefsToken = useRef<string | null | undefined>(undefined)
  const prefsBlocked = useRef(false)
  if (prefsToken.current === undefined && !prefsBlocked.current) {
    try {
      const raw = localStorage.getItem(PREFS_KEY)
      prefsToken.current = raw
      if (raw !== null) {
        const parsed: unknown = JSON.parse(raw)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) prefsBlocked.current = true
      }
    } catch { prefsBlocked.current = true }
  }
  const [registrySaveStatus, setRegistrySaveStatus] = useState<'saved' | 'failed' | 'conflict'>('saved')
  const [registryRetry, setRegistryRetry] = useState(0)
  const retryRegistrySave = useCallback(() => setRegistryRetry((value) => value + 1), [])
  const [online, setOnlineState] = useState(() => navigator.onLine)
  const syncStatus = useSyncStatus()
  const [syncing, setSyncing] = useState(false)
  const lastSyncAt: string | null = syncStatus.lastSyncAt
  const syncConflicts = useSyncConflicts()
  /* Categories register themselves with the normalize registry inside readCategories,
     and MUST run before the records are normalised below. */
  const [categoryList, setCategoryList] = useState<Category[]>(readCategories)
  const categoryListRef = useRef(categoryList)
  categoryListRef.current = categoryList
  const categoryToken = useRef<string | null | undefined>(undefined)
  const categoriesBlocked = useRef(false)
  if (categoryToken.current === undefined && !categoriesBlocked.current) {
    try {
      const raw = localStorage.getItem(CAT_KEY)
      categoryToken.current = raw
      if (raw !== null && !validCategories(JSON.parse(raw))) categoriesBlocked.current = true
    } catch { categoriesBlocked.current = true }
  }
  const persisted = useRef(readData()).current
  // Never replace a malformed existing registry with seed data. Track the exact
  // record we last observed/wrote so a stale tab cannot silently overwrite it.
  const dataToken = useRef<string | null | undefined>(undefined)
  // Unreadable category definitions make company normalization unsafe to persist.
  const dataBlocked = useRef(categoriesBlocked.current)
  if (dataToken.current === undefined && !dataBlocked.current) {
    try {
      dataToken.current = localStorage.getItem(DATA_KEY)
      if (dataToken.current !== null && !persisted) dataBlocked.current = true
    } catch { dataBlocked.current = true }
  }
  const [companies, setCompanies] = useState<Company[]>(
    () => (persisted?.companies ?? seedCompanies).map((c, i) => normalizeCompany(c, c?.id ?? `c-seed-${i}`)),
  )
  const [form, setForm] = useState<FormDef>(persisted?.form ?? seedForm)
  const [formVersionsRaw, setFormVersionsRaw] = useState<unknown>(persisted ? persisted.formVersions : [])
  const formVersionsRef = useRef(formVersionsRaw)
  formVersionsRef.current = formVersionsRaw
  const formVersions = useMemo(() => parseFormVersions(formVersionsRaw), [formVersionsRaw])
  const formRef = useRef(form)
  formRef.current = form
  const [fieldDefs, setFieldDefs] = useState<CustomFieldDef[]>(readFields)
  const fieldToken = useRef<string | null | undefined>(undefined)
  const fieldsBlocked = useRef(false)
  if (fieldToken.current === undefined && !fieldsBlocked.current) {
    try {
      const raw = localStorage.getItem(FIELD_KEY)
      fieldToken.current = raw
      if (raw !== null) {
        const parsed: unknown = JSON.parse(raw)
        if (!Array.isArray(parsed) || !parsed.length || parsed.some((d) => !d || typeof d.id !== 'string' || typeof d.key !== 'string')) fieldsBlocked.current = true
      }
    } catch { fieldsBlocked.current = true }
  }
  const fieldDefsRef = useRef(fieldDefs)
  fieldDefsRef.current = fieldDefs
  const companiesRef = useRef<Company[]>(companies)
  const lastPersistedCompanies = useRef<Company[]>(companies)
  useEffect(() => { companiesRef.current = companies }, [companies])
  /* State applied from another tab or device. The persist effect recognises it
     and does not write it back (no echo, no duplicate history entries). */
  const adopted = useRef<{ companies: Company[]; form: FormDef; formVersions: unknown } | null>(null)
  const markAdopted = (next: Company[], nextForm: FormDef, nextVersions: unknown) => {
    adopted.current = { companies: next, form: nextForm, formVersions: nextVersions }
  }
  /* Resolve `geocorp-media://` references (on load, and after records arrive
     from another tab/device) into displayable bytes. */
  const hydrateReferences = useCallback(() => {
    const referenceIds = new Set<string>()
    for (const company of companiesRef.current) {
      for (const photo of company.logo ? [...company.photos, company.logo] : company.photos) {
        const id = mediaRefId(photo.src)
        if (id) referenceIds.add(id)
      }
    }
    if (!referenceIds.size) return
    void Promise.all([...referenceIds].map(async (id) => [id, await getMedia(id)] as const))
      .then((pairs) => {
        const resolved = new Map(pairs.filter((pair): pair is [string, string] => Boolean(pair[1])))
        if (!resolved.size) return
        const swap = (photo: AttachedFile) => {
          const id = mediaRefId(photo.src)
          return id && resolved.has(id) ? { ...photo, src: resolved.get(id)! } : photo
        }
        let changed = false
        const next = companiesRef.current.map((company) => {
          const photos = company.photos.map(swap)
          const logo = company.logo ? swap(company.logo) : company.logo
          if (logo === company.logo && photos.every((photo, index) => photo === company.photos[index])) return company
          changed = true
          return { ...company, photos, logo }
        })
        if (!changed) return
        for (const id of resolved.keys()) trackMedia(id)
        // Storage already holds these references; hydration must not look like edits.
        const wasPersisted = lastPersistedCompanies.current === companiesRef.current
        if (wasPersisted) lastPersistedCompanies.current = next
        companiesRef.current = next
        if (wasPersisted) markAdopted(next, formRef.current, formVersionsRef.current)
        setCompanies(next)
      })
      .catch(() => { /* references remain until a later load can resolve them */ })
  }, [])
  /* Resolve photo references once per mount and migrate legacy inline images
     into the media store in the background, so the next save is small. */
  const mediaHydrated = useRef(false)
  useEffect(() => {
    if (mediaHydrated.current || dataBlocked.current) return
    mediaHydrated.current = true
    const inline: Pick<AttachedFile, 'id' | 'src'>[] = []
    for (const company of companiesRef.current) {
      for (const photo of company.logo ? [...company.photos, company.logo] : company.photos) {
        if (photo.src.startsWith('data:')) inline.push(photo)
      }
    }
    let cancelled = false
    hydrateReferences()
    /* Legacy registries keep bytes inline: move them into the media store and
       force one save so the registry text shrinks. Failed puts leave the bytes
       inline exactly as before. */
    if (inline.length) {
      void Promise.all(inline.map((photo) => rememberMedia(photo)))
        .then((results) => {
          if (cancelled || !results.some(Boolean)) return
          setCompanies((prev) => [...prev])
        })
        .catch(() => { /* inline fallback remains */ })
    }
    return () => { cancelled = true }
  }, [hydrateReferences])
  const [actor, setActor] = useState<Actor>(readActor)
  useEffect(() => subscribeSession(() => setActor(readActor())), [])
  const actorRef = useRef(actor)
  useEffect(() => { actorRef.current = actor }, [actor])
  const [roles, setRoles] = useState<RoleDef[]>(readRoles)
  const rolesRef = useRef(roles)
  rolesRef.current = roles
  const [notifications, setNotifications] = useState<NotificationItem[]>(() => {
    try {
      const raw = localStorage.getItem(NOTIFICATIONS_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as NotificationItem[]
        if (Array.isArray(parsed)) {
          // Remove only the four exact legacy sample notifications, not real events.
          const samples = new Map([
            ['n1', 'Conflict requires review'], ['n2', 'Import completed'],
            ['n3', 'Backup verified'], ['n4', 'Storage warning'],
          ])
          return parsed.filter((item) => samples.get(item.id) !== item.title)
        }
      }
    } catch {
      /* private mode — fall through to seeds */
    }
    // No synthetic backup, import or conflict events: only actual local events
    // should appear in the notification centre.
    return []
  })
  const adoptedNotifications = useRef<NotificationItem[] | null>(null)
  function adoptNotifications(raw: string | null) {
    try {
      const parsed: unknown = raw ? JSON.parse(raw) : []
      if (!Array.isArray(parsed) || !parsed.every((item) => item && typeof item.id === 'string')) return
      adoptedNotifications.current = parsed as NotificationItem[]
      setNotifications(parsed as NotificationItem[])
    } catch { /* unreadable foreign value: keep ours */ }
  }
  useEffect(() => {
    if (adoptedNotifications.current === notifications) { adoptedNotifications.current = null; return }
    try {
      localStorage.setItem(NOTIFICATIONS_KEY, JSON.stringify(notifications))
    } catch {
      /* storage unavailable — notifications stay in memory */
    }
  }, [notifications])

  const [pendingUsers, setPendingUsers] = useState(() => {
    try {
      return countPendingAccounts()
    } catch {
      return 0
    }
  })
  useEffect(() => subscribeAccounts(() => setPendingUsers(countPendingAccounts())), [])

  /* Follow the OS color scheme when requested (live listener). */
  const [systemTheme, setSystemTheme] = useState<Theme>(() =>
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark',
  )
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: light)')
    const onChange = (e: MediaQueryListEvent) => setSystemTheme(e.matches ? 'light' : 'dark')
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  const resolvedTheme: Theme = prefs.appearance.followSystem ? systemTheme : prefs.theme

  /* Theme + customization data attributes on <html>; portalled overlays inherit them too */
  useEffect(() => {
    const el = document.documentElement
    const a = prefs.appearance
    el.dataset.theme = resolvedTheme
    el.dataset.accent = a.accent
    el.dataset.radius = a.radius
    el.dataset.uiscale = a.uiscale
    el.dataset.motion = a.motion
    el.dataset.elevation = a.elevation
    if (a.contrast) el.dataset.contrast = 'high'
    else delete el.dataset.contrast
    el.dataset.touch = a.touch ? 'on' : 'off'
    el.dataset.uiButtons = prefs.interfaceDesign.buttonSize
    el.dataset.uiCards = prefs.interfaceDesign.cardSpacing
    el.dataset.uiTables = prefs.interfaceDesign.tableSpacing
    if (adoptedPrefs.current === prefs) { adoptedPrefs.current = null; return }
    try {
      let next = prefs
      const stored = localStorage.getItem(PREFS_KEY)
      if (!prefsBlocked.current && stored !== prefsToken.current) {
        // Changed in another tab/device: keep both sides' individual settings.
        const merged = mergeJsonObject(prefsToken.current ?? null, JSON.stringify(prefs), stored)
        const parsed = merged ? parsePrefs(merged) : null
        if (parsed) { prefsToken.current = stored; next = parsed }
      }
      if (prefsBlocked.current || localStorage.getItem(PREFS_KEY) !== prefsToken.current) {
        prefsBlocked.current = true
        toast(tx('settings.prefsStale', 'Preferences changed elsewhere or cannot be read. Reload before editing; no overwrite was made.'), 'warning')
        return
      }
      const serialized = JSON.stringify(next)
      localStorage.setItem(PREFS_KEY, serialized)
      prefsToken.current = serialized
      if (next !== prefs) { adoptedPrefs.current = next; prefsRef.current = next; setPrefs(next) }
    } catch {
      toast(tx('settings.prefsStorage', 'Preferences could not be saved on this device.'), 'error')
    }
  }, [prefs, resolvedTheme, toast])
  const adoptedPrefs = useRef<Prefs | null>(null)
  function adoptPrefs(raw: string | null) {
    if (raw === null || raw === prefsToken.current) return
    const parsed = parsePrefs(raw)
    if (!parsed) return
    prefsToken.current = raw
    prefsBlocked.current = false
    prefsRef.current = parsed
    adoptedPrefs.current = parsed
    setPrefs(parsed)
  }

  /* ------------------------------ synchronization ---------------------------- */
  const registrySaveStatusRef = useRef(registrySaveStatus)
  registrySaveStatusRef.current = registrySaveStatus
  /** Reuse in-memory objects for unchanged records (keeps decoded photos, avoids re-renders). */
  function preferExisting(list: Company[]): Company[] {
    const mine = new Map(companiesRef.current.map((company) => [company.id, company]))
    return list.map((company) => {
      const existing = mine.get(company.id)
      return existing && canonicalCompany(existing) === canonicalCompany(company) ? existing : company
    })
  }
  /** Three-way merge of this tab's unsaved registry with a newer stored one. */
  function reconcileRegistry(theirsRaw: string | null, oursRaw: string): RegistryData | null {
    const theirs = parseRegistryValue(theirsRaw)
    const result = theirs ? mergeRegistry(dataToken.current ?? null, oursRaw, theirsRaw) : undefined
    const merged = result ? parseRegistryValue(result.value) : null
    if (!theirs || !result || !merged) return null
    recordSyncConflicts(result.conflicts.map((conflict) => ({
      recordId: conflict.id,
      name: conflict.kept.name || conflict.discarded.name || conflict.id,
      keptUpdatedAt: conflict.kept.updatedAt,
      discarded: conflict.discarded,
      discardedUpdatedAt: conflict.discarded.updatedAt,
      discardedFrom: conflict.keptSide === 'ours' ? 'other-device' as const : 'this-device' as const,
    })))
    // From now on this tab builds on the stored value; history records only our part.
    dataToken.current = theirsRaw
    lastPersistedCompanies.current = theirs.companies
    return { ...merged, companies: preferExisting(merged.companies) }
  }
  function adoptCategories(raw: string | null): boolean {
    try {
      if (raw === null || raw === categoryToken.current) return raw === categoryToken.current
      const parsed: unknown = JSON.parse(raw)
      if (!validCategories(parsed)) return false
      for (const item of parsed) {
        registerCategoryId(item.id)
        const seed = TAXONOMY_CATEGORIES.find((cat) => cat.id === item.id)
        if (!seed || seed.name !== item.name || (seed.description ?? '') !== (item.description ?? '')) markCategoryCustomized(item.id)
        else unmarkCategoryCustomized(item.id)
      }
      categoryToken.current = raw
      categoriesBlocked.current = false
      categoryListRef.current = parsed
      setCategoryList(parsed)
      return true
    } catch { return false }
  }
  /** Apply records saved by another tab/device, merging with any unsaved local change. */
  function adoptRegistry(raw: string | null) {
    if (raw === dataToken.current || categoriesBlocked.current) return
    const theirs = parseRegistryValue(raw)
    if (!theirs) {
      if (raw !== null) { dataBlocked.current = true; setRegistrySaveStatus('conflict') }
      return
    }
    const oursRaw = serializeRegistry(companiesRef.current, formRef.current, formVersionsRef.current)
    const pendingLocal = !dataBlocked.current && oursRaw !== dataToken.current
    let next: RegistryData
    if (!pendingLocal) {
      next = { ...theirs, companies: preferExisting(theirs.companies) }
      dataToken.current = raw
      lastPersistedCompanies.current = next.companies
      markAdopted(next.companies, theirs.form, theirs.formVersions)
      setRegistrySaveStatus('saved')
    } else {
      const merged = reconcileRegistry(raw, oursRaw)
      if (!merged) { dataBlocked.current = true; setRegistrySaveStatus('conflict'); return }
      next = merged // not marked: the persist effect saves the merged result
    }
    dataBlocked.current = false
    companiesRef.current = next.companies
    formRef.current = next.form
    formVersionsRef.current = next.formVersions
    setCompanies(next.companies)
    setForm(next.form)
    setFormVersionsRaw(next.formVersions)
    hydrateReferences()
  }
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      const key = event.key
      if (key === null) return
      let raw: string | null
      try { raw = localStorage.getItem(key) } catch { return }
      if (key === DATA_KEY) adoptRegistry(raw)
      else if (key === CAT_KEY) adoptCategories(raw)
      else if (key === FIELD_KEY) adoptFields(raw)
      else if (key === PREFS_KEY) adoptPrefs(raw)
      else if (key === NOTIFICATIONS_KEY) adoptNotifications(raw)
      else if (key === ROLES_KEY) setRoles(readRoles())
    }
    // The volume came back after being unreachable: save what could not be saved.
    const onRecovered = () => { if (registrySaveStatusRef.current === 'failed') setRegistryRetry((value) => value + 1) }
    window.addEventListener('storage', onStorage)
    window.addEventListener('geocorp:volume-recovered', onRecovered)
    return () => { window.removeEventListener('storage', onStorage); window.removeEventListener('geocorp:volume-recovered', onRecovered) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const applied = adopted.current
    if (applied && applied.companies === companies && applied.form === form && applied.formVersions === formVersionsRaw) {
      // Arrived from another tab/device and is already stored: nothing to write.
      adopted.current = null
      lastPersistedCompanies.current = companies
      if (!dataBlocked.current) setRegistrySaveStatus('saved')
      return
    }
    try {
      // Record a change only after the local registry write succeeds. Events contain
      // no field values or credentials. Historical activity before installation is unknown.
      if (!dataBlocked.current && !categoriesBlocked.current && localStorage.getItem(CAT_KEY) !== categoryToken.current) adoptCategories(localStorage.getItem(CAT_KEY))
      let toWrite = { companies, form, formVersions: formVersionsRaw }
      if (!dataBlocked.current && !categoriesBlocked.current && localStorage.getItem(DATA_KEY) !== dataToken.current) {
        // Another tab or device saved in the meantime: merge instead of refusing.
        const merged = reconcileRegistry(localStorage.getItem(DATA_KEY), serializeRegistry(companies, form, formVersionsRaw))
        if (merged) toWrite = merged
      }
      if (dataBlocked.current || categoriesBlocked.current || localStorage.getItem(CAT_KEY) !== categoryToken.current || localStorage.getItem(DATA_KEY) !== dataToken.current) {
        dataBlocked.current = true
        setRegistrySaveStatus('conflict')
        toast(tx('forms.registryStale', 'Local registry changed elsewhere or is unreadable. Reload before editing; no overwrite was made.'), 'warning')
        return
      }
      const serialized = serializeRegistry(toWrite.companies, toWrite.form, toWrite.formVersions)
      localStorage.setItem(DATA_KEY, serialized)
      dataToken.current = serialized
      setRegistrySaveStatus('saved')
      if (toWrite.companies !== companies || toWrite.form !== form || toWrite.formVersions !== formVersionsRaw) {
        // The merged result is what is stored now; show it without writing again.
        companiesRef.current = toWrite.companies
        formRef.current = toWrite.form
        formVersionsRef.current = toWrite.formVersions
        markAdopted(toWrite.companies, toWrite.form, toWrite.formVersions)
        setCompanies(toWrite.companies); setForm(toWrite.form); setFormVersionsRaw(toWrite.formVersions)
      }
      const old = new Map(lastPersistedCompanies.current.map((c) => [c.id, c]))
      const current = new Map(toWrite.companies.map((c) => [c.id, c]))
      const events: LocalAuditEvent[] = []
      const add = (company: Company, action: LocalAuditAction) => events.push({
        id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        at: new Date().toISOString(), actor: actorRef.current.name, action,
        companyId: company.id, companyName: company.name,
      })
      for (const company of toWrite.companies) {
        const previous = old.get(company.id)
        if (!previous) add(company, 'created')
        else if (JSON.stringify(previous) !== JSON.stringify(company)) {
          add(company, !previous.archived && company.archived ? 'archived' : previous.archived && !company.archived ? 'restored' : 'updated')
        }
      }
      for (const previous of lastPersistedCompanies.current) if (!current.has(previous.id)) add(previous, 'removed')
      lastPersistedCompanies.current = toWrite.companies
      // Photos no record (or set-aside conflict copy) references are removed from the media store.
      releaseUnusedMedia(referencedMediaIds([...toWrite.companies, ...readSyncConflicts().map((conflict) => conflict.discarded)]))
      if (!appendLocalAudit(events)) toast(tx('audit.localSaveFailed', 'Local history could not be saved. Registry changes may not appear in the history.'), 'warning')
    } catch {
      // The current UI may contain edits not yet committed; keep a persistent warning.
      setRegistrySaveStatus('failed')
    }
  }, [companies, form, formVersionsRaw, toast, registryRetry])

  const adoptedFields = useRef<CustomFieldDef[] | null>(null)
  function adoptFields(raw: string | null) {
    if (raw === fieldToken.current) return
    const parsed = parseFieldDefs(raw)
    if (!parsed) return
    fieldToken.current = raw
    fieldsBlocked.current = false
    fieldDefsRef.current = parsed
    adoptedFields.current = parsed
    setFieldDefs(parsed)
  }
  useEffect(() => {
    if (adoptedFields.current === fieldDefs) { adoptedFields.current = null; return }
    try {
      let next = fieldDefs
      const stored = localStorage.getItem(FIELD_KEY)
      if (!fieldsBlocked.current && stored !== fieldToken.current) {
        // Changed in another tab/device: merge field by field instead of refusing.
        const merged = mergeJsonList(fieldToken.current ?? null, JSON.stringify(fieldDefs), stored)
        const parsed = merged ? parseFieldDefs(merged) : null
        if (parsed) { fieldToken.current = stored; next = parsed }
      }
      if (fieldsBlocked.current || localStorage.getItem(FIELD_KEY) !== fieldToken.current) {
        fieldsBlocked.current = true
        toast(tx('fields.storageStale', 'Field definitions changed elsewhere or cannot be read. Reload before editing; no overwrite was made.'), 'warning')
        return
      }
      const serialized = JSON.stringify(next)
      localStorage.setItem(FIELD_KEY, serialized)
      fieldToken.current = serialized
      if (next !== fieldDefs) { adoptedFields.current = next; fieldDefsRef.current = next; setFieldDefs(next) }
    } catch {
      toast(tx('fields.storageFailed', 'Field definitions could not be saved on this device.'), 'error')
    }
  }, [fieldDefs, toast])

  useEffect(() => {
    const on = () => setOnlineState(true)
    const off = () => setOnlineState(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])

  const setTheme = useCallback((theme: Theme) => setPrefs((p) => ({ ...p, theme })), [])
  const toggleTheme = useCallback(
    () => setPrefs((p) => ({ ...p, theme: p.theme === 'dark' ? 'light' : 'dark' })),
    [],
  )
  const setSidebarCollapsed = useCallback(
    (sidebarCollapsed: boolean) => setPrefs((p) => ({ ...p, sidebarCollapsed })),
    [],
  )
  const setDensity = useCallback(
    (density: Prefs['density']) => setPrefs((p) => ({ ...p, density })),
    [],
  )
  const setFormLayout = useCallback(
    (patch: Partial<FormLayout>) => setPrefs((p) => ({ ...p, formLayout: { ...p.formLayout, ...patch } })),
    [],
  )
  const setAppearance = useCallback(
    (patch: Partial<AppearanceSettings>) => setPrefs((p) => ({ ...p, appearance: { ...p.appearance, ...patch } })),
    [],
  )


  const knownCategoryIds = useMemo(() => new Set(categoryList.map((c) => c.id)), [categoryList])

  const saveCategories = useCallback((next: Category[], expected: Category[]): CategorySaveResult => {
    if (!getSession() || !permissionsFor(readActor(), rolesRef.current).has('settings.categories.manage')) return { ok: false, reason: 'denied' }
    if (!validCategories(next) || new Set(next.map((item) => item.name.trim().toLocaleLowerCase())).size !== next.length) return { ok: false, reason: 'invalid' }
    const current = categoryListRef.current
    if (JSON.stringify(categoryData(current)) !== JSON.stringify(categoryData(expected))) return { ok: false, reason: 'stale' }
    const ids = new Set(next.map((item) => item.id))
    const removed = current.filter((item) => !ids.has(item.id))
    if (removed.some((item) => companiesRef.current.some((company) => company.categoryId === item.id))) return { ok: false, reason: 'inUse' }
    try {
      if (categoriesBlocked.current || localStorage.getItem(CAT_KEY) !== categoryToken.current) return { ok: false, reason: 'stale' }
      // Deleting a category also depends on the company registry not changing elsewhere.
      if (removed.length && (dataBlocked.current || localStorage.getItem(DATA_KEY) !== dataToken.current)) return { ok: false, reason: 'stale' }
      const clean = next.map((item) => ({ ...item, name: item.name.trim(), count: 0 }))
      const serialized = JSON.stringify(clean)
      localStorage.setItem(CAT_KEY, serialized)
      categoryToken.current = serialized
      categoryListRef.current = clean
      for (const item of removed) { unregisterCategoryId(item.id); unmarkCategoryCustomized(item.id) }
      for (const item of clean) {
        registerCategoryId(item.id)
        const seed = TAXONOMY_CATEGORIES.find((cat) => cat.id === item.id)
        if (!seed || seed.name !== item.name || (seed.description ?? '') !== (item.description ?? '')) markCategoryCustomized(item.id)
        else unmarkCategoryCustomized(item.id)
      }
      setCategoryList(clean)
      return { ok: true }
    } catch { return { ok: false, reason: 'storage' } }
  }, [])

  const updateCompany = useCallback((id: string, patch: Partial<Company>) => {
    setCompanies((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c
        const next = { ...c, ...patch }
        if (patch.categoryId !== undefined && !knownCategoryIds.has(patch.categoryId)) next.categoryId = c.categoryId
        if (patch.statusId !== undefined && !STATUS_IDS.has(patch.statusId)) next.statusId = c.statusId
        return { ...next, updatedAt: new Date().toISOString(), syncState: 'pending' }
      }),
    )
  }, [knownCategoryIds])

  // Document edits need an explicit durability result: do not claim success or
  // mutate state if browser storage rejects the entire updated registry.
  const saveCompanyDocuments = useCallback((id: string, change: { add: AttachedFile } | { removeId: string }): boolean => {
    if (!getSession() || !permissionsFor(readActor(), rolesRef.current).has('companies.edit')) return false
    const current = companiesRef.current
    const company = current.find((item) => item.id === id)
    if (!company) return false
    if ('add' in change) {
      const bytes = documentBytes(change.add.src)
      if (!bytes || !bytes.length || bytes.length > MAX_DOCUMENT_BYTES || company.documents.length >= MAX_DOCUMENTS || documentTotalBytes(company.documents) + bytes.length > MAX_DOCUMENT_TOTAL) return false
    }
    const documents = 'add' in change ? [...company.documents, change.add] : company.documents.filter((item) => item.id !== change.removeId)
    const next = current.map((item) => item.id === id ? { ...item, documents, updatedAt: new Date().toISOString(), syncState: 'pending' as const } : item)
    try {
      if (dataBlocked.current || categoriesBlocked.current || localStorage.getItem(CAT_KEY) !== categoryToken.current || localStorage.getItem(DATA_KEY) !== dataToken.current) return false
      const serialized = serializeRegistry(next, formRef.current, formVersionsRef.current)
      localStorage.setItem(DATA_KEY, serialized)
      dataToken.current = serialized
    } catch { return false }
    companiesRef.current = next
    setCompanies(next)
    return true
  }, [])

  // Commit definition and snapshots in one localStorage record. A failed write
  // does not change in-memory state, and unreadable history is never replaced.
  const commitFormVersion = useCallback((draft: FormDef, restoredFrom?: number): FormVersionResult => {
    const acting = readActor()
    if (!getSession() || !permissionsFor(acting, rolesRef.current).has('forms.publish')) return { ok: false, reason: 'denied' }
    const current = formRef.current
    const history = parseFormVersions(formVersionsRef.current)
    if (!history || !validForm(current) || !validForm(draft) || draft.id !== current.id) return { ok: false, reason: 'invalid' }
    if (restoredFrom === undefined && draft.version !== current.version) return { ok: false, reason: 'stale' }
    const currentSnapshot = history.find((item) => item.form.version === current.version)
    if (currentSnapshot && JSON.stringify(currentSnapshot.form) !== JSON.stringify(current)) return { ok: false, reason: 'invalid' }
    try {
      const raw = localStorage.getItem(DATA_KEY)
      if (dataBlocked.current || categoriesBlocked.current || localStorage.getItem(CAT_KEY) !== categoryToken.current || !raw || raw !== dataToken.current) return { ok: false, reason: 'stale' }
      {
        const stored = JSON.parse(raw) as { companies?: Company[]; form?: FormDef; formVersions?: unknown }
        if (JSON.stringify(stored.form) !== JSON.stringify(current) ||
            JSON.stringify(stored.formVersions === undefined ? [] : stored.formVersions) !== JSON.stringify(formVersionsRef.current) ||
            !registryCompaniesEqual(stored.companies, companiesRef.current)) return { ok: false, reason: 'stale' }
      }
      const baseline: FormVersionSnapshot[] = history.some((v) => v.form.version === current.version) ? [] : [
        { form: current, actor: '', recordedAt: current.updatedAt, action: 'baseline' },
      ]
      const nextVersion = Math.max(current.version, ...history.map((v) => v.form.version)) + 1
      if (!Number.isSafeInteger(nextVersion)) return { ok: false, reason: 'invalid' }
      const next: FormDef = { ...draft, version: nextVersion, status: 'published', updatedAt: new Date().toISOString() }
      const snapshot: FormVersionSnapshot = { form: next, actor: acting.name, recordedAt: next.updatedAt,
        action: restoredFrom === undefined ? 'published' : 'restored', ...(restoredFrom === undefined ? {} : { restoredFrom }) }
      const nextVersions = [...history, ...baseline, snapshot]
      const serialized = serializeRegistry(companiesRef.current, next, nextVersions)
      localStorage.setItem(DATA_KEY, serialized)
      dataToken.current = serialized
      formRef.current = next
      formVersionsRef.current = nextVersions
      setForm(next)
      setFormVersionsRaw(nextVersions)
      return { ok: true, form: next }
    } catch { return { ok: false, reason: 'storage' } }
  }, [])
  const publishForm = useCallback((draft: FormDef) => commitFormVersion(draft), [commitFormVersion])
  const restoreFormVersion = useCallback((version: number): FormVersionResult => {
    const snapshot = parseFormVersions(formVersionsRef.current)?.find((item) => item.form.version === version)
    if (!snapshot) return { ok: false, reason: 'invalid' }
    return commitFormVersion(snapshot.form, version)
  }, [commitFormVersion])

  const pushNotification = useCallback((draft: { title: string; body: string; action?: NotificationAction; audience?: 'admin' }) => {
    setNotifications((prev) => [
      { id: `n-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, at: new Date().toISOString(), read: false, ...draft },
      ...prev,
    ])
  }, [])

  const createCompany = useCallback((input: Partial<Company>, opts?: { silent?: boolean }) => {
    const actorSnapshot = actorRef.current
    const id = newCompanyId()
    const company = makeCompany(input, actorSnapshot, id)
    setCompanies((prev) => [company, ...prev])
    /* Alert administrators that a record was added — includes who and when.
       Bulk imports pass { silent: true } so a 30-row import doesn't post 30 alerts. */
    if (!opts?.silent) try {
      const lang = currentLang()
      const locale = lang === 'ar' ? 'ar' : 'en-GB'
      const stamp = new Date().toLocaleString(locale, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
      const shortName = (input.name || 'Untitled company').trim()
      pushNotification({
        title: translate(lang, 'notif.companyAddedTitle', { name: shortName }, `Company added — ${shortName}`),
        body: translate(lang, 'notif.companyAddedBody', { actor: actorSnapshot.name, name: shortName, date: stamp }, `${actorSnapshot.name} added ${shortName} on ${stamp}.`),
        action: { kind: 'company-added', companyId: id, name: shortName },
        audience: 'admin',
      })
    } catch {
      /* i18n unavailable — skip the notification rather than break creation */
    }
    return company
  }, [pushNotification])

  // Imports build their entire result first, then commit one registry value. A
  // quota error or stale tab must never be reported as a successful import.
  const commitCompanyImport = useCallback((operations: CompanyImportOperation[], expected: Company[]): ImportCommitResult => {
    const acting = readActor()
    if (!getSession() || !permissionsFor(acting, rolesRef.current).has('data.import')) return { ok: false, reason: 'denied' }
    const current = companiesRef.current
    if (JSON.stringify(current) !== JSON.stringify(expected)) return { ok: false, reason: 'stale' }
    if (!operations.length) return { ok: false, reason: 'invalid' }
    let next = [...current]
    try {
      for (const op of operations) {
        if (typeof op.input.name !== 'string' || !op.input.name.trim() || !op.input.city?.trim() || (op.input.categoryId !== undefined && !knownCategoryIds.has(op.input.categoryId)) || (op.input.statusId !== undefined && !STATUS_IDS.has(op.input.statusId))) return { ok: false, reason: 'invalid' }
        let candidate: Company
        let index = -1
        if (op.kind === 'update') {
          index = next.findIndex((company) => company.id === op.id)
          if (index < 0) return { ok: false, reason: 'stale' }
          candidate = { ...next[index], ...op.input, id: op.id, updatedAt: new Date().toISOString(), syncState: 'pending' }
        } else {
          const id = newCompanyId()
          if (next.some((company) => company.id === id)) return { ok: false, reason: 'invalid' }
          candidate = makeCompany(op.input, acting, id)
        }
        if (op.naming?.enabled && op.importedPhotoIds?.length) {
          const ids = new Set(op.importedPhotoIds)
          const incoming = candidate.photos.filter((photo) => ids.has(photo.id))
          const renamed = renameImportedImages(incoming, candidate, op.naming, fieldDefsRef.current, categoryListRef.current)
          const byId = new Map(renamed.map((photo) => [photo.id, photo]))
          candidate = { ...candidate, photos: candidate.photos.map((photo) => byId.get(photo.id) ?? photo), logo: candidate.logo ? byId.get(candidate.logo.id) ?? candidate.logo : candidate.logo }
        }
        if (index >= 0) next[index] = candidate
        else next = [candidate, ...next]
      }
    } catch { return { ok: false, reason: 'naming' } }
    try {
      const raw = localStorage.getItem(DATA_KEY)
      if (dataBlocked.current || categoriesBlocked.current || localStorage.getItem(CAT_KEY) !== categoryToken.current || raw !== dataToken.current || !raw) return { ok: false, reason: 'stale' }
      const stored = JSON.parse(raw) as { companies?: Company[]; form?: FormDef; formVersions?: unknown }
      if (!registryCompaniesEqual(stored.companies, current) || JSON.stringify(stored.form) !== JSON.stringify(formRef.current) || JSON.stringify(stored.formVersions ?? []) !== JSON.stringify(formVersionsRef.current ?? [])) return { ok: false, reason: 'stale' }
      const serialized = serializeRegistry(next, formRef.current, formVersionsRef.current)
      localStorage.setItem(DATA_KEY, serialized)
      dataToken.current = serialized
    } catch { return { ok: false, reason: 'storage' } }
    companiesRef.current = next
    setCompanies(next)
    return { ok: true }
  }, [knownCategoryIds])

  // A company form save must reach storage before reporting success or closing.
  // Check the registry token and the opened record to avoid overwriting another tab
  // or a newer edit in this tab. This is local best effort, not server locking.
  const saveCompanyForm = useCallback((input: Partial<Company>, expected?: { id: string; snapshot: string }): CompanySaveResult => {
    const acting = readActor()
    const permission = expected ? 'companies.edit' : 'companies.create'
    if (!getSession() || !permissionsFor(acting, rolesRef.current).has(permission)) return { ok: false, reason: 'denied' }
    if (typeof input.name !== 'string' || !input.name.trim()) return { ok: false, reason: 'invalid' }
    const current = companiesRef.current
    const existing = expected ? current.find((item) => item.id === expected.id) : undefined
    if (expected && (!existing || JSON.stringify(existing) !== expected.snapshot)) return { ok: false, reason: 'stale' }
    let result: Company
    if (existing) {
      if ((input.categoryId !== undefined && !knownCategoryIds.has(input.categoryId)) || (input.statusId !== undefined && !STATUS_IDS.has(input.statusId))) return { ok: false, reason: 'invalid' }
      result = { ...existing, ...input, id: existing.id, updatedAt: new Date().toISOString(), syncState: 'pending' }
    } else {
      const id = newCompanyId()
      result = makeCompany(input, acting, id)
    }
    const next = existing ? current.map((item) => item.id === existing.id ? result : item) : [result, ...current]
    try {
      const raw = localStorage.getItem(DATA_KEY)
      if (dataBlocked.current || categoriesBlocked.current || localStorage.getItem(CAT_KEY) !== categoryToken.current || raw !== dataToken.current || !raw) return { ok: false, reason: 'stale' }
      const stored = JSON.parse(raw) as { companies?: Company[]; form?: FormDef; formVersions?: unknown }
      if (!registryCompaniesEqual(stored.companies, current) || JSON.stringify(stored.form) !== JSON.stringify(formRef.current) || JSON.stringify(stored.formVersions ?? []) !== JSON.stringify(formVersionsRef.current ?? [])) return { ok: false, reason: 'stale' }
      const serialized = serializeRegistry(next, formRef.current, formVersionsRef.current)
      localStorage.setItem(DATA_KEY, serialized)
      dataToken.current = serialized
    } catch { return { ok: false, reason: 'storage' } }
    companiesRef.current = next
    setCompanies(next)
    if (!existing) {
      const lang = currentLang()
      const locale = lang === 'ar' ? 'ar' : 'en-GB'
      const stamp = new Date().toLocaleString(locale, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
      pushNotification({
        title: translate(lang, 'notif.companyAddedTitle', { name: result.name }, `Company added — ${result.name}`),
        body: translate(lang, 'notif.companyAddedBody', { actor: acting.name, name: result.name, date: stamp }, `${acting.name} added ${result.name} on ${stamp}.`),
        action: { kind: 'company-added', companyId: result.id, name: result.name }, audience: 'admin',
      })
    }
    return { ok: true, company: result }
  }, [knownCategoryIds, pushNotification])

  const restoreCompanies = useCallback((snapshot: Company[]) => {
    setCompanies(() => snapshot)
  }, [])

  const addPhoto = useCallback((id: string, attached: AttachedFile) => {
    setCompanies((prev) =>
      prev.map((c) =>
        c.id === id
          ? { ...c, photos: [...c.photos, attached], updatedAt: new Date().toISOString() }
          : c,
      ),
    )
  }, [])

  const removePhoto = useCallback((id: string, photoId: string) => {
    setCompanies((prev) =>
      prev.map((c) =>
        c.id === id
          ? { ...c, photos: c.photos.filter((p) => p.id !== photoId), updatedAt: new Date().toISOString() }
          : c,
      ),
    )
  }, [])

  const archiveCompany = useCallback((id: string) => {
    setCompanies((prev) =>
      prev.map((c) => (c.id === id ? { ...c, archived: true, updatedAt: new Date().toISOString() } : c)),
    )
  }, [])

  const restoreCompany = useCallback((id: string) => {
    setCompanies((prev) =>
      prev.map((c) => (c.id === id ? { ...c, archived: false, updatedAt: new Date().toISOString() } : c)),
    )
  }, [])

  /** Checked archive mutations: never report deletion/restoration before storage commits. */
  const commitArchiveAction = useCallback((targets: { id: string; snapshot: string }[], mode: 'delete' | 'restore'): ArchiveActionResult => {
    const permission = mode === 'delete' ? 'companies.delete' : 'companies.archive'
    if (!getSession() || !permissionsFor(readActor(), rolesRef.current).has(permission)) return { ok: false, reason: 'denied' }
    if (!targets.length || new Set(targets.map((target) => target.id)).size !== targets.length) return { ok: false, reason: 'invalid' }
    const current = companiesRef.current
    for (const target of targets) {
      const company = current.find((item) => item.id === target.id)
      if (!company || !company.archived || JSON.stringify(company) !== target.snapshot) return { ok: false, reason: 'stale' }
    }
    const ids = new Set(targets.map((target) => target.id))
    const now = new Date().toISOString()
    const next = mode === 'delete' ? current.filter((company) => !ids.has(company.id))
      : current.map((company) => ids.has(company.id) ? { ...company, archived: false, updatedAt: now, syncState: 'pending' as const } : company)
    try {
      const raw = localStorage.getItem(DATA_KEY)
      if (dataBlocked.current || categoriesBlocked.current || localStorage.getItem(CAT_KEY) !== categoryToken.current || raw !== dataToken.current || !raw) return { ok: false, reason: 'stale' }
      const stored = JSON.parse(raw) as { companies?: Company[]; form?: FormDef; formVersions?: unknown }
      if (!registryCompaniesEqual(stored.companies, current) || JSON.stringify(stored.form) !== JSON.stringify(formRef.current) || JSON.stringify(stored.formVersions ?? []) !== JSON.stringify(formVersionsRef.current ?? [])) return { ok: false, reason: 'stale' }
      const serialized = serializeRegistry(next, formRef.current, formVersionsRef.current)
      localStorage.setItem(DATA_KEY, serialized)
      dataToken.current = serialized
    } catch { return { ok: false, reason: 'storage' } }
    companiesRef.current = next
    setCompanies(next)
    return { ok: true, count: targets.length }
  }, [])

  const duplicateCompany = useCallback((id: string) => {
    setCompanies((prev) => {
      const src = prev.find((c) => c.id === id)
      if (!src) return prev
      const copy: Company = {
        ...src,
        id: newCompanyId(),
        name: `${src.name} (copy)`,
        createdBy: actorRef.current.name,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        syncState: 'pending',
      }
      return [copy, ...prev]
    })
  }, [])

  const clearNotification = useCallback((id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id || ((n.audience === 'admin' || n.action?.kind === 'account-approval') && getSession()?.roleId !== 'admin')))
  }, [])

  const markAllRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })))
  }, [])

  /**
   * Administrator decision from the bell notification (or the Users screen).
   * Flips the account status, resolves every notification pointing at the
   * account and pushes a short result notification so the trail stays auditable.
   */
  const reviewAccount = useCallback((accountId: string, decision: 'approve' | 'reject') => {
    let reviewed
    try { reviewed = decision === 'approve' ? approveAccount(accountId) : rejectAccount(accountId) } catch { return { ok: false } }
    if (!reviewed) return { ok: false }
    setNotifications((prev) => [
      {
        id: `n-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        at: new Date().toISOString(),
        read: false,
        audience: 'admin',
        title: decision === 'approve'
          ? tx('notif.accountApprovedTitle', 'Account approved')
          : tx('notif.accountRejectedTitle', 'Registration rejected'),
        body: decision === 'approve'
          ? tx('notif.accountApprovedBody', '{name} can now sign in.', { name: reviewed.name })
          : tx('notif.accountRejectedBody', '{name} was not granted access.', { name: reviewed.name }),
      },
      ...prev.map((n) => (n.action?.kind === 'account-approval' && n.action.accountId === accountId ? { ...n, audience: 'admin' as const, read: true, action: undefined } : n)),
    ])
    return { ok: true, name: reviewed.name }
  }, [])

  /* ---------------------------- Field definitions --------------------------- */
  const addField = useCallback((draft: FieldDraft) => {
    setFieldDefs((prev) => [...prev, makeField(draft, prev)])
  }, [])

  const updateField = useCallback((id: string, patch: Partial<CustomFieldDef>) => {
    setFieldDefs((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch, id: d.id, builtin: d.builtin } : d)))
  }, [])

  /**
   * Removing a field drops its definition, so it stops appearing on company
   * forms — but values already saved on records are kept, so nothing a user
   * entered is lost. Any field can be removed; re-adding a field under the
   * same name restores its saved values.
   */
  const removeField = useCallback((id: string) => {
    setFieldDefs((prev) => {
      const def = prev.find((d) => d.id === id)
      if (!def) return prev
      return prev.filter((d) => d.id !== id)
    })
  }, [])

  const reorderField = useCallback((id: string, delta: number) => {
    setFieldDefs((prev) => moveField(prev, id, delta))
  }, [])

  const addOption = useCallback((fieldId: string, option: string) => {
    setFieldDefs((prev) => prev.map((d) => (d.id === fieldId ? withOption(d, option) : d)))
  }, [])

  const removeOption = useCallback((fieldId: string, option: string) => {
    setFieldDefs((prev) => prev.map((d) => (d.id === fieldId ? withoutOption(d, option) : d)))
  }, [])

  // Apply the manager draft in one checked write; never delete saved company values.
  const applyFieldDraft = useCallback((baseline: CustomFieldDef[], draft: CustomFieldDef[]): FieldDraftResult => {
    if (!getSession()) return { ok: false, reason: 'denied' }
    const permissions = permissionsFor(readActor(), rolesRef.current)
    if (JSON.stringify(fieldDefsRef.current) !== JSON.stringify(baseline)) return { ok: false, reason: 'stale' }
    const previous = new Map(baseline.map((d) => [d.id, d]))
    const nextIds = new Set(draft.map((d) => d.id))
    const nextKeys = new Set(draft.map((d) => d.key))
    if (!draft.length || nextIds.size !== draft.length || nextKeys.size !== draft.length) return { ok: false, reason: 'invalid' }
    if (baseline.some((d) => d.key === 'name' && !nextIds.has(d.id))) return { ok: false, reason: 'invalid' }
    const added = draft.filter((d) => !previous.has(d.id))
    const removed = baseline.filter((d) => !nextIds.has(d.id))
    if (added.some((d) => d.target !== 'custom' || d.builtin)) return { ok: false, reason: 'invalid' }
    if (draft.some((d) => { const old = previous.get(d.id); return old && (old.key !== d.key || old.target !== d.target || old.builtin !== d.builtin) })) return { ok: false, reason: 'invalid' }
    if (added.length && !permissions.has('fields.create')) return { ok: false, reason: 'denied' }
    if (removed.length && !permissions.has('fields.remove')) return { ok: false, reason: 'denied' }
    const oldSurviving = baseline.filter((d) => nextIds.has(d.id))
    const newExisting = draft.filter((d) => previous.has(d.id))
    if (JSON.stringify(oldSurviving) !== JSON.stringify(newExisting) && !permissions.has('fields.edit')) return { ok: false, reason: 'denied' }
    const names = new Set<string>()
    for (const d of draft) {
      const label = d.label.trim().toLowerCase()
      if (!label || names.has(label)) return { ok: false, reason: 'invalid' }
      names.add(label)
    }
    const next = draft.map((d) => ({ ...d, ...(d.key === 'name' ? { hidden: false, required: true } : {}), ...((d.private || d.type === 'password' || previous.get(d.id)?.private || previous.get(d.id)?.type === 'password') ? { private: true } : {}) }))
    try {
      const raw = localStorage.getItem(FIELD_KEY)
      if (fieldsBlocked.current || raw !== fieldToken.current || raw !== JSON.stringify(baseline)) return { ok: false, reason: 'stale' }
      const serialized = JSON.stringify(next)
      localStorage.setItem(FIELD_KEY, serialized)
      fieldToken.current = serialized
    } catch { return { ok: false, reason: 'storage' } }
    fieldDefsRef.current = next
    setFieldDefs(next)
    return { ok: true, fields: next }
  }, [])

  // Commit the designer's presentation-only changes. Never replace storage keys,
  // types, options or field membership from a stale draft.
  const applyFieldDesign = useCallback((draft: CustomFieldDef[]) => {
    if (!permissionsFor(actor, roles).has('fields.edit')) return
    setFieldDefs((current) => mergeFieldDesign(current, draft))
  }, [actor, roles])

  const setFieldHidden = useCallback((id: string, hidden: boolean) => {
    setFieldDefs((prev) => prev.map((d) => (d.id === id ? { ...d, hidden } : d)))
  }, [])

  const applyInterfaceDesign = useCallback((design: InterfaceDesign): { ok: true } | { ok: false; reason: 'denied' | 'stale' | 'storage' } => {
    if (!getSession() || !permissionsFor(readActor(), rolesRef.current).has('settings.organization.manage')) return { ok: false, reason: 'denied' }
    const next = { ...prefsRef.current, interfaceDesign: normalizeInterfaceDesign(design) }
    try {
      if (prefsBlocked.current || localStorage.getItem(PREFS_KEY) !== prefsToken.current) return { ok: false, reason: 'stale' }
      const serialized = JSON.stringify(next)
      localStorage.setItem(PREFS_KEY, serialized)
      prefsToken.current = serialized
    } catch { return { ok: false, reason: 'storage' } }
    prefsRef.current = next
    setPrefs(next)
    return { ok: true }
  }, [])

  const syncingRef = useRef(false)
  const syncNow = useCallback(async () => {
    if (syncingRef.current) return
    syncingRef.current = true
    setSyncing(true)
    try {
      if (registrySaveStatusRef.current === 'failed') setRegistryRetry((value) => value + 1)
      const changed = await pullFromVolume()
      const status = getSyncStatus()
      if (status.mode === 'browser') {
        toast(tx('sync.browserOnlyNow', 'This browser keeps its open tabs in sync automatically. To sync between devices, start the project volume (npm run dev or Start-GeoCorp-Volume).'), 'info')
      } else if (status.state === 'offline' || status.state === 'failed') {
        toast(tx('sync.offlineNow', 'The project volume is unreachable. Changes are not being saved; GeoCorp keeps retrying automatically.'), 'error')
      } else {
        toast(changed ? tx('sync.pulledChanges', 'Up to date — changes from other devices were applied.') : tx('sync.upToDate', 'Up to date. Every change is saved to the project volume.'), 'success')
      }
    } finally {
      syncingRef.current = false
      setSyncing(false)
    }
  }, [toast])

  /* Changes not yet saved anywhere (only when an automatic save failed). */
  const pendingCount = useMemo(() => {
    if (registrySaveStatus === 'saved') return 0
    const saved = new Map(lastPersistedCompanies.current.map((company) => [company.id, company]))
    return Math.max(1, companies.filter((company) => saved.get(company.id) !== company).length)
  }, [companies, registrySaveStatus])
  const conflictCount = syncConflicts.length

  const resolveSyncConflict = useCallback((id: string, choice: 'restore' | 'dismiss') => {
    const conflict = readSyncConflicts().find((item) => item.id === id)
    if (!conflict) return false
    if (choice === 'restore') {
      if (!getSession() || !permissionsFor(readActor(), rolesRef.current).has('companies.edit')) return false
      const current = companiesRef.current.find((company) => company.id === conflict.recordId)
      const restored = normalizeCompany({ ...conflict.discarded, id: conflict.recordId, updatedAt: new Date().toISOString(), syncState: 'pending' }, conflict.recordId)
      // Keep the version being replaced, so restoring is itself reversible.
      if (current) recordSyncConflicts([{ recordId: current.id, name: current.name, keptUpdatedAt: restored.updatedAt, discarded: current, discardedUpdatedAt: current.updatedAt, discardedFrom: 'this-device' }])
      setCompanies((prev) => prev.some((company) => company.id === restored.id) ? prev.map((company) => company.id === restored.id ? restored : company) : [restored, ...prev])
      setTimeout(hydrateReferences, 0)
    }
    return dismissSyncConflict(id)
  }, [hydrateReferences])

  /* ----------------------------- access control ---------------------------- */
  const permissions = useMemo(() => permissionsFor(actor, roles), [actor, roles])

  const setRolePermissions = useCallback((roleId: string, next: PermissionCode[]) => {
    if (getSession()?.roleId !== 'admin') return
    setRoles((prev) => {
      const updated = prev.map((r) => (r.id === roleId ? { ...r, permissions: next.filter((p) => PERMISSION_CODES.includes(p)) } : r))
      try { localStorage.setItem(ROLES_KEY, JSON.stringify(Object.fromEntries(updated.map((r) => [r.id, r.permissions]))) ) }
      catch { toast(tx('users.permissionsStorageFailed', 'Permissions could not be saved on this device; changes will be lost after reload.'), 'warning') }
      return updated
    })
  }, [toast])

  const value = useMemo<Store>(
    () => ({
      theme: resolvedTheme,
      setTheme,
      toggleTheme,
      sidebarCollapsed: prefs.sidebarCollapsed,
      setSidebarCollapsed,
      density: prefs.density,
      setDensity,
      formLayout: prefs.formLayout,
      setFormLayout,
      appearance: prefs.appearance,
      setAppearance,
      interfaceDesign: prefs.interfaceDesign,
      applyInterfaceDesign,
      online,
      syncing,
      lastSyncAt,
      resolveSyncConflict,
      registrySaveStatus,
      retryRegistrySave,
      companies,
      updateCompany,
      commitCompanyImport,
      saveCompanyForm,
      saveCompanyDocuments,
      addPhoto,
      removePhoto,
      createCompany,
      restoreCompanies,
      archiveCompany,
      restoreCompany,
      commitArchiveAction,
      duplicateCompany,
      categories: categoryList.map((cat) => ({
        ...cat,
        count: companies.filter((c) => c.categoryId === cat.id && !c.archived).length,
      })),
      saveCategories,
      pendingCount,
      conflictCount,
      form,
      formVersions,
      publishForm,
      restoreFormVersion,
      fieldDefs,
      addField,
      updateField,
      removeField,
      reorderField,
      addOption,
      removeOption,
      setFieldHidden,
      applyFieldDesign,
      applyFieldDraft,
      notifications,
      markAllRead,
      clearNotification,
      pushNotification,
      pendingUsers,
      reviewAccount,
      syncNow,
      actor,
      roles,
      setRolePermissions,
      permissions,
      can: (code: PermissionCode) => permissions.has(code),
      canAny: (codes: PermissionCode[]) => canAny(actor, codes, roles),
    }),
    [prefs, resolvedTheme, online, syncing, lastSyncAt, resolveSyncConflict, registrySaveStatus, retryRegistrySave, companies, updateCompany, commitCompanyImport, saveCompanyForm, saveCompanyDocuments, addPhoto, removePhoto, createCompany, restoreCompanies,
      archiveCompany, restoreCompany, commitArchiveAction, duplicateCompany, categoryList, saveCategories, pendingCount, conflictCount, form, formVersions, publishForm, restoreFormVersion, fieldDefs,
      addField, updateField, removeField, reorderField, addOption, removeOption, setFieldHidden, applyFieldDesign, applyFieldDraft,
      setTheme, toggleTheme, setSidebarCollapsed, setDensity, setFormLayout, setAppearance, applyInterfaceDesign, notifications, markAllRead, clearNotification, pushNotification, pendingUsers, reviewAccount, syncNow,
      actor, roles, setRolePermissions, permissions],
  )

  return <StoreCtx.Provider value={value}>{children}
    {registrySaveStatus !== 'saved' && <div className="registry-save-warning" role="alert">
      <span>{registrySaveStatus === 'conflict' ? tx('settings.registryConflict', 'Company records changed elsewhere or could not be read. Do not reload until you have copied unsaved work; the app did not overwrite the stored records.') : tx('settings.registrySaveFailed', 'Company changes could not be saved. They may be lost on reload. Check storage space, then retry.')}</span>
      {registrySaveStatus === 'failed' && <button type="button" onClick={retryRegistrySave}>{tx('settings.retryRegistry', 'Retry saving')}</button>}
    </div>}
  </StoreCtx.Provider>
}

export const useSync = () => useContext(StoreCtx) as Store
