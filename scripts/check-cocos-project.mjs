import fs from 'node:fs';
import path from 'node:path';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const MAX_MAIN_BUNDLE_BYTES = 4 * 1024 * 1024;
const EXCLUDED_NAMES = new Set(['.git', 'node_modules', '.DS_Store']);
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:@[0-9a-f]+)?$/i;

const BASE64_KEYS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_VALUES = new Array(128).fill(64);
for (let i = 0; i < BASE64_KEYS.length; i += 1) {
  BASE64_VALUES[BASE64_KEYS.charCodeAt(i)] = i;
}

function toPosix(p) {
  return p.split(path.sep).join('/');
}

function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function readJsonFile(relPath) {
  const fullPath = path.resolve(ROOT_DIR, relPath);
  const raw = stripBom(fs.readFileSync(fullPath, 'utf8'));
  return JSON.parse(raw);
}

function decompressUuid(str) {
  if (typeof str !== 'string') return null;
  if (UUID_RE.test(str)) return str.toLowerCase();
  if (str.length !== 22 && str.length !== 23) return null;

  const headLen = str.length === 23 ? 5 : 2;
  let hex = str.slice(0, headLen);
  if (!/^[0-9a-f]+$/i.test(hex)) return null;

  for (let i = headLen; i < str.length; i += 2) {
    const code1 = str.charCodeAt(i);
    const code2 = str.charCodeAt(i + 1);
    if (code1 >= 128 || code2 >= 128) return null;
    const c1 = BASE64_VALUES[code1];
    const c2 = BASE64_VALUES[code2];
    if (c1 >= 64 || c2 >= 64) return null;
    const h1 = (c1 >> 2).toString(16);
    const h2 = (((c1 & 0x3) << 2) | (c2 >> 4)).toString(16);
    const h3 = (c2 & 0xf).toString(16);
    hex += h1 + h2 + h3;
  }

  if (hex.length !== 32) return null;
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ]
    .join('-')
    .toLowerCase();
}

function globFiles(patterns) {
  const set = new Set();
  for (const pat of patterns) {
    const matches = fs.globSync(pat, {
      cwd: ROOT_DIR,
      exclude: (entry) => {
        const norm = toPosix(String(entry));
        const base = path.posix.basename(norm);
        return (
          base === '.git' ||
          base === '.DS_Store' ||
          base === 'node_modules' ||
          norm.startsWith('node_modules/')
        );
      },
    });
    for (const rel of matches) {
      const full = path.resolve(ROOT_DIR, rel);
      if (fs.existsSync(full) && fs.statSync(full).isFile()) {
        set.add(toPosix(rel));
      }
    }
  }
  return [...set].sort();
}

function collectSubMetaUuids(subMetas, metaRel, errors, uuidToPath, allUuids, subSet) {
  if (!subMetas || typeof subMetas !== 'object') return;
  for (const [subKey, subVal] of Object.entries(subMetas)) {
    if (!subVal || typeof subVal !== 'object') continue;
    if (typeof subVal.uuid === 'string' && subVal.uuid.trim().length > 0) {
      const uuid = subVal.uuid.trim();
      if (!UUID_RE.test(uuid)) {
        errors.push(`Invalid subMeta UUID format "${uuid}" in ${metaRel}#${subKey}`);
      } else if (uuidToPath.has(uuid)) {
        errors.push(
          `Duplicate UUID "${uuid}" in ${metaRel} subMetas.${subKey} (already used by ${uuidToPath.get(uuid)})`
        );
      } else {
        uuidToPath.set(uuid, `${metaRel}#${subKey}`);
        allUuids.add(uuid);
        subSet?.add(uuid);
      }
    }
    if (subVal.subMetas) {
      collectSubMetaUuids(
        subVal.subMetas,
        `${metaRel}#${subKey}`,
        errors,
        uuidToPath,
        allUuids,
        subSet
      );
    }
  }
}

