# GeoCorp GIS — application build

A local, offline-capable company mapping and management **demo**, informed by the consolidated specification
(`../spec/GeoCorp_GIS_Consolidated_Master_Specification.md`). It does not implement the entire specification or provide production security, cloud/internet synchronization, or a complete backup system. Tabs and devices that open the same local project volume do synchronize (see [Synchronization](#synchronization-between-tabs-and-devices)). See [REVIEW.md](REVIEW.md) before real-world use.

Bilingual (English / Arabic, RTL support). React 18 · TypeScript · Vite 6 · react-router-dom 7 · d3-geo + topojson-client.
The design system, icon set, basemap and service worker are bundled; optional map services and the local profile host use network requests.

---

## Run it

Use Node.js 20 or newer and npm. The development server binds all interfaces and is intended only for a trusted development environment, not production.

`npm run dev` starts the **whole stack in one command**: the local project-volume program (Python) plus the Vite dev server, pre-wired together. The page boots in project-volume mode — records auto-save into `volume/geocorp-profile.sqlite3`, the best-effort browser copy mirror runs, and the volume badge is shown — exactly like `Start-GeoCorp-Volume.cmd`, which you do not need to launch separately. If a GeoCorp Volume program is already running, dev joins it instead of opening a second one; if Python is missing, dev still starts and says plainly that it is browser-only. Use `npm run dev:browser` to force plain browser-only development.

```bash
npm install
npm run dev        # http://localhost:5173  (binds 0.0.0.0) — Vite + project volume, auto-save active
npm run dev:browser # Vite only, browser-storage mode (no volume host)
npm run build      # tsc --noEmit && vite build  → dist/
npm run preview    # serves the production build
npm run typecheck  # tsc --noEmit
npm run test:i18n  # dictionary parity, interpolation and literal-key checks
npm run test:volume-dev    # npm run dev full stack: volume host + Vite proxy, auto-save and mirror
npm run test:volume-survival # registry survives a full browsing-data clear (Ctrl+Shift+Delete)
npm run test:sync-merge    # three-way merge rules used by synchronization
npm run test:profile-sync  # volume change feed, per-key revisions and presence (Python)
npm run test:sync-browser  # two devices on one volume: live sync, conflict review/restore, outage recovery
npm run test:offline-sample # two-layer sample integrity and tile lookup
npm run test:paired-download # paired download, byte preservation and lifecycle
npm run test:vector-overlays # overlay ordering, projection and zoom checks
npm run test:layer-ui      # jsdom layer controls, order and persistence
npm run test:service-worker # cache isolation and offline fallback
npm run test:built-offline # simulate offline access to the last production build
npm run test:form-design # company form presentation/merge checks
npm run test:interface-design # interface configuration and navigation checks
```

## Synchronization between tabs and devices

GeoCorp has no cloud service. Synchronization happens **through the project volume**:
one computer runs the GeoCorp program (`npm run dev` or `Start-GeoCorp-Volume.cmd`) and
every tab or device that opens that program's address shares the same records.

| Setup | What is kept in sync |
| --- | --- |
| Project volume, same computer | All tabs and browsers on this computer. Changes arrive within about 2 seconds. |
| Project volume with LAN access | Phones, tablets and computers on the same local network. |
| Browser-only (`npm run dev:browser`, or no Python) | Only the tabs of **this browser**. Other devices see nothing, and clearing browser data deletes everything. The app always says so. |

**What gets synchronized:** companies, form definition and form history, categories,
custom fields, preferences, role permissions, notifications, local accounts, local activity
history and the list of set-aside versions. Photos and documents are stored in the volume's
media table and load on demand on every device.

**Simultaneous edits.** Every value carries a per-key revision on the volume. When a
tab saves over a value that changed since it last read it, the volume replies with the
newer value and the tab merges:

- different companies, or a company added on each side → both kept;
- deleted on one side, edited on the other → the edit is kept;
- the **same** company edited on both sides → the newest edit is kept, and the other
  version is **set aside** in *Sync centre → Versions set aside*. There you can compare
  field by field, **Restore this version** (the replaced one is set aside in turn, so this is
  reversible) or **Keep current**.
- settings and lists merge per setting / per item.

Unreadable stored data is never merged or overwritten; the app stops saving that value and
says so.

**When the volume is unreachable** (program stopped, laptop asleep, Wi-Fi lost) a red
banner says changes are not being saved, the header shows *Volume unreachable*, and edits
are reported as not saved. Keep the page open: it keeps retrying, and unsaved changes are saved
automatically when the volume is back. The access key is stored in `volume/host-token`
so open pages reconnect after the program restarts. If the key changes (the file was
deleted), the page says a reload is needed instead of retrying forever.

### LAN access (other devices)

> **Warning — trusted networks only.** There are no real passwords protecting the
> volume (local accounts are a demo, see REVIEW.md). Anyone on the network who can
> open the address can read and change every record. Never use this on public or
> shared Wi-Fi.

- `Start-GeoCorp-Volume.cmd --lan` (Windows; from a terminal or a shortcut whose target ends in `--lan`) or `python3 sidecar/geocorp_profile_host.py --lan` serves
  the volume on all interfaces and prints the addresses other devices should open
  (e.g. `http://192.168.1.20:43122/`). Only IPv4-address URLs are accepted, which blocks
  DNS-rebinding pages. Your firewall may ask for permission.
- `npm run dev` already binds Vite to all interfaces (`0.0.0.0:5173`), so devices on
  your network can open `http://<this-computer-ip>:5173/` and share the volume through
  the dev proxy. To keep development private, use `npm run dev -- --host 127.0.0.1`.

## Screens (spec Part E)

| Route | Screen | Spec | Notable behaviour |
|---|---|---|---|
| `/` | Operations dashboard | E-1 | KPIs, live map, status donut, activity feed, quick settings |
| `/map` | Interactive map | E-3 | Offline vector basemap, clustered markers, anchored popup with photo gallery, floating details panel, synced company list, coordinate read-out, Category / Importance / Type / Status filters; zoom & HUD controls pinned to the right in both languages |
| `/companies` | Registry list | E-4 | Debounced search, Category / Importance / Type / Status filters, 5 sort keys, table ⇄ card views, bulk select, row menu |
| `/companies/:id` | Company detail | E-5 | 5 tabs, inline edit, archive confirm, health checklist, metadata sidebar |
| `/categories` | Taxonomy | E-6 | Create/edit/delete with colour + icon pickers, delete guard |
| `/forms` | Form library | E-7 | Field catalogue, version history with rollback |
| `/form-builder` | Form builder | E-8 | 30 field types in 8 groups, sections, reordering, inspector, device preview, publish + revert; library scrolls independently |
| `/map-data` | Offline maps | E-9 | Install/remove map packages with live progress |
| `/import-export` | Import & export | E-10 | 4-stage import pipeline, column mapping, row-level validation, GeoJSON/CSV/XLSX/PDF export |
| `/sync` | Sync centre | E-11 | Real save/sync status, connected tabs and devices, versions set aside by simultaneous edits (compare, restore, keep current), Sync now |
| `/users` | Users & roles | E-12 | Invites, role changes, suspend/remove, 5-role permission matrix |
| `/backup` | Backup & restore | E-13 | Partial manual snapshots and browser-copy exports; not a complete backup/restore |
| `/audit` | Audit history | E-14 | Best-effort local history, capped and not tamper-resistant |
| `/archive` | Archive | E-15 | Restore or permanently delete selected archived records |
| `/notifications` | Notifications | E-16 | All/unread, mark all read |
| `/settings` | Settings | E-17 | Appearance (theme, density, accent, corners, UI scale, motion, elevation, contrast, touch), form layout for Add / edit company (columns, field size, spacing, label position, field order, required markers, helper text), organization, offline & storage, notifications, security, about |
| `/help` | Help | E-18 | Guides, FAQ accordion, shortcut reference |
| `*` | Not found | — | Empty-state recovery |

## Language

The header carries an **EN / ع** switch. It sets `<html lang dir>`, mirrors the whole layout for
Arabic (`src/styles/rtl.css`), and persists the choice in `localStorage['geocorp.lang.v1']`
(defaulting to Arabic on an Arabic device). Application-owned copy is maintained in the two
dictionaries in `src/lib/i18n.tsx`; user-entered names, descriptions and other data are kept
as entered. Translation coverage should continue to be reviewed in context. Missing keys can
fall back to English at runtime:

```tsx
const t = useT()
t('map.markers', { n: 28 })          // "28 markers" / "28 علامة"
t('field.description', 'Description') // key first, English fallback second
```

Screens in Arabic: `screenshots/40-arabic-dashboard.png` … `46-arabic-mobile.png`.

## Offline map sample

`public/offline-demo/israel-tel-aviv-sample.mbtiles` is a single, 920 KiB
raster MBTiles sample centered near Tel Aviv (34.78°E, 32.08°N). It contains
68 JPEG tiles from zoom levels 0–8, including a 3-by-3 regional tile area at
z8 (approximately 32.34375°E–36.56250°E, 30.75128°N–34.30714°N). Whole
Web Mercator tiles extend beyond the selected city, including neighboring
areas and sea; this is not a country boundary or a complete national map.

The sample uses a NASA Blue Marble shaded-relief/bathymetry composite, via
[FreeTiler's NASA Blue Marble tile repository](https://github.com/freetiler/nasa-bluemarble/tree/6b7cca5fb077a4b23c418effa50ee20b2a686b9c).
Credit: NASA Earth Observatory / NASA GIBS and FreeTiler.com. NASA requests
this acknowledgment: “We acknowledge the use of imagery provided by services
from NASA's Global Imagery Browse Services (GIBS), part of NASA's Earth Science
Data and Information System (ESDIS).” See [NASA's GIBS data use guidance](https://www.earthdata.nasa.gov/engage/open-data-services-software/earthdata-developer-portal/gibs-api).
The composite is a coarse overview, not recent street-level imagery; it has no
roads, labels, contours or numeric elevation. Zooming past z8 enlarges existing
tiles and does not add detail. It is not Google imagery.

To use it, open **Offline maps** (`/map-data`) and select **Use this map** on
**NASA Blue Marble — Tel Aviv overview**, assign it to Satellite, then open
the Satellite view in the map. For offline use,
serve/install the production application on each device while online, open the
Offline maps and map screens, select the sample and allow its imagery to load,
then confirm the service worker is active. Production builds precache all
shipped app chunks, assets, samples and SQLite WASM before installation finishes.
An automated simulation tests offline access to the build, but a real-browser
cold restart has been exercised in headless Chromium on Linux with the server stopped; test offline behavior on each intended device and browser. The first install requires connectivity and sufficient quota;
browser data may still be cleared or evicted. The single MBTiles file can also be imported with the MBTiles
import button; raster imports are stored in browser storage (IndexedDB, with an origin-private file storage fallback where supported).

### Eilat satellite and terrain sample

`public/offline-demo/eilat-satellite-terrain.mbtiles` is one 2.23 MiB SQLite
package containing two **separate** low-resolution layers centered at
34.95°E, 29.55°N: NASA Blue Marble satellite-derived shaded-relief imagery
and Natural Earth SR_50M grayscale shaded relief. Each has 68 tiles at z0–8;
the z8 tile rectangle covers approximately 32.34375°E–36.56250°E,
28.30438°N–31.95216°N, including neighboring areas and sea. It is only an
overview: the Natural Earth source grid is approximately 1/30 degree, and
neither layer contains street-level imagery, roads, labels, contour lines or
numeric elevations. The satellite composite is not live imagery. Overzooming
does not add detail.

Sources and attribution: [NASA GIBS](https://www.earthdata.nasa.gov/engage/open-data-services-software/earthdata-developer-portal/gibs-api)
/ NASA Earth Observatory, via [FreeTiler NASA Blue Marble](https://github.com/freetiler/nasa-bluemarble/tree/6b7cca5fb077a4b23c418effa50ee20b2a686b9c),
and [Natural Earth shaded relief](https://github.com/nvkelso/natural-earth-raster/tree/f04832c819e7a203d159dffe93cd9245332d6b33/50m_rasters/SR_50M)
([terms of use](https://www.naturalearthdata.com/about/terms-of-use/)). The
Natural Earth source raster was reprojected from EPSG:4326 to Web Mercator
using bilinear resampling. Full source links and credits are inside the file.

In **Offline maps**, select either **NASA Blue Marble — Eilat overview** or
**Natural Earth — Eilat shaded relief**, then open the map. These two bundled
entries read the same file. The satellite layer uses the standard MBTiles
`tiles` table; the terrain layer is in `geocorp_terrain_tiles`, a GeoCorp-only
extension. External MBTiles software generally sees only the standard satellite
layer. GeoCorp's import recognizes the paired metadata and exposes both layers.
The service worker precaches the file; follow the installation and offline test
instructions above. This remains a sample, not a complete offline-first deployment.

### Download a paired offline area

Open **Offline maps → Download region** (requires `maps.download`). Supply two
HTTPS XYZ templates containing `{z}`, `{x}`, and `{y}`, one each for satellite
and terrain, and their required visible attributions. Both providers must
explicitly allow the intended bulk download, offline retention and distribution,
and permit browser CORS for the selected zooms and area. Confirm those rights
before downloading. No source or license is supplied by default; Google's
standard services, the standard `tile.openstreetmap.org` service and the
unverified public OpenTopoMap tile service are blocked by this feature. URLs
may be visible to the browser and provider; do not enter secret credentials.
Download-created package metadata does not save either URL. If the provider
requires protected credentials, signed server-side access or a different API,
this browser-only downloader is not an appropriate integration.

Choose either the entire Web Mercator extent (excluding the polar regions) or
enter a custom WGS84 bounding box with decimal precision, and a zoom range from
0–18. Boxes crossing the antimeridian are not supported. Tiles intersecting
the box are stored whole; the package's actual tile edges can extend beyond
the requested bounds. An exact combined tile count is shown before download.
The current browser implementation limits both layers together to 1,500 tiles
and 120 MiB of image data, with a separate 150 MiB in-memory output limit for
packages generated by the downloader. These limits do not apply to file imports.

JPEG, PNG and WebP 256×256 XYZ raster tiles are checked for decoding and stored
byte-for-byte in a single SQLite/MBTiles package in browser storage. This preserves
**the downloaded tile images**, not the provider's original raw satellite
scenes or elevation model. Both views use the same requested bounds and zooms;
HTTP errors, invalid images, cancellation or storage failures prevent a partial
package from being saved. An HTTP-success image can nevertheless contain blank,
outdated, or inaccurate data—the provider determines actual coverage, source
resolution, projection accuracy, date and available map features. A terrain
image is not a numeric elevation dataset and may not include contours, roads or
labels. Zooming beyond available source detail cannot increase precision.

After download, assign each desired layer to Satellite or Terrain and enable it
in Offline maps. Use the matching viewer button to show its enabled layers.
From **Offline maps**, export either view as one
`.mbtiles` file or import it on another device, subject to provider licensing.
GeoCorp reads its additional terrain table; ordinary MBTiles applications may
show only the satellite table. Deleting either view removes the paired package.
Browser storage is quota-limited and can be cleared or evicted; retain
an authorized export and test offline startup after installation. Transient
network/HTTP 408, 429 and 5xx failures are retried up to three times while the
page remains open, without re-fetching completed tiles. Jobs are still built in
memory: cancellation, reload, closing the app or exhausting retries loses partial
progress. Durable/background automatic resume is not supported.

## Local user administration

Only administrators can open the Users screen and manage local accounts, roles,
password resets and registration approvals. Self-registration requests a viewer
account; an administrator must approve it before sign-in and can later change its
role. The role-preview and account-switching controls have been removed.

Every signed-in user can choose **Change your password** in the account menu.
They must supply the current password, a new password of at least eight
characters, and confirmation. A successful change invalidates existing local
sessions and requires signing in again. Sessions are stored per tab; account
changes are stored locally and apply to sessions on the same browser. No reset
email is sent. Removing the current account or last active administrator is
blocked. Invitation and demo-only rows do not create sign-in accounts.

**This is a device-local demonstration, not secure authentication or access
control.** Browser storage and client-side checks can be inspected and modified;
the lightweight password hash is not secure. Do not use real passwords or rely
on this app for account isolation. Real enforcement requires a backend with
secure password hashing, authenticated sessions and server-side authorization.
There is no shared user directory, cross-device revocation or email service;
clearing site storage removes local accounts. A fresh store includes public demo
credentials (administrator `elena@acme-holding.com`, password `demo1234`);
changing those passwords does not make this client-only demo secure.

## Local profile photos and messages

Use **My profile** or **Profile photo** from the account menu to upload a JPEG,
PNG or WebP up to 2 MiB. Adjust the square crop using the zoom and position
sliders, then save, or cancel without replacing the existing photo. The saved
photo can be replaced or deleted. Photo visibility defaults to **Only me**;
selecting **Other local users** allows active accounts in this browser to see it
in messaging. Visibility changes save immediately. This display setting is not
security: anyone with access to browser storage can inspect the image.

The local **Messages** section provides inbox, sent, unread, archived and
contacts views, search, one-to-one text, forwarding, blocking, reporting and one
JPEG/PNG/WebP/PDF/text attachment up to 512 KiB per message. Only active local
accounts appear as recipients. Messages and attachment writes can fail when
browser storage is full. An in-app unread badge updates across tabs; recipients
mark a conversation read explicitly. "Saved locally" is not a delivery receipt.
There are no remote notifications, cross-device sync or message requests.

Archiving is per account. Deleting a conversation hides its existing messages
from that account's inbox; it does **not** erase them from storage or the other
participant's inbox. Blocking is enforced only by the local app. Reports include
the message text, attachment name and reason, and can be reviewed and resolved
by local administrators under **Message administration**. Administrators can
remove local profile photos and use **Users & roles** to suspend accounts. They
are not offered a view of unreported conversations. Removing an account does
not erase existing messages, reports or photo remnants; clearing site data does.

**These are local demonstrations, not private, encrypted or secure services.**
All content and privacy settings can be read or changed by anyone with access
to browser storage. A backend with authenticated authorization and protected
storage is necessary for real privacy, delivery and cross-device messaging.
Browser quotas and eviction apply, and clearing site data removes local content.

## Map overlays and vector imports

On **Offline maps**, assign each raster or vector layer to **Satellite** or
**Terrain** using its row buttons. Assignment does not convert or classify data,
or activate the layer. Press **Use this map** to enable it; the same button then
reads **Stop using this map** and turns it off. Only enabled layers assigned to
the current viewer selection are drawn. Switching the viewer's Satellite/Terrain
buttons does not activate layers. Multiple layers assigned to the same view can
be enabled simultaneously; the latest enabled layer is on top and an opaque
raster can cover layers underneath; the viewer warns when this may happen.
Coverage and zoom still limit visibility.

New and existing layers start inactive and unassigned under this view-assignment
model, including previously used layers: choose their views and enable those you
want. Settings are device-local and shared across viewers and tabs. Selecting a
layer with known coverage can focus the viewer; if coverage is unknown, pan and
zoom manually. The app does not scan a large archive for bounds automatically.
The built-in Natural Earth reference map remains available when no raster is
shown; it is not a Satellite or Terrain imagery source.

The trash action requires confirmation and map deletion permission. Imported
vector and raster data are deleted from device storage; paired raster views
share one package and are deleted together. A bundled raster can be removed
from this device's layer list, but its file remains part of the app and may
remain cached. Its other bundled views are unaffected. Clearing site storage
restores the default bundled list. Composition is visual, not a merged export.

The vector importer accepts GeoJSON, TopoJSON, KML and GPX by content (not just
extension). It retains each newly imported original file for export, alongside a
converted WGS84 feature collection. The converter supports common KML/GPX
geometries and properties but not every extension or style; consult the original
for anything not represented. Explicitly declared EPSG:3857/900913 GeoJSON or
TopoJSON coordinates are reprojected to WGS84; unknown CRSs are rejected.
Coordinates outside Web Mercator are not displayed. Import roads, building
footprints or boundaries in **Offline maps**; detailed data is not provided.
A ZIP containing exactly one shapefile with matching `.shp`, `.dbf` and WGS84 `.prj` is also supported; optional `.cpg` declares attribute text encoding. ZIPs are limited to 64 MiB compressed and 128 MiB expanded, are CRC-checked, and are parsed entirely in memory. Other projections must be reprojected externally first. The original ZIP is retained. Import only trusted files; the parser has not been security-audited.
The importer is not a large-file streaming or vector-tile renderer and its
browser memory and storage limits still apply. Other formats, comprehensive CRS
support and advanced styling remain future work.

### How to add map formats

1. Open **Offline maps**. Use **Import map** for supported GeoJSON, TopoJSON,
   KML, GPX or a ZIP containing one WGS84 shapefile. Each file becomes one vector overlay, even when it contains many
   features. Reimport separate files if independent layer controls are needed.
2. Use **Import MBTiles** for raster MBTiles with Web Mercator 256 × 256
   JPEG/PNG/WebP tiles. The importer checks a sample tile; this is not complete
   validation of every tile. A GeoCorp paired package exposes two views, but is
   not a standard two-layer MBTiles package. Original imported vector files and
   raster packages can be exported from Offline maps where available.
3. In Offline maps assign each layer to Satellite or Terrain and toggle **Use
   this map** on. Choose the corresponding view in the viewer. Check coverage,
   alignment, attribution and licensing. Direct-open files are session-only
   unless saved.

| Format | Direct map-layer import today | Practical route |
| --- | --- | --- |
| GeoJSON / TopoJSON | Yes, WGS84 or explicitly declared EPSG:3857/900913 | Import map |
| KML / GPX | Common geometry and properties | Import map; original preserved, some styles/extensions are not rendered |
| Raster MBTiles | 256-pixel JPEG/PNG/WebP in Web Mercator | Import MBTiles |
| Shapefile ZIP | Yes, one WGS84 layer with matching `.shp`, `.dbf` and `.prj` | Import map; 64 MiB ZIP / 128 MiB expanded limit, full-memory parsing |
| GeoPackage, geographic CSV | No | In suitable GIS software export the desired feature layer as WGS84 GeoJSON, then import it; verify attributes, geometry and CRS |
| KMZ | No | Safely extract a local KML and any required assets, then import KML; linked images, network links and styles may not survive |
| GeoTIFF, georeferenced PNG/JPEG | No | Reproject and tile to a compatible Web Mercator raster MBTiles with suitable GIS software; verify alignment and resolution |
| OSM PBF, vector MBTiles, standalone MVT, PMTiles | No | Use an appropriate external GIS/tiling pipeline to extract supported vector features or render compatible raster MBTiles; conversion depends on the data, style and license |

Conversion may lose styles, metadata, geometry or detail; retain originals and
inspect the results. A file extension alone does not establish compatibility.
There is no fixed application size limit for raster MBTiles imports. The separate Shapefile ZIP importer has the memory-safety limits above. Raster imports
are saved in IndexedDB, with an origin-private file system (OPFS) fallback when
available if IndexedDB fails. OPFS and IndexedDB are both device-local site
storage and can be restricted, share a quota, or be cleared. The app asks the
browser for persistent storage, but the browser can refuse and may still evict
site data. Keep your original file or export a backup. If neither save path works,
the import reports that it was not saved and offers a retry after site storage
or disk space is fixed. Previously created temporary layers have a **Save map**
action while that tab remains open. Site-storage restrictions may differ in an
embedded preview and a normal browser tab.

Raster MBTiles imports and tile reads access the file in SQLite-sized slices
instead of loading the whole archive into JavaScript/WASM memory. Storage in
Saving depends on browser support and may require considerable free space
or internal copying. The OPFS fallback streams the original file to device storage. SQLite caches, image decoding and validation still use
memory; validating large or paired tile tables can take a long time and use
additional temporary storage. Vector imports still parse and hold their full
contents in memory. Browser/WASM limits, storage quota and device capacity are
finite, and sufficiently large imports can fail or crash the tab. Imports cannot
resume. The paired downloader has its own limits described above. There is no
guarantee that every gigabyte-scale file or device will work.

The raster viewer displays the map zoom and the layer's maximum tile zoom;
zoom beyond that value is magnification rather than additional source detail.
Sources above z21 are no longer artificially capped at z21; the current
JavaScript canvas renderer has a technical safe-coordinate limit of z44.
The source's metadata may not describe its real ground sampling distance or
positional accuracy. Offline maps shows browser-reported quota and an optional
transfer estimate based on a user-supplied average tile size; neither is a
guarantee of available disk space.

## Interface studio

**Settings → Interface studio** offers an isolated preview and draft/apply flow
for standard button height, shared card padding, table row spacing, and sidebar
link visibility, pinning and ordering within groups. The same navigation draft is
also available from **Settings → Navigation**. Pinned destinations appear at the
top of the sidebar only when visible and permitted for the signed-in role. Small/large buttons, flush cards and
explicit compact tables keep their own layouts. Dashboard and Settings links
cannot be hidden. Hiding a navigation link is not an access control: existing
route and action permissions still apply. Applying the studio settings requires
`settings.organization.manage`; settings persist on the current device only.
The studio supports these registered components, not arbitrary DOM elements or
server-side organization-wide publishing. Appearance preferences remain separate
and apply immediately.

## Company form customization

In **Settings → Form layout**, the visual designer edits the actual Add / edit
Company fields. Select a field on the form canvas and drag its handle to reorder it (or use
the accessible up/down controls). Configure visibility, required status, width,
long-text height and optional label, placeholder
and helper text overrides, then apply the draft. The preview uses the current
layout settings; applying a draft switches ordering to form order. Name remains
visible and required, and the coordinate fields are shown or hidden together.
Hidden fields are available from the All fields list. Create, rename and reorder sections and assign fields to them in the inspector;
removing a section moves its fields to Ungrouped. Category and the images &
attachments block remain fixed. Restore resets field
presentation without removing custom fields, options or company values.

Field changes require `fields.edit` and are stored on the current device, as are
the layout settings. Overrides are shown as entered in both languages; leaving
them blank retains the translated defaults. Changes in the layout controls are
applied immediately, while field changes remain in a draft until applied. The
field designer detects concurrent changes and asks for a reload instead of
overwriting a newer definition. This is not a server-side publishing or a
complete application-wide element editor.

## The company panel (Stage C)

The panel presents the configurable company fields, optional custom sections,
and a fixed images and attachments block with a logo and photo gallery.
Coordinates are entered as a pair; the port is validated between 1 and 65535.
Every selection field carries a **Manage options** button that opens a dialog to add, rename
or remove its options workspace-wide; removing an option that records already use asks for
confirmation and keeps the value on those records. **Add field** asks for a name, a type from
a menu of all available types, optional helper text and a required flag, with an options
editor for selection types; removing a field keeps the values
already saved. The whole interface is English and Arabic with full RTL layout.

## Architecture

```
src/
  main.tsx                 providers: Router → Toasts → Store
  App.tsx                  route table + global g-then-* shortcuts
  lib/
    types.ts               domain model (Company, FormDef, FieldType, …)
    seed.ts                40 companies with real coordinates, categories, queue, form definition
    store.tsx              context store: prefs, connectivity, records, forms, notifications
                           (localStorage persistence, graceful fallback to memory)
    format.ts              number / currency / relative-time / initials helpers
    fieldTypes.ts          field-type registry that drives the builder
    customFields.ts        field definitions + create-form engine (add / remove / reorder /
                           hide, choice options, read/format/validate) — one source of truth
    normalize.ts           record normaliser (see Resilience)
  components/
    ui/Icon.tsx            90-glyph single-family icon set, 24×24 stroke
    ui/primitives.tsx      Button, IconButton, Badge, Card, Stat, PageHeader, Field, Toggle,
                           ToggleRow, Segmented, Tabs, EmptyState, Skeleton, Modal, Menu,
                           Toasts, ConfirmDialog, useDebounced
    ui/charts.tsx          Sparkline, BarRow, Donut, HealthRing (dependency-free SVG)
    layout/AppShell.tsx    shell + mobile drawer wiring
    layout/Sidebar.tsx     grouped navigation, collapse, drawer variant
    layout/Header.tsx      global search, connectivity pill, sync, theme, notifications, account
    layout/nav.ts          information architecture in one place
    map/WorldMap.tsx       map engine: basemap, markers, clustering, popup anchoring, controls
    map/geo.ts             projection, screen-space clustering, fit-view, scale bar, marker colours
    map/MapPopup.tsx       marker-anchored popup (self-measuring placement)
    map/PhotoGallery.tsx   photo browser: prev/next, arrow keys, swipe, filmstrip, lightbox
    map/DetailsPanel.tsx   right-hand panel: overview, dynamic custom fields, media, record metadata
    map/CoordinatePicker.tsx  mini-map used by "Choose location on map"
    CompanyForm.tsx        create/edit modal with validation
  pages/                   one file per screen, all built from the primitives
  styles/
    tokens.css             colour, type, spacing, radius, motion, elevation tokens (dark + light)
    base.css               reset, typography/layout utilities, density modes
    components.css         sidebar, header, buttons, cards, stats, map, detail, misc
    forms.css              fields, selection controls, tabs, tables, builder, settings
    overlays.css           modal, drawer, toasts, menus
    responsive.css         breakpoints 1100 / 860 / 700 / 520 px, reduced motion
```

**Rules the build follows**

- One component library. Every control on every screen comes from
  `components/ui`; no page defines its own button, badge or input.
- Tokens only. Components never hard-code colour — light/dark themes are a
  `data-theme` swap on `<html>`.
- No decorative controls. Every button, toggle, menu item and field either changes
  state, navigates, or confirms an action (spec E-22.1 / R-07).
- Real data. 40 seeded companies with true WGS84 coordinates; creating, editing,
  archiving, importing and publishing all mutate the store and persist.
- Offline by construction. Geography is bundled, the service worker caches the
  shell, and the connectivity pill actually flips the app into offline mode.
- Descriptive custom fields. The details panel walks the active form definition and
  renders whatever fields hold a value — add a field in the builder and it appears
  on the map panel with no code change.

## Map behaviour (spec §2–§6)

| Spec requirement | Implementation |
|---|---|
| Markers bound to `company.id`, no invented coordinates | `placed` derives from `lat`/`lng`; unlocated records are listed separately and never plotted |
| Category colour + initial | `MARKER_COLORS` (`#2563eb`, `#0d9488`, `#d97706`, `#7c3aed`, `#dc2626`, `#475569`), initial letter inside the dot |
| Selected state 34 px, gold border, blue ring | `.marker[data-selected]` |
| Clustering `maxClusterRadius: 45`, spiderfy at max zoom | `clusterPoints()` in `geo.ts` — screen-space grid, 45 px, fanned spiderfy at `MAX_K` |
| Hover tooltip (name, category, city) | `.map-tooltip`, keyboard-focus equivalent included |
| Persistent click popup with name, category, 80-char description, address, phone, email, WGS84, two actions | `MapPopup.tsx`; closes on background click, another marker, or `Esc` |
| Popup photo browsing (this request) | `PhotoGallery`: Previous/Next buttons, `←`/`→` keys, `Home`/`End`, swipe, counter, filmstrip, click-to-zoom lightbox |
| Details panel: header, Edit/Center/Archive, overview, location + Copy, dynamic custom fields, photos + documents + Upload, metadata | `DetailsPanel.tsx` (Overview / Media / Record tabs) |
| Toolbar: search, category, markers toggle, labels toggle, company list, add company | `.map-toolbar` — one row on desktop, wrapping on mobile |
| Nav controls: zoom ±, reset (42.6977, 23.3219 @ zoom 11), fit all, fullscreen | `.map-controls`; `defaultView()` encodes the specified centre |
| Bottom indicators: scale bar, live zoom + cursor WGS84 | `scaleBar()` picks a round metric step; read-out shows `Lat | Lng` |
| Coordinate picker in the add/edit modal | `CoordinatePicker` — click or drag pans, pin writes 6-decimal WGS84 |

## Images (sample library, uploads, galleries)

Every company carries at least four photographs in the demo data, so the popup gallery is
immediately demonstrable:

- **Bundled sample library** — 16 photographs (one exterior and one interior per category,
  plus four shared shots) imported through Vite, so they are part of the build and resolve
  from any host, preview sandbox, static export or Tauri bundle. No absolute `/photos` path
  to go missing.
- **Uploads from the device** — files are read into the record as data URLs (max 2.5 MB,
  12 per company), so they survive a reload, work offline and travel with an export.
- **Photo manager** (`components/PhotoManager.tsx`) — one component reused by the create/edit
  modal and the details panel: add from either source, retitle, reorder (list order is gallery
  order, first image is the cover) and remove.
- **Fallback** — if an image genuinely cannot be loaded, an inline SVG placeholder with the
  caption is rendered instead of a broken image, and the popup says why.

## Import & export (spec F-11, F-12)

Implemented without any third-party dependency: a ZIP writer/reader (`lib/zip.ts`), CSV and
OOXML codecs (`lib/spreadsheet.ts`), and one field table that drives every format
(`lib/dataExchange.ts`).

| Requirement | Implementation |
|---|---|
| CSV · XLSX · JSON · GeoJSON · KML · KMZ · ZIP | all seven, plus a field picker (24 columns, grouped) and custom-field toggle |
| Export all / selected / filtered | Scope control, plus time-of-addition (today / 7 / 30 days / date range) and Category / Importance / Type / Status chip filters |
| Choose destination | Browser download, filename stamped with the date |
| Include/exclude fields | Per-field and per-group checkboxes |
| Export images and attachments | ZIP archives carry the full set under `All_images/<record>/` with `All_images/manifest.json`, each primary under `images/` in both naming modes, plus available document files, a manifest identifying missing files, and README; XLSX cells hyperlink to each record's primary image |
| Import from the same formats | File picker and drag-and-drop, `.zip`/`.kmz` unpacked, images re-attached from the manifest |
| Import: map, validate, review, commit | Auto-mapping by header with manual override; duplicate detection against name + city; WGS84 validation; per-row skip reasons; downloadable report |

Exports are verified with standard tools: `zipfile.testzip()` passes, the sheet inside the
XLSX opens as valid OOXML, and the CSV/JSON/GeoJSON/KML re-import into the app.

## Custom fields inside the Add Company panel

Field authoring is not confined to the Form Builder. The create/edit panel generates
itself from an ordered definition list (`lib/customFields.ts`, persisted as
`geocorp.fields.v1`) and exposes an inline **Fields in this form** manager:

- **+ Add field** — name it, select a type, set its section, width, help text and
  required status, and enter initial options for choices.
- **Rename, reorder, hide, mark required or remove** definitions in a draft. Drag a
  row, use its arrow buttons, or press Alt and an arrow key while focused on a row
  control. Name stays visible and required. Removing a definition does not erase
  saved company values. Restore resets presentation defaults, not field membership.
- **Apply** writes the draft on this device; **Discard** restores the last saved
  definitions. A conflicting field update or storage failure prevents applying and
  leaves the draft open. Company changes cannot be saved while a field draft is
  pending. Option/category management outside the field manager remains separate.

The same definitions drive the details panel, validation, export columns (one column
per user field, labelled the user's way) and import auto-mapping. Custom password and private fields are excluded from exports, including the combined custom-fields column. Custom values without a current field definition are also excluded because their privacy cannot be determined; they remain on the local record. The built-in company `password` field is masked in the UI and excluded from exports by default. It can be explicitly selected for export, in which case it is written in plain text. Image naming also excludes it by default; selecting it can reveal it in filenames. Authoring is permission-enforced —
`fields.create` / `fields.edit` / `fields.remove` — so a Company Editor can add records
but not reshape the form.

## Resilience

Records arrive from the seed, the form, file imports and previous versions of the app, so
nothing is trusted:

- `lib/normalize.ts` normalises every record on read/create/update — coordinates become
  validated numbers (out-of-range or `NaN` → `null`, never invented), arrays stay arrays,
  captions and names stay strings.
- `components/ui/ErrorBoundary.tsx` contains failures at four levels: app root, route content,
  the map stage, and the popup. A bad record degrades one surface with a clear message; the
  rest of the app — and the navigation — keeps working, and **Try again** recovers in place.

## Access control (spec §F-P06, Appendix G-2)

| Spec requirement | Implementation |
|---|---|
| 34 canonical permission codes | `lib/permissions.ts` — the list is the type union, so a typo cannot compile |
| Four seeded roles + three templates | Organization Administrator (34), Form Manager (9), Company Editor (7), Viewer (2); Data Import/Export, Map/Data Manager, Auditor |
| Role editor renders all 34 codes, grouped by domain | Users & roles → **Roles & permissions** → per-role modal, with the enforcement point printed under every code |
| An unenforced code is a defect | Every code is checked on a route, a nav item, or an action; an automated audit confirms 34/34 consumers |
| Viewer cannot create by any path | `companies.create` is checked on the toolbar button, the map toolbar, the empty state and the create form |
| Field-restricted values hidden | Not implemented — tracked in `BUILD-NOTES.md` §5 as the remaining gap |

Route, navigation and action checks all read the same table, so a role change re-evaluates the
whole app at once: the sidebar shrinks, guarded routes render the denied panel, and controls that
need a code explain themselves instead of sitting there dead.

## Accessibility & responsiveness

- Keyboard: `/` focuses search, `n` creates a company, `g` then `d|m|c|b|s|y`
  navigates, `Esc` closes dialogs and popups, focus is trapped inside modals.
- Map keyboard support: markers are real buttons (Tab + Enter), the map surface is
  focusable and pans with arrow keys, zooms with `+`/`-`; the gallery takes
  `←`/`→`/`Home`/`End` and the lightbox traps focus.
- Semantics: `role="dialog"`, `role="switch"`, `role="tab"`, `aria-current`,
  `aria-selected`, `aria-pressed`, live regions for toasts.
- 44 px touch targets on interactive rows; sidebar becomes a drawer below 860 px;
  the registry table collapses into stacked cards below 700 px so no column is
  lost on a phone; reduced-motion preference honoured.

## Performance notes

- Map geometry is projected once per mount and memoised; pan/zoom is a single
  `transform` on one `<g>`, so interaction stays at 60 FPS.
- Search is debounced (180 ms) and filtering is memoised.
- Production bundle: 492 kB JS / 55 kB CSS raw — 156 kB / 10 kB gzipped.

## Known scope boundaries

There is no cloud or internet synchronization: devices synchronize only through a project
volume that they can reach on this computer or the local network. The optional read-only
map sidecar does not provide synchronization.


## Local audit fixes and direct raster access

Offline maps offers **Open MBTiles without copying**. It reads a user-selected raster
MBTiles file in slices directly from the file for the current browser document. It does
not store the archive in IndexedDB or OPFS; the layer must be reopened after reloading,
and removing the layer does not delete the original. The existing **Import MBTiles**
button still copies the archive into browser-managed storage. Both paths currently
support raster JPEG/PNG/WebP MBTiles only, not vector MBTiles. Validation can scan
tables, so a dense archive may take considerable time. Browser, OS and disk behavior
may prevent access or limit performance. A dense 200 GB dataset has **not** been tested or certified. The optional read-only sidecar described below is a separate local path; it does not expose an arbitrary path API.

The company create/edit form writes the registry before reporting success and
keeps the draft open on storage failure or a detected stale registry/record. The
check is best-effort in browser mode. In project-volume mode each record write is
transactional and revision-checked. Neither is a substitute for backup. Other legacy editing and import paths do not all use this
confirmed-save path.

Records show their real save state (*Saved · synchronized*, *Saved in this browser*,
*Not saved*), not a simulated queue. Role permission changes and notifications
synchronize through the volume, but they do not provide secure organization-wide authorization.
Company passwords are excluded from default exports and filenames, but can still be
selected explicitly and are then exposed in plain text. Existing image-naming settings are retained, but password tokens from the old settings are removed on migration. Complete backup/restore and secure multi-device security remain unavailable. Local activity history is not a secure, complete or authoritative audit trail.

### Local activity history

Company changes saved on this device produce a best-effort local history (up to
5,000 events). It begins with changes made after this feature is installed; it
does not reconstruct older activity. It records record names, actions, actor
names and timestamps, but not changed field values. Activity may be coalesced
when changes are batched, and history storage can fail independently of the
registry. It is editable/clearable by anyone with access to the browser storage or project profile, not
tamper-resistant, not centralized, and not a complete or authoritative audit.
Export downloads the currently filtered local history as CSV.

### Local company documents

Company detail accepts up to ten documents per record, at most 1 MiB per file
and 3 MiB in total. Files are stored unencrypted with the local registry and
can fail to save if the active local storage is unavailable or full. Keep original files;
the browser store or project volume is not a backup. Download and confirmed removal
operate on the stored files. Seed document entries have no file contents and
cannot be downloaded. When document export is selected, the archive contains
available files and a manifest marking entries without stored bytes as missing.
Document inclusion is not a complete application backup.

### Where data lives (SQLite, fs, browser storage)

- **Project-volume mode** (local host running): the company registry, categories, form definitions, preferences and history are rows in the SQLite file `volume/geocorp-profile.sqlite3` on the project disk, written by the Python host (`sidecar/geocorp_profile_host.py`) over a token-protected loopback API; the page's `localStorage` is a synchronous view of that file. **Photo bytes** are stored in a separate `media` table in the same SQLite file through `/api/profile/media/<id>` (64 MiB per image, total bounded by the project disk with a 16 GiB safety valve), and mirrored best-effort into IndexedDB so images also render if the host is later unavailable. Map files (MBTiles) are read directly from disk; exports and snapshots use ordinary browser downloads or file pickers (Node.js `fs` is not available to pages — the host performs the disk I/O). Clearing browsing data (Ctrl+Shift+Delete) does **not** delete these records: only the browser-side copy is wiped, and logging back in reloads the registry from the file (`npm run test:volume-survival` proves it by wiping every browser-side store for the origin and asserting the company returns).
- **Browser-only mode**: registry/categories/fields/preferences stay in `localStorage` (small, browser-dependent quota); **photo bytes** live in IndexedDB (`geocorp-media-v1`), which uses the far larger origin quota; map data uses IndexedDB/OPFS. **Clearing browsing data (Ctrl+Shift+Delete) permanently deletes this registry** — Settings → Offline & storage shows that warning; run the local program (volume mode) or keep Settings → Backup snapshots to protect the records.
- In both modes the registry stores only `geocorp-media://<id>` references after a save; loading resolves them back to images, and bytes no record references are deleted after the next save. If a media write fails, the image stays inline in the registry exactly as before, so nothing is lost.

### Storage settings and diagnostics

The offline settings show the browser's site-wide storage estimate, if exposed,
not a per-feature accounting or a guaranteed amount of free disk space. The
confirmed shell-cache action only targets cache names beginning with
`geocorp-shell-`; it does not delete imported maps or local records. Clearing
the shell may break offline startup until the app has fetched its files again
while online. Diagnostics export a small local JSON report without record
contents, credentials or map files. Browser connectivity is only a hint, not a
verified server connection. Remote/background sync is unavailable in the demo.

### Local form-definition history
The Forms screen previews a schematic of the one local definition and retains snapshots from the first new publication onward. Restoring a snapshot creates a new version; it does not rewrite company records. These snapshots live in the active local record store, are not a backup or authoritative audit, and cannot recreate older unrecorded versions. Publishing and restoring require the local demo `forms.publish` permission; storage errors and stale registry writes are rejected. The form-definition builder is **not connected** to the separate company editor's `geocorp.fields.v1` settings, and does not implement form submissions, multiple forms, or the removed placeholder validation and submission switches.

### Optional local MBTiles sidecar (experimental)

This Python 3 standard-library sidecar serves the production app and one file
explicitly selected on the command line. From the `geocorp` directory:

```sh
npm ci
npm run build
python3 sidecar/geocorp_sidecar.py --map /absolute/path/to/your-map.mbtiles
```

Open the printed URL **on that same computer**. In Offline maps, assign the
read-only sidecar layer to Satellite or Terrain and enable it. Stop the process
with Ctrl+C; the layer becomes unavailable until it is started again. Sidecar
maps are not copied to browser storage and cannot be removed or exported through
the UI. A different port is a different browser origin with separate local data. If the file changes, restart the sidecar and select the new layer again.
This is not a server for synchronization, and no map from the sidecar is sent
into the hosted preview. The browser uses same-origin relative API requests.

Only indexed raster MBTiles with `tiles` and `metadata` tables, explicit
`minzoom`, `maxzoom`, and a PNG/JPEG/WebP `format` are supported. Tile coordinates
use MBTiles TMS; an index beginning with `(zoom_level, tile_column, tile_row)`
is required to avoid scanning the whole archive. Zooms are limited to z0–44,
and individual tile data to 10 MiB. Supply 256-pixel Web Mercator tiles;
metadata and every image are not exhaustively validated. The optional `bounds`
and `center` metadata improve navigation. The special second terrain table in
paired packages is not exposed by this sidecar; use a separate compatible
archive. Attribution comes from the file's metadata.

The server binds only to IPv4 loopback, serves only packaged assets and the one
selected map, enforces the expected Host and same-origin browser requests, and
opens SQLite read-only. It does not provide a path-selection API, encryption or
user authentication: **other local users and processes may access the served
map**. Do not run it on shared/untrusted machines, expose it through a proxy, or
use it as a production security boundary. Treat the selected archive as trusted;
this prototype has not undergone a security audit. Browser site data on this
origin is separate from an existing hosted version. The sidecar APIs are not
service-worker cached, so a stopped sidecar cannot serve its map.

`npm run test:sidecar` checks tile lookups, index requirements and request guards.
`npm run test:sidecar-browser` exercises the sidecar in Chromium and verifies actual tile drawing. On a Linux filesystem known to support sparse files, set `GEOCORP_TEST_SPARSE=1` to use a sparse logical 201 GiB fixture. That fixture is mostly
empty and does **not** establish that a dense 200 GB dataset will work; disk
performance, browser behavior and platform packaging require further testing.
The sidecar has only been exercised here on Linux with headless Chromium; no
Windows/macOS installers or platform certification are provided.

### Real-browser offline smoke test

After `npm run build`, run `CHROMIUM_PATH=/path/to/chromium npm run test:browser-offline` with a compatible Chromium and its system libraries installed. The test creates a temporary browser profile, imports a small WGS84 shapefile, enables sample maps, closes the browser and stops the local production server, then reopens Chromium offline to check persisted layers and raster pixels. It cleans up the profile; screenshots are written under `node_modules/.cache/browser-smoke`. This is a Linux/headless Chromium smoke test, not certification for other browsers, mobile devices, dense 200 GB data, or all offline scenarios.

### Manual local record snapshot (not a complete backup)

Backup → Save record snapshot makes an unencrypted JSON copy of the current `geocorp.*` record values (from browser localStorage in browser mode, or the project profile in volume mode), excluding the legacy session key. It includes any sensitive data stored in those values, such as company credentials, local account records and private messages. Protect the file and restrict access. Save it to the desired project folder when prompted; where the browser does not support the file picker it starts a normal download instead. A picker write is read back to verify its bytes; a download cannot be verified by the app. Pause edits in other tabs during capture: the consistency check detects some concurrent changes but is not an atomic transaction. Unsaved in-memory data is not included.

This is a point-in-time manual copy, **not** continuous backup, sync, or a complete backup. It can be explicitly imported into a new, empty project volume as described below. IndexedDB, origin-private files (including imported map data), caches, bundled/external assets and session tokens are excluded; retained local history is limited and may be incomplete. There is currently no in-app restore for this snapshot. The live preview runs remotely and cannot automatically write to a project folder on your own device. Browser storage may be cleared or evicted, and files on one device are not protected from device failure; use independent protected copies.

### Experimental project volume (local host only)

The project volume mode runs the built application from a Python program on the same computer. It stores `geocorp.*` record values (company records, embedded images and documents, definitions, settings, local accounts, local messages and the available local history) in the managed file `geocorp/volume/geocorp-profile.sqlite3`. There is no folder picker: the volume is inside the app's own project folder. Moving or deleting the project folder also moves or deletes its volume. The local host uses `http://127.0.0.1:43122/`; the remote Arena preview and ordinary Vite/browser mode still use browser site storage and cannot write to your computer's project folder.

**Setup on Windows (source checkout):** Install Python 3 with the Windows `py` launcher and Node.js 20 or newer with npm. In the `geocorp` folder, run `npm ci` and `npm run build`, then double-click `Start-GeoCorp-Volume.cmd`. Keep the command window open while using the app; open `http://127.0.0.1:43122/` if the browser does not open automatically. Use a writable project folder (Windows usually protects `C:\Program Files`). A fresh volume starts with the demo's bundled sample records and accounts; it does not automatically see records from another browser origin. There is no Windows installer yet and this mode has not been tested on Windows.

**Bring existing browser records over before first use:** In the original app/origin, open Backup → Save record snapshot and keep the unencrypted JSON file safe. Before opening the new volume in a browser, run from the `geocorp` folder:

```powershell
py -3 sidecar\geocorp_profile_host.py --import-records "C:\path\to\geocorp-records.json" --open
```

Replace the snapshot path with the file you saved. Import only works for a new, empty volume; it refuses to overwrite an existing profile, verifies the imported entries, and leaves the source file unchanged. It does not transfer maps, session tokens, caches or other excluded assets. If you already initialized the volume, do not delete or replace it to force an import: preserve both copies and use a separately planned migration. In-app merge/restore is not yet available. The account you previously used may need to sign in again.

In project-volume mode, a second copy of the profile's record values is automatically written to this browser origin's IndexedDB after the project transaction. The blue “Browser copy saved” indicator appears only after the IndexedDB transaction commits; amber means pending, and red means the copy failed or a newer/different copy was preserved. The two saves are **not atomic**: the project write can succeed while the browser copy fails or is still pending. Closing or crashing during a pending copy can leave it older. Use Backup → Download browser copy to select and export the last available copy for the current or another project at this same origin; it may be stale, is unencrypted, and is not automatically restored or merged. If the local host has stopped, opening the app again requires restarting it. Each project profile has a stable identifier so unrelated project volumes are not mixed. The browser copy belongs to the local host's browser origin (including its port), not the remote preview; switching computers or browsers does not sync data. Clearing site data deletes it. Imported maps and session tokens are not included.

Settings → Offline & storage can request persistent browser storage; the browser may grant or deny it. This can reduce automatic eviction but does not increase the browser's quota, prevent manual clearing, or enlarge the ordinary browser-mode `localStorage` company registry. Company **photo bytes no longer live in that registry** — they are stored in IndexedDB (browser mode) or the project volume (volume mode), so gallery capacity is now bounded by those stores instead of `localStorage`. The registry text itself still has the browser's smaller localStorage limit; moving the live standalone registry to a larger transactional store remains unfinished. The IndexedDB mirror uses the browser's origin quota, which is usually larger than localStorage but is not guaranteed. Project Volume and browser mode remain separate origins, and do not automatically synchronize when the local host is not running.

The green “Project volume active” indicator means this local host opened the profile. Record writes use local transactions and revision checks; if a write fails or another tab changes the profile, the app shows a persistent warning and stops further profile writes in that tab. Copy unsaved work before reloading. Two editing tabs are not merged; use one tab at a time. A failure after a request was sent may have committed even if its acknowledgement was lost, so check the record after restarting. Some older actions have best-effort history; history is capped and is not a complete or tamper-proof audit. There is no remote sync.

**Limits and security:** This is an experimental record volume, not yet an unbounded large-data volume. A single stored value (including the entire company registry with embedded images) is limited to 64 MiB; all stored record values together are limited to 256 MiB and 10,000 keys. Requests are bounded, large values are processed in memory and may pause the UI, and free disk space remains finite. Image and document limits still apply. Imported raster/vector maps and basemap packages use the browser's IndexedDB/OPFS, not the project volume; the separate existing read-only MBTiles streaming mode can be enabled with `py -3 sidecar\geocorp_profile_host.py --map "C:\path\to\map.mbtiles" --open`. This does not copy that map into the profile.

Records and snapshots are **unencrypted**, the demo accounts/permissions are not production security, and other programs/users with access to this folder can read or change the data. The host binds only to loopback and checks host, origin and a per-run token, but it is not a hardened multi-user service. Restrict Windows folder permissions. To back up the SQLite file, stop GeoCorp first and copy the project volume to a separate protected device; never rely on one device or copy a live database as a backup. Test restore procedures independently. Running `npm run test:profile-store`, `npm run test:profile-host`, and `CHROMIUM_PATH=/path/to/chromium npm run test:profile-browser` tests this mode on the current system; it does not certify Windows or large/dense map workloads.

### Company images and map details

Company logos and gallery uploads accept BMP, JPEG, PNG, WebP, GIF and AVIF when the browser can decode them. Empty, corrupt and unsupported images are reported without replacing a logo. Each image is limited to 2.5 MiB and 40 megapixels, but there is **no limit on the number of gallery photos per company**: image bytes are stored in the media store (see *Where data lives* below) while the registry only keeps short `geocorp-media://` references, so browser `localStorage` quotas and the profile's per-value cap no longer bound photo counts. BMP and AVIF file types are preserved in image archives. On Interactive Maps, the company details panel displays the currently visible field definitions (including user-added fields) as read-only; edit the company in the Companies area instead.

### Archive deletion

The Archive supports selecting individual archived records or all archived records, with a toolbar **Restore selected** / **Restore all** button that appears with the selection and a confirmed permanent-delete action; individual delete and restore actions remain available per row. Delete requires the local demo `companies.delete` permission and restore requires `companies.archive`. The app checks record state and attempts the storage write before reporting success. Deletion removes the current record and embedded attachments from the active registry, not existing exports, backups, older browser copies or local history; it is not secure physical erasure. In project-volume mode the browser copy is updated asynchronously and can temporarily lag or fail. The local history is best-effort and retains names and IDs for removal events.

### Image archive naming and attribute filters

When **Include images** is enabled and an archive is produced, `All_images/` contains all gallery images and the company logo, with a manifest; `images/` contains the selected primary photo (or the logo, then the first image when no primary is selected). Both directories are included whether field-based naming is enabled or not. The importer also reads older `images/manifest.json` and `photos/manifest.json` archives. Nested KMZ files include their own image copies. Unreadable images stop the export rather than being silently omitted.

The naming control independently selects built-in and visible non-private custom fields (including IP address and, deliberately, the password) in selection order on import and export. Nonempty values are joined with underscores; original case and dots inside values such as `192.168.0.1` or `s3cr3t.pass` are preserved, only characters that are hostile to file systems are removed, and individual values are limited to 60 characters. A combination exceeding 180 UTF-8 bytes is rejected rather than silently dropping later fields. A built-in password can be deliberately selected and is then exposed in filenames; private custom fields are never offered. Use caution when sharing archives. Import naming is applied to the final saved record values and only to incoming images.

Registry, map and export filtering offer the requested standard importance and type choices even when no record uses them, while retaining user-defined choices. Category filters use the configured category list. Status ids from existing records are retained, with the display names Active, Under Review, In Preparation, Inactive and Needs Review.
