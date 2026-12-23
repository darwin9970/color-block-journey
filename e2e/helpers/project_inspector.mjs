// Zero-dependency opaque-box filesystem, Cocos metadata, bundle budget, no-ads scan, and CLI inspector.

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const DEFAULT_ROOT_DIR = path.resolve(import.meta.dirname, '../..');
const DEFAULT_EXCLUDES = new Set(['.git', 'node_modules', '.DS_Store']);

function toPosix(filePath) {
  return filePath.split(path.sep).join('/');
}

function resolveTarget(targetPath, rootDir = DEFAULT_ROOT_DIR) {
  if (typeof targetPath !== 'string' || targetPath.length === 0) {
    throw new TypeError('targetPath must be a non-empty string');
  }
  return path.isAbsolute(targetPath) ? targetPath : path.resolve(rootDir, targetPath);
}

function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export function readText(targetPath, rootDir = DEFAULT_ROOT_DIR) {
  const fullPath = resolveTarget(targetPath, rootDir);
  return fs.readFileSync(fullPath, 'utf8');
}

export function readJson(targetPath, rootDir = DEFAULT_ROOT_DIR) {
  const fullPath = resolveTarget(targetPath, rootDir);
  const raw = stripBom(fs.readFileSync(fullPath, 'utf8'));
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new SyntaxError(`Failed to parse JSON at ${fullPath}: ${err.message}`);
  }
}

export function fileExists(targetPath, optionsOrRoot = {}, rootDirArg = DEFAULT_ROOT_DIR) {
  let options = {};
  let rootDir = rootDirArg;
  if (typeof optionsOrRoot === 'string') {
    rootDir = optionsOrRoot;
  } else if (optionsOrRoot && typeof optionsOrRoot === 'object') {
    options = optionsOrRoot;
  }

  const fullPath = resolveTarget(targetPath, rootDir);
  if (!fs.existsSync(fullPath)) {
    return false;
  }
  if (!options.type) {
    return true;
  }
  const stat = fs.statSync(fullPath);
  if (options.type === 'file') return stat.isFile();
  if (options.type === 'dir') return stat.isDirectory();
  return true;
}

function isExcludedName(name, relPosix, excludeList, includeNodeModules) {
  if (!includeNodeModules && name === 'node_modules') return true;
  if (name === '.git' || name === '.DS_Store') return true;
  if (!Array.isArray(excludeList) || excludeList.length === 0) return false;
  for (const rule of excludeList) {
    if (typeof rule === 'string') {
      if (name === rule || relPosix === rule || relPosix.startsWith(`${rule}/`)) return true;
    } else if (rule instanceof RegExp) {
      if (rule.test(relPosix) || rule.test(name)) return true;
    }
  }
  return false;
}