// 1 & 2. Meta pairing, schema sanity, global UUID uniqueness
function checkMetasAndUuids() {
  const assetsDir = path.resolve(ROOT_DIR, 'assets');
  const errors = [];
  const assets = [];
  const metas = new Set();
  const scenes = [];
  const prefabs = [];

  if (!fs.existsSync(assetsDir) || !fs.statSync(assetsDir).isDirectory()) {
    return {
      ok: false,
      assetCount: 0,
      metaCount: 0,
      uuidCount: 0,
      scenes,
      prefabs,
      allUuids: new Set(),
      baseUuidToSubUuids: new Map(),
      tsScriptUuids: new Set(),
      errors: ['assets/ directory not found'],
    };
  }

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (EXCLUDED_NAMES.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      const rel = toPosix(path.relative(ROOT_DIR, full));
      if (entry.isDirectory()) {
        assets.push(rel);
        walk(full);
      } else if (entry.isFile()) {
        if (entry.name.endsWith('.meta')) {
          metas.add(rel);
        } else {
          assets.push(rel);
          if (entry.name.endsWith('.scene')) scenes.push(rel);
          if (entry.name.endsWith('.prefab')) prefabs.push(rel);
        }
      }
    }
  }

  walk(assetsDir);
  scenes.sort();
  prefabs.sort();

  for (const assetRel of assets) {
    const expected = `${assetRel}.meta`;
    if (!metas.has(expected)) {
      errors.push(`Missing .meta file for asset: ${assetRel}`);
    }
  }

  const assetSet = new Set(assets);
  for (const metaRel of metas) {
    const target = metaRel.slice(0, -'.meta'.length);
    if (!assetSet.has(target)) {
      errors.push(`Orphan .meta file with no matching asset/directory: ${metaRel}`);
    }
  }

  const uuidToPath = new Map();
  const allUuids = new Set();
  const baseUuidToSubUuids = new Map();
  const tsScriptUuids = new Set();

  for (const metaRel of [...metas].sort()) {
    let parsed;
    try {
      parsed = readJsonFile(metaRel);
    } catch (err) {
      errors.push(`Invalid JSON in ${metaRel}: ${err.message}`);
      continue;
    }

    if (!parsed || typeof parsed !== 'object') {
      errors.push(`Expected object in ${metaRel}`);
      continue;
    }
    if (typeof parsed.importer !== 'string' || parsed.importer.trim().length === 0) {
      errors.push(`Missing or invalid "importer" in ${metaRel}`);
    }
    if (typeof parsed.uuid !== 'string' || parsed.uuid.trim().length === 0) {
      errors.push(`Missing or invalid "uuid" in ${metaRel}`);
      continue;
    }

    const uuid = parsed.uuid.trim();
    if (!UUID_RE.test(uuid)) {
      errors.push(`Invalid UUID format "${uuid}" in ${metaRel}`);
    } else if (uuidToPath.has(uuid)) {
      errors.push(
        `Duplicate UUID "${uuid}" in ${metaRel} (already used by ${uuidToPath.get(uuid)})`
      );
    } else {
      uuidToPath.set(uuid, metaRel);
      allUuids.add(uuid);
    }

    if (metaRel.startsWith('assets/scripts/') && metaRel.endsWith('.ts.meta')) {
      tsScriptUuids.add(uuid.toLowerCase());
    }

    const subSet = new Set();
    if (parsed.subMetas && typeof parsed.subMetas === 'object') {
      collectSubMetaUuids(
        parsed.subMetas,
        metaRel,
        errors,
        uuidToPath,
        allUuids,
        subSet
      );
    }
    baseUuidToSubUuids.set(uuid, subSet);
  }

  // Verify subpackage metadata on chapters.meta & gallery.meta
  for (const bundleName of ['chapters', 'gallery']) {
    const metaRel = `assets/${bundleName}.meta`;
    if (!metas.has(metaRel)) {
      errors.push(`Missing subpackage meta: ${metaRel}`);
      continue;
    }
    try {
      const meta = readJsonFile(metaRel);
      const ud = meta.userData ?? {};
      if (ud.isBundle !== true) {
        errors.push(`${metaRel}: userData.isBundle must be true`);
      }
      const comp = ud.compressionType ?? {};
      if (comp.wechatgame !== 'subpackage') {
        errors.push(`${metaRel}: userData.compressionType.wechatgame must be "subpackage"`);
      }
      if (comp['bytedance-mini-game'] !== 'subpackage') {
        errors.push(
          `${metaRel}: userData.compressionType["bytedance-mini-game"] must be "subpackage"`
        );
      }
    } catch (err) {
      errors.push(`Failed reading ${metaRel}: ${err.message}`);
    }
  }

  return {
    ok: errors.length === 0,
    assetCount: assets.length,
    metaCount: metas.size,
    uuidCount: allUuids.size,
    scenes,
    prefabs,
    allUuids,
    baseUuidToSubUuids,
    tsScriptUuids,
    errors,
  };
}

