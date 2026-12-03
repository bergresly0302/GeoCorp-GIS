# Build notes — decisions, verification, and what I'd do next

Companion to `README.md`. Everything below is what the build actually does, verified in a
headless browser against the running dev server.

## 1. How the specification was translated into code

| Spec rule | Where it lives |
|---|---|
| E-22.2 one component library | `components/ui/primitives.tsx` (20 primitives) + `charts.tsx`; no page defines its own control |
| E-22.1 no decorative controls | every interactive element mutates store state, navigates, or opens a confirm |
| R-07 no unwired settings | Settings has six sections; each toggle persists into the store (theme/density persist to `localStorage`, the rest mutate session state and raise a toast that names the effect) |
| Required states (loading, empty, error, offline, conflict, storage, permission…) | loading skeletons in the registry, empty states on every list, offline banner + pill, conflict panel, storage meter, permission-denied panel, 404 route |
| 44 px touch targets | table row actions, nav rows, seg control heights |
| Breakpoints 1280 / 1024 / 768 / <768 | `styles/responsive.css` (1100 / 860 / 700 / 560 / 520 px) |
| Shortcuts `/`, `n`, `g`+`d\|m\|c\|b\|s\|y`, `Esc` | `Header.tsx`, `App.tsx`, `Modal` |
| Offline-first map | `components/map/WorldMap.tsx` — bundled Natural Earth TopoJSON, projected once, pan/zoom via one `transform` |
| Dark + light themes | `data-theme` on `<html>`, all colours from `tokens.css` |

## 2. Interactions verified end-to-end (Playwright, Chromium)

- Create company → navigates to its detail page; the registry row count increments; the record survives a page reload (`localStorage`).
- Registry search / filters / sorting / table⇄cards / bulk select + archive all work.
- Theme toggle flips `data-theme`; light theme re-renders every primitive correctly.
- Offline simulation → banner appears, sync button disabled path, "Go online" restores.
- Sync centre: queue, conflict resolution (keep device / accept server), discard-all confirm.
- Form builder: field library (30 types), add field, rename, reorder, section switching, inspector, device preview, publish → version increments and the draft stays in sync.
- Import: sample load → column mapping → validation (6/6 rows, 1 skipped, 1 unlocated) → commit → 3 records added.
- Categories: create, edit, delete-with-guard.
- Archive: restore returns the record to the registry and the dashboard count.
- Users: invite, role change, suspend, 34-code role editor (see §3c).
- Backup: create → new verified archive row.
- Notifications: mark all read → unread tab shows the caught-up state.
- Settings: density switch changes table padding app-wide; storage cache clear updates the meter.
- Map: marker click selects and opens the preview panel; zoom buttons and wheel zoom; label rendering; unlocated list.
- 404 route renders the recovery empty state.

Zero console errors and zero page errors across all routes at 1440 px, 820 px and 390 px.

## 3. Bugs found and fixed during verification

1. **Blank page in the sandboxed preview** — `/@vite/client` was 404 in the proxied origin, which aborted the whole module graph. Disabled HMR and polling watch in `vite.config.ts`.
2. **`node_modules` was pruned to 10 packages** by a dependency change, and `package.json` had been overwritten — restored the full manifest and reinstalled.
3. **Stat cards stacked vertically** — `.grid-4` declared columns but no `display: grid` (`.grid` held it).
4. **Sidebar brand name collided with the subtitle** — missing `flex-direction: column` on `.brand__text`.
5. **Map markers were unclickable** — a transparent capture rect sat above them, and pointer capture was taken on pointer-down. Removed the rect; panning now begins only after 4 px of travel, so a tap stays a tap.
6. **Mobile header** had no navigation trigger (inline `display:none` survived the breakpoint) and pushed content off-canvas.
7. **Registry table on a phone** forced horizontal scrolling and clipped company names — below 700 px rows collapse into stacked cards.
8. **`stack-0`/`stack-1` had no layout**, collapsing table cell contents onto one line.
9. **Theme previews and segmented control alignment** were broken by inline text nodes and zero flex alignment.
10. **Form section labels touched the previous field** — restored the label's top rhythm.
11. **Sync-centre KPI arithmetic** mixed queue rows and record counts (showed 16 queued, 2 conflicts); now reports one source of truth.
12. **Archive was seeded twice** (hard-coded rows plus store records), so Restore appeared to do nothing.

## 3b. Map layer — issues found and fixed while building it

1. **Popup overflowed the map** when a marker sat near the bottom: the popup is now
   self-measuring (`ResizeObserver`), caps its height to the map, picks above/below
   by available space, and clamps inside the viewport. The arrow hides when the
   popup is pinned to an edge.
2. **Marker clicks opened the details panel, which then covered the popup.** Marker
   clicks now open only the popup; the panel opens from "View full details", the
   synced list, or the reopen bar.
3. **Lightbox was clipped** because the popup lives inside a transformed surface
   (`preserveAspectRatio="slice"` creates a containing block for `position: fixed`).
   The lightbox is now portalled to `<body>`.
4. **Basemap was too dark** to read land from sea at close zoom — land/borders now
   use theme-aware `color-mix` fills.
5. **Toolbar consumed three rows**, pushing the map down; it is a single row on
   desktop and wraps at 1240 px, with the map shrinking to 440 px on phones so the
   popup stays in view.
6. **Arrow-key test order was misleading** (wrap-around 2 → 1); navigation is
   correct, verified with an explicit 1 → 2 → 3 → 2 sequence.

## 3c. Access control — 34 codes, all enforced

`lib/permissions.ts` is the single source of truth for G-2.1: 34 codes, 7 seeded roles
(4 canonical + 3 templates), and a label + enforcement point for every code. The store
exposes `can(code)`, `canAny(codes)` and the resolved permission set.

Enforcement happens at three levels, all driven by the same table:

| Level | Mechanism | Example |
|---|---|---|
| Route | `guard('/users', <Users />)` wraps each route; a missing code renders the denied panel, not a blank page | Viewer opening `/users` |
| Navigation | Sidebar items carry their codes and are removed when unmet; empty groups are dropped | Viewer sees 9 of 16 items |
| Action | `const guard = useGuardedAction()` wraps the handler and raises a named toast instead of a dead control | Editor pressing **Publish** on a form |

The identity is switchable from the account menu (and, for a non-admin, from a header pill)
so enforcement is demonstrable, and it persists across reloads like a real session.

**Verified in the browser** (`perm4/5/7/8.mjs`, `ERRORS: none`):

| Role | Nav items | Observed |
|---|---:|---|
| Organization Administrator | 16 | all routes open, 7 role cards, all 34 codes |
| Form Manager | 10 | Publish opens the modal; **New company** absent |
| Company Editor | 10 | create modal opens; Publish blocked with `Your role does not include forms.publish` |
| Viewer | 9 | `/users` shows "No access to Users & roles"; map Edit/Upload refuse with a toast |
| Auditor | 10 | audit log readable; `/settings` denied |
| Map/Data Manager | — | offline maps open, company creation absent |

**Bugs found and fixed while building it**

1. **Sidebar kept rendering privileged items** because the nav rows had no codes — each item
   now declares its `permissions` and the group hides when it empties.
2. **Denied screen offered a button the user could not use** ("Open users & roles" for a viewer);
   replaced with *Back to dashboard* + *Request access*, the exact missing codes, and the role's score.
3. **Header overflowed at 900–1100 px** once the role pill was added — secondary widgets now step
   aside at 1180 px and the header has a min-width floor. Verified with no horizontal overflow at
   1440/1240/1180/1100/980/900/860/820/700/390 px.
4. **Role editor was an inline expander** inside a 320 px card (unusable); it is now a focused
   `lg` modal with per-domain *Grant all / Clear all* and a live granted-count footer.
5. **Role choices reset on reload** — the actor is persisted to `localStorage`.
6. **Role toggle inside a card left the card's own button in a stale state**; counts and domain
   chips now derive from the store, not local state.

An automated audit cross-references every code rendered in the role editor against the source
tree — **34/34 codes have a consumer outside their own definition**.

## 3d. Images and data exchange

**Images.** The gallery already worked, but the demo data leaned on absolute `/photos/...`
paths, which do not resolve when the built app is served from a sub-path or opened outside the
dev server — the classic "images must be on this device" failure. Now:

1. All sample photographs are imported through Vite (`src/lib/samplePhotos.ts`), so they are
   hashed assets in the bundle and load from anywhere. 2.25 MB total, 16 images.
2. Every seeded record carries 4–6 photos (category exterior + interior + shared shots), so
   any marker demonstrates Previous/Next, the counter and the lightbox.
3. Uploads are stored with the record as data URLs (`lib/photoStore.ts`), capped at 2.5 MB and
   12 per company, with readable rejection messages.
4. `PhotoManager` adds multi-image editing to the create/edit modal and the details panel:
   sample library, device upload, captions, reorder, remove.
5. A failed image now renders a labelled inline-SVG placeholder plus a "not found on this
   device — click to retry" note instead of a broken image icon.

**Data exchange.** Built from scratch because no archive/spreadsheet library is available
offline: `lib/zip.ts` (CRC-32, stored entries, `DecompressionStream` for reading),
`lib/spreadsheet.ts` (RFC-4180 CSV with `;` detection, OOXML writer and reader) and
`lib/dataExchange.ts` (one field table driving CSV, XLSX, JSON, GeoJSON, KML, KMZ and ZIP).

Issues found and fixed while testing it:

1. **30 MB exports.** Every record re-embedded its copy of the shared images. Images are now
   content-addressed and written once; the same export is 2.4 MB.
2. **`Maximum call stack size exceeded`** on import — `btoa(String.fromCharCode(...bytes))`
   spread a multi-megabyte array. Base64 is now chunked at 32 KB.
3. **Duplicate rows were marked as skipped even with the toggle off.** The tone now follows
   the dedupe setting, so "allowed by your settings" is a warning, not a block.
4. **`Import another file` kept the previous duplicate rule**, which made the second import
   behave differently from the first. The reset now restores both toggles.
5. **Recent-export rows shared React keys** when two exports produced the same filename.

Verified: all seven formats download (`io2.mjs`), the archives/worksheets validate with Python's
`zipfile` and an XML parser, and CSV/XLSX/GeoJSON/KML/ZIP all re-import through the UI
(`imp2.mjs`, `imp3.mjs`), including a ZIP round trip that recovers 201 images.

## 3e. Crash on map click — root cause and containment

**Reported:** the app closed completely whenever anything on the map was clicked.

**Root cause.** Records reached the store from four sources — the seed file, the form,
a file import, and whatever a previous build wrote to `localStorage`. Only the first two
were guaranteed well-formed. A record whose coordinates were *strings* (`lat: "42.7"`,
exactly what an imported CSV or GeoJSON produces) reached `MapPopup` and threw
`company.lat.toFixed is not a function`. React unmounts the whole tree on an uncaught
render error, so with no error boundary anywhere the window went blank — indistinguishable
from "the application closed".

Reproduced by writing a legacy-shaped record into `localStorage` and clicking its marker:

```
map loaded: { root: 2, h1: 'Interactive map' } | markers: 1
after marker click: { root: 0, h1: null } | popup: 0
PAGEERROR: company.lat.toFixed is not a function
```

**Fixes, in order of importance**

1. **`lib/normalize.ts`** — one normaliser applied to every record on read, on create and on
   update: coordinates coerced to validated numbers (out-of-range and `NaN` become `null`, never
   invented), arrays coerced to arrays, photo captions/sizes/names coerced to strings (an object
   caption would make React throw too), `customFields`/`contacts`/`documents` shape-checked,
   blank names derived from website or city instead of becoming "Untitled".
2. **`components/ui/ErrorBoundary.tsx`** at four levels so a failure is contained where it
   happens rather than taking the window: app root → full recovery card; route content inside
   `AppShell` (keyed on pathname, so one broken screen cannot poison the next) → sidebar, header
   and navigation keep working; the map stage → map replaced, toolbar/list/panel survive; the
   popup → a compact inline notice, map stays interactive.
3. **Defensive formatting** — `formatCoord()` in the popup and details panel instead of direct
   `toFixed`, and a finite-number guard in the clustering loop.

**Verified** (`crash2`–`crash6.mjs`):

| Scenario | Before | After |
|---|---|---|
| Legacy record, string `lat` | app blank | popup renders `45.40000, 9.19000` |
| `null` / `NaN` / out-of-range coordinates | throw | listed as unlocated, record unchanged |
| Photo caption that is an object | throw | caption falls back to the file name |
| Clicking every marker with hostile data | blank | `mounted=true`, `shell=1`, no console errors |
| Simulated render fault (`toFixed` patched to throw) | n/a | map replaced by recovery card, sidebar intact, **Try again** restores it |

## 3f. Custom fields authored inside the Add Company panel

