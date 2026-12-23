#!/usr/bin/env node
// Opaque-box E2E test runner for 《色块织旅》 (Color Block Journey).
// Zero external dependencies for --dry-run, --list, --smoke, and project inspection.

import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

import {
  ALL_FEATURES,
  COVERAGE_THRESHOLDS,
  VALID_TIERS,
  clearRegistry,
  defineTest,
  getRegisteredTests,
  validateCoverageThresholds,
  validateRegistry,
} from './helpers/registry.mjs';
import * as assertHelpers from './helpers/assertions.mjs';
import { createInspector } from './helpers/project_inspector.mjs';

const E2E_DIR = import.meta.dirname;
const ROOT_DIR = path.resolve(E2E_DIR, '..');

function printHelp() {
  const helpText = `
《色块织旅》 E2E Test Runner (Node 24+ Native ESM)

Usage:
  node e2e/run.mjs [options]

Options:
  --dry-run             Syntax-check e2e/**/*.mjs, load tier files, validate registry
  --enforce-coverage    Fail if F01-F39 tier coverage thresholds are unmet
  --list                List registered tests matching filters
  --smoke               Run non-mutating self-checks on runner & all 3 driver channels
  --json                Output a single JSON object to stdout
  --tier=<1|2|3|4>      Filter by tier(s), e.g. --tier=1 or --tier=1,2
  --grep=<pattern>      Filter tests by substring or /regex/flags on id/title/features/tags
  --port=<port>         Preview server port for browser tests (default: 4173)
  --timeout=<ms>        Per-test timeout in milliseconds (default: 60000)
  -h, --help            Show this help message

Exit Codes:
  0  All executed tests / checks passed
  1  Test failure, empty live suite, metadata error, or coverage gate failure
  2  Invalid CLI arguments
`.trim();
  console.log(helpText);
}

function parseTierOption(rawTier) {
  if (rawTier === undefined) return [...VALID_TIERS];
  const parts = String(rawTier)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    throw new Error('--tier requires a value in 1..4');
  }
  const parsed = [];
  for (const part of parts) {
    if (!/^[1-4]$/.test(part)) {
      throw new Error(`Invalid tier "${part}" (expected 1, 2, 3, or 4)`);
    }
    const num = Number(part);
    if (!parsed.includes(num)) parsed.push(num);
  }
  return parsed.sort((a, b) => a - b);
}

function parseIntOption(name, rawVal, min, max, fallback) {
  if (rawVal === undefined) return fallback;
  if (!/^\d+$/.test(String(rawVal))) {
    throw new Error(`Invalid --${name} value "${rawVal}" (expected integer ${min}..${max})`);
  }
  const num = Number(rawVal);
  if (!Number.isInteger(num) || num < min || num > max) {
    throw new Error(`Invalid --${name} value "${rawVal}" (expected integer ${min}..${max})`);
  }
  return num;
}

