# GeoCorp GIS — offline maps, layers and large datasets

**Status:** Requirements and design proposal, not a statement of completed functionality.
**Purpose:** Incorporates the user's requirements for independent GIS layers, detailed offline maps, large datasets, supported formats and geographic accuracy. This document supersedes conflicting technical assumptions in `Offline_Map_Data_Requirements.md`; that document retains source research and the two proposed regional bounds.

## 1. Desired outcome

A user can select an entire available map area or define a smaller geographic area, acquire or import appropriately licensed datasets, store them in one managed local data location, and use the installed map without an internet connection. The viewer offers a worldwide overview and zooms to the maximum **available source detail**, including buildings and streets where the licensed data actually provides it. It offers satellite, street and terrain display modes, plus independently managed overlays.

This is a target capability. Current low-resolution demo files are not high-resolution coverage, and no provider contract, data coverage, pricing or actual positional accuracy is implied by this specification.

## 2. Current implementation and gaps

**Historical snapshot:** This section was written before later implementation. In particular, its old raster import limits and layer-control descriptions are outdated. See `geocorp/README.md` for current behavior, the experimental read-only MBTiles sidecar, supported WGS84 Shapefile ZIP imports, and current test limitations. The requirements below remain targets, not claims of completion.

- The existing React/Vite web application has a vector basemap and a raster MBTiles viewer, a satellite/terrain quick switch, imported GeoJSON/TopoJSON/KML/GPX basemaps and a bounded two-layer XYZ download. Offline Maps and the main map share a persistent layer stack: raster and WGS84 vector overlays can be interleaved above the selected base, with individual visibility and opacity, vector color and optional labels. Layers can be removed from the stack without deleting their data, restored, or deleted with confirmation and permissions; deleting a paired raster package removes both views. The vector viewer also displays imported overlays and hideable Natural Earth boundaries. The raster viewer does not yet offer a separate reference-boundary layer, and composition does not export a merged dataset. Road/building data must be supplied by the user; there is no styled vector-tile renderer.
- Downloads retry transient network errors while the page stays open, but durable automatic resume after reload or interruption remains unimplemented. Incomplete data is not presented as a completed package.
- The vector import accepts declared EPSG:3857/900913 and reprojects to WGS84, rejects unsupported explicit CRSs, and retains newly imported original files for export. KML/GPX conversion does not cover all extensions and styles. Imports remain full-memory and size-limited.
- Offline maps displays browser-reported storage usage/quota and can estimate transfer size from a user-supplied average tile size; this is not an authoritative free-disk or persistent-storage guarantee.
- The raster import currently caps MBTiles at **150 MiB** and opens the complete archive in `sql.js` memory. The vector basemap importer checks the text length against **20 × 1,024 × 1,024 JavaScript UTF-16 code units** (reported in its UI as 20 MB) and parses it in memory. The paired downloader currently limits downloads to **1,500 tiles combined** and **120 MiB tile data**, with a 2 MiB per-tile check. These are current constraints to replace, not accepted limits for the target system. Do not remove them in isolation while retaining full-file buffering: doing so can crash a device or lose data.
- The current raster view uses Web Mercator and translates XYZ Y to MBTiles TMS Y without 32-bit shift overflow. It shows source tile maximum and identifies overscaling; it supports imported raster tile zooms through z44, a numeric safety limit of the canvas coordinate calculation rather than the former z21 ceiling. The paired downloader still accepts z0–18, actual ground resolution/accuracy metadata is not verified, and the separate vector viewer has its own zoom constraints.
- Existing raster imports are geared to JPEG, PNG and WebP tile images; an `.mbtiles` extension alone does **not** imply vector tile rendering. A GeoCorp-specific second table in paired packages is not universally compatible with other MBTiles readers. The current generic importer does not implement the full format list below.
- Imported/downloaded raster data resides in browser IndexedDB. Production builds now generate a content-versioned precache of all emitted app assets and bundled sample files; a service-worker simulation tests those assets offline after installation. An actual browser cold restart, UI interactions and data persistence are not yet verified end-to-end; first installation still requires network access. Existing Europe imagery provenance and redistribution rights must be reviewed before production distribution.
- No high-resolution supplier or comprehensive street/building/terrain dataset for the requested region has been selected. Earlier coordinates gave two different rectangles around Israel; final boundaries, priority areas, deployment platforms and provider rights remain open. No new map data or large-scale implementation is supplied by this document.

## 3. Layer and viewer requirements

### 3.1 Layer types