// 3. Scene & Prefab structural, __id__, __uuid__, and script __type__ integrity
function checkScenesAndPrefabs(metaResult) {
  const errors = [];
  const externalBuiltinUuids = new Set();

  if (!metaResult.scenes.includes('assets/scenes/Main.scene')) {
    errors.push('Missing required main scene: assets/scenes/Main.scene');
  }
  if (metaResult.scenes.length < 1) {
    errors.push('Expected at least 1 .scene file under assets/');
  }

  const prefabFiles = metaResult.prefabs.filter((p) => p.startsWith('assets/prefabs/'));
  if (prefabFiles.length < 3) {
    errors.push(
      `Expected at least 3 prefabs under assets/prefabs/, found ${prefabFiles.length}`
    );
  }
  for (const req of ['Block.prefab', 'Slot.prefab', 'Toast.prefab']) {
    if (!metaResult.prefabs.includes(`assets/prefabs/${req}`)) {
      errors.push(`Missing required prefab: assets/prefabs/${req}`);
    }
  }

  const docs = [
    ...metaResult.scenes.map((p) => ({ kind: 'scene', rel: p })),
    ...metaResult.prefabs.map((p) => ({ kind: 'prefab', rel: p })),
  ];

  for (const { kind, rel } of docs) {
    let arr;
    try {
      arr = readJsonFile(rel);
    } catch (err) {
      errors.push(`Invalid JSON in ${rel}: ${err.message}`);
      continue;
    }

    if (!Array.isArray(arr) || arr.length === 0) {
      errors.push(`${rel}: expected non-empty JSON array`);
      continue;
    }

    const root = arr[0];
    if (kind === 'scene') {
      if (!root || root.__type__ !== 'cc.SceneAsset') {
        errors.push(`${rel}: root[0].__type__ must be "cc.SceneAsset"`);
      } else {
        const sceneIdx = root.scene?.__id__;
        if (
          !Number.isInteger(sceneIdx) ||
          sceneIdx < 0 ||
          sceneIdx >= arr.length ||
          arr[sceneIdx]?.__type__ !== 'cc.Scene'
        ) {
          errors.push(`${rel}: root[0].scene.__id__ must point to a cc.Scene entry`);
        }
      }
    } else {
      if (!root || root.__type__ !== 'cc.Prefab') {
        errors.push(`${rel}: root[0].__type__ must be "cc.Prefab"`);
      } else {
        const dataIdx = root.data?.__id__;
        if (
          !Number.isInteger(dataIdx) ||
          dataIdx < 0 ||
          dataIdx >= arr.length ||
          arr[dataIdx]?.__type__ !== 'cc.Node'
        ) {
          errors.push(`${rel}: root[0].data.__id__ must point to a root cc.Node entry`);
        }
      }
    }

    function walkValue(val, keyPath) {
      if (Array.isArray(val)) {
        for (let i = 0; i < val.length; i += 1) {
          walkValue(val[i], `${keyPath}[${i}]`);
        }
        return;
      }
      if (!val || typeof val !== 'object') return;

      if (Object.prototype.hasOwnProperty.call(val, '__id__')) {
        const idVal = val.__id__;
        if (!Number.isInteger(idVal) || idVal < 0 || idVal >= arr.length) {
          errors.push(
            `${rel} ${keyPath}: invalid __id__ ${String(idVal)} (valid 0..${arr.length - 1})`
          );
        }
      }

      if (typeof val.__uuid__ === 'string' && val.__uuid__.length > 0) {
        const refUuid = val.__uuid__;
        const baseUuid = refUuid.includes('@') ? refUuid.split('@')[0] : refUuid;
        if (metaResult.baseUuidToSubUuids.has(baseUuid)) {
          const valid =
            metaResult.allUuids.has(refUuid) ||
            metaResult.baseUuidToSubUuids.get(baseUuid).has(refUuid);
          if (!valid) {
            errors.push(
              `${rel} ${keyPath}: unresolved sub-asset __uuid__ "${refUuid}" for base "${baseUuid}"`
            );
          }
        } else if (!metaResult.allUuids.has(refUuid)) {
          externalBuiltinUuids.add(refUuid);
        }
      }

      if (typeof val.__type__ === 'string' && !val.__type__.startsWith('cc.')) {
        const decompressed = decompressUuid(val.__type__);
        if (!decompressed || !metaResult.tsScriptUuids.has(decompressed)) {
          errors.push(
            `${rel} ${keyPath}: script __type__ "${val.__type__}" does not resolve to any .ts.meta under assets/scripts/`
          );
        }
      }

      for (const [k, v] of Object.entries(val)) {
        walkValue(v, `${keyPath}.${k}`);
      }
    }

    walkValue(arr, '$');
  }

  return {
    ok: errors.length === 0,
    sceneCount: metaResult.scenes.length,
    prefabCount: metaResult.prefabs.length,
    externalBuiltinUuids: [...externalBuiltinUuids].sort(),
    errors,
  };
}