function parseCliArgs(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: false,
      options: {
        'dry-run': { type: 'boolean', default: false },
        'enforce-coverage': { type: 'boolean', default: false },
        list: { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
        smoke: { type: 'boolean', default: false },
        tier: { type: 'string' },
        grep: { type: 'string' },
        port: { type: 'string' },
        timeout: { type: 'string' },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (err) {
    throw new Error(err.message);
  }

  const values = parsed.values;
  const tiers = parseTierOption(values.tier);
  const port = parseIntOption('port', values.port, 1, 65535, 4173);
  const timeoutMs = parseIntOption('timeout', values.timeout, 100, 3_600_000, 60_000);

  if (values.grep !== undefined) {
    try {
      compileGrepMatcher(values.grep);
    } catch (err) {
      throw new Error(`Invalid --grep pattern "${values.grep}": ${err.message}`);
    }
  }

  return {
    dryRun: Boolean(values['dry-run']),
    enforceCoverage: Boolean(values['enforce-coverage']),
    list: Boolean(values.list),
    json: Boolean(values.json),
    smoke: Boolean(values.smoke),
    tiers,
    tierExplicit: values.tier !== undefined,
    grep: values.grep,
    port,
    timeoutMs,
    help: Boolean(values.help),
  };
}

function compileGrepMatcher(grepRaw) {
  if (!grepRaw) return null;
  const regexLiteral = /^\/(.+)\/([gimsuy]*)$/.exec(grepRaw);
  if (regexLiteral) {
    const safeFlags = regexLiteral[2].replace(/[gy]/g, '');
    const re = new RegExp(regexLiteral[1], safeFlags);
    return (t) =>
      re.test(t.id) ||
      re.test(t.title) ||
      t.features.some((f) => re.test(f)) ||
      t.tags.some((tag) => re.test(tag));
  }
  const needle = grepRaw.toLowerCase();
  return (t) =>
    t.id.toLowerCase().includes(needle) ||
    t.title.toLowerCase().includes(needle) ||
    t.features.some((f) => f.toLowerCase().includes(needle)) ||
    t.tags.some((tag) => tag.toLowerCase().includes(needle));
}

function discoverTierModules() {
  const tiersDir = path.join(E2E_DIR, 'tiers');
  if (!fs.existsSync(tiersDir) || !fs.statSync(tiersDir).isDirectory()) {
    return [];
  }
  const files = [];
  for (const tier of VALID_TIERS) {
    const subDir = path.join(tiersDir, `tier${tier}`);
    if (!fs.existsSync(subDir) || !fs.statSync(subDir).isDirectory()) continue;
    const entries = fs
      .readdirSync(subDir, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith('.mjs'))
      .map((e) => path.join(subDir, e.name))
      .sort();
    files.push(...entries);
  }
  return files;
}

function discoverAllE2eMjsFiles(inspector) {
  return inspector.globFiles('e2e/**/*.mjs');
}

async function runSyntaxChecks(inspector, files) {
  const failures = [];
  for (const rel of files) {
    const res = await inspector.runCli(process.execPath, ['--check', rel]);
    if (!res.ok) {
      failures.push({
        file: rel,
        exitCode: res.exitCode,
        stderr: (res.stderr || res.stdout).trim(),
      });
    }
  }
  return {
    ok: failures.length === 0,
    checkedFiles: files.length,
    failures,
  };
}

async function loadTierModules() {
  clearRegistry();
  const modulePaths = discoverTierModules();
  const importErrors = [];
  for (const absPath of modulePaths) {
    try {
      await import(`${pathToFileURL(absPath).href}?t=${Date.now()}`);
    } catch (err) {
      importErrors.push({
        file: path.relative(ROOT_DIR, absPath),
        error: err?.stack || err?.message || String(err),
      });
    }
  }
  return {
    modulePaths,
    importErrors,
    tests: getRegisteredTests(),
  };
}

function filterTests(tests, { tiers, grep }) {
  const matcher = compileGrepMatcher(grep);
  return tests.filter((t) => {
    if (!tiers.includes(t.tier)) return false;
    if (matcher && !matcher(t)) return false;
    return true;
  });
}

async function runSmokeMode(inspector, opts) {
  const checks = [];

  async function check(name, fn) {
    const started = Date.now();
    try {
      const detail = await fn();
      checks.push({ name, ok: true, durationMs: Date.now() - started, detail: detail ?? 'ok' });
    } catch (err) {
      checks.push({
        name,
        ok: false,
        durationMs: Date.now() - started,
        error: err?.message || String(err),
      });
    }
  }

  await check('syntax_check_e2e_mjs', async () => {
    const files = discoverAllE2eMjsFiles(inspector);
    assertHelpers.assert(files.length >= 6, `Expected >= 6 .mjs files under e2e/, found ${files.length}`);
    const syntax = await runSyntaxChecks(inspector, files);
    assertHelpers.assert(
      syntax.ok,
      `Syntax check failed: ${JSON.stringify(syntax.failures)}`,
    );
    return `${syntax.checkedFiles} files checked`;
  });

  await check('registry_validation_rules', () => {
    assertHelpers.equal(ALL_FEATURES.length, 39);
    assertHelpers.equal(COVERAGE_THRESHOLDS.tier1PerFeature, 5);
    assertHelpers.equal(COVERAGE_THRESHOLDS.tier2PerFeature, 5);
    assertHelpers.equal(COVERAGE_THRESHOLDS.tier3Total, 39);
    assertHelpers.equal(COVERAGE_THRESHOLDS.tier4Total, 20);

    const sample = [
      { id: 'SMK-1', tier: 1, features: ['F01', 'F01'], title: 'Sample 1', run: async () => {} },
      { id: 'SMK-2', tier: 2, features: ['F02'], title: 'Sample 2', run: async () => {} },
    ];
    const metaOnly = validateRegistry(sample, { enforceCoverage: false });
    assertHelpers.equal(metaOnly.ok, true);
    assertHelpers.equal(metaOnly.summary.perFeature.tier1.F01, 1, 'Duplicate feature in one test must not double-count');

    const enforced = validateCoverageThresholds(sample);
    assertHelpers.equal(enforced.ok, false);
    assertHelpers.assert(enforced.coverageErrors.length >= 4);

    const dupCheck = validateRegistry([sample[0], { ...sample[0] }]);
    assertHelpers.equal(dupCheck.ok, false);
    assertHelpers.assert(dupCheck.metadataErrors.some((e) => /Duplicate test id/.test(e)));

    const badTier = validateRegistry([{ id: 'BAD-T', tier: 9, features: ['F01'], title: 'x', run: () => {} }]);
    assertHelpers.equal(badTier.ok, false);

    const badFeature = validateRegistry([{ id: 'BAD-F', tier: 1, features: ['F99'], title: 'x', run: () => {} }]);
    assertHelpers.equal(badFeature.ok, false);

    assertHelpers.equal(typeof defineTest, 'function');
    return 'registry rules verified';
  });

  await check('assertions_pass_and_fail', async () => {
    const A = assertHelpers;
    A.assert(true);
    A.equal(1 + 1, 2);
    A.deepEqual({ a: [1, 2] }, { a: [1, 2] });
    A.notEqual(1, 2);
    A.throws(() => {
      throw new Error('boom');
    }, /boom/);
    await A.rejects(async () => {
      throw new Error('async boom');
    }, /async boom/);
    A.match('color-block-journey', /^color-/);
    A.near(0.35001, 0.35, 1e-4);
    A.isHexColor('#F7F2EA');
    A.withinBudget(1024, 4 * 1024 * 1024);
    A.includesAll(['F01', 'F02', 'F39'], ['F01', 'F39']);

    // Verify negative cases actually throw AssertionError
    A.throws(() => A.assert(false, 'fail'), A.AssertionError);
    A.throws(() => A.equal(1, 2), A.AssertionError);
    A.throws(() => A.deepEqual({ a: 1 }, { a: 2 }), A.AssertionError);
    A.throws(() => A.notEqual(5, 5), A.AssertionError);
    A.throws(() => A.throws(() => 123), A.AssertionError);
    await A.rejects(A.rejects(Promise.resolve(1)), A.AssertionError);
    A.throws(() => A.match('abc', /^xyz$/), A.AssertionError);
    A.throws(() => A.near(1, 2, 0.1), A.AssertionError);
    A.throws(() => A.isHexColor('not-hex'), A.AssertionError);
    A.throws(() => A.withinBudget(5_000_000, 4 * 1024 * 1024), A.AssertionError);
    A.throws(() => A.includesAll(['F01'], ['F01', 'F02']), A.AssertionError);
    A.throws(() => A.includesAll(['a', 'b'], 'ab'), A.AssertionError);
    A.throws(() => A.includesAll(['a'], null), A.AssertionError);
    A.throws(
      () =>
        A.throws(async () => {
          throw new Error('async-boom');
        }),
      A.AssertionError,
    );
    return 'all 11 assertion helpers verified';
  });

  await check('project_inspector_non_mutating', async () => {
    assertHelpers.equal(inspector.fileExists('e2e/run.mjs', { type: 'file' }), true);
    assertHelpers.match(inspector.readText('e2e/run.mjs'), /parseCliArgs/);
    const mjsFiles = inspector.globFiles('e2e/**/*.mjs');
    assertHelpers.includesAll(mjsFiles, ['e2e/run.mjs', 'e2e/helpers/registry.mjs']);
    const e2eBytes = inspector.measureDirBytes('e2e');
    assertHelpers.assert(typeof e2eBytes === 'number' && e2eBytes > 0, 'measureDirBytes must return positive number');
    assertHelpers.withinBudget(e2eBytes, 10 * 1024 * 1024);

    if (inspector.fileExists('package.json', { type: 'file' })) {
      const pkg = inspector.readJson('package.json');
      assertHelpers.assert(pkg && typeof pkg.name === 'string');
    }

    const nodeVer = await inspector.runCli(process.execPath, ['--version']);
    assertHelpers.equal(nodeVer.ok, true);
    assertHelpers.match(nodeVer.stdout.trim(), /^v\d+\./);
    return `e2eBytes=${e2eBytes}, node=${nodeVer.stdout.trim()}`;
  });

  await check('core_bridge_smoke', async () => {
    const { CoreBridgeError, createCoreBridge } = await import('./helpers/core_bridge.mjs');
    const bridge = createCoreBridge(ROOT_DIR);
    let tempDirUsed = null;
    try {
      if (inspector.fileExists('assets/scripts/core', { type: 'dir' })) {
        const core = await bridge.loadCore();
        tempDirUsed = bridge.getTempDir();
        assertHelpers.assert(core.geometry && core.rules && core.state && core.solver && core.storage, 'Core submodules exposed');
        assertHelpers.equal(typeof core.rules.bresenhamLine, 'function');
        const snippetOut = await bridge.runSnippetInCore(`
          import { bresenhamLine } from '@core';
          import type { Cell } from '@core';

          interface StepResult {
            path: Cell[];
            count: number;
          }

          export function run(_core: unknown): StepResult {
            const from: Cell = [0, 0];
            const to: Cell = [2, 0];
            const path: Cell[] = bresenhamLine(from, to);
            return { path, count: path.length };
          }
        `);
        assertHelpers.deepEqual(snippetOut, {
          path: [[1, 0], [2, 0]],
          count: 2,
        });
      } else {
        await assertHelpers.rejects(
          () => bridge.loadCore(),
          (err) => err instanceof CoreBridgeError && err.code === 'CORE_MISSING',
        );
      }

      if (!inspector.fileExists('assets/scripts/levels', { type: 'dir' })) {
        await assertHelpers.rejects(
          () => bridge.loadLevels(),
          (err) => err instanceof CoreBridgeError && err.code === 'LEVELS_MISSING',
        );
      }

      if (!inspector.fileExists('assets/scripts/theme', { type: 'dir' })) {
        await assertHelpers.rejects(
          () => bridge.loadTheme(),
          (err) => err instanceof CoreBridgeError && err.code === 'THEME_MISSING',
        );
      }
    } finally {
      bridge.dispose();
    }

    if (tempDirUsed) {
      assertHelpers.equal(fs.existsSync(tempDirUsed), false, 'Temp dir must be removed on dispose()');
    }
    return tempDirUsed ? 'core loaded, snippet executed, temp dir cleaned' : 'missing-core guard verified';
  });

  await check('browser_driver_smoke', async () => {
    const {
      BrowserDriverError,
      VIEWPORT_PRESETS,
      createBrowserDriver,
      findChromeExecutable,
    } = await import('./helpers/browser_driver.mjs');

    assertHelpers.equal(VIEWPORT_PRESETS.mobile.width, 390);
    assertHelpers.equal(VIEWPORT_PRESETS.mobile.height, 844);
    assertHelpers.equal(VIEWPORT_PRESETS.design.width, 750);
    assertHelpers.equal(VIEWPORT_PRESETS.design.height, 1334);
    assertHelpers.equal(VIEWPORT_PRESETS.short.width, 360);
    assertHelpers.equal(VIEWPORT_PRESETS.short.height, 640);

    const chromeExe = findChromeExecutable();
    const driver = createBrowserDriver({ rootDir: ROOT_DIR, port: opts.port });
    try {
      const hasPreview =
        inspector.fileExists('preview/index.html', { type: 'file' }) ||
        Boolean(inspector.fileExists('package.json') && inspector.readJson('package.json')?.scripts?.preview);
      if (!hasPreview) {
        await assertHelpers.rejects(
          () => driver.openSession(),
          (err) => err instanceof BrowserDriverError && err.code === 'PREVIEW_MISSING',
        );
      }
      if (chromeExe) {
        const net = await import('node:net');
        const srv = net.default.createServer();
        await new Promise((r) => srv.listen(0, '127.0.0.1', r));
        const closedPort = srv.address().port;
        await new Promise((r) => srv.close(r));
        await assertHelpers.rejects(
          () => driver.openSession({ url: `http://127.0.0.1:${closedPort}/`, engine: 'cdp' }),
          (err) => err instanceof BrowserDriverError && err.code === 'NAVIGATION_FAILED',
        );
      }
      return `chrome=${chromeExe || 'none'}, previewReady=${hasPreview}`;
    } finally {
      await driver.closeAll();
    }
  });

  const ok = checks.every((c) => c.ok);
  const payload = {
    mode: 'smoke',
    ok,
    passed: checks.filter((c) => c.ok).length,
    failed: checks.filter((c) => !c.ok).length,
    checks,
  };

  if (opts.json) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.log(`E2E Smoke Check: ${ok ? 'PASS' : 'FAIL'} (${payload.passed}/${checks.length})`);
    for (const c of checks) {
      console.log(`  [${c.ok ? 'PASS' : 'FAIL'}] ${c.name} (${c.durationMs}ms) — ${c.ok ? c.detail : c.error}`);
    }
  }

  return ok ? 0 : 1;
}

async function runDryRunMode(inspector, opts) {
  const mjsFiles = discoverAllE2eMjsFiles(inspector);
  const syntax = await runSyntaxChecks(inspector, mjsFiles);
  const { modulePaths, importErrors, tests } = await loadTierModules();

  const tiersForValidation = opts.tierExplicit ? opts.tiers : [...VALID_TIERS];
  const emptyTiersAndNoEnforce = tests.length === 0 && !opts.enforceCoverage;
  const validation = validateRegistry(tests, {
    enforceCoverage: opts.enforceCoverage,
    tiers: tiersForValidation,
  });

  const filtered = filterTests(tests, opts);

  const ok =
    syntax.ok &&
    importErrors.length === 0 &&
    validation.metadataErrors.length === 0 &&
    (!opts.enforceCoverage || validation.coverageErrors.length === 0);

  const payload = {
    mode: 'dry-run',
    ok,
    syntax,
    tierModulesLoaded: modulePaths.length,
    importErrors,
    registeredTests: tests.length,
    filteredTests: filtered.length,
    enforceCoverage: opts.enforceCoverage,
    coverageStatus: emptyTiersAndNoEnforce
      ? 'skipped (e2e/tiers/ is empty)'
      : validation.coverageErrors.length === 0
        ? 'ok'
        : 'below-threshold',
    validation: {
      ok: validation.ok,
      metadataErrors: validation.metadataErrors,
      coverageErrors: validation.coverageErrors,
      warnings: validation.warnings,
      summary: validation.summary,
    },
  };

  if (opts.json) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.log(`E2E Dry Run: ${ok ? 'PASS' : 'FAIL'}`);
    console.log(`  Syntax check: ${syntax.ok ? 'PASS' : 'FAIL'} (${syntax.checkedFiles} .mjs files)`);
    console.log(`  Tier modules: ${modulePaths.length} loaded, ${importErrors.length} import errors`);
    console.log(`  Registered tests: ${tests.length} (matching filter: ${filtered.length})`);
    console.log(`  Coverage status: ${payload.coverageStatus}`);
    for (const err of syntax.failures) {
      console.error(`  [SYNTAX ERROR] ${err.file}: ${err.stderr}`);
    }
    for (const err of importErrors) {
      console.error(`  [IMPORT ERROR] ${err.file}: ${err.error}`);
    }
    for (const err of validation.metadataErrors) {
      console.error(`  [METADATA ERROR] ${err}`);
    }
    for (const err of validation.coverageErrors) {
      const tag = opts.enforceCoverage ? 'COVERAGE ERROR' : 'COVERAGE WARN';
      console.log(`  [${tag}] ${err}`);
    }
    for (const warn of validation.warnings) {
      if (!validation.coverageErrors.includes(warn)) {
        console.log(`  [WARN] ${warn}`);
      }
    }
  }

  return ok ? 0 : 1;
}