1. **Satellite/aerial imagery:** licensed images, with source date, geographic coverage, native ground sampling distance, maximum native zoom or equivalent, accuracy metadata and attribution. Availability varies by location.
2. **Street maps:** streets, roads, highways and road networks, including styling and labels as available from the dataset. A rendered street map and editable/searchable vector roads are distinct capabilities.
3. **Terrain:** elevation-derived hillshade and other available landform visualization; contours, labels and numeric elevations are separate layers/capabilities and must not be implied by hillshade alone.
4. **Buildings:** polygons/footprints and geographic boundaries when present in vector source data; render outlines and fills separately from a raster photograph. Optional building attributes must remain accessible.
5. **Additional layers:** roads, labels, administrative boundaries and user-imported geographic layers, including points, lines, polygons, rasters, and tile sources as appropriate.

### 3.2 Control and composition

- Independently enable/disable each layer, combine compatible layers, change display order, and adjust opacity without changing the underlying data. Support roads, buildings, labels and boundaries above satellite imagery, with attribution visible for every displayed source.
- Offer Satellite, Street and Terrain modes as configurable presets of the layer stack, not as a substitute for independent toggles. Switching modes must not silently delete a user's layers or their saved preferences.
- Distinguish raster basemaps from transparent overlays and prevent an opaque raster from unintentionally hiding lower layers; explicitly show visibility and ordering. Preserve map center and scale when toggling compatible layers.
- Permit selection/import of additional datasets; show each layer's name, source, type, extent, CRS, native resolution or zoom range, date, visibility, opacity, order, license and attribution where available. Allow hide/remove without deleting unrelated maps or company records.
- Render overlays in a shared view projection, maintaining consistent position for map geometry, tiles, labels and company markers. Handle missing data and out-of-coverage areas explicitly; do not silently substitute an unrelated map or stretch incomplete images as if complete.
- Provide keyboard-accessible, responsive English/Arabic controls with correct RTL layout and actionable errors. Layer styling and display settings are device-local unless an organization-wide persistence mechanism is separately specified.

## 4. Zoom and geographic precision

- Provide continuous navigation from a world overview through regional, national, city and street scales, with smooth pan and zoom and automatic selection of locally available tiles at the appropriate level.
- Remove fixed application-wide zoom ceilings that prevent access to higher-resolution datasets. Determine permitted view zoom from available layers, source metadata, display requirements and underlying numeric/rendering limits. Where layers differ, show their coverage and native maximum independently. Technical numeric, engine and device limits must be identified and reported, not presented as unlimited support.
- Clearly distinguish **view zoom**, **maximum native data zoom**, **native pixel/ground sampling distance**, and **positional accuracy**. Overscaling an image magnifies existing pixels; it does not create additional detail or improve accuracy. Where metadata is absent or unreliable, show it as unknown instead of guessing. Do not claim a Google-equivalent maximum or building-level detail without an actual suitable source.
- Support 256- and/or 512-pixel tile schemes only after verifying the source matrix and scale. MBTiles row numbers use TMS; XYZ requests use top-origin Y. Avoid 32-bit bitwise arithmetic for zoom-dependent tile calculations if that would overflow; validate supported integer ranges, latitude limits, wrap and boundary conditions.
- WGS84/longitude-latitude coordinates and Web Mercator are required. Web Mercator does not cover the poles (approximately ±85.051129°); a true full-world/polar view requires a separate suitable projection and renderer, or an explicit indication of that limitation. Handle antimeridian-crossing areas deliberately; do not silently reverse bounds.
- Geographic alignment is limited by source accuracy, CRS, datum, map projection, resolution, transformations and available grid files. Record transformation and expected uncertainty; if a CRS or required grid is unknown, request clarification or fail clearly rather than silently placing data inaccurately. Never promise mathematical zero error or guaranteed real-world accuracy.

## 5. Storage, size and data lifecycle

### 5.1 No arbitrary size or tile-count ceiling

- Replace the current fixed 20 MiB GeoJSON, 150 MiB MBTiles and 1,500-tile download restrictions with architecture that supports large data incrementally. Do not substitute a new arbitrary application-wide file or tile limit.
- Use bounded-memory, incremental reading, writing, indexing and tile retrieval. Do not load complete large archives, parsed feature collections or SQLite databases into RAM. Avoid whole-database browser `sql.js` loading for large packages. Support multiple city, country and regional datasets, and worldwide data where practical.
- Storage is constrained in reality by filesystem, OS, browser quotas/eviction, available disk, address space, database/index design, API/provider limits and resource requirements. The application must measure/report these limits and handle them safely; it cannot guarantee that every device can store any size. Temporary safety throttles or resource budgets must be transparent and configurable where feasible, not hidden arbitrary dataset ceilings.
- Before work, show available/estimated storage when the platform permits, estimated tile count, transfer size and temporary working space; explain that estimates depend on provider data, compression and coverage. Give clear insufficient-space/quota messages and do not report success if a write is incomplete. Check again during acquisition.