// 4. Zero Ad SDKs / Interstitials / IAP / Fonts / Runtime Dependencies
function buildMonetizationRules() {
  const apiTokens = [
    ['createRewarded', 'VideoAd'].join(''),
    ['createInterstitial', 'Ad'].join(''),
    ['createBanner', 'Ad'].join(''),
    ['createCustom', 'Ad'].join(''),
    ['createGrid', 'Ad'].join(''),
  ];
  const payTokens = [
    ['requestMidas', 'Payment'].join(''),
    ['requestMidasFriend', 'Payment'].join(''),
  ];
  const sdkTokens = [
    ['ad', 'mob'].join(''),
    ['google-mobile', 'ads'].join('-'),
    ['unity', 'ads'].join('-'),
    ['app', 'lovin'].join(''),
    ['iron', 'source'].join(''),
    ['pango', 'lin'].join(''),
    ['gro', 'more'].join(''),
    ['pan', 'gle'].join(''),
    ['top', 'on'].join(''),
    ['trad', 'plus'].join(''),
    ['cocos', 'ads'].join('-'),
    ['revenue', 'cat'].join(''),
    ['store', 'kit'].join(''),
    ['in-app', 'purchase'].join('-'),
    ['billing', 'Client'].join(''),
    ['Ad', 'Manager'].join(''),
    ['Ad', 'Service'].join(''),
    ['Ad', 'SDK'].join(''),
    ['Iap', 'Manager'].join(''),
    ['Paywall', 'Modal'].join(''),
    ['Payment', 'Dialog'].join(''),
    ['Rewarded', 'Ad'].join(''),
    ['Interstitial', 'Ad'].join(''),
  ];
  const copyTokens = [
    ['看广', '告'].join(''),
    ['观看广', '告'].join(''),
    ['激励视', '频'].join(''),
    ['插屏广', '告'].join(''),
    ['去广', '告'].join(''),
    ['免广', '告'].join(''),
    ['内购弹', '窗'].join(''),
    ['立即购', '买'].join(''),
    ['支付解', '锁'].join(''),
    ['充', '值'].join(''),
  ];

  const wxTtPay = `(?:wx|tt)\\.(?:${['request', 'Payment'].join('')}|${['p', 'ay'].join('')})`;

  return [
    { id: 'minigame_ad_api', regex: new RegExp(`\\b(?:${apiTokens.join('|')})\\b`) },
    {
      id: 'minigame_pay_api',
      regex: new RegExp(`\\b(?:${payTokens.join('|')})\\b|${wxTtPay}\\b`),
    },
    { id: 'ad_iap_sdk', regex: new RegExp(`\\b(?:${sdkTokens.join('|')})\\b`, 'i') },
    { id: 'monetization_ui_copy', regex: new RegExp(`(?:${copyTokens.join('|')})`) },
  ];
}

function isBannedPluginKey(pluginKey) {
  const badSet = new Set([
    'ad',
    'ads',
    ['ad', 'mob'].join(''),
    ['pan', 'gle'].join(''),
    ['pango', 'lin'].join(''),
    ['gro', 'more'].join(''),
    ['app', 'lovin'].join(''),
    ['iron', 'source'].join(''),
    ['top', 'on'].join(''),
    ['trad', 'plus'].join(''),
    'pay',
    'payment',
    'payments',
    'iap',
    'billing',
    'rewarded',
    'interstitial',
    'banner',
    ['pay', 'wall'].join(''),
  ]);
  const tokens = String(pluginKey)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[-_./\s]+/)
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  return tokens.some((tok) => badSet.has(tok) || tok.startsWith('monetiz'));
}