export function listFiles(dirPath = '.', options = {}, rootDir = DEFAULT_ROOT_DIR) {
  const {
    recursive = true,
    extensions,
    exclude = [],
    absolute = false,
    includeNodeModules = false,
  } = options;

  const baseDir = resolveTarget(dirPath, rootDir);
  if (!fs.existsSync(baseDir) || !fs.statSync(baseDir).isDirectory()) {
    return [];
  }

  const normalizedExts = Array.isArray(extensions)
    ? new Set(extensions.map((ext) => (ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`)))
    : null;

  const results = [];

  function walk(currentDir) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(currentDir, entry.name);
      const relFromBase = toPosix(path.relative(baseDir, full));
      if (isExcludedName(entry.name, relFromBase, exclude, includeNodeModules)) {
        continue;
      }
      if (entry.isDirectory()) {
        if (recursive) {
          walk(full);
        }
      } else if (entry.isFile()) {
        if (normalizedExts && !normalizedExts.has(path.extname(entry.name).toLowerCase())) {
          continue;
        }
        results.push(absolute ? full : toPosix(path.relative(rootDir, full)));
      }
    }
  }

  walk(baseDir);
  results.sort();
  return results;
}

export function globFiles(pattern, options = {}, rootDir = DEFAULT_ROOT_DIR) {
  if (typeof pattern !== 'string' || pattern.length === 0) {
    throw new TypeError('globFiles(pattern): pattern must be a non-empty string');
  }
  const {
    filesOnly = true,
    absolute = false,
    includeNodeModules = false,
    exclude = [],
  } = options;

  if (!fs.existsSync(rootDir)) {
    return [];
  }

  const matches = fs.globSync(pattern, {
    cwd: rootDir,
    exclude: (entry) => {
      const normalized = toPosix(String(entry));
      const base = path.posix.basename(normalized);
      if (base === '.git' || base === '.DS_Store') return true;
      if (!includeNodeModules && (base === 'node_modules' || normalized.startsWith('node_modules/'))) {
        return true;
      }
      for (const rule of exclude) {
        if (typeof rule === 'string' && (normalized === rule || base === rule || normalized.startsWith(`${rule}/`))) {
          return true;
        }
        if (rule instanceof RegExp && rule.test(normalized)) {
          return true;
        }
      }
      return false;
    },
  });

  const out = [];
  for (const matchRel of matches) {
    const full = path.resolve(rootDir, matchRel);
    if (!fs.existsSync(full)) continue;
    const stat = fs.statSync(full);
    if (filesOnly && !stat.isFile()) continue;
    out.push(absolute ? full : toPosix(matchRel));
  }

  out.sort();
  return out;
}

export function measureDirBreakdown(dirPath, options = {}, rootDir = DEFAULT_ROOT_DIR) {
  const {
    exclude = [],
    includeNodeModules = false,
    topN = 10,
  } = options;

  const targetDir = resolveTarget(dirPath, rootDir);
  if (!fs.existsSync(targetDir)) {
    return {
      exists: false,
      totalBytes: 0,
      fileCount: 0,
      largestFiles: [],
    };
  }

  const stat = fs.statSync(targetDir);
  if (stat.isFile()) {
    const rel = toPosix(path.relative(rootDir, targetDir));
    return {
      exists: true,
      totalBytes: stat.size,
      fileCount: 1,
      largestFiles: [{ path: rel, bytes: stat.size }],
    };
  }

  let totalBytes = 0;
  let fileCount = 0;
  const files = [];

  function walk(currentDir) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(currentDir, entry.name);
      const relFromTarget = toPosix(path.relative(targetDir, full));
      if (isExcludedName(entry.name, relFromTarget, exclude, includeNodeModules)) {
        continue;
      }
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const size = fs.statSync(full).size;
        totalBytes += size;
        fileCount += 1;
        files.push({ path: toPosix(path.relative(rootDir, full)), bytes: size });
      }
    }
  }

  walk(targetDir);
  files.sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path));

  return {
    exists: true,
    totalBytes,
    fileCount,
    largestFiles: files.slice(0, topN),
  };
}

export function measureDirBytes(dirPath, options = {}, rootDir = DEFAULT_ROOT_DIR) {
  return measureDirBreakdown(dirPath, options, rootDir).totalBytes;
}

export function verifyMainBundleBudget(rootDirOrOptions = DEFAULT_ROOT_DIR, maxBytesArg = 4 * 1024 * 1024) {
  let rootDir = DEFAULT_ROOT_DIR;
  let maxBytes = maxBytesArg;
  if (typeof rootDirOrOptions === 'string') {
    rootDir = rootDirOrOptions;
  } else if (rootDirOrOptions && typeof rootDirOrOptions === 'object') {
    rootDir = rootDirOrOptions.rootDir ?? DEFAULT_ROOT_DIR;
    maxBytes = rootDirOrOptions.maxBytes ?? maxBytesArg;
  }

  const errors = [];
  const boot = measureDirBreakdown('assets/boot', {}, rootDir);
  const scripts = measureDirBreakdown('assets/scripts', {}, rootDir);
  const scenes = measureDirBreakdown('assets/scenes', {}, rootDir);
  const prefabs = measureDirBreakdown('assets/prefabs', {}, rootDir);
  const chapters = measureDirBreakdown('assets/chapters', {}, rootDir);
  const gallery = measureDirBreakdown('assets/gallery', {}, rootDir);

  if (!boot.exists || boot.totalBytes === 0) {
    errors.push('assets/boot/ is missing or empty (main bundle cannot be verified on empty boot assets)');
  }
  if (!scripts.exists || scripts.totalBytes === 0) {
    errors.push('assets/scripts/ is missing or empty');
  }

  // Measure any non-subpackage files/dirs directly under assets/ outside known dirs
  const knownAssetsTop = new Set(['boot', 'scripts', 'scenes', 'prefabs', 'chapters', 'gallery']);
  const assetsRoot = path.resolve(rootDir, 'assets');
  let otherMainBytes = 0;
  const extraLargest = [];

  if (fs.existsSync(assetsRoot) && fs.statSync(assetsRoot).isDirectory()) {
    for (const entry of fs.readdirSync(assetsRoot, { withFileTypes: true })) {
      if (DEFAULT_EXCLUDES.has(entry.name) || knownAssetsTop.has(entry.name)) continue;
      const bd = measureDirBreakdown(path.join('assets', entry.name), {}, rootDir);
      otherMainBytes += bd.totalBytes;
      extraLargest.push(...bd.largestFiles);
    }
  }

  const totalBytes =
    boot.totalBytes +
    scripts.totalBytes +
    scenes.totalBytes +
    prefabs.totalBytes +
    otherMainBytes;

  if (totalBytes > maxBytes) {
    errors.push(
      `Main bundle size ${totalBytes} bytes (${(totalBytes / (1024 * 1024)).toFixed(2)} MB) exceeds ${maxBytes} bytes (${(maxBytes / (1024 * 1024)).toFixed(2)} MB)`,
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
    .slice(0, 15);

  return {
    ok: errors.length === 0,
    totalBytes,
    maxBytes,
    ratio: maxBytes > 0 ? totalBytes / maxBytes : 0,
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

const AD_IAP_PATTERNS = [
  { id: 'minigame_ad_api', regex: /\b(?:createRewardedVideoAd|createInterstitialAd|createBannerAd|createCustomAd|createGridAd)\b/ },
  { id: 'minigame_pay_api', regex: /\b(?:requestMidasPayment|requestMidasFriendPayment)\b|(?:wx|tt)\.(?:requestPayment|pay)\b/ },
  {
    id: 'ad_iap_sdk',
    regex: /\b(?:admob|google-mobile-ads|unity-ads|applovin|ironsource|pangolin|gromore|pangle|topon|tradplus|cocos-ads|revenuecat|storekit|in-app-purchase|billingClient|AdManager|AdService|AdSDK|IapManager|PaywallModal|PaymentDialog|RewardedAd|InterstitialAd)\b/i,
  },
  {
    id: 'monetization_ui_copy',
    regex: /(?:看广告|观看广告|激励视频|插屏广告|去广告|免广告|内购弹窗|立即购买|支付解锁|充值)/,
  },
];

const PLUGIN_AD_IAP_TOKEN_RE = /^(?:ad|ads|admob|pangle|pangolin|gromore|applovin|ironsource|topon|tradplus|pay|payment|payments|iap|monetiz\w*|billing|rewarded|interstitial|banner|paywall)$/;

function isAdOrIapPluginKey(pluginKey) {
  const tokens = String(pluginKey)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[-_./\s]+/)
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  return tokens.some((tok) => PLUGIN_AD_IAP_TOKEN_RE.test(tok));
}

export function scanNoAdsOrIap(rootDir = DEFAULT_ROOT_DIR) {
  const globs = [
    'package.json',
    'assets/**/*.{ts,js,mjs,json,scene,prefab}',
    'settings/**/*.json',
    'build-templates/**/*.{json,js,mjs,ts}',
    'preview/**/*.{html,js,mjs,ts,css}',
  ];

  const fileSet = new Set();
  for (const pattern of globs) {
    for (const rel of globFiles(pattern, {}, rootDir)) {
      fileSet.add(rel);
    }
  }
  const files = [...fileSet].sort();

  const matches = [];
  const errors = [];

  if (files.length === 0) {
    errors.push('No scannable project files found (workspace has no package.json/assets/settings/build-templates/preview)');
  }

  for (const rel of files) {
    const content = readText(rel, rootDir);
    const lines = content.split(/\r?\n/);

    for (let idx = 0; idx < lines.length; idx += 1) {
      const line = lines[idx];
      for (const rule of AD_IAP_PATTERNS) {
        const hit = rule.regex.exec(line);
        if (hit) {
          matches.push({
            file: rel,
            line: idx + 1,
            rule: rule.id,
            snippet: line.trim().slice(0, 140),
            token: hit[0],
          });
        }
      }
    }

    if (rel.startsWith('build-templates/') && rel.endsWith('game.json')) {
      try {
        const gameJson = JSON.parse(stripBom(content));
        if (gameJson && typeof gameJson === 'object') {
          if (Object.prototype.hasOwnProperty.call(gameJson, 'adUnitId') && gameJson.adUnitId) {
            matches.push({
              file: rel,
              line: 1,
              rule: 'game_json_adUnitId',
              snippet: `adUnitId=${String(gameJson.adUnitId)}`,
              token: 'adUnitId',
            });
          }
          if (gameJson.plugins && typeof gameJson.plugins === 'object') {
            for (const pluginKey of Object.keys(gameJson.plugins)) {
              if (isAdOrIapPluginKey(pluginKey)) {
                matches.push({
                  file: rel,
                  line: 1,
                  rule: 'game_json_ad_plugin',
                  snippet: `plugins.${pluginKey}`,
                  token: pluginKey,
                });
              }
            }
          }
        }
      } catch (err) {
        errors.push(`Invalid JSON in ${rel}: ${err.message}`);
      }
    }
  }

  for (const m of matches) {
    errors.push(`Prohibited ad/IAP match (${m.rule}) at ${m.file}:${m.line} -> "${m.token}"`);
  }

  return {
    ok: errors.length === 0 && matches.length === 0 && files.length > 0,
    scannedFiles: files.length,
    matches,
    errors,
  };
}

function collectSubMetaUuids(subMetas, metaRel, errors, uuidToPath, allUuids) {
  if (!subMetas || typeof subMetas !== 'object') return;
  for (const [subKey, subVal] of Object.entries(subMetas)) {
    if (!subVal || typeof subVal !== 'object') continue;
    if (typeof subVal.uuid === 'string' && subVal.uuid.trim().length > 0) {
      const uuid = subVal.uuid.trim();
      if (uuidToPath.has(uuid)) {
        errors.push(`Duplicate UUID "${uuid}" in ${metaRel} subMetas.${subKey} (already used by ${uuidToPath.get(uuid)})`);
      } else {
        uuidToPath.set(uuid, `${metaRel}#${subKey}`);
        allUuids.add(uuid);
      }
    }
    if (subVal.subMetas) {
      collectSubMetaUuids(subVal.subMetas, `${metaRel}#${subKey}`, errors, uuidToPath, allUuids);
    }
  }
}

