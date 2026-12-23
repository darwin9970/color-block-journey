# 《色块织旅》 (Color Block Journey) — Opaque-Box E2E Suite (`e2e/`)

Requirement-driven, opaque-box E2E test infrastructure and runner for **《色块织旅》**, derived strictly from `ORIGINAL_REQUEST.md` (`R1`–`R5`), `PROJECT.md` (`F01`–`F39`), and `TEST_INFRA.md`.

All E2E runner scripts, helpers, and Tier 1–4 test suites reside exclusively inside `e2e/` with zero modifications to `assets/`, `settings/`, `build-templates/`, `package.json`, `scripts/`, or `preview/`.

---

## Requirements

- **Node.js v24+** (native ESM, `fs.globSync`, `util.parseArgs`, native `WebSocket` & `fetch`)
- **Workspace optional dependencies** (resolved lazily from `<repo>/node_modules` during live core/browser tests):
  - `typescript` (`ts.transpileModule` for `core_bridge.mjs`)
  - `playwright` (with automatic system `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` executable resolution and native Node 24 WebSocket CDP fallback)

---

## Directory Layout

```text
e2e/
├── run.mjs                        # Main CLI runner (Node 24+ native ESM)
├── README.md                      # This documentation
├── helpers/
│   ├── registry.mjs               # defineTest, getRegisteredTests/getRegistry, F01-F39 coverage gates
│   ├── assertions.mjs             # Assertion helpers over node:assert/strict
│   ├── project_inspector.mjs      # Filesystem, JSON, .meta UUID, <=4MB bundle, no-ads scan, CLI runner
│   ├── core_bridge.mjs            # Isolated ts.transpileModule -> os.tmpdir() loader for core/levels/theme
│   └── browser_driver.mjs         # Preview server + Playwright/CDP 9:16 mobile touch automation
└── tiers/
    ├── tier1/                     # Tier 1: Feature Coverage (>=5 per F01-F39, >=195 total)
    ├── tier2/                     # Tier 2: Boundary & Corner Cases (>=5 per F01-F39, >=195 total)
    ├── tier3/                     # Tier 3: Cross-Feature Pairwise Combinations (>=39, target >=45)
    └── tier4/                     # Tier 4: Real-World Application Scenarios (S01-S20, >=20)
```

---

## CLI Usage

```bash
# Self-test runner & all helper channels (non-mutating)
node e2e/run.mjs --smoke
node e2e/run.mjs --smoke --json

# Syntax-check all e2e/**/*.mjs files, load tiers, validate registry metadata
node e2e/run.mjs --dry-run
node e2e/run.mjs --dry-run --enforce-coverage
node e2e/run.mjs --dry-run --json

# List registered tests
node e2e/run.mjs --list
node e2e/run.mjs --list --tier=1 --grep=F07 --json

# Execute live tests
node e2e/run.mjs
node e2e/run.mjs --tier=1,2 --grep=/L04|F19/i --port=4173 --timeout=60000
node e2e/run.mjs --enforce-coverage --json
```

### CLI Flags

| Flag | Description | Default |
|---|---|---|
| `--dry-run` | Runs `node --check` on `e2e/**/*.mjs`, imports `e2e/tiers/tier{1..4}/*.mjs` without executing `run(ctx)`, validates registry before filtering | `false` |
| `--enforce-coverage` | Enforces `F01`–`F39` Tier 1–4 coverage thresholds (fails with exit `1` if unmet) | `false` |
| `--list` | Lists registered tests matching `--tier` and `--grep` | `false` |
| `--smoke` | Runs non-mutating self-checks on syntax, registry, assertions, inspector, core bridge, and browser driver | `false` |
| `--json` | Emits a single valid JSON object to `stdout` | `false` |
| `--tier=<1\|2\|3\|4>` | Comma-separated tier filter (e.g. `--tier=1` or `--tier=1,2`) | `1,2,3,4` |
| `--grep=<pattern>` | Case-insensitive substring or `/regex/flags` filter against `id`, `title`, `features`, `tags` | none |
| `--port=<port>` | Preview server port (`1..65535`) | `4173` |
| `--timeout=<ms>` | Per-test timeout in milliseconds (`100..3600000`) | `60000` |
| `-h`, `--help` | Print CLI usage | `false` |

### Exit Codes

| Code | Meaning |
|---|---|
| `0` | All executed tests/checks passed (live mode requires `executed > 0 && failed === 0`) |
| `1` | Test failure, syntax/import/metadata error, 0 tests executed in live mode, or coverage threshold failure |
| `2` | Invalid or unknown CLI flag/argument |