### 5.2 Unified location and persistence

- Designate one configurable, managed local map-data root **per device**, with a catalogue of packages and layers. It may contain multiple files, databases and indexes while appearing as one managed location. Preserve originally supplied data and required sidecars when licensing allows; record provenance, CRS, attributes, coverage, zoom/resolution, checksums and attribution. Derived indexed tiles may be separate from the original, clearly marked as derivatives. No credentials or API keys in exported packages or Git.
- An export/import transport may be a single container or manifest-based folder/archive. The current paired MBTiles extension is not a general multi-layer GIS standard; define and version a compatible interchange format before promising all other GIS tools can consume it.
- Support persistent data on every intended device, explicit migration, backup, removal, rollback and integrity verification. Large generated assets should not be committed to Git by default; use approved external storage or installer/package delivery.
- Use resumable acquisition and import **where the source, file format and platform support it**: durable job state, checked ranges/chunks, idempotent writes, cancellation, retry/backoff and interruption recovery. Where safe resume is impossible, report that and allow a clean retry. Never leave an incomplete package presented as complete.
- A browser may deny persistent storage, apply quota below free disk, clear data or disallow unrestricted direct filesystem access. Evaluate browser OPFS/IndexedDB capabilities and storage persistence on every target platform; request persistence where available and explain its limits. If local multi-gigabyte datasets are a hard requirement on devices where the browser cannot satisfy it, select a native desktop/mobile wrapper or a user-managed local service using indexed disk storage. Do not imply that the existing Vite/PWA build already provides native direct-disk support.

## 6. Format support and validation requirements

Content inspection and actual decoding/rendering are required; checking a filename extension is insufficient. The table describes **required future support**, not current implementation.

| Family | Format and extensions | Required processing |
| --- | --- | --- |
| Vector | GeoJSON `.geojson`, `.json`; TopoJSON `.topojson` | Parse/validate features, topology and geometry; preserve attributes and CRS semantics; incrementally index large inputs. |
| Vector database | GeoPackage `.gpkg` | Inspect SQLite contents and spatial reference tables; enumerate multiple feature layers and supported geometries, retain attributes and indexes. Handle supported raster tile tables separately. |
| Vector files | Shapefile `.shp`, `.shx`, `.dbf`, `.prj` | Treat components as a set, with `.cpg` encoding when supplied; validate matching basenames, coordinate system, geometry and attributes. Define folder/ZIP import and reject incomplete sets with actionable messages. |
| Vector documents | KML `.kml`, KMZ `.kmz` | Decode supported geometries, styles and overlays; inspect KMZ safely; record unsupported elements and do not fetch external/network-linked resources while offline without explicit import. |
| Vector tracks | GPX `.gpx` | Import points, tracks and routes with attributes and coordinate validation. |
| Vector table | CSV `.csv` | User selects coordinate columns, decimal conventions, CRS and header; validate records and preserve attributes. |
| OSM | OSM PBF `.osm.pbf` | Process nodes, ways and relations, preserve selected attributes, resolve relations/geometry, index incrementally and build or render a supported style; an extract is not itself a ready-made styled map. |
| Raster tiles | Raster MBTiles `.mbtiles` | Inspect SQLite schema and metadata, differentiate raster vs vector content, support listed image encodings and TMS addressing, read by indexed tile without loading the entire file. |
| Georeferenced raster | GeoTIFF `.tif`, `.tiff` | Inspect pixel bands, geotransform, CRS, nodata and overviews; support tiled/windowed reading, reprojection and multiresolution rendering. Distinguish image imagery from DEM values. |
| Raster image | PNG `.png`, JPEG `.jpg`, `.jpeg` | Render as a geographic layer only when georeferencing and CRS are present in supported metadata/sidecars (for example a world file and projection) or supplied by the user. Plain images have no inherent map location. |
| Vector tiles | Vector MBTiles `.mbtiles` | Detect MVT/PBF content and schema; decode feature geometry/attributes and apply an offline-available compatible style, sprites and fonts. |
| Vector tiles | Mapbox Vector Tiles `.pbf` | Distinguish an individual MVT tile from an OSM PBF extract; require tile matrix/z/x/y or supported archive context and a compatible schema/style. A bare `.pbf` name is ambiguous. |
| Vector tiles | PMTiles `.pmtiles` | Inspect archive version, tile type, compression, matrix metadata and bounds; use random-access range reads of the local file and the appropriate raster or vector decoder. |