export function checkMetaUuids(rootDir = DEFAULT_ROOT_DIR) {
  const assetsDir = path.resolve(rootDir, 'assets');
  const errors = [];

  if (!fs.existsSync(assetsDir) || !fs.statSync(assetsDir).isDirectory()) {
    return {
      ok: false,
      assetCount: 0,
      metaCount: 0,
      uuidCount: 0,
      sceneCount: 0,
      prefabCount: 0,
      externalBuiltinUuids: [],
      errors: ['assets/ directory not found'],
    };
  }

  const assets = [];
  const metas = new Set();
  const scenes = [];
  const prefabs = [];

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '.DS_Store' || entry.name === '.git') continue;
      const full = path.join(dir, entry.name);
      const rel = toPosix(path.relative(rootDir, full));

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

  if (assets.length === 0) {
    errors.push('assets/ directory contains no assets');
  }

  for (const assetRel of assets) {
    const expectedMeta = `${assetRel}.meta`;
    if (!metas.has(expectedMeta)) {
      errors.push(`Missing .meta file for asset: ${assetRel}`);
    }
  }

  const assetSet = new Set(assets);
  for (const metaRel of metas) {
    const targetAsset = metaRel.slice(0, -'.meta'.length);
    if (!assetSet.has(targetAsset)) {
      errors.push(`Orphan .meta file with no matching asset/directory: ${metaRel}`);
    }
  }

  const uuidToPath = new Map();
  const allUuids = new Set();
  const baseUuidToSubUuids = new Map();

  for (const metaRel of [...metas].sort()) {
    let parsed;
    try {
      parsed = readJson(metaRel, rootDir);
    } catch (err) {
      errors.push(err.message);
      continue;
    }

    if (!parsed || typeof parsed.uuid !== 'string' || parsed.uuid.trim().length === 0) {
      errors.push(`Missing or invalid "uuid" in ${metaRel}`);
      continue;
    }

    const uuid = parsed.uuid.trim();
    if (uuidToPath.has(uuid)) {
      errors.push(`Duplicate UUID "${uuid}" in ${metaRel} (already used by ${uuidToPath.get(uuid)})`);
    } else {
      uuidToPath.set(uuid, metaRel);
      allUuids.add(uuid);
    }

    const subSet = new Set();
    if (parsed.subMetas && typeof parsed.subMetas === 'object') {
      collectSubMetaUuids(parsed.subMetas, metaRel, errors, uuidToPath, allUuids);
      for (const subVal of Object.values(parsed.subMetas)) {
        if (subVal && typeof subVal.uuid === 'string') {
          subSet.add(subVal.uuid.trim());
        }
      }
    }
    baseUuidToSubUuids.set(uuid, subSet);
  }

  const externalBuiltinSet = new Set();

  function inspectNodeGraph(docRel) {
    let arr;
    try {
      arr = readJson(docRel, rootDir);
    } catch (err) {
      errors.push(err.message);
      return;
    }

    if (!Array.isArray(arr) || arr.length === 0) {
      errors.push(`${docRel}: expected non-empty JSON array`);
      return;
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
          errors.push(`${docRel} ${keyPath}: invalid __id__ reference ${String(idVal)} (valid 0..${arr.length - 1})`);
        }
      }

      if (typeof val.__uuid__ === 'string' && val.__uuid__.length > 0) {
        const refUuid = val.__uuid__;
        const baseUuid = refUuid.includes('@') ? refUuid.split('@')[0] : refUuid;
        if (baseUuidToSubUuids.has(baseUuid)) {
          const validFull = allUuids.has(refUuid) || baseUuidToSubUuids.get(baseUuid).has(refUuid);
          if (!validFull) {
            errors.push(`${docRel} ${keyPath}: unresolved sub-asset __uuid__ "${refUuid}" for project base UUID "${baseUuid}"`);
          }
        } else if (!allUuids.has(refUuid)) {
          externalBuiltinSet.add(refUuid);
        }
      }

      for (const [k, v] of Object.entries(val)) {
        walkValue(v, `${keyPath}.${k}`);
      }
    }

    walkValue(arr, '$');
  }

  for (const sceneRel of scenes) inspectNodeGraph(sceneRel);
  for (const prefabRel of prefabs) inspectNodeGraph(prefabRel);

  return {
    ok: errors.length === 0,
    assetCount: assets.length,
    metaCount: metas.size,
    uuidCount: allUuids.size,
    sceneCount: scenes.length,
    prefabCount: prefabs.length,
    externalBuiltinUuids: [...externalBuiltinSet].sort(),
    errors,
  };
}

