# Changelog

## 1.3.2

### Patch Changes

- 72fb438: An encrypted page's password is no longer published: it is taken out of the frontmatter (and out of note-properties' copy of it) once the page is encrypted. With note-properties' `includeAll: true`, or a Bases view with a `password` column, it was in the page's HTML in the clear.

## 1.3.1

### Patch Changes

- 274e3f2: A custom `outputPath` for the shadow content index now works: the emitter tells the browser script where it wrote the file, which previously always fetched `static/encryptedContentIndex.json`, so unlocked unlisted pages never appeared in graph, explorer or search. With `unlistWhenEncrypted` on, the build now warns (as documented) when the `EncryptedContentIndex` emitter isn't registered.
- 913ff64: A numeric frontmatter password (`password: 1234`) now encrypts the page with its string form; previously the page was published unencrypted without a warning. A password that is neither text nor a number (a list, an object, `true`/`false`) no longer publishes the page in the clear either: the page is locked with a random key and the build warns, and the build also warns when YAML reads a password such as `0042` as a different number.
- 9003953: After an unlisted encrypted page was unlocked, every later navigation dispatched `content-index-updated` and `render` again, re-running other components' setup on each page (a theme toggle that toggled twice, duplicate copy buttons). They are now dispatched only when unlocking actually adds pages to the content index.

## 1.3.0

### Minor Changes

- 703a966: Bases and transclusions in an encrypted note show when it is unlocked (#2). With Quartz 5.2+, the note's content is encrypted again when its page is rendered, once transclusions are inlined and bases filled in; until now the encrypted content held their empty placeholders. Everything else (the note transcluded into other pages, the search index) still only sees the encrypted content. On Quartz 5.1 pages are encrypted as before.

## 1.2.0

### Minor Changes

- 6e0e79e: Requires Quartz 5.1 (`quartz.quartzVersion: ">=5.1.0"`): it encrypts `.base`, `.canvas` and drawing pages through `virtualPageHtmlPlugins` and `file.data.referencedBy`; on Quartz 5.0 those pages would be published unencrypted. On an older Quartz the build warns, and fails in CI; update Quartz with `npx quartz upgrade`.

## 1.1.1

### Patch Changes

- 8deb903: Uses Quartz's own `preact` instead of bundling a second copy (`noExternal` in the build overrode the externals). Components now share one Preact instance with Quartz and other plugins, so hooks and context work across them, and the bundle is smaller.

## 1.1.0

### Minor Changes

- 43a26d8: Encrypts the pages that page types render from files (quartz-community/bases-page#11), through Quartz 5.1's `virtualPageHtmlPlugins`: a drawing stored as Markdown with a `password` in its frontmatter is encrypted like a note, and a `.base`, `.canvas` or `.excalidraw` page, which has no frontmatter, is encrypted with the password of the encrypted published note that links to it (the first by slug when several do). Such pages are also added to the shadow content index when unlisted. Before, these pages were always served in the clear.

## 1.0.1

### Patch Changes

- d72090b: Releases are published from GitHub Actions with npm trusted publishing, so each version on npm now carries provenance linking it to the commit and workflow that built it. No changes to the package itself.

## 1.0.0

### Major Changes

- Stable 1.0 release. All `@quartz-community/*` dependencies now use `^1.0.0` ranges.

  Pre-1.0 caret ranges pinned the minor version (`^0.2.1` means `>=0.2.1 <0.3.0`), so
  published fixes to shared packages could never be resolved by dependents. Moving the
  ecosystem to 1.0 makes caret ranges behave conventionally.

## 0.1.1

### Patch Changes

- 793ae9e: Remove stale `defaultPosition: "body"` from component manifest and outdated layout reference from README.

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `EncryptedContentIndex` emitter that writes a versioned shadow content index (`static/encryptedContentIndex.json`) containing opaque encrypted blobs of per-page metadata (slug, title, links, tags) for pages marked `unlisted: true`. The shadow index uses a flat array format so no slugs or titles leak to anonymous visitors.
- `unlistWhenEncrypted` option on the `EncryptedPages` transformer. When `true`, encrypted pages are marked `file.data.unlisted = true`, hiding them from every build-time listing surface that respects the `unlisted` convention (contentIndex, RSS, sitemap, backlinks, recent-notes, folder-page, tag-page, graph, explorer, search) while still emitting the HTML so the page remains accessible by direct URL.
- Per-page `unlisted: true | false` frontmatter override. Explicit `unlisted: false` forces the page listed even when `unlistWhenEncrypted` is set.
- Per-page `stealth: true` frontmatter field. Stealth pages are encrypted pages that are hidden from every listing surface **permanently**, even after a successful client-side decryption — their metadata is never written to the shadow content index, so there is nothing for the client to recover. Useful for "secret door" pages that should only be accessible to users who already know the exact URL. `stealth: true` implies `unlisted: true` and overrides any explicit `unlisted: false`. No effect on non-encrypted pages.
- Client-side shadow-index unlocking: on every page load with cached passwords, the client script fetches the shadow index, decrypts entries with cached passwords, patches the resolved `fetchData` object in place, and dispatches `content-index-updated` so graph, explorer, and search re-initialize with the unlocked pages.
- `encryptAesGcm`, `decrypt`, and `SHADOW_INDEX_VERSION` exports for test and extension use.
- `ShadowIndexBlob`, `ShadowIndexFile`, and `ShadowContentIndexEntry` type exports.
- `EncryptedContentIndexOptions.passwordField` (default `"password"`) so the emitter reads the frontmatter password field from its own merged options rather than spelunking `ctx.cfg.plugins.transformers` at emit time.
- `outputPath` field in the package manifest's `defaultOptions` and `optionSchema` so users can override the shadow-index output path from `quartz.config.yaml`.

### Fixed

- **Shadow content index emitter now actually runs.** Changed `package.json` > `quartz.category` from `"transformer"` to `["transformer", "emitter"]` so Quartz v5's plugin loader instantiates both the transformer and the emitter from the single config entry. Previously, Quartz read `"transformer"` and only ever called `findFactory(module, "transformer")`, so `EncryptedContentIndex` was exported from the module but never invoked — `static/encryptedContentIndex.json` was never written. A user's single `- source: github:quartz-community/encrypted-pages` entry in `quartz.config.yaml` now correctly produces both the transformer and the emitter instances, and both factories receive the same merged options object.

### Removed

- **Breaking:** `EncryptedPageFilter`. It used Quartz's `shouldPublish` filter mechanism, which removes pages from the entire build (no HTML emitted), directly contradicting the plugin's own README. Use `unlistWhenEncrypted: true` or per-page `unlisted: true` frontmatter instead.
- **Breaking:** `visibility` option on the `EncryptedPages` transformer. It set a `file.data.encryptedVisibility` flag that nothing in the Quartz v5 ecosystem read — the option had no effect.
- **Breaking:** `EncryptedPagesOptions.visibility` type field.
- **Breaking:** `EncryptedPageFilterOptions` type export.
- The build-time warning for a missing `EncryptedContentIndex` emitter. Quartz v5's plugin loader now instantiates both the transformer and the emitter automatically from the same config entry (via the `category: ["transformer", "emitter"]` manifest), so the warning is obsolete.

### Changed

- Plugin ordering requirement: `EncryptedPages` must run after `CrawlLinks` (or any other transformer that populates `file.data.links`) in the `htmlPlugins` chain. Use the `order` field in `quartz.config.yaml` to control this. Documented in README.
- The README no longer instructs users to register the emitter separately — Quartz v5 handles that automatically from a single config entry.
