# Local demo review — 26 November 2026

This is a review of the current implementation and automated checks, not a production certification. Do not make a payment based on an assumption that the whole product is complete. This project does not implement payments.

## What has been implemented and exercised

- Company registry, checked company forms, locally persisted form versions, configurable fields, local import/export, and individual or bulk archive restore and confirmed permanent deletion. Company form changes require Create/Save; unfinished drafts are not automatically recovered. Some other settings/data paths have separate persistence behavior and failure handling.
- Automatic registry writes to the active store and a persistent warning for failed writes or a stale/unreadable registry. A failed write can be retried; a conflict must not be overwritten. Project mode maintains a separate asynchronous browser mirror with its own status and export, not an atomic dual save.
- Local project-volume host and SQLite profile, browser storage mode, BMP company images, read-only company details on the map, local layer activation and Satellite/Terrain assignments. Layer and archive behavior, persistence errors, stale-state checks, translations, and offline scenarios have automated coverage.
- Offline raster MBTiles and selected vector formats, including zipped WGS84 shapefiles. Map files have separate IndexedDB/OPFS storage; they are not in the project profile or registry snapshot.
- Dashboard activity now uses best-effort local history instead of sample activity; misleading quick-setting controls were removed. Sync is explicitly a demonstration, not a remote service.

## Incomplete or important limitations

1. **Browser registry capacity has not been expanded.** Standalone mode still uses synchronous `localStorage` for the live registry and is subject to its small browser-dependent quota; browser persistent-storage permission does not increase that quota. Project mode stores the registry in SQLite (64 MiB per value, 256 MiB total profile limits) and mirrors it in IndexedDB. Moving the live standalone registry to IndexedDB requires asynchronous initialization, safe migration, concurrency and recovery testing; it is not accomplished by the mirror.
2. **Security is demo-only.** Local accounts, passwords and records are not protected as production credentials; data and the project volume are unencrypted. No real two-factor authentication, remote session control, centralized permissions, or secure shared access. Do not use real passwords or sensitive data.
3. **No real remote synchronization or remote notifications.** Sync queue and conflicts are examples. Settings explicitly describes unavailable options; organization formatting choices are not applied globally. Email, background sync and related controls are not complete.
4. **Backup/restore is partial.** Manual snapshots and project browser-mirror exports are not complete application backups, exclude maps, and do not provide full merge/restore. Audit history is capped, best-effort, local and not tamper-resistant. Maintain independent protected backups.
5. **Platform and scale remain unverified.** Project host and browser workflows were tested on Linux Chromium, not on the user's Windows machine. A sparse logical 201 GiB file test is not a dense 200 GB real-world performance test. Browser quota, eviction, memory and disk space are finite. A previously installed service worker may still control the project-volume origin and serve an old shell.
6. **Remaining scope.** Multiple independent forms/submissions, additional map formats and streaming, production sync/security, comprehensive backup/restore, broader customization and complete responsive/accessibility validation remain unfinished. Map and imagery data require suitable licensing and attribution.
7. **Dependency security.** `npm audit` on this review date reported four vulnerabilities (one high and three moderate, including two moderate production dependency findings in React Router). Available automated fixes propose major version upgrades and have not been applied or regression-tested. The high Vite advisory affects development tooling, including Windows-related issues. Avoid exposing the development server; review and upgrade dependencies before production.

## Evidence and limits

The production build, translations, automated registry/save failure, archive, company workflows, form design/versions, interface design, UI, users/sessions, social, settings/audit, profile store/host, layer/viewer, downloads, shapefile/vector/raster stores, sidecar, large-map simulation, service-worker and offline-shell tests passed. Chromium tests passed for project profile, company workflows, offline restart and live tile sidecar. These tests do not demonstrate every UI action, operating system, browser, failure mode, or business requirement. A Windows end-to-end test and acceptance review remain necessary.