---

## Authoring Tests (`e2e/tiers/tier{1..4}/*.mjs`)

Register tests using `defineTest` from `e2e/helpers/registry.mjs`:

```js
import { defineTest } from '../../helpers/registry.mjs';

defineTest({
  id: 'T1-F07-01',
  tier: 1,
  features: ['F07'],
  title: 'Crossing yarn segments lock both strands and produce knot points',
  tags: ['core', 'yarn'],
  timeoutMs: 10_000, // optional override
  async run(ctx) {
    const core = await ctx.core.loadCore();
    ctx.assert.equal(typeof core.geometry.evaluateTopology, 'function');
  },
});
```

### Coverage Thresholds (`validateCoverageThresholds`)

- **Tier 1** (`e2e/tiers/tier1/`): `>= 5` tests for every feature `F01`–`F39` (`>= 195` total)
- **Tier 2** (`e2e/tiers/tier2/`): `>= 5` boundary/corner/error tests for every feature `F01`–`F39` (`>= 195` total)
- **Tier 3** (`e2e/tiers/tier3/`): `>= 39` cross-feature pairwise tests (`>= 45` target)
- **Tier 4** (`e2e/tiers/tier4/`): `>= 20` end-to-end real-world scenarios (`S01`–`S20`)

---

## Test Context (`ctx`) API

Every `run(ctx)` receives:

- `ctx.rootDir`: Absolute path to the project root
- `ctx.port`: Configured preview server port
- `ctx.test`: Frozen test metadata (`{ id, tier, features, title, tags, timeoutMs }`)
- `ctx.assert`:
  - `assert(cond, msg?)`, `equal(a, b, msg?)`, `deepEqual(a, b, msg?)`, `notEqual(a, b, msg?)`
  - `throws(fn, expected?, msg?)`, `rejects(promiseOrFn, expected?, msg?)`
  - `match(str, regex, msg?)`, `near(actual, expected, tolerance?, msg?)`
  - `isHexColor(value, msg?)`, `withinBudget(actualBytes, maxBytes, msg?)`
  - `includesAll(collection, expectedItems, msg?)`, `AssertionError`
- `ctx.inspector` (`project_inspector.mjs`):
  - `readJson(path)`, `readText(path)`, `fileExists(path, { type?: 'file' | 'dir' })`
  - `listFiles(dir, opts?)`, `globFiles(pattern, opts?)`
  - `measureDirBytes(dir, opts?)` (returns numeric byte count)
  - `measureDirBreakdown(dir, opts?)`
  - `verifyMainBundleBudget(maxBytes = 4 * 1024 * 1024)`
  - `scanNoAdsOrIap()`
  - `checkMetaUuids()`
  - `runCli(cmd, args?, opts?)`
- `ctx.core` (`core_bridge.mjs`):
  - `loadCore()` — compiles `assets/scripts/core/` into an isolated `os.tmpdir()` cache and returns `{ types, geometry, rules, state, solver, storage, ...indexExports }`
  - `loadLevels()` — lazily compiles/imports `assets/scripts/levels/` (throws `CoreBridgeError('LEVELS_MISSING')` if absent)
  - `loadTheme()` — lazily compiles/imports `assets/scripts/theme/` (throws `CoreBridgeError('THEME_MISSING')` if absent)
  - `runSnippetInCore(tsCode, globals?)` — transpiles & runs an ad-hoc TypeScript snippet against `@core`/`@levels`/`@theme`
  - `dispose()` / `cleanup()` — deletes temp dir (also guarded on process exit)
- `ctx.browser` (`browser_driver.mjs`):
  - `openSession({ viewport?: 'mobile'|'9:16'|'design'|'short'|{width,height}, dateMock?, storageSeed?, port?, url?, engine? })`
  - `waitScreen(page, name, timeoutMs?)`
  - `clickHud(page, btn)`
  - `getBoardMetrics(page)` -> `{ rect, cols, rows, cellWidth, cellHeight, cellCenter(col, row) }`
  - `dragBoardCells(page, fromCell, toCell, opts?)`
  - `multiTouchBoard(page, p1, p2)`
  - `seedLocalStorage(page, entries)`, `readLocalStorage(page, keys?)`
  - `triggerVisibilityChange(page, hidden?)`
  - `getComputedStyles(page, selector, props)`
  - `inspectCanvas(page, selector?)`
  - `closeAll()`
