# Epizen performance checks

Compared the working changes with Epizen 0.38.0 (`ce0e821`) on an Apple M4 Pro, Node 26.15.1. All fixtures are generated. No personal vault, Apple Calendar account or real search history was used.

For a repeatable local check on a busy machine, run `npm run check:fast -- --serial`. This schedules the same checks one after another, with one Vitest worker. It keeps every test, timing threshold and fixture comparison. The default parallel command budgets for both TypeScript projects and constrains Rust test threads independently from the compiler.

## Opening the workspace

| First visible component | 0.38.0 | Local build |
| --- | ---: | ---: |
| Note list, 1,800 notes | 77 ms | 64.5 ms |
| Calendar grid, 1,800 notes | 149 ms | 137 ms |
| Note list, 10,000 notes | 204.5 ms | 140.5 ms |
| Calendar grid, 10,000 notes | 285.5 ms | 218 ms |

These are medians from six alternating pairs of fresh headless Chromium pages per vault size. The timed interval starts immediately before mounting the production-bundled React workspace with Dual selected and Calendar open. It ends when the corresponding UI elements enter the DOM. An in-memory bridge provided generated notes and metadata. Disk reads, WebKit startup, native calendars, loading the initial JS bundle and physical display latency are outside the measurement.

At 10,000 notes the list and the grid reached the DOM about 31% and 24% sooner respectively. The table shows the last paired run after the calendar stopped formatting clocks during indexing. An earlier run under heavier load found 25% and 20% respectively and no measurable improvement for the 1,800-note calendar. Treat the smaller differences as indicative, particularly while other programs are compiling.

## Search and saved edits

| Operation on 10,000 notes | Before | After |
| --- | ---: | ---: |
| Filename query | 20.2 ms | 2.1 ms |
| Filename query after one save | 67.9 ms | 2.4 ms |
| Two tags, 500 matches | 70.1 ms | 4.1 ms |
| Content in 10,000 files | 144.9 ms | 5.0 ms |
| Extra heap after 200 saves | 206.7 MiB | 0.08 MiB |

Run `node --expose-gc scripts/benchmark-search.mjs` from the checkout. The fixture contains 12.15 MiB in 40 folders, including Cyrillic, headings, links, tags and tasks. Each time is the median of nine warm samples. For the before column, the first of three recorded runs is shown. The last two measured 142–146 ms for the broad content query. The after column is a single run of the same script. Heap is the difference in live V8 heap after forced garbage collection, with the current indexes still reachable.

The script runs the search client and store in one process with structured clones for message transfer. It excludes worker startup, input debounce, WebKit layout and painting. All file paths remain available for counts and copy. The sidebar now asks for snippets for the first 50 visible files and requests more as needed. Embedded results only need paths. Agent requests still receive all requested details. The worker reuses an immutable vault snapshot and compares exact text only where necessary. Change tracking stores up to eight sets of path changes without retaining older vault maps.

## Navigation and indexes

| Operation | Before | After |
| --- | ---: | ---: |
| Prepare editor links on a note switch | 17.36 ms | <0.1 ms |
| Build the heading index | 83.1 ms | 22.3 ms |
| Build typed relationships | 26.6 ms | 6.9 ms |
| Index and preview a sync date | 34.3 ms | 3.9 ms |

Run `node scripts/benchmark-workspace.mjs`. These are medians of seven samples after one warm-up. The first three cases use a 10,000-note listing. Opening another note with the same inventory and default link settings can reuse prepared choices and link resolution. Relative links still follow the source folder. The heading scanner handles comments only where needed. A project with 2,000 incoming relationships builds its reverse list once per batch. For the final case, 2,000 notes share a sync date. The calendar preview leaves their bodies unparsed until details are requested, and the expanded list shows 100 titles per page.

For baseline reproduction, use the same benchmark scripts in a clean checkout of `ce0e821` with its locked dependencies. Compare results on the same machine under similar load.

## Calendar, Navigator and English

A production-bundled Calendar in headless Chromium took **1.65 ms per pointer update before and 0.15 ms after** for a generated week with 420 events. A lighter 105-event week took 0.53 ms before and 0.13 ms after. The test drew a new time block, measuring event dispatch through React commit and forced layout. Both variants ran five times with 32 warm-up moves and 120 measured moves per run. These figures exclude display refresh and EventKit.

The Navigator can reuse a previously sorted list when the user narrows it. Across a repeated sequence of broad and specific queries on 10,000 synthetic notes, median list computation fell from 1.43 ms to 0.78 ms with modification-date sorting and from 1.85 ms to 0.62 ms with title sorting. Each sequence had 50 measurements after five warm-ups. These timings cover filtering, sorting and building rows, excluding rendering and suggestion menus.

Looking up English lessons for one day in Daily Overview fell from **19.17 ms to 1.45 ms of main-thread CPU time**. The generated vault contained 10,001 notes, including 1,000 checked lessons. After two warm-ups, 15 interleaved pairs produced identical results. Other dates no longer require a complete lesson parse.

## Native reads and limits

The filesystem walker shares up to six workers across directories and metadata batches. The calling thread drains the queue even when the OS refuses extra threads. A background note read uses the stamp from the guarded file handle. Already open notes keep a separate stamp check. Hidden paths and symlinks remain excluded.

Paired native trials on generated files showed variable results across flat and nested folders under concurrent builds. There is no reliable overall native speed estimate. The regression checks compare the complete file inventory and metadata with one and six workers, verify exclusions and compare returned text byte for byte. Run `npm run test:rust -- vault` for these checks.

The release-profile native checks ran on separate temporary vaults. On 10,000 notes the initial inventory took 12.46 ms and background reading with Navigator indexing took 96.42 ms. A warm in-memory metadata response took 0.90 ms. In a separate 5,001-note vault the first full snapshot took 45.60 ms and a warm snapshot took 43.01 ms. These are measurements of this build only. Historical constants printed by the Rust benchmarks refer to earlier experiments and are unsuitable for comparing this branch to 0.38.0.

Run `cargo test --manifest-path src-tauri/Cargo.toml --release --locked --lib --test perf_vault -- --ignored --nocapture` for these two benchmarks. The paired workspace rendering measurements above are a separate workload. The times cannot be added to estimate startup.

## Compatibility checks

The updated frontmatter scanner returned the same headers and body offsets as the original for 186,624 generated Markdown cases. Calendar indexing preserved daily counts, timestamps and import grouping across 112 generated vault changes and 672 day snapshots in four zones. In a hidden production webview, all three layouts restored a note in a temporary 120-note fixture with automatic daily creation disabled. The native index rebuilt an intentionally stale v2 cache. Its new v3 response decoded with both real tags and the original prose, excluding style attributes. The fixture files remained byte-identical.

The measurements describe specific operations. They do not establish an app-wide speed multiplier or native launch time.