The project owner asked for field **insertion** and **removal** to be possible
while entering data, and for choice fields to accept **user-entered options**.
Rather than duplicate the builder, the record form is now *generated* from a
single ordered definition list (`src/lib/customFields.ts` → `CORE_FIELDS`,
persisted as `geocorp.fields.v1`).

| Concern | Implementation |
|---|---|
| Adding a field | `+ Add field` in the panel's field manager → `FieldEditor` dialog (label, one of 20 types, required, help, first options). Appears in the form immediately, before the record is saved. |
| Removing a field | User-defined fields: `removeField` deletes the definition **and** prunes its values from every record. Built-in fields: remove is disabled (`Built-in fields can be hidden, not removed`) because deleting them would orphan core data. |
| Choice options | `select` / `radio` / `multiselect` render an inline **Add option** control in the create panel *and* on the saved record; the new option is written back to the definition, so it is offered next time. Duplicates are ignored case-insensitively. |
| Field list coverage | 26 built-in definitions cover the owner's list: name, explanation, description, website, email, phone, logo, governorate, country, city, address, latitude, longitude, IP address, username, password, port, importance, type, status, note, number, serial number, register code — plus user-defined fields and the photograph manager. Two optional built-ins (`asset_class`, `data_confidence`) ship hidden. |
| Type registry | 20 types with one renderer (`FieldControl`) shared by the create panel and the details panel: text, long text, integer, decimal, currency, percentage, date, time, date & time, yes/no, dropdown, radio, multiselect, email, phone, website, IP, password, tags, logo. |
| Validation | `validateValue` enforces required, email, URL, IPv4/IPv6, integer, decimal, latitude ≤ 90, longitude ≤ 180 — the same function the form uses, so there is one rule set. |
| Storage | Every value writes through its definition: record column for built-ins, `customFields[<key>]` for user-defined ones. Keys are slugged once and never rewritten on rename, so renaming a label keeps history. |
| Privacy | The `password` definition is `private: true`: masked in the panel (`••••••••`), excluded from the CSV/XLSX/JSON/GeoJSON column set, and dropped from `customFields` on export. |
| Export / import | New columns (`Explanation`, `Reference numbers`, `Access`, `Logo`, …) plus **one column per user-defined field**, labelled the way the user named it. Import auto-maps a column whose header matches a custom field label into `customFields`; unmapped custom targets are also selectable in the field-mapping dialog. |
| Permissions | `fields.create` (Add), `fields.edit` (rename / reorder / hide), `fields.remove` (delete) — enforced through `useGuardedAction`; photo mutations in the same panel are gated by `companies.edit`. |
| Resilience | Field definitions are read back through a guard that drops malformed entries and falls back to the seed set, so a corrupted `geocorp.fields.v1` cannot white-screen the app. |

Verified end to end in Chromium: field added → option added inline → record
created → reload (definition, value and inline option all survive) → details
panel shows the field → CSV export carries the value and no password → field
removed (definition gone, `contract_tier` pruned, other custom values intact) →
built-in remove button disabled → hide/show round-trip → Company Editor blocked
with `Your role does not include fields.create`. All seven regression suites
(`map4`, `map5`, `flow`, `verify`, `perm4`, `photoman`, `io2`, `imp3`) pass with
`ERRORS: none`; `tsc --noEmit` clean; `vite build` 2.7 s.

## 4. Screenshots

`screenshots/` holds 39 captures taken from the running app: dashboard, registry,
company detail, map overview, map popup with gallery, gallery next-image state,
lightbox, details panel, media tab, coordinate picker, form builder, sync centre,
settings, light theme, mobile registry, mobile drawer, mobile map, mobile popup,
tablet builder, create modal, account menu with role switcher, roles grid, role
editor modal, permission-denied panel, a viewer's read-only map panel, the photo manager in
the create form, a detail-page gallery with the sample library, an uploaded-image gallery on
the map, the export panel with all seven formats, the import mapping/review/done stages, a map
rendering deliberately malformed records, the error-boundary recovery card,
the create panel with the full generated field list, a user-added choice field with an
inline option, the details panel showing custom fields, the in-panel field manager, and
the field manager on a 390 px viewport.

## 5. What I would build next (in priority order)

1. **Real persistence layer.** Swap `localStorage` for IndexedDB behind the same store
   interface so 100k records and attachments meet the B-7 performance targets. Uploaded images
   are the pressing case: data URLs are convenient but base64-inflate storage by a third.
2. **Map clustering.** The map renders one marker per record; at 10k+ records it needs
   grid/hexbin clustering with expansion on zoom (the data hook is already in place).
3. **Conflict merge UI.** Currently whole-record resolution; field-level merge is scoped
   in the sync screen but not implemented.
4. **Server sync contract.** Extract the queue into a transport interface so a real
   backend (and the Tauri sidecar) can drop in without touching the UI.
5. ~~Permission enforcement in the UI layer.~~ **Done** — see §3c: 34 codes, route/nav/action
   enforcement, role editor, denied state. Remaining: per-field visibility for restricted fields
   and a server-side mirror once the real API exists.
6. **Virtualised lists** for the registry and audit log; **route-level code splitting**
   to cut the 492 kB bundle (currently one chunk).

---

# Stage B — simplified field list, custom options everywhere, English / Arabic

## B1. One flat, less-chromed panel

The create/edit panel is still **one scrolling list**, but it now reads as seven plain
sections with no nested collapsibles, no duplicate identity blocks and no separate
"explanation" field:

| # | Section | Fields |
|---|---|---|
| 1 | Identity | Category, Company name, Company description, Company website, Email, Phone, Short summary, Company logo |
| 2 | Location | Map picker, Governorate / Province, City, Country, Address, Latitude, Longitude |
| 3 | Access | IP address, Username, Password (masked, never exported) |
| 4 | Classification | Importance, Type, Status, Note, Category id |
| 5 | Images and attachments | the gallery (multi-upload, samples, reorder, promote) |
| 6 | Custom fields | anything the user adds |
| 7 | Reference numbers | Number, Serial number, Registration code, Port |

`description` is the single long-text narrative; the old duplicated
"Company Description"/"Description" and the "Explanation about the company" field collapse
into `description` + `summary` (one line, shown in lists and the map popup). Field order in
the panel is the order of `CORE_FIELDS` in `src/lib/customFields.ts`, and the user's own
reordering in the field manager wins.

## B2. Images and attachments

The media group renders `PhotoManager` — the same control as before: multi-file upload,
the 16-image sample library, delete, replace, drag-free reorder (◀ ▶), caption editing and
**promote to logo**. A logo promoted from the gallery sets `photos[0]`, and an uploaded logo
is inserted at the front of the gallery, so the logo always travels in the export. Images are
read with `FileReader` into data URLs and stored in `localStorage` — nothing leaves the device,
they survive reload and are included in every export (`photos/` inside the archive).

## B3. User-defined options on every selection field

`select`, `radio`, `multiselect` and `suggest` all carry an options list. The list is editable
in three places, all writing to the same definition:

- inline in the create panel (`Add option` under the control, chips to remove);
- on a saved record in the details panel (choice fields are editable in place);
- in the field manager (`FieldEditor`).

`suggest` also accepts a value nobody has used yet — typing it adds it to the list for the next
record. Verified: add "Gold" to a radio field in the create panel, save, reopen the record, and
the option is there in the details panel, the filters and the export column.

## B4. Add field = name + type menu

The panel's field manager opens a two-part dialog: **Field Name** (free text) and **Field Type**
(`<select>` listing all 20 editable types with their Arabic/English labels and hints). Choice
types reveal an options box. New fields are appended to the user's list, appear immediately in
the panel under *Custom fields*, on the record, in the details panel, in the map popup, in
search, in the filters and in the export column set.

## B5. English + Arabic, RTL

- `src/lib/i18n.tsx` holds two hand-written dictionaries — **634+ English keys, 655+ Arabic
  entries (the dictionaries are the single source of truth; see `i18n.tsx`)** — plus `LANGS`, `dirOf`, `useT()`, `useLabels()`, `useI18n()`.
- Every screen is translated: shell, dashboard, registry, company detail, map + details panel +
  popup + gallery + lightbox, categories, forms, form builder, users & roles, audit, archive,
  sync, import/export, notifications, help, backup, offline maps, settings, 404 and all toasts.
- The switcher lives in the header (EN / ع). It sets `<html lang dir>`, `body[data-dir]`,
  persists to `localStorage['geocorp.lang.v1']` and defaults to Arabic on an Arabic device.
- `src/styles/rtl.css` mirrors the layout: sidebar, header, tables, grids, menus, modals,
  drawers, the map list, the details panel and the builder. Email, URL, phone, number, password
  and coordinate inputs stay LTR (`data-ltr`) so addresses and decimal points read correctly.
- Relative times, dates and numbers switch with the language (`منذ 3 أيام`, `اليوم` names,
  Arabic-Indic digits for counts).
- Verified: EN → AR → EN round trip restores both `lang` and `dir`; the choice survives a
  reload; 0 px horizontal overflow and 0 page errors at 1440 px and 390 px in both languages.

## B6. Verification log for Stage B

| Check | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| `npm run build` | ✓ built in ~2.9 s (chunk-size warning only) |
| Dictionary parity | 634 → 634 (+21 Arabic-only), 0 keys missing in Arabic |
| Routes in Arabic, literal-English audit | only company names, cities, countries and person names |
| Create company in Arabic | `/companies/c-9105`, record persisted, sections in Arabic |
| Promote photo to logo (`cf4`) | logo row badge, preview rendered, saved `photos[0]` is the logo |
| Photo manager (`photoman`) | 16 samples, 4 photos, caption edit, gallery 1/4 → 2/4 → 1/4 |
| Map (`map4`, `map5`) | 28 markers, 4 clusters, gallery/lightbox, tabs, filters, keyboard, picker |
| Import/export (`io2`, `imp3`) | XLSX/JSON/GeoJSON/KML out; ZIP+JSON in → 40 records, 201 images |
| Permissions (`perm9`) | denied toast carries the code; role switching still gates nav and actions |
| Mobile 390 px × 2 languages × 4 routes | 0 px horizontal overflow |
| Screenshots | `screenshots/40…46`, refreshed `01`, `02`, `04`, `05`, `io-01` |

## B7. Deliberate limits

- The `image` field type inside the *form builder* (a separate, older form-definition model)
  is not the same as the company gallery; only the company panel's gallery uploads to the device.