async function runListMode(opts) {
  const { importErrors, tests } = await loadTierModules();
  const validation = validateRegistry(tests, { enforceCoverage: false });
  const filtered = filterTests(tests, opts);

  const items = filtered.map((t) => ({
    id: t.id,
    tier: t.tier,
    features: [...t.features],
    title: t.title,
    tags: [...t.tags],
  }));

  const ok = importErrors.length === 0 && validation.metadataErrors.length === 0;

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          mode: 'list',
          ok,
          total: items.length,
          tierCounts: {
            1: items.filter((i) => i.tier === 1).length,
            2: items.filter((i) => i.tier === 2).length,
            3: items.filter((i) => i.tier === 3).length,
            4: items.filter((i) => i.tier === 4).length,
          },
          importErrors,
          metadataErrors: validation.metadataErrors,
          tests: items,
        },
        null,
        2,
      ),
    );
  } else {
    console.log(`Registered E2E Tests (${items.length}):`);
    for (const item of items) {
      console.log(`  [T${item.tier}] ${item.id} (${item.features.join(',')}) — ${item.title}`);
    }
    if (importErrors.length > 0 || validation.metadataErrors.length > 0) {
      for (const e of importErrors) console.error(`  [IMPORT ERROR] ${e.file}: ${e.error}`);
      for (const e of validation.metadataErrors) console.error(`  [METADATA ERROR] ${e}`);
    }
  }

  return ok ? 0 : 1;
}