function checkPurityAndPackaging() {
  const errors = [];
  const rules = buildMonetizationRules();

  const files = globFiles([
    'package.json',
    'assets/**/*.{ts,js,mjs,json,scene,prefab}',
    'settings/**/*.json',
    'build-templates/**/*.{json,js,mjs,ts}',
    'scripts/**/*.{ts,js,mjs,py}',
    'preview/**/*.{html,js,mjs,ts,css}',
  ]);

  for (const rel of files) {
    const content = fs.readFileSync(path.resolve(ROOT_DIR, rel), 'utf8');
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      for (const rule of rules) {
        const hit = rule.regex.exec(lines[i]);
        if (hit) {
          errors.push(`Prohibited match (${rule.id}) in ${rel}:${i + 1} -> "${hit[0]}"`);
        }
      }
    }

    if (rel.startsWith('build-templates/') && rel.endsWith('game.json')) {
      try {
        const gameJson = JSON.parse(stripBom(content));
        if (gameJson.deviceOrientation !== 'portrait') {
          errors.push(`${rel}: deviceOrientation must be "portrait"`);
        }
        const subNames = Array.isArray(gameJson.subpackages)
          ? gameJson.subpackages.map((s) => s?.name)
          : [];
        if (!subNames.includes('chapters') || !subNames.includes('gallery')) {
          errors.push(`${rel}: subpackages must include "chapters" and "gallery"`);
        }
        const adKey = ['ad', 'Unit', 'Id'].join('');
        if (gameJson[adKey]) {
          errors.push(`${rel}: prohibited field "${adKey}" found`);
        }
        if (gameJson.plugins && typeof gameJson.plugins === 'object') {
          for (const key of Object.keys(gameJson.plugins)) {
            if (isBannedPluginKey(key)) {
              errors.push(`${rel}: prohibited plugin "${key}"`);
            }
          }
        }
      } catch (err) {
        errors.push(`Invalid JSON in ${rel}: ${err.message}`);
      }
    }
  }

  // Package.json runtime dependencies check
  try {
    const pkg = readJsonFile('package.json');
    const runtimeDeps = pkg.dependencies ? Object.keys(pkg.dependencies) : [];
    if (runtimeDeps.length > 0) {
      errors.push(`package.json must have 0 runtime dependencies, found: ${runtimeDeps.join(', ')}`);
    }
    const devDeps = pkg.devDependencies ? Object.keys(pkg.devDependencies) : [];
    for (const dep of devDeps) {
      if (isBannedPluginKey(dep)) {
        errors.push(`Prohibited devDependency in package.json: ${dep}`);
      }
    }
  } catch (err) {
    errors.push(`Failed reading package.json: ${err.message}`);
  }

  // Zero font binaries inside assets/
  const fontFiles = globFiles(['assets/**/*.{ttf,otf,woff,woff2}']);
  if (fontFiles.length > 0) {
    errors.push(`Font binaries prohibited in assets/: ${fontFiles.join(', ')}`);
  }

  return {
    ok: errors.length === 0,
    scannedFiles: files.length,
    fontFilesCount: fontFiles.length,
    errors,
  };
}

// 5. Main bundle size check (<= 4,194,304 bytes)
function measureDir(relPath) {
  const target = path.resolve(ROOT_DIR, relPath);
  if (!fs.existsSync(target)) {
    return { exists: false, totalBytes: 0, fileCount: 0, largestFiles: [] };
  }
  const stat = fs.statSync(target);
  if (stat.isFile()) {
    return {
      exists: true,
      totalBytes: stat.size,
      fileCount: 1,
      largestFiles: [{ path: toPosix(relPath), bytes: stat.size }],
    };
  }

  let totalBytes = 0;
  let fileCount = 0;
  const files = [];

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (EXCLUDED_NAMES.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const size = fs.statSync(full).size;
        totalBytes += size;
        fileCount += 1;
        files.push({ path: toPosix(path.relative(ROOT_DIR, full)), bytes: size });
      }
    }
  }

  walk(target);
  files.sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path));
  return { exists: true, totalBytes, fileCount, largestFiles: files.slice(0, 10) };
}