- Proper nouns (company, person, city, country, and the sample seed's field labels) stay in
  their source language — they are data, not UI copy.
- Arabic plural forms are handled for the three common patterns (1, 2, 3–10, 11+) in relative
  time only; counts elsewhere use the numeral with the singular noun, which is idiomatic in
  dashboards.

## Stage C — the seven-section panel, Manage options, custom-field lifecycle

The panel was rebuilt to the seven-section specification (Company details,
Contact information, Location, Technical & access details, Classification &
notes, Images & attachments, Custom fields), each with an icon, a supporting
line and a `01 / 07` … `07 / 07` number. Field order, labels, placeholders,
types and required flags follow the spec verbatim; the one-line `summary`
from Stage B is kept in Company details, and the internal `Description` is a
built-in custom field (`internal_description`) so it flows through the form,
the details panel and exports with no new column.

- **Manage options** (`src/components/ManageOptionsDialog.tsx`) sits beside
  every selection field (Importance, Type, Status and custom select / radio /
  multiselect). It edits options as rows — add, rename, remove — validates
  that none is empty or duplicated (case-insensitive), and states that changes
  apply to all companies in the workspace. Removing an option that records
  already use asks for confirmation; the value stays on those records and only
  stops being offered for new selections. Gated by `fields.edit`.
- **Custom fields** live in Section 7: an empty state, then each field with
  its type badge above the input and Edit / Remove beside it, plus **+ Add
  field**. The add dialog starts with an unselected type ("Select a field
  type") and shows the options editor for selection types; editing locks the
  type (name, helper, required and options still change). Removing a field
  asks for confirmation and drops only the definition — saved values are kept
  and reappear if the field is added again under the same name.
- **Validation** matches the spec: "Enter a company name." with focus moved
  to the field, "Enter both latitude and longitude, or leave both empty.",
  port 1–65535 (native min/max plus the JS check), and the password Show /
  Hide toggle. A latent bug was fixed on the way: the numeric type checks
  returned early, so the latitude/longitude/port range checks never ran.
- **Nested dialogs**: the shared `Modal` now keeps a stack so Escape closes
  only the topmost dialog instead of the whole form.
- i18n grew to 1146 English / 1147 Arabic keys (placeholders, section hints,
  the dialog, validation). Verified: 21-check spec suite (dialogs, in-use
  warning, value preservation, validation, password toggle) plus the Arabic
  pass and `final-smoke` (18 routes × 2 languages) all clean; screenshots
  `50`–`55`.

## Stage D — "Fields in this form" restored

The collapsible **Fields in this form** manager that sat at the foot of the
Add Company panel before Stage C was removed as dead code during the
seven-section rebuild. It has been restored to its original behaviour:

- `FieldListBar` is back in `src/components/FieldEditor.tsx` (exported) and
  rendered in `CompanyForm.tsx` after Section 7, before the version note.
- Collapsed by default (`aria-expanded`), header shows the live count
  (`{n} fields · {custom} custom`), body lists every definition in order
  with grip, name, `BUILT-IN` / `hidden` tags and type label.
- Per-row actions: move up / down (disabled at the ends), edit, hide/show
  (eye / eye-off), remove (disabled for built-ins with the
  "Built-in fields can be hidden, not removed" hint). All mutations go
  through the store (`reorderField`, `setFieldHidden`, `removeField`) and
  are permission-gated (`fields.edit` for reorder/hide, `fields.remove`
  for delete, `fields.create` for Add field).
- Footer: `+ Add field` and "Saved with your data; survives a reload."
- Arabic: "حقول هذا النموذج" with full RTL row layout.

Verified: `check-fieldbar.mjs` (toggle, 28 rows, built-in remove disabled,
hide/show round-trip, move) and `check-fieldbar-ar3.mjs` (Arabic title,
count, rows, footer) both clean; `spec-test.mjs` 21 PASS, `spec-ar.mjs`
13 PASS, `final-smoke.mjs` CLEAN (18 routes × 2 languages), `npx tsc`
clean, `npm run build` succeeds. Screenshots `56`–`57`.

## Stage E — single unified panel ("Fields in this form" replaces everything)

Per owner request, the two field-management processes were merged into one:

- **Removed:** the seven numbered section headers (`01 / 07` … `07 / 07`),
  the Section 7 "Custom fields" empty state/list with its own Edit/Remove
  buttons, and all `form-section` wrappers. The panel is now one plain
  flat list in definition order (Category first, then every visible field;
  `PhotoManager` renders where the `photos` field sits, the coordinate
  picker trigger follows Longitude).
- **Single manager:** "Fields in this form" (`FieldListBar`) at the foot is
  the only place to add / edit / remove / reorder / hide fields — built-in
  and custom alike. Reorder now truly reorders the form (previously
  `groupFields` re-sorted built-ins by section keys, ignoring the manager
  order).
- **Edit + type change:** the type picker in `FieldEditor` is unlocked when
  editing (was `disabled`). Changing type keeps existing values, which are
  re-validated under the new type on save.
- **Remove any field:** `store.removeField` no longer refuses built-ins;
  the manager's remove button is enabled for every row. Removal asks for
  confirmation and preserves saved values, so re-adding under the same name
  restores them.
- Details panel grouping (`FORM_SECTIONS` / `groupFields`) is unchanged —
  only the create/edit form went flat.

Verified: `check-unified.mjs` (flat, manager, built-in remove, type change,
remove), `unified-test.mjs` (11 PASS: Manage options, validation, create,
custom add/appear/type-change/remove), `unified-ar.mjs` (RTL, Arabic
manager), `final-smoke.mjs` CLEAN (18 routes × 2 languages), `npx tsc`
clean, `npm run build` succeeds. Old `spec-test` / `spec-ar` suites target
the removed section selectors and are superseded. Screenshot `58`.

## Stage F — Images restored, direct Add user, modern login & UI refresh

- **Images & attachments restored as a permanent block** in the company
  panel (gradient header, count badge): company logo (upload / replace /
  remove / promote-from-photo) plus the multi-image gallery together in one
  place. It renders independently of the field-definition list, so hiding or
  removing the logo/gallery definitions in "Fields in this form" can no
  longer make uploads disappear (verified by test). Gallery gains
  drag-and-drop upload, a click-to-upload dropzone, and per-image Replace
  (position + caption kept) alongside Delete, reorder and captions.
- **Add user, not invitation:** Users & roles now has a primary "Add user"
  action that creates an active account directly (name, email, password,
  role) — the new user appears immediately and can sign in with that
  password. Invitation remains only as a secondary option. The login
  "Create account" tab is the same direct-addition flow for self-service.
- **Modern distinctive login** (`/login`, `src/lib/auth.ts`): split visual
  panel (map pins, gradient headline, feature points, stats) + focused form
  card with Sign in / Create account tabs, password visibility + strength
  meter, demo-account quick fill, EN/ع switch, full RTL and mobile layouts.
  The app is gated: signed-out visits redirect to `/login`; the header
  account menu now truly signs out. Accounts/sessions are device-local
  (salted-hash passwords, demo `Elena Petrova / demo1234`).
- **UI/UX refresh** (`src/styles/modern.css`, loaded last): brand gradient
  primary actions, ambient background, blurred sticky header, softer cards /
  inputs with accent focus rings, rounder modals, hover lift on photo rows,
  reduced-motion respect — consistent across dark/light and EN/AR.

Verified: `stagef.mjs` 22 PASS (login gate, wrong-password error, demo
sign-in, media block, logo upload/replace, multi-upload, image
replace/delete, persistence on the created record, Add user, sign-out,
new-user immediate sign-in, self-registration); `robust.mjs` (media block
survives hidden logo + removed photos definitions; Arabic RTL login);
route smoke EN+AR — 16 routes, 0 errors, 0 overflow; mobile login 0
overflow; `tsc` clean; `npm run build` succeeds. Screenshots 59–63.

## Stage F — menu popovers no longer escape the frame

Bug: every dropdown/menu (account menu in the header, per-member "Actions for"
in Users & roles, role switcher, notifications bell) opened with part of its
content clipped outside the application frame.

Root cause: `Menu` (components/ui/primitives.tsx) set the popover's horizontal
anchor with `style={{ [align]: 0 }}` where `align` is `'start' | 'end'` —
those are not CSS properties, so React dropped them silently and the open
menu had no inline anchor at all. An absolutely-positioned menu with only
`top` set keeps its static horizontal position, i.e. it flowed rightward from
the trigger and ran past the edge of the frame.

Fix:
- Horizontal anchor now uses the logical properties `insetInlineStart: 0` /
  `insetInlineEnd: 0` (valid CSS, automatically correct in LTR and RTL).
- Popover flips above the trigger when the space below is smaller than the
  space above (e.g. member-actions menu near the bottom of a short window).
- Height is capped to the available space with internal scroll, so a tall
  menu (account menu ≈ 540 px) can never exceed the frame.

Verified: account menu and member menu fully inside the frame at 1440×900,
900×700 and 1100×430, in English and Arabic (RTL); `npx tsc` clean;
auth-aware re-run of the smoke suite (`final-smoke2.mjs`, seeds an admin session) CLEAN: 18 routes × 2 languages, 0 errors, 0 overflow. The pre-auth smoke script no longer applies now that every route sits behind the sign-in gate.

## Stage G — full data-linking repair, EN/AR parity, import/export matrix, offline map swap

### Data linking
- **Store is now taxonomy-aware.** `categoryId`/`statusId` are closed vocabularies;
  unknown ids from any source (hand-edited storage, a stale import, a bad patch) used to
  silently render as empty badges and break the filters. `normalizeCompany()` coerces
  invalid ids to the defaults (technology / active), and `updateCompany()` drops an
  invalid id from a patch and keeps the stored value — imports already resolved ids/names
  through bilingual resolvers (`makeCategoryResolver`/`makeStatusResolver`), so all three
  entry points converge on valid data.
- **Record round-trip verified byte-level.** Export → storage → re-import with
  "update existing" matched all 40 records by Record ID: "0 companies imported, 40 updated",
  201 images recovered from the archive manifest and re-attached without duplication,
  zero page errors.
- **Duplicate export headers eliminated.** The built-in `Description` column and the
  internal description field both exported as "Description" (duplicate headers broke the
  import mapping table's React keys and header-based auto-mapping). The built-in wins the
  plain name; later duplicates are qualified (`Description (2)`), the internal field's
  seed label is now "Internal description", and the `Images and attachments` pseudo-field
  (a rendering stub with no stored value) is no longer exported at all. CSV now ships 34
  unique headers; the importer logs zero duplicate-key warnings.
- **CSV exports open correctly in Excel** — a UTF-8 BOM is written so Arabic headers are
  detected (the importer already strips BOM on read).

### Import / export
- All formats verified end-to-end in EN and AR: CSV 25 KB · XLSX 110 KB · JSON 54 KB ·
  GeoJSON 65 KB (40 Point features, lng-lat order) · KML 98 KB · KMZ · ZIP (all five
  formats + `images/` library + `images/manifest.json` + localized `README.txt`).
- AR exports carry Arabic headers (`معرّف السجل, اسم الشركة, …`); the Arabic UI re-imports
  its own export: 34 mapping rows, every status "مربوط", commit enabled, no errors.
- Export/import labels (columns, field names, validation badges, commit flow, scope,
  format cards, README, manifest note) all resolve through `export.*`/`io.*` keys in both
  languages; import targets reuse the same `export.col.*` labels so both directions speak
  the same language.

### Translations — full parity
- `src/lib/i18n.tsx` is at **EN = AR = 1412 keys**; the audit (i18n-audit.mjs) reports
  zero missing keys in either direction (only documented false positives: dynamic
  `cat.*`/`status.*` prefixes).
- Every page and component that still shipped hardcoded English is now wired to keys —
  notably CompanyDetail (tabs, profile/contact/map/documents/history sections, data-health
  checklist, metadata aside, edit modal, archive confirmation, quick-action toasts),
  Dashboard, Companies, FormBuilder, Settings, Users, PermissionGate, ErrorBoundary,
  Modal/Toast/ConfirmDialog primitives, FieldControl, PhotoGallery, PhotoManager,
  CoordinatePicker.
- **Locale timing bug fixed:** `relative()`/`dateTime()`/`formatDate()` read
  `document.documentElement.lang`, which is only synced *after* render — the header kept
  showing "3d ago" in the Arabic UI. `i18n.tsx` now mirrors the active language in a
  module-level `currentLang()` read during render, and the format helpers use it — the
  Arabic UI shows "منذ ٣ أيام" everywhere including first paint.
- Category/status names honour the interface language everywhere (`cat.<id>`/`status.<id>`),
  including the map tooltip and the detail header.
- Map zoom readout is `dir="ltr"` so the mixed Latin/Arabic values don't scramble.

### Offline map
- Built-in Natural Earth 110m vector basemap is bundled; any GeoJSON/TopoJSON can be
  imported (Offline maps screen), is stored in IndexedDB (`geocorp-maps`, localStorage
  fallback), activates immediately, and is drawn with a fitted Mercator projection shared
  with the markers (fitExtent). A HUD badge over the map shows the active custom map and
  swaps back to the built-in one; "Download built-in map" yields a portable GeoJSON.
  Works fully offline. Verified in both languages; route smoke clean.

### Verification
- `npm run build` ✓ (2.9 s). Route smoke EN+AR (final-smoke3.mjs): **18 routes × 2
  languages — 0 errors, 0 console errors, 0 overflow** (includes /nope → localized 404).
- Screenshot sweep of 16 screens in both languages (dashboard, registry, detail, map,
  import/export, form builder, settings, users, offline maps, sync, notifications):
  consistent RTL mirroring, localized chrome throughout.
- `detail.*` screen: status row value, category badge, tabs, "حُدِّث منذ ٤ أيام" now all
  render in Arabic.

Notes / known limitations: chunk-size warning (>500 kB bundle) remains — code-splitting
candidate, not a defect. Custom (user-typed) field labels are user content and export
verbatim in both languages. The demo audit-history entries are illustrative seed content.

---

## Stage H — Offline raster imagery (MBTiles)

**Ask:** satellite + terrain layers (both required, switchable), multiple zoom levels
global→local, smooth pan/zoom, fully offline once downloaded, MBTiles support,
extensible to future styles, attribution, markers in register with the tiles.

### What shipped
- `src/lib/rasterLayers.ts` — offline raster store built on sql.js (`/sql-wasm.wasm`,
  copied into `public/`). MBTiles (XYZ→TMS row flip), layers in IndexedDB
  (`geocorp-raster`/`layers`), bundled packs, region download with closed-form
  per-zoom tile estimate (1,500-tile budget, live progress, AbortSignal),
  `RASTER_EVENT` sync. Bundled demo packs in `public/offline-demo/`:
  - `satellite-europe.mbtiles` — NASA GIBS **VIIRS SNPP** true-colour (public domain),
    z0–6, 177 tiles, 2.0 MB. (MODIS `CorrectedReflectance` serves a synthetic all-black
    image on the `default` date — probed and rejected; VIIRS returns real imagery on
    the same URL shape.)
  - `terrain-europe.mbtiles` — OpenTopoMap (CC-BY-SA, © OpenTopoMap + © OpenStreetMap),
    z0–6, 177 tiles, 2.5 MB.
- `src/components/map/TileMap.tsx` — raw Web Mercator (EPSG:3857) canvas engine:
  discrete tile zoom + smooth fractional overzoom, coverage rectangle from pack bounds,
  LRU tile cache (420), pointer pan/pinch/wheel/keyboard, HTML marker+cluster layer
  identical to the vector map's classes (markers are projected into the same grid, so
  they stay in register with the imagery at every zoom). Attribution chip, zoom/scale
  readout, HUD badge to return to the vector map.
- `src/pages/MapView.tsx` — toolbar layers `Menu` (Vector / Satellite / Terrain / guest
  imports / "Manage offline maps…"), conditional TileMap/WorldMap render (marker z-index
  raised above clusters to fix a pointer-events intercept).
- `src/pages/Misc.tsx` (`/map-data`) — "Raster layers" card: bundled + imported packs,
  activate/remove (ConfirmDialog), **Import MBTiles** (file picker → parse → store →
  auto-activate), **Download region** modal (source, name, Europe/World/custom bounds,
  zoom range, live estimate vs cap, progress bar, abort).
- `.map-canvas-raster`, `.map-attribution`, `.raster-*` CSS (attribution sits above the
  zoom readout so it is never clipped).
- PNG/JPEG tiles are content-sniffed (`0x89 0x50`) before blob typing. Imported MBTiles
  whose tiles are PNG are served as `image/png`; `.mbtiles` imports with JPEG tiles also
  verified end-to-end.

### Verified (playwright, 127.0.0.1:5173)
- Layer switcher lists all layers; Satellite **and** Terrain both activate and draw
  real imagery end-to-end (177-tile bundled packs, canvas sampled); markers/clusters/
  popup/list all operational in raster mode; "back to vector" restores the SVG map.
- Import MBTiles (file input → row appears → activatable), region download (3-tile
  Europe test completed and persisted), remove-with-confirm.
- `npm run build` ✓ (only pre-existing >500 kB chunk warning). i18n EN=AR audit 0/0.

### Limitations (deliberate)
- No in-app re-tiling above source zoom; overzoom is smooth but blurry past pack maxZ.
- Imported `.mbtiles` tile Blobs are typed `image/jpeg` in IDB (content is sniffed at
  draw time); vertical flip per MBTiles spec is handled at read time.
- Download requires network *once* per region (user-initiated, progress-shown); viewing
  is fully offline thereafter.

---

## Stage I — Reference coordinate system, control points & re-projection

**Ask:** "Integrated reference coordinate system (such as Google Maps) + control
points; re-projection and display on the canvas."

### What shipped
- `src/lib/georef.ts` — offline projection engine (proj4, definitions registered for
  EPSG:4326/3857/3035/2154/25832-34/32633; every transform verified against
  pyproj to the centimetre). Web-Mercator helpers; **polynomial least-squares fit**
  (order 1 = 6-param affine/Helmert-style, order 2 = 12-param quadratic absorbing
  LAEA/Lambert curvature over regional extents) via generalised normal equations with
  partial-pivot Gaussian elimination; per-point residuals, RMS, mean, max; control
  points persisted device-locally (`geocorp.gcp.v1`, CRS `geocorp.gcp.crs.v1`, model
  `geocorp.gcp.model.v1`).
- `src/components/map/GcpPanel.tsx` — "Control points & re-projection" workbench
  (toolbar toggle, target icon): capture mode (crosshair cursor; canvas clicks drop
  numbered pins; markers are pointer-transparent while capturing so a survey click
  always lands), CRS selector + manual re-fill, editable source E/N per point
  (prefilled from the click via live proj4 re-projection), affine/quadratic model
  selector, live RMS + verdict chip (Excellent < 1 m / Good < 10 m / Poor), per-point
  residuals, expandable coefficient read-out, clear-all with inline confirm.
- `src/components/map/GcpPins.tsx` — numbered canvas pins over either map engine;
  `WorldMap` (vector) and `TileMap` (raster) both accept
  `controlPoints`/`captureMode`/`onCapture`, so GCPs show on both basemaps.
- **Reference grid display (Google-Maps style)**: both readouts now carry a live
  cursor readout — WGS 84 Lat/Lng **and** EPSG:3857 `E … N …` (second chip above the
  zoom readout) — plus the existing scale bar, graticule (vector) and tile-grid zoom.
- Attribution, marker/cluster/zoom tooling unchanged and fully interoperable with GCP
  capture.

### Honest behaviour, verified
- 3 affine points → exact interpolation (RMS 0.000 m, by construction).
- 6 points scattered continent-wide, affine → ~90 km RMS (real projection
  curvature); switching to Quadratic → sub-metre residuals. Over a ~40 km survey area
  affine curvature ≈ 10–30 m; quadratic ≈ 0. This is the correct, expected math — the
  verdict chip tells the user when the affine model is inappropriate for their extent.
- Capture persists across reloads; EN/AR key parity holds; raster + vector paths both
  tested (pins, residuals, E/N readout, panel, toolbar count badge).
- `npm run build` ✓. i18n audit EN↔AR 0/0. Panel adds ~4 kB gzipped (proj4 ~23 kB gz).

### Known limitation
- No datum-shift grid support (all CRSs are used as fixed transformations; mm-level
  national datum grids are out of scope for a demo GIS).

---

## Stage J — Actual world map everywhere · Category options management · Distribution charts

**Asks (three):** download a simple copy of an actual map and show it in the interactive
map and every map viewer; add options management to the category field; add explanatory
"records by category"-style charts for Category, Importance, Type and Status.

### 1. A real atlas: Natural Earth 50m, shared by all viewers
- `world-atlas` (pinned in package.json) ships `countries-50m.json` — a 740 KB, 241-
  geometry Natural Earth (public domain) Topology. WorldMap now imports it instead of
  the 110m sheet, so the **interactive map (`/map`), the dashboard "Geographic
  distribution" preview and the company-detail Map tab** all render the actual
  geography — crisp 1:50m coastlines, borders **and country name labels** (atlas-style
  hierarchy: only labels that fit at the current zoom are drawn, up to 130).
- Country labels render inside the projected `<g>` with a halo (`paint-order: stroke`),
  sized `10.5 / view.k`, pointer-transparent; `path.bounds` gate per feature per zoom.
- Names stay in English (atlas convention); full EN/AR UI around them verified.
  The custom user-imported basemap path is unchanged (labels need a `name` property;
  custom features without one are silently skipped).

### 2. Options management for the Category field
- The Category select in the company form now carries a **"Manage options"** button
  (gated by `settings.categories.manage`) next to the input — same affordance the
  Importance / Type / Status choice fields already had.
- New `ManageCategoriesDialog` (`.option-row` UI, same pattern as field options):
  list current options, **rename in place**, **add** a new option (auto colour),
  **remove** one — with validation (non-empty, case-insensitive unique). An option
  referenced by records is **disabled for deletion** (`in use by N`) until those
  records are reassigned.
- Categories are now **store-backed and persisted** (`geocorp.categories.v1`): the
  full list is stored, ids survive reloads, records keep resolving against it
  (`registerCategoryId` registry in `normalize.ts`, same pattern as before for the
  closed taxonomies). `/categories` edits (name, description, colour, icon) and
  deletions go through the store too — previously they were component-local and
  vanished on reload. Delete is blocked while any record references the category.
- **Custom vs seeded i18n labels**: seeded categories carry `cat.<id>` / `catDesc.<id>`
  translations; a user rename must win. `src/lib/categoryLabels.ts` tracks customized
  ids (store marks on load/add/update, clears on remove) and every label call site —
  form dropdown, Companies list/filter, dashboard chart, map tooltips (vector+raster),
  detail page, import/export matching, Categories screen — renders the user's text
  verbatim when customized and the translation otherwise.
- Verified end-to-end (playwright): add "Aviation" → appears in dropdown, Categories
  page and dashboard chart; rename "Retail" → visible everywhere; persists across
  reloads; in-use option cannot be removed; unused option removes cleanly.

### 3. Explanatory distribution charts — one per classification field
- Dashboard gains a **"Record distribution"** row of four live cards (`.grid-4`):
  **Registry by category** (existing chart, moved), **Registry by importance**
  (Critical/High/Medium/Low, severity colours), **Registry by type**
  (Customer/Partner/Supplier), **Status breakdown** (Active/Pending review/…, the
  previous donut replaced by uniform bars). All computed from live records
  (`active.length` denominators), unknown/user-added values tolerated with a stable
  fallback hue; labels via `importance.*` / `type.*` i18n keys with raw-value fallback
  (user-manageable data).
- No dead weight: `Donut` import dropped; the orphaned donut card removed.

### Verification
- `npm run build` ✓ (~7.8 s; only the pre-existing chunk-size warning — bundle grew
  ~+0.6 MB raw from 50m geometry, accepted). i18n audit **EN↔AR 0/0**.
- 36-route × 2-language smoke **CLEAN**.
- Browser-verified: all three map viewers render 50m + labels (EN **and** AR); category
  options management add/rename/remove/persist/in-use-block; distribution cards show
  live counts (Importance 8/17/8/5, Type 13/13/12, Status 26/6/2/3/1).

### Known limitations
- 50m coastlines are still low-detail for street-level zooms; the offline raster
  imagery (/map-data) is the intended high-detail path. Country label placement uses
  area-weighted centroids — a few countries (FR, RU, US with overseas territories)
  label imperfectly at world zoom.
- User-renamed categories keep their id, so exports/imports round-trip correctly;
  `cat.<id>` AR translations are bypassed only for customized categories.

---

## Stage K — Wheel-zoom never scrolls the page · Imagery map in every viewer · Satellite ⇄ Terrain switch

**Asks (three):** (1) mouse-wheel over a map viewer must zoom the map only — the page
must not move; (2) the (imagery) map should be displayed in every map viewer, including
the New Company interface; (3) a Satellite ⇄ Terrain switch in the map viewer.

### 1. Wheel = zoom, page stays put
- React registers `wheel` handlers as *passive* at the root, so `e.preventDefault()`
  inside the old `onWheel` was ignored and the page scrolled over every map. Fix:
  native `addEventListener('wheel', …, { passive: false })` on the map host in
  **WorldMap** (vector), **TileMap** (raster) and **CoordinatePicker** (fallback
  picker, gained pointer-anchored wheel zoom too).
- `variant="preview"` stays inert (wheel falls through to page scroll) so the Dashboard
  preview can't trap the scroll; every full/compact viewer zooms the map instead.
- Verified with real wheel events: scrollY unchanged in EN & on the detail tab, vector
  mode, and the New Company imagery picker.

### 2. The satellite/terrain map everywhere, New Company included
- **Dashboard** "Geographic distribution" now renders the raster imagery map
  (`TileMap variant=preview` + toggle) when an imagery pack is active, vector fallback
  otherwise; **Company detail → Location tab** renders it full-height interactive
  (centres on the company, opens at zoom 5, satellite dead-centre on Sofia); **/map**
  unchanged-but-imagery by default; **New Company form** location section replaced the
  110m vector mini-map with `ImageryPicker` — the same raster engine with click-to-place
  WGS 84 pin, drag-pan, wheel-zoom, compact chrome (+/− only, attribution kept for
  CC-BY-SA compliance). Vector `CoordinatePicker` kept as graceful fallback when no
  imagery pack is installed.
- **First-run default:** `ensureImageryDefault()` (App mount) activates the bundled
  satellite pack once when no raster choice was ever made; any explicit basemap action
  (Vector menu item, badge ×, pack import/activate) permanently suppresses the
  auto-default (`geocorp.imagery.auto.v1`). Vector 50m map remains one click away in the
  layers menu everywhere (`setActiveRasterId(null)`).
- **Viewers stay in sync** via the shared `useRasterLayers()` hook (listLayers +
  RASTER_EVENT, stale-id cleanup) used by /map, Dashboard, CompanyDetail,
  BasemapToggle and ImageryPicker — switching anywhere switches everywhere.
- **ImageryPicker details:** new `pin` prop on TileMap renders a drop-pin
  (`.location-pin`, translate −50%/−100%); new `variant="compact"` (interactive, minimal
  chrome); click/drag writes `lat/lng` inputs through the unchanged form model.

### 3. Satellite ⇄ Terrain switch
- New `BasemapToggle` (`.basemap-toggle`) overlaid top-left in every full viewer, the
  Dashboard preview and the New Company picker; disabled per-kind when no pack of that
  kind is installed (title explains how to import). Icons: `image`/`layers` (matches the
  layers menu). i18n: `imagery.satellite|terrain|toggleLabel|unavailable` +
  `picker.clickToPlace` in EN **and** AR (`قمر صناعي` / `تضاريس`), audit 0/0.
- `.map-compass` offset below the overlay (was colliding top-left).

### Bugs fixed along the way
- TileMap reset its camera on **object-identity** changes of `layer` (the layer list is
  re-fetched on every RASTER_EVENT) — the detail centre/zoom was clobbered back to the
  pack default. Reset now keys off `layer.id` only.
- React **StrictMode double-invokes mount effects**; the layer-reset's plain
  `setView(viewFor)` clobbered the focus effect's queued `z5` (final zoom stuck at
  pack default 4.0). Reset is now applied once per layer id (`appliedLayerRef`),
  order-independent — detail view opens centred on the company at zoom 5.0.
- `useRef(focusToken)` swallowed the mount-time `focusToken` — now `useRef(0)` in both
  map engines (CompanyDetail passes 1).

### Verification
- `npm run build` ✓ · `tsc --noEmit` ✓ · i18n EN↔AR **0/0** · 18 routes × 2 languages
  smoke **CLEAN** (imagery auto-active on all routes, no console errors, no overflow).
- Playwright: wheel-zoom on /map (raster), vector /map, detail tab and the New Company
  picker — page scrollY unchanged in every case; click-to-place pin writes
  `cf-lat`/`cf-lng` and renders over the imagery; Satellite⇄Terrain toggle switches the
  global basemap (persisted `geocorp.raster.active.v1`) with markers re-projected in
  register (EPSG:3857) on both packs; RTL/Arabic rendering verified (toggle, zoom
  readout, list order); vector fallback verified end-to-end (labels 130, dashboard +
  detail render WorldMap again).

### Known limitations / notes
- Bundled packs cover **Europe z0–6**; outside their bounds the viewer shows the dark
  "no coverage" backdrop with a bounds outline (by design for offline demos). The
  physical Satellite/Terrain imagery is the intended default-detail path; the vector
  Natural Earth 50m map remains the worldwide overview (layers menu).
- The Dashboard preview keeps `variant=preview` semantics: the Satellite⇄Terrain
  toggle is clickable, markers render, but wheel scrolls the page (trapping the scroll
  in a 330px preview would hurt usability).
- Attribution line is kept in the New Company picker (CC-BY-SA).

---

## Stage L — Map viewer control placement (final)

- Removed the redundant `Add company` `.map-toggle` from the map toolbar row; the page-header Add company action remains available.
- The interactive-map screen no longer has a floating, separately-positioned control bar. Both map engines (`TileMap` raster and `WorldMap` vector) accept a `controls` ReactNode rendered **inside their own top-right `.map-controls` stack, immediately after the reset-view (⊙ target) button**; the stack now right-aligns its items.
- `/map` passes three in-viewer controls to both engines, in order after ⊙: **Satellite ⇄ Terrain** (`BasemapToggle`), **Markers (n)** toggle (dynamic count, `aria-pressed`, `data-on`), **Labels on/off** toggle. All are real buttons with the same titles/icons the toolbar copies had, so they work identically in imagery and vector modes, in fullscreen and in RTL layouts.
- The old toolbar copies of the Markers/Labels toggles and the toolbar `Add company` toggle are removed; the toolbar keeps [search][category][layers ▾][Control points][Hide list].
- Verified live: EN + AR, imagery + vector, wheel-zoom still page-safe, 18×2 smoke CLEAN, build ✓.
- Markers now keep the `Markers (n)` label when switched off (instead of incorrectly showing “Labels off”). The Labels toggle shows its current state and its title/accessible label describe the action to switch state.
- On narrow screens the text labels collapse to icons; titles and accessible labels remain. Other map surfaces (Dashboard, detail, form picker) keep their existing basemap toggle placement.
- Returned the `/map` compass to its unobstructed top-left position; compass offset remains on viewers that still place the basemap toggle top-left.
- Added the group’s accessible name in English and Arabic.
- Verification: `npm run build` ✓, `npm run typecheck` ✓. Visual layout is positioned at the same coordinates as the third (reset/target) navigation button; browser screenshot verification unavailable in this environment.
## Stage M — In-viewer control polish, field-based image naming, registry columns, export/import completion

### M1. Part A — map viewer controls that stay visible on satellite/terrain
- The three in-viewer controls (**Satellite ⇄ Terrain**, **Markers (n)**, **Labels on/off**) were restyled so they never dissolve into either basemap: a single “dark glass” system (`.map-controls > .map-ctrl`, `.map-hud__pill`, `.basemap-toggle__btn`) — deep slate gradients with 1px translucent borders, inner top highlight + soft drop shadow, 10px backdrop blur, pale text (`#e9eef5`) with a mint icon tint, hover lift and teal focus rings.
- Pressed state is unmistakable on imagery: the pill switches to a filled teal gradient (`#34d3bd → #14b8a6`) with dark ink text; the Satellite/Terrain active button does the same. `aria-pressed` / `data-on` drive both the visuals and assistive tech, and the Markers pill keeps its live count in both states.
- Verified on satellite, terrain and vector backgrounds; RTL flips the stack via logical properties (`rtl.css`), and narrow screens collapse labels to icons while titles/accessible names persist.

### M2. Part B — image names from the export fields (export *and* import)
- New naming pipeline shared by both tabs (`ImageNamingControl` is one controlled component; `useImageNaming()` persists to `geocorp.imageNaming.v1`). The chosen fields are flattened (`slugNamePart`) and joined with `_` — e.g. `name_city_username.jpg`, `helios_manufacturing_sofia_ops-heliosmanufa_1.jpg`.
- **Export**: with naming on, each record gets its own folder `images/<record-slug>/<flattened-base>[_i].<ext>` (suffix only for multi-image records, single-image records keep the bare base), every manifest entry records `primary: true` for the designated main image, and `documents/`/`README.txt` ride along as before. With naming off the export stays content-addressed (`images/library/NNN.jpg`, ~2 MB for 16 unique images) — both layouts are covered by one code path (`planImages(..., naming?)`).
- **Import**: the same control renames incoming photos on commit — stored files follow the record being updated (`qa_import_corp_lisbon_qauser_qapass123.png` was observed on disk in the round-trip test), `primaryPhotoId` is restored from the manifest’s `primary` flag, captions and `takenAt` survive, and imported records appear in the registry list with photos attached.
- Example preview renders from a real record; a warning appears when `password` is among the chosen tokens (it would be written verbatim into every file name). The preset deliberately ships `name, city, username` — the password is **opt-in everywhere** and never part of the default export selection nor the default naming set.
- Round-trip verified end to end in Playwright (fresh browser context): fixture import → rename → re-appear in `/companies`; and full export with naming on → 202 images / 209 archive entries, 40/40 manifest primaries, CSV with password column (opt-in via Access “All”).

### M3. Part C — registry: configurable columns + inline full-details row
- Seven optional columns (Category, Location, Status, Revenue, Staff, Health, Updated) are toggled from a **Columns** menu in the toolbar (All/None + per-field checkboxes), persisted to `geocorp.companies.columns.v1`, and survive reload. Company cell, expand chevron and row actions always render; the password never becomes a table column.
- Each row gained an expand chevron (`.registry-expand`) that reveals an inline **full-details** panel rendering every field definition (`EXPORT_FIELDS`) with localized labels — 39 data points, two-line grid, “Open full record →” shortcut. Password shows masked (`••••••••`) in the panel and full record views; nothing else in the UI leaks it.
- Verified: build + Playwright — details panel renders all 39 items; hiding Revenue + Staff drops the header count 10 → 8 and the extra cells track automatically.

### M4. Part D — self-registered accounts require admin approval
- The login page no longer signs a brand-new account in. `auth.ts` creates the account with `status: 'pending'`; the registration copy says approval is required. An **Approve/Reject** action appears on the notifications bell (`.notif-approval`) and in Users → Pending approvals (`.pending-panel`); approving activates the account, rejecting keeps it inert.
- Direct “Add user” by an administrator remains active-on-create — both paths verified in Playwright (`approval-flow.mjs`, `bell-flow.mjs`).

### M5. Part E — full export / import, every format, translated
- Export options cover **all** available fields (39 columns across Identity, Classification, Address, Geolocation, Contact, Access, Business, Record — grouped Access incl. `password`, opt-in), plus: include photos (multi-attachment), include documents, include custom fields, and an explicit **primary (main) image** designation (`primaryPhotoId` / per-photo `primary` in the manifest, enforced by `resolvePrimaryPhotoId`), and a **ZIP parts picker** (`.zip-parts`, persisted to `geocorp.zipParts.v1`) selecting which of CSV / XLSX / JSON / GeoJSON / KML / KMZ the bundle carries — verified: ZIP with only CSV+XLSX selected contains exactly those two data files + images + README.
- Language: headers, labels, generated text and notes are emitted in the **selected interface language** (Arabic export verified — every built-in column renders in Arabic under a UTF-8 BOM, so Excel opens it correctly; the language note in the panel names the active language). JSON/GeoJSON property keys stay stable English for round-trips, as does the hand-authored `README.txt` scaffold, and user-defined (custom-field) labels export verbatim in the user’s wording — localizing them would break header-based re-import mapping.
- Attachments travel **inside the file** (not by link): images are re-written into the archive (`images/…` + `manifest.json`), documents are summarized in `documents/manifest.json`, and new exports embed the same layout the importer reads back.
- Formats: CSV, XLSX, JSON, GeoJSON, KML, KMZ, and ZIP (any chosen subset of the six). KML ExtendedData uses the localized column label; CSV escapes correctly; BOM on CSV; XLSX via real OOXML bytes; KMZ is the KML-native container (inner `.kml`).
- Import/export round-trip: 2-record fixture (photos + manifest primary + password) renamed from field tokens on commit, linked back, re-added as duplicates detected → empty import re-matched by Record ID; nothing duplicated, zero page errors.
- Caveat recorded: the registration default flipped to pending-approval; the demo admin remains `elena@acme-holding.com / demo1234`.

### Known limitations / deliberate decisions (this stage)
- Custom-field labels are **not** auto-translated on export — they belong to the user (verbatim in, verbatim out, stable keys for round-trip).
- `bundles: images/library/NNN.jpg` (naming off) is content-addressed on purpose; per-record named folders exist only when naming is enabled.
- i18n audit: EN↔AR key parity is exact (0 missing either way); the five dynamic prefixes the audit warns about (`raster.bound|kind|preset.*`, `status.*`, `sync.state.*`) all exist in both languages and are fully wired.
- Password is exportable **only** when the user explicitly includes the Password field (or selects it for naming); it is never in default selections and never in the default naming preset.
- Dev-server verified via Playwright against `localhost:5173`; the production preview is served by Vite (`npm run build` ✓ ~8s).
## Stage N — Map side-stack unification · Company columns = every field · global interaction feedback

### N1. Map viewer display controls (Part A, take 3)
- The in-viewer stack is now ONE uniform right-edge vertical column: [+][−][⊙ zoom/reset] above three full-width toggle buttons — **Satellite ⇄ Terrain** switch, **Markers (n)** with its live-count chip right-aligned (`margin-inline-start: auto`), and **Labels**. Width 176px, equal heights, one glass family, teal pressed state; right edge flush with the zoom buttons.
- The previous ragged arrangement (each pill intrinsically sized, `align-items: flex-end`) is gone — `.map-hud` is now `align-items: stretch` with fixed width; narrow screens (<720px) collapse back to icon-width pills.
- They remain inside the map viewer after the reset-view button, per the standing instruction — no floating overlays. RTL docking unchanged (`rtl.css` mirrors the stack).
- Verified on satellite + AR/RTL screenshots; EN + AR labels intact.

### N2. "Company columns" — every available field, not just seven
- The registry column picker now offers **all 39 catalogue fields** (every `EXPORT_FIELDS` key except the fixed company cell) plus the composite **Location** column (city + country) in the Address group — 40 columns across the same 8 groups as the export picker, each with a per-group All/None, a global All/None, and a `n/39+1` badge.
- Special columns keep their rich renderers (category dot, status badge, Health ring, revenue/employees right-aligned numerals, relative `Updated`); **logo** renders a 28px thumbnail (`.cell-logo`); every other field renders its **localized export value, truncated with a hover tooltip**; **password renders masked (`••••••••`) always** and its menu row carries a shield icon. Nothing else in the grid can reveal it.
- Sortable headers: Company, Revenue, Staff, Health, Updated (unchanged trio behaviour, keys migrated to `healthScore`/`updatedAt`). Render order follows the catalogue, not the click order, regardless of toggle order.
- Persistence migrated: legacy keys (`category|status|health|updated`) map forward to (`categoryId|statusId|healthScore|updatedAt`); columns persist to the same `geocorp.companies.columns.v1` key; screenshot-verified 7/39 default → 10/39 after opt-ins (Record ID, Description, Password).
- The button and menu title were renamed to **"Company columns"** (EN/AR: `أعمدة الشركة`) to match the toolbar vocabulary.
- Expanded full-details row (39 data points) unchanged; it already listed everything.

### N3. Global hover / press color feedback on any action or button
- One layer (`components.css`, `:where()` selectors ⇒ **zero specificity**, so all component-owned hover designs keep winning): every `button`, `.btn`, `.icon-btn`, `.menu__item`, `[role=button|tab|menuitem]`, `label.menu__item`, `.segmented__btn`, `.export-fields__row`
  - on **hover**: `filter: brightness(1.09) saturate(1.3) hue-rotate(-8deg)` + accent ring + teal glow (`0 0 0 1px var(--accent-line)` + 24px teal shadow), 160ms;
  - on **press (`:active`)**: pressed-in state — `brightness(0.95)`, tighter teal ring, `translateY(0.5px)`;
  - `prefers-reduced-motion` disables the transitions.
- Verified via computed styles on a plain `.menu__item` (none → full accent glow) and on `.btn--primary` (its own teal hover wins as intended — same visual family).
- Buttons with existing hover designs (map HUD pills, primary actions, nav items) are untouched visually; the layer smooths and reinforces rather than overrides.

### Verification (this stage)
`npm run build` ✓ 7.73s · registry: menu opens (8 groups/39 rows, password opt-in, masked cell), 10-column table renders with truncated values + tooltips, sorting intact, expander intact · map: unified stack confirmed visually (EN + AR) · global interaction layer confirmed by computed-style diff on hover/press · i18n audit 0 missing both directions.

### Honest notes
- The user message referenced two labels ("Select records for export", "Translate text") that appear nowhere in the UI; the three bullets (Satellite⇄Terrain, Markers + count + pressed, Labels) are implemented exactly as specified and take precedence. If those quoted names meant something else, it needs clarifying next round.
- The password column is available as a column per "all available fields" — always masked; seed records carry no passwords (`password: ''`), so "—" renders; imported records with secrets show `••••••••`.
- With ~10+ wide columns the table scrolls horizontally (`.table-wrap`); `cell-hide` still hides non-essential columns below the compact breakpoint.
## Stage O — Two-folder image archive, Attachments column with live links, password everywhere by default, RTL map fix, tile hover

### O1. Archive layout — `All_images/` (full set) + `images/` (primary only)
- Naming-enabled exports now split image output into two trees, exactly the requested spec:
  - `All_images/<base>/<base>_01.jpg … <base>_NN.jpg` — the complete per-company set; `<base>` is the field-based flatten (name_city_Username_Password), two-digit zero-padded sequence, one folder per record, `-2` dedupe suffixes on collisions.
  - `images/<base>.jpg` — **only the primary image** per company, flat. This is the “company logo” file of the archive.
  - `All_images/manifest.json` — the manifest moved with the set (it lists `All_images/…` srcs). The importer reads `All_images/manifest.json` first, then legacy `images/manifest.json` and `photos/manifest.json`, so old archives still round-trip.
- Library (naming-off) exports are unchanged (`images/library/NNN.<ext>`, manifest `images/manifest.json`).
- KML references, captions, `takenAt` and `primary: true` all carry over unchanged; verified: 40/40 primaries flagged in both layouts; README + dataHandling copy (EN/AR) now describe both folders; the README no longer enumerates image paths under “Data files”.
- Import round-trip verified against a fixture built from the new export: "0 imported, 2 updated", all photos re-attached from `All_images/` paths, `primaryPhotoId` restored from the manifest's `primary` flag, captions intact, no duplicates.

### O2. "Attachments" column on CSV and XLSX (with clickable links)
- Both formats gain a trailing **Attachments** column (`المرفقات` in Arabic) when photos are included. Each cell holds the record's image paths, pipe-joined, e.g. `All_images/base/base_01.jpg | base_02.jpg | …`.
- **XLSX** cells are real hyperlinks (OOXML `<hyperlink rel>` + external targets) pointing at the record's primary image (`images/<base>.jpg` — precise per-company logo), rendered blue-underline via a minimal `xl/styles.xml` (cellXfs s="1"). Extracted ZIP → open the .xlsx → click → the image opens. Verified: 40 `<hyperlink>` elements (refs AJ2…AJ41), well-formed `xl/*` XML, `[Content_Types].xml` carries the styles override, and our own `parseXlsx` still reads the file back (round-trip safe).
- **CSV** carries the same pipe-joined relative paths as plain text (RFC-4180). Excel does not hyperlinkify relative paths in CSV — links are copy-pasteable and resolve inside the extracted folder; JSON/GeoJSON/KML keep their native photo embedding and are untouched.
- Empty when a record has no photos; absent entirely when photos are excluded from the export.

### O3. Password is in everything again (user directive)
- `DEFAULT_EXPORT_FIELDS` includes password again (it is part of every export by default, all formats); the image-naming preset restored to `name, city, username, password` — the default naming output matches the requested `name_city_Username_Password_01.jpg` diagram. Both changes revert the earlier opt-in-only stance per the explicit instruction "I want the password to appear in everything and in export files."
- Registry column picker keeps password available (masked rendering `••••••••`; shield icon in the menu) — confirmed by the user as the desired state; not enabled as a default column.
- Full-details panel stays masked. Plaintext never renders in the UI.

### O4. Arabic/RTL map viewer fix + stacked Satellite/Terrain
- Root cause of "elements become centered / Satellite-Terrain wrap": the Arabic labels are wider than the fixed 176px pill, so the segmented control's buttons wrapped their text into tall two-line segments that visually detached from the zoom stack.
- The Satellite ⇄ Terrain switch inside `.map-hud` is now a **vertical two-row toggle switch**: Satellite row over Terrain row, full stack width, same glass family, teal pressed row, icon + label, `white-space: nowrap` everywhere. Markers (count chip, pressed) and Labels rows unchanged below it. Zoom stack still adjacent after ⊙.
- Removed the RTL-only `.map-controls` override in rtl.css (it set a logical-start offset that diverged from the base rule without mirroring anything; both languages dock identically).
- **Flaky first paint fixed**: `useRasterLayers` seeded `layers=[]`, so on fresh profiles the imagery toggles rendered disabled until IndexedDB resolved (nondeterministic, not language-related). Now the hook seeds the bundled packs synchronously (`bundledLayers()`); IDB-imported packs merge in afterwards, and a failed sync keeps the bundled base. Verified in EN and AR: Satellite teal/active on first paint, deterministic.

### O5. Global interaction effect extended to tiles
- The hover/press layer (hue-shifted brightness lift + teal accent ring + soft glow on hover; pressed dip on :active, zero-specificity so component designs win) now also covers **`.option-card`** (export format tiles) and **`.stat`** (KPI tiles) alongside all buttons. Dashboard tiles, menu items, tabs, form buttons and map pills all show the effect. `prefers-reduced-motion` still respected.

### Verification (this stage)
`npm run build` ✓ · EN+AR maps: stacked toggle switch verified by screenshot (Satellite teal/active, Markers 37 pressed, Labels idle, docked right/RTL-correct) · fresh-context export: naming preset = name/city/username/password (4), ZIP = 202 images (`All_images/…_01..`) + 40 flat logos + `All_images/manifest.json`, attachments + password columns in CSV/XLSX, 40 XLSX hyperlinks (validated XML) · naming-off export unchanged (library layout, 2.99 MB) · i18n audit 0/0 · README fix rebuilt.

### Notes / honest limits
- CSV hyperlinks: plain relative paths only — Excel/Sheets/Calc don't auto-linkify relative paths in CSV; use the XLSX for clickable links.
- Update-mode re-import appends photos rather than replacing (pre-existing "merge" semantics) — re-importing a full export duplicates the attachment files' entries (new ids) while field data stays idempotent. Dedupe on photo id would be a follow-up.
- Attachments cell shows every path of the record; the XLSX hyperlink opens the primary image only (Excel allows one target per cell).

## Stage P — RTL map docking fix, compact HUD, registry→export handoff, export filters, admin alerts on record creation, Reports

### P1. Arabic/RTL map viewers — controls no longer drift to the centre
- Root cause: `.map-controls` (zoom in / zoom out / reset), `.map-compass`, `.map-scale` and `.map-readout` were anchored with **physical** `left/right` inside the horizontally-mirrored RTL layout, so the zoom stack landed next to the records panel — the "centred" look. All four now use **logical** anchors (`inset-inline-start/end`), mirroring the English arrangement exactly: in AR the stack docks to the map's outer edge (left) the same way EN docks it to the right. Verified by measurement (EN rect right≈1459, AR rect left≈41) and screenshots in both languages.

### P2. Compact HUD display size
- Satellite ⇄ Terrain, Markers and Labels now render ~80% scale: HUD width 176→148px, basemap rows 28→22px, pills 32→26px, font 11→9.5px, count chip 22×18→18×15px (9px numerals), tighter gaps/radii/padding. Icons and focus rings unchanged; layout family untouched.

### P3. All export formats one click away from the registry
- Companies bulk bar **Export** is now a format menu listing **CSV · XLSX · JSON · GeoJSON · KML · KMZ · ZIP**. Picking one routes to `/import-export` with the selection and format pre-armed via `sessionStorage` (`geocorp.exportSelection.v1`), consumed once on mount (scope = selection, tab = export, format applied). The export screen — all seven formats, photos, naming, ZIP parts — remains fully available for that selection; nothing is preselected unless you came from the registry.

### P4. Export filters — time of addition + attributes
- New **Filter records** section on the export panel (applies to **every format**, including ZIP):
  - *Added*: Any time / Today (last 24h) / Last 7 days / Last 30 days, plus custom From/To date inputs (inclusive range).
  - *Attributes*: chip toggles for **Category** (from the live category list, localized), **Importance**, **Type** (both derived from current data) and **Status** — empty selection = all. `Clear filters` resets everything.
  - Matching record count shown live; the archive/ README / XLSX row count respect the filter.
- Verified: Today → 6 of 40, Last 7 days → 15, Last 30 days → 28, Importance=Critical → 8; a Today-filtered AR archive contained exactly 7 sheet rows (header + 6) with the Arabic README reporting "6 سجل".

### P5. Administrator alert when a user adds a company
- `createCompany` now stamps `createdBy` (actor's display name at creation time; normalized on load; seeds carry deterministic creators) and pushes an **admin-audience** notification: title "Company added — {name}", body "{actor} added {name} on {date}" (localized, absolute date+time), with a `company-added` action pointing at the record. Visible in the bell and on Notifications to **administrators only** (other roles get `audience`-filtered out of the bell, the unread counter and the list); clicking it opens the record — from the bell directly, or via the "Open record" button on the Notifications page. Seed/sample notifications (no audience) remain visible to everyone.
- Delivered bell item verified in EN (Elena sees "just now", opens c-8…); Ana (Company Editor) sees nothing. Note: notifications persist in device-local storage — they alert whoever next signs in as an administrator **on this device**; true cross-device alerting needs a server/sync channel (out of scope for the local demo).

### P6. Reports screen — additions per user over time
- New `/reports` (operations group, `audit.view`/`settings.audit.view` — admin, auditor, form-manager): KPI strip (added in window / all-time / top contributor / active contributors), **stacked-column SVG chart** (24 hourly buckets · 14 daily · 12 weekly · 12 monthly), per-user table (window adds, %-share bar, all-time total, last addition), recent-additions list (links to records), **Export report (CSV)** with a TOTAL row.
- Timeframe switch re-buckets instantly; seeds spread deterministic creators/dates across hours→months so every timeframe shows signal. Records without `createdBy` (older persisted data) are reported under "Unknown" rather than dropped.

### P7. Seeds & misc refinements
- Seed `createdAt` values are now computed relative to first load (hours/days/weeks/months ago) instead of a single fixed date, so time-based features (filters, reports) are meaningful on fresh sessions; `normalizeCompany` preserves `createdBy`.
- README export/import cells updated to the two-folder archive + filters + XLSX hyperlinks.
- i18n: ~45 new keys in EN and AR (nav, notification, export filters, reports); audit clean.

### Honest notes
- Windows are rolling (24h/14d plain-24h for "today", 7d/30d); calendar weeks start Monday. "Today" is literally the last 24 hours.
- Single-file XLSX becomes an archive when photos are included (existing design: the workbook + images/ folder travel together); the workbook inside was verified (7 rows, filtered).
- Report attribution is by the name captured at creation time — rename collisions merge a person's counts (acceptable for the demo store).
- Admin audience scoping filters the UI only; the raw notification lives in shared device storage (see P5).

## Stage Q — General improvements: performance, accessibility, data safety, import hardening

A focused, verifiable pass across the four requested areas. Nothing was gold-plated; anything considered and rejected is listed under Notes.

### Q1. Performance — route-level code splitting + on-demand heavy libraries
- All non-Dashboard routes are now `React.lazy` + `<Suspense>` with a shared `.page-fallback` skeleton; the Dashboard (landing) stays eager. The fallback lives on `AppShell`'s `#main-content` boundary, so split chunks never flash an empty page.
- **sql.js** (SQLite wasm used only for raster-layer storage) is no longer statically imported — loaded on first use via dynamic `import()`.
- The Dashboard's **WorldMap/TileMap** (maplibre + the 106 kB world-110m TopoJSON) is lazy with a Suspense fallback.
- Result: main bundle **1,831 kB → 447 kB** (585 → **148.6 kB gzip**). Route chunks load on demand (MapView 23 kB, CompanyForm 40 kB, ImportExport 33 kB, Users 21 kB, Reports 8.9 kB, countries-110m 106 kB, sql-wasm 58 kB). `npm run build` green throughout.

### Q2. Accessibility & keyboard
- **Skip link**: "Skip to main content" (`a11y.skipToContent`) — fixed, off-screen until `:focus-visible`, then pinned top-left; targets `<div id="main-content" tabIndex={-1}>` wrapping the routed `Outlet`. Verified: first Tab on any page focuses it; the rest of the app is untouched.
- **Menu keyboard navigation** (`role="menu"` — the bell and the overflow menus): document-level keydown now moves focus — ArrowDown/ArrowUp wrap-around, Home/End jump to first/last, Escape closes. Two defects were fixed: the item query matched non-interactive `.menu__item` nodes (so `focus()` was a no-op — the menu opened but focus never entered it) and an `Array.from(undefined)` precedence/typing error. Verified: opens, ArrowDown lands on the first item, second ArrowDown advances, Escape closes the menu.
- **Focus-visible** coverage was audited (11 rules + a global `:focus-visible` outline in base.css) — no gaps found; `.icon-btn` gained a subtle `:active` press dip for pointer feedback.
- **Bulk archive** is now two-phase: the bulk bar's Archive button opens the shared ConfirmDialog (`list.bulkArchiveTitle` / `list.bulkArchiveBody` with the count, danger tone, confirm = "Archive") instead of archiving instantly. Verified end-to-end (38 → 36 rows, toast "2 records moved to archive", Cancel closes without changes).
- **Duplicate-record warning** on create: the form now detects an existing **name + city** match (trimmed, case-insensitive) before save and shows a non-blocking warning banner (`form.duplicateWarning` with the name) instead of silently creating a twin. Non-blocking by design — save is legal, the warning is advisory. Verified in-browser (banner renders with the record name).

### Q3. Data safety — import pipeline hardening
- **Within-file duplicate detection**: rows repeating an earlier row's name+city *inside the same file* are flagged with the same rule used against the database — blocked (danger) when "Skip duplicates" is on, warning otherwise. The validation report now carries e.g. `Row 4: name — Duplicates row 2 in this file — will be skipped`. Verified: 2 valid / 1 skipped, report downloaded.
- **Done-screen counts frozen at commit** (`lastCommit`): previously the "Import complete" summary re-derived valid/skipped against the *post-import* registry, where the just-imported rows self-match as duplicates — it read **"0 records imported" / "3 skipped"** after a successful 2-record import. The summary now freezes the numbers at the moment of commit. Verified: after the fix it reads "2 records imported" / "1 row skipped" (singular/plural keys `io.rowsSkippedOne`, `io.importedFromOne` added; EN+AR).
- **Rollback safety net**: `commit()` snapshots `companies` before the loop; on any exception it restores the snapshot via the new store method `restoreCompanies` and returns to the review stage with the `io.importRolledBack` toast — a failed import leaves the registry exactly as it was. Defensive path (not reachable from the happy path); it is tsc-checked.
- **Silent bulk creates**: `createCompany(input, { silent: true })` skips the per-record admin notification during imports — previously a 38-row import posted 38 bell alerts to whoever is administrator. The bell count is unchanged across a 2-record import; single-record creation still notifies (Stage P behavior intact).

### Q4. Visual polish & motion
- `.page` containers get a subtle 240 ms enter (fade + 6 px rise); `prefers-reduced-motion: reduce` opts out entirely.
- `.skip-link` focus styles, `.icon-btn:active` dip, `.page-fallback` Suspense placeholder, and the RTL dead-CSS sweep (`.sidebar__item` rules removed — the actual class is `.nav-item`).

### Q5. Robustness audit (verified, no changes needed)
- localStorage reads (actor/prefs/fields/categories/records) are all try/catch with seed/default fallbacks — corrupt JSON cannot crash startup. Writes are likewise guarded (private mode / quota → the session continues in memory). Hot lists are already memoized (`useMemo` in Companies/Dashboard/ImportExport). No list virtualization: the registry is ~40 records and React renders that comfortably — `react-window` would add a dependency for no measurable gain; revisit if the store ever reaches thousands of rows.
- React Router v7 future-flag warnings are dev-mode noise (expected).

### Verification (this stage)
`tsc -b --noEmit` ✓ · `npm run build` ✓ (447 kB main / 148.6 kB gzip; lazy chunks on demand) · i18n audit **0/0** (EN↔AR, incl. the new keys) · Playwright: 14/14 routes render `<main>`, **zero console/page errors** · first Tab focuses the skip link · menu ArrowDown enters and advances focus · bulk-archive ConfirmDialog opens / Cancel closes / archive path removes rows · AR `/reports` re-screenshot (share bars render RTL, all strings localized) · import e2e (fresh context): within-file duplicate flagged, 2 records created silently (bell unchanged), correct "imported/skipped" summary.

### Notes / honest limits
- Menu Home/End reuse the same wrap arithmetic as ArrowUp/ArrowDown (verified via ArrowDown; not separately automated).
- The rollback path cannot be forced from the UI without injecting a fault; it is defensive and tsc-checked, and tested by inspection only. It restores company state; no other side effects can leak because imports create silently.
- The import "done" summary intentionally reports the pre-commit snapshot counts; re-derived counts post-import are meaningless by construction (self-match), which is why they are frozen.
- Bell/notifications remain device-local (documented in Stage P); silent imports inherit that scope.

## Stage R — User-requested adjustments: Form Builder library, right-pinned map controls, four-attribute filters, Add Company layout + app-wide customization

Requested as five adjustments; the two large ones (scope of the "customize every element" controls, and where the four-attribute filtering belongs) were answered with two explicit scoping questions — the user skipped them, so the decisions are recorded here.

### R1. Form Builder — Field Library panel readability (E-8)
- Root causes fixed: `.builder__library` had no inner-scroll constraint (`flex: 1; min-height: 0` added) so long field lists were clipped by the panel instead of scrolling; the per-type add action was a bare low-contrast glyph — it is now a proper bordered 24 px chip (accent tint on hover/focus) that reads as a button.
- At ≤1400 px the inspector ("Form settings") no longer stretches across the entire interface (`grid-column: 1 / -1` kept, but capped at `max-width: 660px`).
- Verified at 1366×768 and 1024 in EN and AR: library scrolls internally (1428 px content in ~568 px viewport), add chips legible, page overflow = 0.
- Honest note: the user's wording ("panel extends across the entire interface, obscuring other actions") most plausibly referred to the ≤1400 px inspector stretch + the clipped library list — both fixed. If anything else was meant, it needs a screenshot to pin down.

### R2. Map control stack — pinned to the right in BOTH languages
- The zoom stack (Zoom In · Zoom Out · ⊙ Reset View) and the HUD (Satellite⇄Terrain, Markers with live count + pressed teal, Labels) are pinned to the physical right edge of the map viewer in EN and AR — the RTL build no longer mirrors them to the left. Implementation: `.map-controls` now uses physical `right:` instead of `inset-inline-end:`.
- This deliberately overrides the Stage P logical-anchoring change for this one stack per the explicit user directive. Compass and scale remain logical (mirrored).
- Measured: EN right edge ≈1459, AR right edge = map stage right − 8 px in RTL (map itself is mirrored to the left column; the stack stays on the map's right edge, same physical side as EN).
- `.map-toolbar` converted from a 3-area grid to flex-wrap so the two new filter dropdowns wrap gracefully at any width.

### R3. Filtering by Category · Importance · Type · Status — added in BOTH places
- **Companies registry**: importance + type selects added (derived from live data); filter memo, clear-filters and empty-state all handle the four attributes; toolbar shows four selects on one row at ≥1500 px and wraps below that. Verified: 38 → 8 rows for Importance=Critical → 38 after reset; table + cards views unaffected.
- **Interactive map**: importance, type AND status selects added next to the existing category one (same derived options); markers, synced list, unlocated count and the badge all follow the filter; the empty state resets all four + search. Verified EN and AR: 38 → 8 (Critical) → 38; Type filter → 13; Status filter → 26; AR toolbar shows all four selects with localized labels.
- Keys reused/added: `io.attrImportance`, `io.attrType`, `common.all`, plus new `filter.allImportance` / `filter.allType` (EN+AR).

### R4. Settings → Form layout — Add Company panel layout control
- New **Form layout** section in Settings (grid icon, EN+AR): field **arrangement** (1/2/3 columns), **field size** (Small/Medium/Large — input height, padding, font), **spacing** (Compact/Comfortable/Relaxed grid gap), **label position** (Top / Inline — inline renders a 150 px label column).
- Applied by `CompanyForm` via a `.form-grid-layout` wrapper with `data-cols/size/spacing/labels`; long fields (long_text, multiselect, tags, the location row) and the Images & attachments block always span the full row; categories row spans full width; collapses to 2 cols ≤900 px and 1 col ≤620 px. The modal grows to a new `modal--xl` (880 px) when ≥2 columns are configured (Modal's `size` mapping previously only handled `lg` — fixed that latent bug too).
- **Live preview** card in Settings mirrors the current settings instantly; a **Reset to default** button restores 1-col/medium/comfortable/top.
- Persistence: `formLayout` block inside `geocorp.prefs.v1` with deep-merged read (older stored prefs pick up new keys automatically).
- Verified: settings apply to the Add Company dialog (grid computes `231px 231px` at 2 cols/xl modal; `279px ×3` at 3 cols); AR rendering verified (labels inline/top in Arabic; email/url/tel inputs stay LTR).

### R5. Settings → "Customize every element" — app-wide appearance control
New controls in the Appearance section (all persisted per-device in prefs, applied as data attributes on `<html>`; components never hard-code):
- **Accent color** — Teal (default), Ocean, Violet, Amber, Rose, Emerald. Dark theme brightens, light theme deepens for AA; soft/line/selected/glow all derive from the live accent via `color-mix`.
- **Corner radius** — Sharp / Default / Round (six `--r-*` tokens per variant).
- **UI scale** — Small 14px / Default / Large 18px root font size; every rem token (type, spacing, radii) scales app-wide.
- **Motion** — Full / Reduced (duration tokens → 0; animations/transitions effectively disabled).
- **Elevation** — Flat (all shadows removed, glow→ring) / Default / Deep.
- **Contrast** (accessibility card, now real) — high-contrast lines & secondary text in both themes.
- **Touch targets** (accessibility card, now real) — 42 px minimum on buttons, nav items, menu items, chips, pills, icon buttons.
- **Follow system theme** (now real) — theme follows `prefers-color-scheme` with a live listener; choice persists.
- **Reset customization** restores every appearance setting to defaults in one click.
- Appearance panel additionally exposes all of the above; verified: accent/radius/scale/motion/elevation/contrast attrs land on `<html>`, root computes 18px at Large, UI glows/rings derive from accent, light+violet combination verified, reset verified.
- Deliberately not included: per-component styling (user asked to control every element; tokens above are the app's single source of element styling — any of accent/radius/scale/elevation/contrast/touch visibly restyles every screen), and server-side/shared-theme sync (this is a device-local demo store; noted in P5).

### Verification (this stage)
`tsc -b --noEmit` ✓ · `npm run build` ✓ · i18n audit **0/0** · Playwright regression suite green (14 routes, skip link, menu arrows, confirm dialogs, zero console/page errors) · AR + EN for every new screen · AR /settings fully localized.

### Honest limits
- The Form Builder complaint was fixed for the three measurable defects above; if the user meant something narrower/wider, a screenshot will pin it down.
- "Customize every element" = the token layer (color accent, geometry, scale, elevation, motion, contrast, touch) — not a literal arbitrary-per-pixel editor; component-specific knobs beyond tokens would be the next iteration.
- Map HUD accent stays teal by design (dark-glass, theme-independent per the map spec) even under custom accents.
- Light-theme accent previews inside the theme picker cards are fixed illustrations of default light/dark.

## Stage S — "Items still not working as expected": root-cause fixes + app-wide modern consistency pass

### Why the fixes in Stage R felt invisible to the user (root causes found & fixed)
1. **Required-first ordering (the missing piece of the Add Company ask) was never implemented.** The directive explicitly names field **ordering**; Stage R shipped columns/size/spacing/labels but not order. Added now — see S1.
2. **The required-first sort silently did nothing** even after being implemented: defs without an explicit `required` carry `undefined`, so `Number(undefined)` → `NaN`, every comparator pair returned `NaN` (treated as 0) and the list never moved. Fixed with `Boolean()` coercion and confirmed in the browser (City now hoists above all optional fields).
3. **A stale preview is still a possible amplifier.** The dev server on :5173 serves source with Vite HMR, so the fixes ARE served live; but if the user's preview tab has been open since an older build, an iframe reload (or Ctrl/Cmd+Shift+R) is required once. Advised in the handoff.

### S1. Add Company ordering + visibility attributes (Settings → Form layout, completes item 4)
- **Field order** — Form order (definition order, default) · Required first · Alphabetical (locale-aware, case-insensitive). Applied at render time in `CompanyForm` via a memoized `ordered` list (Category row stays pinned first; photos/logo handled elsewhere).
- **Required markers** toggle — asterisk beside mandatory labels on/off.
- **Helper text** toggle — hint line under each field on/off.
- Both toggles exposed in the **Live preview** card too (demo field shows/hides asterisk + hint live).
- Preferences: new `fieldOrder` / `showRequired` / `showHints` keys in `formLayout` (deep-merged into `geocorp.prefs.v1`; older stored prefs pick them up; Reset to default restores them).
- Verified through the real UI path: Settings → Form layout → click 3 columns / Relaxed / Required first → open Add Company → grid computes `279.33px ×3` in a modal--xl (880px), order = Company name*, City*, then definition order; required markers off hides asterisks (validation unaffected); alphabetical sorts A–Z with Arabic-locale compare; builder order restored by Reset.

### S2. Item 1 hardened (Form Builder library + add affordance + Form Settings)
- Library list scrolls internally (verified again at 1366×900: clientH 698 vs scrollH 1448, `scrollable: true`).
- Per-type **add button** is now unmistakably a button: 26×26, always-visible **accent-tinted fill + accent border + accent icon** (not grey-until-hover), hover/focus inverts to solid accent with glow + lift.
- Form Settings (inspector) panel verified on the right at 1500px (fixed ≤1400px full-width stretch from Stage R remains in place, capped at 660px).

### S3. App-wide UI/UX consistency & modern polish (the global directive)
- **Radius customization now reaches every structural surface** — `.btn`, inputs/selects/textareas, media icons, photo rows/thumbs, auth card/tabs/inputs/errors/demo block, warning tag, category swatch, checkbox, logo thumbnails converted from hard-coded px to `--r-*` tokens. Remaining hard-coded radii are deliberate micro-decorations (dots, 2px bars, swatches) that are intentionally radius-independent.
- **Header translucency raised** (78% → 88% bg, blur 16px / saturate 1.5) — routed content no longer visually "bleeds" through the sticky bar during scroll.
- **Card system**: `.card` transitions border/shadow; passive hover is now a quiet `--line`; `.card--interactive` lifts (translateY(-1px), `--line-strong`, `--shadow-md`). Hover on content cards no longer shouts.
- **RTL correctness**: active nav indicator bar now sits on the physical right edge (`inset -2px 0 0`, mirrored), `.input-group` leading icon/padding/suffix mirrored logically, `text-align: left` → `start` on field-type rows and settings nav items, table `th` start-aligned (RTL rule retained as redundant safeguard).
- RTL map control stack re-verified **physically right** (ctrlRight 963 vs stageRight 972 @rtl) — language switch does not move it, per standing directive.
- Settings → Appearance re-screenshotted (EN): page header, language cards, theme picker, accent swatches all crisp; light + violet + round-radius combination verified app-wide (sidebar active state, stat accents, buttons, badges all follow).
- Modern identity preserved: gradient brand accent, ambient radial backdrop, page-enter animation, dual-theme design tokens — single source of truth in `tokens.css` + `modern.css` refinement layer.

### Verification (this stage)
`tsc -b --noEmit` ✓ · `npm run build` ✓ (7.77s) · i18n audit **0/0** real missing keys EN+AR (template-literal prefixes intentionally interpolated) · regression suite green (14 routes, skip link, menu ArrowDown, confirm dialog, **zero console/page errors**) · 14-route EN+AR sweep OK · Form Builder add-button measured 26×26 with accent border/icon ✓ · required-first order confirmed via Settings UI clicks ✓ · errors: none.

### Honest limits
- "Customize every element" remains token-layer customization (accent/radius/scale/motion/elevation/contrast/touch/follow-system) — the app's entire component set derives from those tokens; no per-knob pixel editor exists.
- Micro decorative radii (dots, 2px bars, tiny swatches) deliberately ignore the corner-radius preset.
- If the user's preview still looks stale after this build, the fix is Ctrl/Cmd+Shift+R in the preview — the sandbox serves the latest source; it cannot force a browser cache flush.
- Map HUD accent remains teal on its dark-glass layer by design.

## Stage T — Field Library internal scroll (tool layout), map overlay parity, popover layer

### T1. Form Builder is now a viewport-bound tool, not a document
- **Root cause of "the library lacks internal scrolling / items not fully displayed":** at normal viewport heights the sticky panel's natural position extended past the fold (panel bottom ≈ 1036px on a 940px viewport), so the user only ever saw the page scroll, never the library's own scrollbar — the list looked unbounded and rows were visually clipped at the fold.
- Fix: a `.builder-page` shell — the route fills exactly `100dvh − header`, the grid/canvas/sheet/inspector all get `min-height: 0` and their own `overflow-y: auto`. Document height no longer exceeds the fold (measured `pageScrollH == viewportH` at 940px and 700px); the library scrolls internally (clientH 640 vs scrollH 1428 @ EN / 1478 @ AR; ~400 @ 700px-tall view); the inspector and canvas scroll internally too.
- Short viewports (≤1100px wide or ≤560px tall) restore natural document flow and cap the library at 320px; 1101–1400px keeps the 3-column tool layout with tighter chrome (216/1fr/244px).
- Library group caption (`t-2xs`) bumped from `--fg-subtle` to `--fg-muted` — the "type" line under each field name was the nearly-invisible element.
- **Control group parity:** the filter chips read left-to-right in the same order in English and Arabic now (`[dir='rtl'] .chip-scroll` no longer reverses); chips verified identical (All/Text/Numeric… = الكل/نص/أرقام…).
- Verified EN + AR + 700px-tall viewport: zero console/page errors.

### T2. Compass, scale and readout stay exactly where English puts them
- The pinning directive now covers every map overlay (previously only the control stack): `.map-compass` and `.map-scale` moved from logical `inset-inline-start` to physical `left`; `.map-readout` from `inset-inline-end` to physical `right`. In Arabic they no longer reflect across the map and never collide with the control stack (they previously moved into the same corner as the pinned controls).
- Measured @ AR (stage left 32 / right 972): compass left 41 ✓, scale left 41 ✓, controls right 963 ✓, readout right 963 ✓ — overlays are pixel-identical to the EN layout in both languages. Compass SVG is never transformed.
- Dead RTL rule for the (non-existent) `.map-legend` removed.

### T3. "Company columns" popover can no longer paint behind other interfaces
- New `--z-pop: 80` layer between overlay (70/modal) and toast (90); `.menu` uses it. The popover is opaque (`--bg-raised`).
- Verified by hit-testing the popover's own pixels above the registry table (EN, 1500×940), above the cards grid (EN + AR), and in Arabic (all `visibleAbove: true`); the AR popover opens to the left of its trigger (logical end) as intended.
- Note: in the pre-Stage-T build the popover already outranked every on-page layer; the hardening guarantees it regardless of future stacking-context changes, and the stale-build scenario is covered by the hard-refresh advice.

### Verification (this stage)
`tsc -b --noEmit` ✓ · `npm run build` ✓ (8.08s) · regression suite green (14 routes, skip link, menu ArrowDown, confirm dialog, zero errors) · 14-route EN+AR sweep OK · AR registry four filters ✓ · overlays hit-tested programmatically · builder verified at three viewport sizes × two languages.

### Honest limits
- The columns popover "behind" report could not be reproduced on the current build in any language, view, or viewport tried — it may have been the user's stale cached preview. The z-pop layer plus hit-test verification is the safety net; if the user still sees it, a screenshot + exact window width will pin the remaining case down.
- Form Builder drops to natural document flow (with a capped 320px library) only under ~1100px width or ~560px height.

## Stage U — Company columns popover: clipped by the registry card (fixed via body portal)

### Root cause (reproduced)
- The registry's `Company columns` popover is rendered inside `.card` (`overflow: hidden` for rounded corners). The popover's internal z-index can never lift it out of that clip, so once the popover's height (468px) exceeded the space below its trigger *inside the card*, its lower half was invisible — it visually "disappeared behind" the table area. Reproduced by filtering the registry to 2 rows: card bottom 513px, menu bottom 706px → everything below 513px was clipped ("CLASSIFICATION" section sliced in half).
- On tall result sets (or the full 38-row table) the card extends to the fold, which is why hit-testing at the default state reported the popover as on top even before this fix — the clip only bites when the card is short.

### Fix
- The shared `Menu` primitive (`src/components/ui/primitives.tsx`) now renders its popover through `createPortal` on `document.body` with `position: fixed` coordinates computed from the trigger's viewport rect (align end→right edge, logical-start/end honoured under RTL via the host's direction).
- Placement logic preserved and generalised: drop-down by default, flips above the trigger when the space below is too small (140px min height), caps `max-height` with internal scroll, and re-anchors on window resize AND capture-phase scroll (covers inner scrollers) so the popover tracks its trigger.
- Outside-click close now treats clicks inside the portaled popover as "inside" (menu ref check) in addition to the host; Escape, arrow-key roving and resize/scroll re-anchoring all verified working after the move.
- `.menu` z-index stays `--z-pop` (80): above everything except the toast layer (90), in every context, because it now sits at body level.
- Side effect (positive): every popover/menu in the app that could be clipped by an `overflow: hidden` ancestor (sort menus, table-header option menus, sync centre menus, etc.) is fixed by the same change.

### Verified (this stage)
- Reproduced pre-fix in the short-card state (screenshot u7); post-fix the full popover renders over the page in the same state — screenshot shows all 7 checked options plus CLASSIFICATION section.
- Dense hit-grid over the popover: 0 pixels occluded in EN and AR (filter `Zurich` applied), parent = BODY, popover height intact (468px).
- Table view, Cards view, EN + AR, 1500×940 — all green; stage-q regression green (skip-link, roving ArrowDown focus into menu__item, confirm dialog, 14 routes, zero console/page errors); build ✓ 8.93s; tsc ✓.
- Menu stays open when toggling a checkbox inside it; Escape closes it.

### Notes for the user
- Preview tabs cache the bundle — hard-refresh (Ctrl/Cmd+Shift+R) so the new popover code is live before re-testing.

## Stage V — Real synchronization through the project volume, safe merges, honest status

**Requirement D23 (device/session sync).** Product decision taken: no cloud. Devices and tabs synchronize through the project volume they can reach (this computer, or the local network with `--lan`).

- **Server** (`sidecar/profile_store.py`, `geocorp_profile_host.py`): per-key revisions (`key_revisions`), `GET /api/profile/changes?since=` change feed with presence (clients seen within 12 s), key-level conditional writes (409 returns the current value), `--lan` (IPv4-literal Host only), and a per-volume access key in `volume/host-token`, so open pages reconnect after a restart.
- **Bootstrap** (`sidecar/profile_bootstrap.js`): polls the feed (1.5 s visible / 5 s hidden, with backoff), applies remote changes as `storage` events, and runs registered three-way mergers on 409. An unreachable volume shows a red banner, and writes throw instead of pretending to save. On recovery it fires `geocorp:volume-recovered`. A new access key means reload is required, so it never retries forever. Exposes `window.__GEOCORP_SYNC__`.
- **App**:
  - `syncMerge.ts` holds the pure merges. Companies merge per record; on a same-record conflict the newest edit is kept and the other is set aside. Lists merge per id, settings per key, and logs as a union.
  - `syncConflicts.ts` stores the set-aside versions.
  - `syncEngine.ts` provides status and mergers. In browser-only mode it tracks tabs via BroadcastChannel.
  - `store.tsx` adopts remote registry, categories, fields, prefs, notifications and roles live, merging with any unsaved local change. It retries failed saves on recovery and provides a real `syncNow`, counts and `resolveSyncConflict` (restore is reversible). Company ids are now UUID-based.
- **UI**: the header pill shows real state and opens the Sync centre. The Sync centre (rewritten) shows status, connected tabs and devices, and set-aside versions with a field diff and Restore / Keep current / Keep all (guarded and confirmed). Dashboard and Settings show the real summary instead of the fake offline toggle. Record pages, the map popup and the details panel show the real save state instead of the stale "Pending sync" flag. Browser-only mode says plainly that it syncs tabs of this browser only. All strings are EN + AR.
- **Behaviour change**: a save from an older copy is merged instead of blocked as a "conflict". Unreadable stored data is still never overwritten. `test-autosave`, `test-form-versions`, `test-settings-fixes` and `test-profile-browser` were updated to assert the new guarantees.
- **Tests added**:
  - `test:sync-merge` (merge rules);
  - `test:profile-sync` (Python feed and revisions);
  - `test:sync-browser` (two Chromium contexts, desktop + phone: presence, live delivery, a same-record conflict set aside → restored → dismissed, no duplicates, an edit during an outage saved on recovery, reload-required on a new key).
- `Start-GeoCorp-Volume.cmd` now forwards arguments (`--lan`).