async function runWithTimeout(fn, timeoutMs, label) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(fn),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Test "${label}" timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function runLiveMode(inspector, opts) {
  const { importErrors, tests } = await loadTierModules();
  const tiersForValidation = opts.tierExplicit ? opts.tiers : [...VALID_TIERS];
  const validation = validateRegistry(tests, {
    enforceCoverage: opts.enforceCoverage,
    tiers: tiersForValidation,
  });

  if (importErrors.length > 0 || validation.metadataErrors.length > 0) {
    const errPayload = {
      mode: 'live',
      ok: false,
      executed: 0,
      passed: 0,
      failed: 0,
      importErrors,
      metadataErrors: validation.metadataErrors,
      results: [],
    };
    if (opts.json) {
      console.log(JSON.stringify(errPayload, null, 2));
    } else {
      for (const e of importErrors) console.error(`[IMPORT ERROR] ${e.file}: ${e.error}`);
      for (const e of validation.metadataErrors) console.error(`[METADATA ERROR] ${e}`);
    }
    return 1;
  }

  const selected = filterTests(tests, opts);
  if (selected.length === 0) {
    const msg =
      tests.length === 0
        ? 'Live mode requires > 0 registered tests, but e2e/tiers/ contains 0 tests'
        : 'Live mode requires > 0 matching tests, but --tier/--grep matched 0 tests';
    if (opts.json) {
      console.log(
        JSON.stringify(
          {
            mode: 'live',
            ok: false,
            executed: 0,
            passed: 0,
            failed: 0,
            error: msg,
            results: [],
          },
          null,
          2,
        ),
      );
    } else {
      console.error(`E2E Live Run Error: ${msg}`);
    }
    return 1;
  }

  const [{ createCoreBridge }, { createBrowserDriver }] = await Promise.all([
    import('./helpers/core_bridge.mjs'),
    import('./helpers/browser_driver.mjs'),
  ]);

  const core = createCoreBridge({ rootDir: ROOT_DIR });
  const browser = createBrowserDriver({ rootDir: ROOT_DIR, port: opts.port });

  let cleaningUp = false;
  const cleanup = async () => {
    if (cleaningUp) return;
    cleaningUp = true;
    try {
      await browser.closeAll();
    } catch {
      // ignore
    }
    try {
      core.dispose();
    } catch {
      // ignore
    }
  };

  const onSignal = (signal) => {
    cleanup().finally(() => {
      process.exit(signal === 'SIGINT' ? 130 : 143);
    });
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  const results = [];
  try {
    for (const testSpec of selected) {
      const started = Date.now();
      const timeoutMs = testSpec.timeoutMs ?? opts.timeoutMs;
      const ctx = {
        rootDir: ROOT_DIR,
        port: opts.port,
        test: testSpec,
        assert: assertHelpers,
        inspector,
        core,
        browser,
      };
      try {
        await runWithTimeout(() => testSpec.run(ctx), timeoutMs, testSpec.id);
        results.push({
          id: testSpec.id,
          tier: testSpec.tier,
          features: [...testSpec.features],
          title: testSpec.title,
          status: 'passed',
          durationMs: Date.now() - started,
        });
      } catch (err) {
        results.push({
          id: testSpec.id,
          tier: testSpec.tier,
          features: [...testSpec.features],
          title: testSpec.title,
          status: 'failed',
          durationMs: Date.now() - started,
          error: err?.stack || err?.message || String(err),
        });
      }
    }
  } finally {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
    await cleanup();
  }

  const passed = results.filter((r) => r.status === 'passed').length;
  const failed = results.filter((r) => r.status === 'failed').length;
  const coverageOk = !opts.enforceCoverage || validation.coverageErrors.length === 0;
  const ok = results.length > 0 && failed === 0 && coverageOk;

  const payload = {
    mode: 'live',
    ok,
    executed: results.length,
    passed,
    failed,
    coverageOk,
    coverageErrors: opts.enforceCoverage ? validation.coverageErrors : [],
    results,
  };

  if (opts.json) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.log(`E2E Live Run: ${ok ? 'PASS' : 'FAIL'} (${passed}/${results.length} passed, ${failed} failed)`);
    for (const r of results) {
      const label = r.status === 'passed' ? 'PASS' : 'FAIL';
      console.log(`  [${label}] ${r.id} (${r.durationMs}ms) — ${r.title}`);
      if (r.error) {
        console.error(`    ${r.error.split('\n').slice(0, 6).join('\n    ')}`);
      }
    }
    if (opts.enforceCoverage && validation.coverageErrors.length > 0) {
      for (const err of validation.coverageErrors) {
        console.error(`  [COVERAGE ERROR] ${err}`);
      }
    }
  }

  return ok ? 0 : 1;
}

async function main() {
  const argv = process.argv.slice(2);
  const wantsJson = argv.includes('--json');
  let opts;
  try {
    opts = parseCliArgs(argv);
  } catch (err) {
    if (wantsJson) {
      console.log(
        JSON.stringify(
          {
            ok: false,
            exitCode: 2,
            error: `CLI argument error: ${err.message}`,
          },
          null,
          2,
        ),
      );
    } else {
      console.error(`CLI argument error: ${err.message}`);
      console.error('Run "node e2e/run.mjs --help" for usage.');
    }
    process.exit(2);
  }

  if (opts.help) {
    printHelp();
    process.exit(0);
  }

  const inspector = createInspector(ROOT_DIR);

  let exitCode = 1;
  if (opts.smoke) {
    exitCode = await runSmokeMode(inspector, opts);
  } else if (opts.dryRun) {
    exitCode = await runDryRunMode(inspector, opts);
  } else if (opts.list) {
    exitCode = await runListMode(opts);
  } else {
    exitCode = await runLiveMode(inspector, opts);
  }

  process.exit(exitCode);
}

main().catch((err) => {
  console.error(err?.stack || err?.message || String(err));
  process.exit(1);
});