function checkBundleBudget() {
  const errors = [];
  const boot = measureDir('assets/boot');
  const scripts = measureDir('assets/scripts');
  const scenes = measureDir('assets/scenes');
  const prefabs = measureDir('assets/prefabs');
  const chapters = measureDir('assets/chapters');
  const gallery = measureDir('assets/gallery');

  if (!boot.exists || boot.totalBytes === 0) {
    errors.push('assets/boot/ is missing or empty');
  }
  if (!scripts.exists || scripts.totalBytes === 0) {
    errors.push('assets/scripts/ is missing or empty');
  }

  const knownTop = new Set(['boot', 'scripts', 'scenes', 'prefabs', 'chapters', 'gallery']);
  const assetsRoot = path.resolve(ROOT_DIR, 'assets');
  let otherMainBytes = 0;
  const extraLargest = [];

  if (fs.existsSync(assetsRoot) && fs.statSync(assetsRoot).isDirectory()) {
    for (const entry of fs.readdirSync(assetsRoot, { withFileTypes: true })) {
      if (EXCLUDED_NAMES.has(entry.name) || knownTop.has(entry.name)) continue;
      const bd = measureDir(path.join('assets', entry.name));
      otherMainBytes += bd.totalBytes;
      extraLargest.push(...bd.largestFiles);
    }
  }

  const mainBundleBytes =
    boot.totalBytes +
    scripts.totalBytes +
    scenes.totalBytes +
    prefabs.totalBytes +
    otherMainBytes;

  if (mainBundleBytes > MAX_MAIN_BUNDLE_BYTES) {
    errors.push(
      `Main bundle size ${mainBundleBytes} B exceeds limit ${MAX_MAIN_BUNDLE_BYTES} B`
    );
  }

  const largestFiles = [
    ...boot.largestFiles,
    ...scripts.largestFiles,
    ...scenes.largestFiles,
    ...prefabs.largestFiles,
    ...extraLargest,
  ]
    .sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path))
    .slice(0, 10);

  return {
    ok: errors.length === 0,
    mainBundleBytes,
    maxBytes: MAX_MAIN_BUNDLE_BYTES,
    ratioPct: Number(((mainBundleBytes / MAX_MAIN_BUNDLE_BYTES) * 100).toFixed(2)),
    breakdown: {
      bootBytes: boot.totalBytes,
      scriptsBytes: scripts.totalBytes,
      scenesBytes: scenes.totalBytes,
      prefabsBytes: prefabs.totalBytes,
      otherMainBytes,
      chaptersSubpackageBytes: chapters.totalBytes,
      gallerySubpackageBytes: gallery.totalBytes,
    },
    largestFiles,
    errors,
  };
}

function main() {
  const metaResult = checkMetasAndUuids();
  const graphResult = checkScenesAndPrefabs(metaResult);
  const purityResult = checkPurityAndPackaging();
  const budgetResult = checkBundleBudget();

  const allErrors = [
    ...metaResult.errors,
    ...graphResult.errors,
    ...purityResult.errors,
    ...budgetResult.errors,
  ];

  const report = {
    ok: allErrors.length === 0,
    metaAndUuids: {
      ok: metaResult.ok,
      assetCount: metaResult.assetCount,
      metaCount: metaResult.metaCount,
      uuidCount: metaResult.uuidCount,
      tsScriptCount: metaResult.tsScriptUuids.size,
    },
    scenesAndPrefabs: {
      ok: graphResult.ok,
      sceneCount: graphResult.sceneCount,
      prefabCount: graphResult.prefabCount,
      externalBuiltinUuids: graphResult.externalBuiltinUuids,
    },
    purityAndPackaging: {
      ok: purityResult.ok,
      scannedFiles: purityResult.scannedFiles,
      fontFilesCount: purityResult.fontFilesCount,
    },
    bundleBudget: {
      ok: budgetResult.ok,
      mainBundleBytes: budgetResult.mainBundleBytes,
      maxBytes: budgetResult.maxBytes,
      ratioPct: budgetResult.ratioPct,
      breakdown: budgetResult.breakdown,
      largestFiles: budgetResult.largestFiles,
    },
    errors: allErrors,
  };

  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) {
    process.exit(1);
  }
}

main();