Reject unsupported variants, malformed archives, unknown or unavailable coordinate systems, missing georeferencing and missing sidecars explicitly. Clearly distinguish data that is imported as a raw archive from a layer that has actually been decoded and rendered. Format-specific features and CRS coverage must be listed and tested, not generalized as complete merely because one example works.

## 7. Acquisition, licensing and offline operation

- Download only datasets and delivery services that explicitly permit the intended bulk acquisition, local caching, duration, multiple-device use and distribution. Preserve required notices and on-map attribution. Open underlying data does not imply that a public tile server permits bulk downloads.
- Standard Google Maps Platform terms do not permit a generic bulk/offline download. No Google-like dataset or visual accuracy is implied. Existing user preference permits a non-Google licensed provider; choose the exact provider and terms before acquiring high-resolution imagery. Do not embed or request private credentials in chat or client-side bundles.
- Support a user-selected bounding box/polygon and whole **available** dataset area, subject to actual coverage, source terms and storage. Build a plan with source imagery, terrain/DEM, roads/buildings and their independent extents and zooms; the result must report missing coverage rather than calling it complete.
- Once the application and selected maps are installed and marked offline-ready, it must run with the network disabled: start/restart the application, render local tiles and vector features, switch layers, adjust zoom/pan and access installed datasets. All required runtime chunks, styles, fonts, sprites, attribution and projection grids must be local. Browser/OS policies, expiration, license restrictions and storage eviction still apply and must be disclosed.
- Define whether first-ever application launch must work offline or whether online installation/preparation is allowed. The user previously indicated they will download data before running offline; the detailed install method and each device/OS remain to be decided. Offline use on multiple devices does not imply that provider licensing allows redistribution.

## 8. Acceptance and verification plan

1. **Layer composition:** use independently sourced aligned raster and vector fixtures; toggle each layer, change order and opacity, show roads/buildings/labels/boundaries over satellite, switch the three presets, and verify positions and company markers remain aligned and the camera is preserved.
2. **Zoom:** test global overview, regional/city/street navigation, source-native and overzoom display. Verify a layer with native zoom higher than 21 is not clipped by an arbitrary application ceiling; do not claim detail at a zoom or location lacking source data. Test tile edges, TMS/XYZ conversion, antimeridian and Mercator latitude boundaries.
3. **Formats:** for each format/variant claimed supported, use valid representative fixtures including multiple layers, geometries/attributes and actual rendering; test ambiguous PBF, raster vs vector MBTiles, sidecars, georeferenced vs non-georeferenced imagery, malformed files, missing CRS and unsupported variants.
4. **CRS and accuracy:** verify known control points, transformations, datum/grid availability, metadata and display alignment within source-appropriate tolerances. Explicitly document measured tolerances and uncertainty rather than assuming that all source data is exact.
5. **Capacity and recovery:** import and query datasets larger than the current 20 MiB and 150 MiB limits and acquire more than 1,500 authorized test tiles; test multiple large packages on representative target hardware. Measure peak memory, storage and query performance. Interrupt, resume or restart according to format capability; test corruption, quota/full disk, cancellation, cleanup and no lost unrelated user data.
6. **Offline:** on a clean target device, perform the agreed installation and import procedure, mark it ready, disconnect all networking, restart, and verify all listed viewer operations and previously installed layers without external requests. Test storage persistence/eviction and permissions independently for each supported OS/browser.
7. **Compliance:** verify licenses, offline rights and attribution for each actual source and each intended device/distribution method; verify no raw secret is included in metadata, exports or logs.

## 9. Proposed implementation stages and open decisions

1. **Choose platforms, source and area**; verify offline rights and a realistic sample of imagery/terrain/road/building data. Confirm storage size and deployment model from actual provider information.
2. **Replace the large-data storage and indexed access foundation**, including package catalogue, persistent location, quota reporting, incremental import and durable job state. Keep existing data migratable and accessible; do not remove current limits before their underlying cause is addressed.
3. **Introduce a compositing viewer** with independent raster/vector layer controls, styles, attribution, supported zoom range and CRS handling. Import one small licensed sample of each layer and verify alignment.
4. **Add format adapters in tested groups**, beginning with the formats actually needed for the chosen data, then the rest of Section 6. Require working decoding, rendering and error handling for each claim.
5. **Harden offline installation, interrupted transfers, scale testing and multi-device distribution**. Test on the agreed platforms before reporting the complete requirements as delivered.

**Outstanding decisions:** target operating systems and browsers; independent offline devices versus a local network service; exact authoritative bounds among the previously supplied alternatives; whether high-detail coverage is needed everywhere or only priority areas; exact providers/rights and their native resolution; expected budget and storage; and offline-first-launch versus prior online installation. These decisions affect feasibility and should not be silently inferred.
