# Offline satellite and terrain maps — requirements and implementation proposal

**Status:** Historical proposal and source research prepared on 26 November 2026. Some implementation and small sample acquisition occurred afterward; historical statements below about the application and implementation status may no longer be current.
**Current expanded requirements and implementation gaps:** [Offline GIS layer platform requirements](Offline_GIS_Layer_Platform_Requirements.md). That document supersedes conflicting technical assumptions here.
**Original scope:** GeoCorp GIS offline raster maps, satellite imagery and terrain.

## 1. Decision needed: source and rights

Google's 2D Map Tiles API offers satellite and terrain imagery ([1](https://developers.google.com/maps/documentation/tile/2d-tiles-overview)). However, its published policies prohibit prefetching, caching or storing content except as expressly permitted by the applicable agreement, and list offline use as prohibited ([1](https://developers.google.com/maps/documentation/tile/policies)). Google's FAQ also says not to access tiles or satellite imagery using a bulk tile download script outside Google Maps Platform ([2](https://developers.google.com/maps/faq?csw=1#usagelimits)). Accordingly:

- **Do not bulk-download, package, redistribute, or ship Google Maps imagery for offline use under the standard terms.** Do not treat a consumer Google Maps offline download as a license to distribute imagery in this application.
- If the organization has an agreement that explicitly authorizes this particular offline use and distribution, have the agreement reviewed and confirm the permitted acquisition mechanism, geographic scope, caching period, attribution, and redistribution conditions before design or implementation. No credentials are needed in chat.
- Otherwise, select a provider and dataset whose license **and delivery-service terms** allow the intended download, offline storage, derivative tiles and distribution. An open data license alone does not automatically grant permission to bulk-download a public tile server. The OSM Foundation's standard raster tile service, for example, prohibits offline prefetching and tile archives; use a licensed package, an approved supplier, or self-hosted tiles instead ([1](https://operations.osmfoundation.org/policies/tiles/)). This policy applies to that service, not automatically to every OSM-derived service.

**Potential sources, to be approved rather than silently substituted:**

| Layer | Candidate | Considerations |
| --- | --- | --- |
| Satellite | Copernicus Sentinel-2 | Visible bands have 10 m resolution; useful for regional context, but not equivalent to detailed Google aerial imagery ([1](https://sentinels.copernicus.eu/documents/247904/685211/Sentinel-2_User_Handbook)). Review the exact product, acquisition method, terms and credit. |
| Satellite | USGS Landsat | Open-data satellite scenes in GeoTIFF bands; verify coverage, acquisition dates, cloud cover and source attribution ([2](https://www.usgs.gov/landsat-missions/landsat-collection-2-level-1-data)). |
| Terrain | USGS 3DEP, where coverage is available | Public-domain elevation data in GeoTIFF; US coverage and resolution vary by product ([2](https://data.usgs.gov/datacatalog/data/USGS:3a81321b-c153-416f-98b7-cc8e5f0e17c3)). A DEM needs processing into hillshade/contours and a rendered basemap. |
| Terrain | Copernicus DEM | Review the chosen product's access conditions and license; the published WorldDEM-30 license specifies conditions and attribution ([1](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM/resources/license/License-COPDEM-30.pdf)). It is elevation data, not a finished street/topographic map. |
| Roads, labels and features | Licensed extract of OpenStreetMap data | Requires rendering and the applicable OSM attribution/license; offline download from the standard OSM tile server is not permitted ([1](https://operations.osmfoundation.org/policies/tiles/)). |

For street-level or building-level imagery, a separately licensed high-resolution aerial/satellite dataset will likely be needed. A raster image or DEM does not automatically provide searchable addresses, routes, roads, buildings or editable geographic features.

## 2. Required decisions before downloading

1. **Area of interest:** polygon or bounding box in WGS84, given as west, south, east, north in decimal degrees; identify any antimeridian crossing and required locations. Do not infer coverage from the user's location.
2. **Imagery and terrain sources:** exact dataset names, providers, imagery dates or acceptable date ranges, cloud-cover criteria, licenses, attribution and rights to distribute.
3. **Detail:** minimum and maximum map zooms and target ground resolution per layer; specify whether roads, contours, labels, boundaries and elevation values are needed, not just visual appearance.
4. **Storage and delivery:** maximum download size, device storage budget, supported target devices, packaging and distribution method; decide whether assets can be published with the application or must remain externally distributed.
5. **Offline behavior:** whether offline means after first online installation, after importing a pack, or first launch without any network connection; update frequency, retention and rollback.
6. **Access and operation:** who may create/import/remove packs, allowed concurrency/quotas and any source authentication and billing. Never put API credentials in the project or a browser bundle.
7. **Approval:** authorization to use the chosen provider and the chosen geographic area. Google requires explicit applicable offline rights before a Google-based offline design can be considered.

A “complete map” needs a bounded area and detail level. A complete global Web Mercator pyramid from z0 through z18 has **91,625,968,981 tiles per layer**, before sparsity and missing data; this is not a reasonable default download or Git asset. Disk estimates must be computed from the chosen area, levels and actual sample encoding before acquisition.

## 3. Current application: verified facts and limitations

- `geocorp/public/offline-demo/` already contains two actual raster MBTiles demo archives, named `satellite-europe.mbtiles` and `terrain-europe.mbtiles` (approximately 2.0 MiB and 2.4 MiB). Their metadata labels them as NASA GIBS VIIRS and OpenTopoMap/OSM respectively, not Google. Each currently contains 177 tiles across z0–6, with a metadata bounding box of west -12, south 36, east 33, north 71. These are small, low-zoom demonstrations, not a complete detailed dataset. Provenance and redistribution rights for these existing files should be verified independently before release.
- `src/lib/rasterLayers.ts` reads image MBTiles via `sql.js`; map viewers render the raster with a 256-pixel Web Mercator grid. Tile rows are looked up with XYZ-to-TMS Y inversion. JPEG and PNG image tile bytes are used by the renderer; vector MBTiles are **not** currently supported.
- User-imported MBTiles are stored in IndexedDB, limited to **150 MiB per file** by the current importer, and are initially classified as `custom`. Existing automatic satellite/terrain selection prefers bundled layers, so importing a pack alone does not guarantee that the satellite/terrain toggle selects it.
- The existing optional region download is capped at 1,500 tiles and uses configured NASA GIBS and OpenTopoMap endpoints, not Google. **Do not assume bulk/offline use is authorized merely because a source appears in the UI**; review each endpoint's terms, attribution, limits and intended redistribution before use. The download requires network access and may fail due to service policy or browser CORS.
- `public/sw.js` precaches only the basic shell. Other app chunks, WASM, and bundled map files are cached on demand after being fetched. Therefore a first offline launch, an unvisited screen, or an unrequested bundled layer is **not guaranteed** to work. The service worker currently falls back to `index.html` for failed same-origin GETs, which is unsuitable for missing binary assets. A production offline-readiness test and improved precaching/error handling are required.
- Browser storage is quota-dependent and can be cleared or evicted. Desktop packaging and browser/PWA storage behavior must be validated separately. Existing `sql.js` reads a complete MBTiles archive into memory, so increasing the 150 MiB cap alone is not a safe large-map solution.

## 4. Proposed package and file formats

One release folder, versioned outside Git when large:

```text
map-package/<region>-<version>/
  manifest.json                  # package metadata and checksums
  satellite.mbtiles              # raster JPEG/PNG tiles
  terrain.mbtiles                # raster JPEG/PNG hillshade/topographic tiles
  attribution.txt                # exact, source-specific visible credits
  licenses/                      # source terms / notices allowed to distribute
  provenance.json                # dataset IDs, source URLs, dates, processing
  checksums.sha256               # integrity for distributed files
```

**Manifest requirements:** schema version, package ID/version, layer IDs and kinds, source and license identifiers, attribution, WGS84 bounds `[west,south,east,north]`, center, zoom range, tile size, image format, tile count, file size, SHA-256, acquisition and build dates, coverage and quality notes. JSON encoding is UTF-8. Store file-relative paths only; never store tokens.

**Raster delivery format:** MBTiles SQLite with `metadata(name,value)` and `tiles(zoom_level,tile_column,tile_row,tile_data)`, a unique z/x/y index, JPEG or PNG tiles, and metadata including `name`, `format`, `bounds`, `center`, `minzoom`, `maxzoom`, and `attribution`. Use EPSG:3857 Web Mercator imagery, WGS84 geographic bounds, and TMS row numbering within MBTiles. XYZ row `y` converts to TMS row `(2^z - 1) - y`. Avoid unsupported formats until the importer is extended and tested. For antimeridian-crossing areas, split extents or explicitly implement wrap-aware coverage.

**Source/intermediate formats:** GeoTIFF/COG for satellite and elevation source rasters, plus provider metadata and provenance; OSM PBF or GeoPackage for licensed vector data if roads/labels are needed. These inputs require processing and are not currently direct raster-layer imports. A DEM rendered into hillshade is a visual image; retain the elevation source separately if numerical height queries are required. Vector tiles, GeoPackage and direct COG display are future work, not current capabilities.

**Distribution:** package a small approved dataset with the app only when its size and license permit; otherwise provide a downloadable, versioned artifact and integrity-checked import. Keep multi-gigabyte rasters and generated tiles out of ordinary Git history; use approved artifact/object storage or an external delivery mechanism. Select the exact installation mechanism after deciding target platform and offline-first-launch requirement.

## 5. Implementation requirements after approval

1. Build a reproducible acquisition/processing tool for the **approved source only**: explicit source configuration, AOI, zoom range, tile budget, timeout, rate/concurrency limits, retries/backoff, cancellation/resume, license acknowledgment, and no hard-coded credentials. Google offline acquisition stays disabled unless an explicit agreement permits it.
2. Estimate tile count, download size and disk requirements before work; require user confirmation for the final plan. Validate bounds and levels, clamp Web Mercator latitude, handle wrap deliberately, and never enumerate the entire globe by accident.
3. Obtain source imagery/elevation from an authorized channel, verify IDs, dates, coverage and checksums, create true-color imagery and terrain rendering with documented resampling/nodata settings, then generate separate raster MBTiles. Keep provenance, software versions and build parameters.
4. Validate SQLite integrity, z/x/y ranges, unique tiles, image decoding, expected coverage, format and attribution; fail rather than silently labeling incomplete packs as complete. Generate SHA-256 and manifest. Confirm no credentials appear in files or logs.
5. Extend the importer/install workflow to validate the manifest and archives, report progress and storage failures, assign satellite/terrain kinds, support switching the intended installed layer, preserve attribution, and safely replace/rollback packs. Reassess 150 MiB and `sql.js` memory limitations; browser storage quotas and desktop support require explicit design and tests.
6. Make offline readiness explicit: install/cache all required shell chunks, WASM, map resources and selected pack before reporting ready. On missing tiles show a clear empty/outside-coverage state, not a substituted HTML response. Verify fresh installation and network-disabled restart on every supported platform.
7. Provide bilingual English/Arabic UI and attribution, RTL-safe controls, accessible selection and actionable errors. Restrict pack management using the existing map-management permissions; visibility of a layer is not an access-control boundary.
8. Document update, removal and rollback; confirm that uninstalling map packs never deletes company records or user-entered coordinates. No location or credentials should be sent to third parties without explicit choice.

## 6. Proposed download/build code contract

No downloader is implemented in this specification phase, and no code for bulk Google Maps downloading is proposed under the standard terms. After source, rights and area approval, the tool should accept a contract along these lines:

```text
map-pack build --source <approved-source-id> --layer satellite|terrain \
  --bounds <west,south,east,north> --min-zoom <n> --max-zoom <n> \
  --output <external-package-directory> --max-bytes <budget>
map-pack validate <external-package-directory>/manifest.json
```

The exact implementation and commands depend on whether the approved source supplies scenes/DEMs, an offline package, or a tile API explicitly permitting bulk access. A generic URL-scraping script is not a substitute for those permissions. The tool must be tested against a small authorized fixture before any real bulk acquisition. No Google map, new imagery, download script, or service credentials have been added as part of this proposal.

## 7. Acceptance criteria

- Both layers cover the approved bounds at the approved detail/zoom; no unsupported guarantee is made outside them.
- Satellite and terrain switch correctly, markers and coordinates align, attribution remains visible, and missing/outside-coverage tiles are obvious.
- All files in the package pass manifest/checksum, metadata and SQLite validation; distribution rights and exact credits are documented.
- On a clean supported device, follow the approved install procedure, disable networking, restart, and navigate both layers and company markers. No network is required after the agreed offline-ready point.
- Import/replacement, interrupted or corrupt packages, storage quota exhaustion, removal, permissions, RTL and keyboard interaction are tested. Deleting or replacing a pack does not alter company data.

## 8. Regional planning update — 26 November 2026

The requested area is Israel and surrounding coverage as defined by coordinates, not by an assumed political boundary. The user provided **two different bounding boxes**; which is authoritative remains to be confirmed:

| Candidate | West | South | East | North |
| --- | ---: | ---: | ---: | ---: |
| A — smaller | 34.268009 | 29.497084 | 35.900936 | 33.364033 |
| B — larger | 32.5195 | 28.8832 | 36.8042 | 33.6329 |

B contains A and additional surrounding territory and sea. Both are rectangles, not country boundary polygons; A's northern limit is slightly south of B's and should not be assumed to include every intended location. The user wants roads, labels, contours and street/building-level imagery where licensed imagery is available. They wish to acquire maps in stages and use them offline on multiple devices. No storage cap, exact device operating systems or provider contract has been confirmed.

### Candidate provider and constraints

**MapTiler on-prem datasets are a candidate for evaluation, not an approved or verified complete solution.** The [regional catalog](https://www.maptiler.com/on-prem-datasets/asia/israel-and-palestine/) lists satellite, hillshade, vector roads and contours, and links to a high-resolution imagery offering. Ask MapTiler to confirm actual coverage, acquisition dates, imagery resolution, available packaged extracts, formats, pricing, offline activation, and permission to install and use on each intended device. Its [on-prem terms](https://www.maptiler.com/terms/server-data/) distinguish permitted licensed data downloads from prohibited tile scraping and restrict multiple server deployments; request a custom agreement if needed. Do **not** assume the hosted tile endpoint permits bulk tile downloads or that the current license allows redistributing downloaded packs. Cost and high-resolution coverage are not confirmed.

The catalog's [regional medium-resolution imagery](https://www.maptiler.com/on-prem-datasets/dataset/satellite-2021/asia/israel-and-palestine/) is z0–13 and WebP: it is not suitable evidence of building-level detail and the current renderer treats non-PNG imagery as JPEG, so compatibility must be implemented or data converted **if the license permits**. Their listed OSM and contour layers are vector tiles, which the existing app cannot render. They would need offline vector rendering with local styles/fonts/sprites, or an appropriately licensed rasterization pipeline. Hillshade by itself has no roads, labels or contour lines. Geofabrik's [regional OSM extract](https://download.geofabrik.de/asia/israel-and-palestine.html) is another candidate for self-rendered roads and labels, but its coverage must be checked against the chosen rectangle; acquire adjacent extracts if needed and follow OSM terms. Separately source and license DEM data for contours.

### Illustrative storage planning — not a provider quote

The table counts every 256 px Web Mercator tile intersecting the rectangle, summed from z0 through the maximum zoom, for **one complete raster layer**. The total assumes a hypothetical average of 30–100 KiB per compressed tile and excludes SQLite overhead, app, DEM, roads/labels, second layers, downloads/intermediates, temporary build files and copies. Actual provider package format, compression, coverage, blank/sea tiles, sparse storage, and price may differ substantially; sample or obtain a provider quote before purchase. Counts describe tile-grid output only and do not imply that source imagery exists at that detail.

| AOI | Zoom | Approx. tile count | Raster-only range (GiB) |
| --- | ---: | ---: | ---: |
| A | 0–16 | 328,657 | 9–31 |
| A | 0–17 | 1,312,653 | 38–125 |
| A | 0–18 | 5,242,033 | 150–500 |
| B | 0–16 | 1,056,534 | 30–101 |
| B | 0–17 | 4,218,022 | 121–402 |
| B | 0–18 | 16,855,878 | 482–1,608 |

At approximately 31° latitude the tile pixel sizes are about 2.05 m at z16, 1.02 m at z17 and 0.51 m at z18. These are display sampling sizes, **not source ground resolution**: zooming into 10 m imagery does not create building-level detail. Compression assumptions use KiB and outputs are GiB (1 GiB = 1,024³ bytes). Offline duplicates consume space on each device. A practical starting option is a lower-zoom regional pack and separate higher-detail packs only for priority areas, with the final per-device budget established after a sample and license quote. Do not claim 100 GB is enough for a full z18 layer.

### Staged multi-device workflow to design

Acquire an authorized low-zoom regional package first; add optional small high-resolution areas one at a time. Each area must carry bounds, layer/zoom details and integrity hashes; packs may overlap, so define deterministic precedence (region-specific highest-detail coverage first, then lower-detail fallback) and show missing coverage. Deliver the approved application, dependencies, fonts, attribution and selected maps to each device, for example through a trusted removable drive. Verify device-specific licensing and storage, and test offline after installation. Installation and updating may require a network initially, but the agreed installed set must work without network when launched and restarted. A browser's present 150 MiB import cap, quota limitations and full-archive-in-memory reader are insufficient for the multi-gigabyte ranges above; architecture and distribution must be selected for the actual operating systems before implementation.

**Pending approvals:** select A, B or corrected coordinates; identify target devices/OS and whether each is independently offline or shares a local offline server; choose priority subareas and minimum detail; obtain a provider quote and written multi-device/offline authorization; decide the budget after inspecting representative data.

## References

Google Map Tiles API policies: [1](https://developers.google.com/maps/documentation/tile/policies).
Google Maps Platform FAQ: [2](https://developers.google.com/maps/faq?csw=1#usagelimits).
Google 2D tiles overview: [1](https://developers.google.com/maps/documentation/tile/2d-tiles-overview).
OSM Foundation tile policy: [1](https://operations.osmfoundation.org/policies/tiles/).
Sentinel-2 user handbook: [1](https://sentinels.copernicus.eu/documents/247904/685211/Sentinel-2_User_Handbook).
USGS Landsat data access: [2](https://www.usgs.gov/landsat-missions/landsat-collection-2-level-1-data).
USGS 3DEP collection: [2](https://data.usgs.gov/datacatalog/data/USGS:3a81321b-c153-416f-98b7-cc8e5f0e17c3).
Copernicus WorldDEM-30 license: [1](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM/resources/license/License-COPDEM-30.pdf).