export function runCli(command, args = [], options = {}, rootDir = DEFAULT_ROOT_DIR) {
  const {
    cwd = rootDir,
    env = process.env,
    timeoutMs = 60_000,
    shell = false,
    input,
  } = options;

  const startedAt = Date.now();

  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    let killTimer;

    const child = spawn(command, args, {
      cwd,
      env,
      shell,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }, 1500);
    }, timeoutMs);

    child.stdout?.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });

    child.stderr?.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });

    if (input !== undefined && child.stdin) {
      child.stdin.write(input);
    }
    child.stdin?.end();

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      clearTimeout(killTimer);
      resolve({
        ok: false,
        exitCode: null,
        signal: null,
        stdout,
        stderr: stderr ? `${stderr}\n${err.message}` : err.message,
        durationMs: Date.now() - startedAt,
        timedOut,
        command,
        args,
      });
    });

    child.on('close', (exitCode, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      clearTimeout(killTimer);
      resolve({
        ok: !timedOut && exitCode === 0,
        exitCode,
        signal,
        stdout,
        stderr,
        durationMs: Date.now() - startedAt,
        timedOut,
        command,
        args,
      });
    });
  });
}

export function createInspector(rootDir = DEFAULT_ROOT_DIR) {
  const resolvedRoot = path.resolve(rootDir);
  return Object.freeze({
    rootDir: resolvedRoot,
    readJson: (targetPath) => readJson(targetPath, resolvedRoot),
    readText: (targetPath) => readText(targetPath, resolvedRoot),
    fileExists: (targetPath, options) => fileExists(targetPath, options, resolvedRoot),
    listFiles: (dirPath, options) => listFiles(dirPath, options, resolvedRoot),
    globFiles: (pattern, options) => globFiles(pattern, options, resolvedRoot),
    measureDirBytes: (dirPath, options) => measureDirBytes(dirPath, options, resolvedRoot),
    measureDirBreakdown: (dirPath, options) => measureDirBreakdown(dirPath, options, resolvedRoot),
    verifyMainBundleBudget: (maxBytes) => verifyMainBundleBudget(resolvedRoot, maxBytes),
    scanNoAdsOrIap: () => scanNoAdsOrIap(resolvedRoot),
    checkMetaUuids: () => checkMetaUuids(resolvedRoot),
    runCli: (command, args, options) => runCli(command, args, options, resolvedRoot),
  });
}
