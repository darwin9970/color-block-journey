// Isolated TypeScript -> ESM compilation bridge for assets/scripts/{core,levels,theme}.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';

const DEFAULT_ROOT_DIR = path.resolve(import.meta.dirname, '../..');

export class CoreBridgeError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'CoreBridgeError';
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

function collectFilesRecursive(dirPath, predicate) {
  const results = [];
  if (!fs.existsSync(dirPath) || !fs.statSync(dirPath).isDirectory()) {
    return results;
  }

  function walk(currentDir) {
    for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.DS_Store') {
        continue;
      }
      const full = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && predicate(full, entry.name)) {
        results.push(full);
      }
    }
  }

  walk(dirPath);
  results.sort();
  return results;
}

function resolveRelativeSpecifier(specifier, sourceFilePath, aliasMap = null) {
  if (aliasMap) {
    for (const [prefix, targetRel] of aliasMap.entries()) {
      if (specifier === prefix) {
        return { kind: 'esm', specifier: targetRel };
      }
      if (specifier.startsWith(`${prefix}/`)) {
        const sub = specifier.slice(prefix.length + 1);
        return resolveRelativeSpecifier(`${targetRel}/${sub}`, sourceFilePath, null);
      }
    }
  }

  if (!specifier.startsWith('./') && !specifier.startsWith('../')) {
    return null;
  }

  const sourceDir = path.dirname(sourceFilePath);
  const resolved = path.resolve(sourceDir, specifier);

  if (specifier.endsWith('.json') || fs.existsSync(`${resolved}.json`)) {
    const jsonSpec = specifier.endsWith('.json') ? specifier : `${specifier}.json`;
    return { kind: 'json', specifier: jsonSpec };
  }

  if (specifier.endsWith('.ts') || specifier.endsWith('.tsx')) {
    return {
      kind: 'esm',
      specifier: specifier.replace(/\.tsx?$/, '.mjs'),
    };
  }

  if (specifier.endsWith('.js') || specifier.endsWith('.mjs')) {
    if (fs.existsSync(resolved.replace(/\.m?js$/, '.ts'))) {
      return {
        kind: 'esm',
        specifier: specifier.replace(/\.m?js$/, '.mjs'),
      };
    }
    return { kind: 'esm', specifier };
  }

  if (fs.existsSync(`${resolved}.ts`) || fs.existsSync(`${resolved}.tsx`)) {
    return { kind: 'esm', specifier: `${specifier}.mjs` };
  }

  if (fs.existsSync(`${resolved}.mjs`)) {
    return { kind: 'esm', specifier: `${specifier}.mjs` };
  }

  if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
    if (
      fs.existsSync(path.join(resolved, 'index.ts')) ||
      fs.existsSync(path.join(resolved, 'index.tsx')) ||
      fs.existsSync(path.join(resolved, 'index.mjs'))
    ) {
      return {
        kind: 'esm',
        specifier: `${specifier.replace(/\/+$/, '')}/index.mjs`,
      };
    }
  }

  return { kind: 'esm', specifier: `${specifier}.mjs` };
}

function loadTypeScriptCompiler(rootDir) {
  const pkgPath = path.join(rootDir, 'package.json');
  const req = fs.existsSync(pkgPath)
    ? createRequire(pkgPath)
    : createRequire(import.meta.url);
  try {
    return req('typescript');
  } catch {
    return null;
  }
}

function transpileWithTypeScript(ts, sourceText, sourceFilePath, aliasMap = null) {
  const transformer = (context) => {
    const factory = context.factory;

    function visit(node) {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        const rewritten = resolveRelativeSpecifier(
          node.moduleSpecifier.text,
          sourceFilePath,
          aliasMap,
        );
        if (rewritten) {
          const attrs =
            rewritten.kind === 'json'
              ? factory.createImportAttributes([
                  factory.createImportAttribute(
                    factory.createIdentifier('type'),
                    factory.createStringLiteral('json'),
                  ),
                ])
              : node.attributes;
          return factory.updateImportDeclaration(
            node,
            node.modifiers,
            node.importClause,
            factory.createStringLiteral(rewritten.specifier),
            attrs,
          );
        }
      }

      if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        const rewritten = resolveRelativeSpecifier(
          node.moduleSpecifier.text,
          sourceFilePath,
          aliasMap,
        );
        if (rewritten) {
          const attrs =
            rewritten.kind === 'json'
              ? factory.createImportAttributes([
                  factory.createImportAttribute(
                    factory.createIdentifier('type'),
                    factory.createStringLiteral('json'),
                  ),
                ])
              : node.attributes;
          return factory.updateExportDeclaration(
            node,
            node.modifiers,
            node.isTypeOnly,
            node.exportClause,
            factory.createStringLiteral(rewritten.specifier),
            attrs,
          );
        }
      }

      if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments.length >= 1 &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        const rewritten = resolveRelativeSpecifier(
          node.arguments[0].text,
          sourceFilePath,
          aliasMap,
        );
        if (rewritten) {
          const newArgs = [factory.createStringLiteral(rewritten.specifier)];
          if (rewritten.kind === 'json' && node.arguments.length === 1) {
            newArgs.push(
              factory.createObjectLiteralExpression([
                factory.createPropertyAssignment(
                  'with',
                  factory.createObjectLiteralExpression([
                    factory.createPropertyAssignment('type', factory.createStringLiteral('json')),
                  ]),
                ),
              ]),
            );
          } else {
            newArgs.push(...node.arguments.slice(1));
          }
          return factory.updateCallExpression(node, node.expression, node.typeArguments, newArgs);
        }
      }

      return ts.visitEachChild(node, visit, context);
    }

    return (sourceFile) => ts.visitNode(sourceFile, visit);
  };

  const result = ts.transpileModule(sourceText, {
    fileName: sourceFilePath,
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      esModuleInterop: true,
      resolveJsonModule: true,
      isolatedModules: true,
    },
    transformers: {
      after: [transformer],
    },
  });

  if (Array.isArray(result.diagnostics) && result.diagnostics.length > 0) {
    const errors = result.diagnostics.filter((d) => d.category === ts.DiagnosticCategory.Error);
    if (errors.length > 0) {
      const messages = errors.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
      throw new CoreBridgeError('TS_TRANSPILE_ERROR', `Failed to transpile ${sourceFilePath}: ${messages.join('; ')}`);
    }
  }

  return result.outputText;
}

function transpileFallbackStrip(sourceText, sourceFilePath, aliasMap = null) {
  const stripped = stripTypeScriptTypes(sourceText, { mode: 'transform' });
  return stripped.replace(
    /((?:import|export)\s+(?:[^'"]*?\s+from\s+)?)(['"])([^'"]+)\2/g,
    (full, prefix, quote, spec) => {
      const rewritten = resolveRelativeSpecifier(spec, sourceFilePath, aliasMap);
      if (!rewritten) return full;
      const suffix = rewritten.kind === 'json' ? ' with { type: "json" }' : '';
      return `${prefix}${quote}${rewritten.specifier}${quote}${suffix}`;
    },
  );
}

export function createCoreBridge(rootDirOrOptions = DEFAULT_ROOT_DIR) {
  const rootDir =
    typeof rootDirOrOptions === 'string'
      ? path.resolve(rootDirOrOptions)
      : path.resolve(rootDirOrOptions?.rootDir ?? DEFAULT_ROOT_DIR);

  const ts = loadTypeScriptCompiler(rootDir);

  let tempRoot = null;
  let coreCache = null;
  let levelsCache = null;
  let themeCache = null;
  let jsonsCopied = false;
  let exitGuardRegistered = false;

  const compiledDirs = new Set();

  function cleanupSync() {
    coreCache = null;
    levelsCache = null;
    themeCache = null;
    jsonsCopied = false;
    compiledDirs.clear();

    if (tempRoot && fs.existsSync(tempRoot)) {
      try {
        fs.rmSync(tempRoot, { recursive: true, force: true });
      } catch {
        // ignore cleanup errors on exit
      }
    }
    tempRoot = null;
  }

  function onProcessExit() {
    cleanupSync();
  }

  function ensureTempRoot() {
    if (!tempRoot) {
      tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cbj-e2e-core-'));
      if (!exitGuardRegistered) {
        process.once('exit', onProcessExit);
        exitGuardRegistered = true;
      }
    }
    return tempRoot;
  }

  function transpileSource(sourceText, sourceFilePath, aliasMap = null) {
    if (ts) {
      return transpileWithTypeScript(ts, sourceText, sourceFilePath, aliasMap);
    }
    return transpileFallbackStrip(sourceText, sourceFilePath, aliasMap);
  }

  function copyAssetsJsons() {
    if (jsonsCopied) return;
    const assetsDir = path.join(rootDir, 'assets');
    if (!fs.existsSync(assetsDir)) return;
    const outRoot = ensureTempRoot();

    const jsonFiles = collectFilesRecursive(
      assetsDir,
      (_full, name) => name.endsWith('.json') && !name.endsWith('.meta'),
    );
    for (const srcJson of jsonFiles) {
      const relFromAssets = path.relative(assetsDir, srcJson);
      const destJson = path.join(outRoot, relFromAssets);
      fs.mkdirSync(path.dirname(destJson), { recursive: true });
      fs.copyFileSync(srcJson, destJson);
    }
    jsonsCopied = true;
  }

  function compileSubtree(relUnderAssets) {
    if (compiledDirs.has(relUnderAssets)) {
      return path.join(ensureTempRoot(), relUnderAssets);
    }
    const assetsDir = path.join(rootDir, 'assets');
    const srcDir = path.join(assetsDir, relUnderAssets);
    const outRoot = ensureTempRoot();
    copyAssetsJsons();

    const tsFiles = collectFilesRecursive(
      srcDir,
      (_full, name) => (name.endsWith('.ts') || name.endsWith('.tsx')) && !name.endsWith('.d.ts'),
    );

    for (const srcFile of tsFiles) {
      const relFromAssets = path.relative(assetsDir, srcFile);
      const outFile = path.join(outRoot, relFromAssets.replace(/\.tsx?$/, '.mjs'));
      const sourceText = fs.readFileSync(srcFile, 'utf8');
      const outputText = transpileSource(sourceText, srcFile);
      fs.mkdirSync(path.dirname(outFile), { recursive: true });
      fs.writeFileSync(outFile, outputText, 'utf8');
    }

    compiledDirs.add(relUnderAssets);
    return path.join(outRoot, relUnderAssets);
  }

  async function importMjsFile(mjsPath) {
    return import(pathToFileURL(mjsPath).href);
  }

  async function loadCore() {
    if (coreCache) return coreCache;

    const coreSrcDir = path.join(rootDir, 'assets/scripts/core');
    if (!fs.existsSync(coreSrcDir) || !fs.statSync(coreSrcDir).isDirectory()) {
      throw new CoreBridgeError(
        'CORE_MISSING',
        `assets/scripts/core/ not found under ${rootDir} (expected from M1)`,
      );
    }

    const coreOutDir = compileSubtree('scripts/core');
    const indexPath = path.join(coreOutDir, 'index.mjs');
    const indexExports = fs.existsSync(indexPath) ? await importMjsFile(indexPath) : {};

    const submoduleNames = ['types', 'geometry', 'rules', 'state', 'solver', 'storage'];
    const submodules = {};
    for (const name of submoduleNames) {
      const modPath = path.join(coreOutDir, `${name}.mjs`);
      if (fs.existsSync(modPath)) {
        submodules[name] = await importMjsFile(modPath);
      }
    }

    coreCache = Object.freeze({
      ...indexExports,
      ...submodules,
    });
    return coreCache;
  }

  async function loadLevels() {
    if (levelsCache) return levelsCache;

    const levelsSrcDir = path.join(rootDir, 'assets/scripts/levels');
    if (!fs.existsSync(levelsSrcDir) || !fs.statSync(levelsSrcDir).isDirectory()) {
      throw new CoreBridgeError(
        'LEVELS_MISSING',
        `assets/scripts/levels/ not found under ${rootDir} (expected from M2)`,
      );
    }

    if (fs.existsSync(path.join(rootDir, 'assets/scripts/core'))) {
      compileSubtree('scripts/core');
    }
    const levelsOutDir = compileSubtree('scripts/levels');

    const indexPath = path.join(levelsOutDir, 'index.mjs');
    const exportsMap = fs.existsSync(indexPath) ? { ...(await importMjsFile(indexPath)) } : {};

    for (const entry of fs.readdirSync(levelsOutDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.mjs') && entry.name !== 'index.mjs') {
        const key = entry.name.slice(0, -4);
        const mod = await importMjsFile(path.join(levelsOutDir, entry.name));
        if (!(key in exportsMap)) {
          exportsMap[key] = mod;
        }
      }
    }

    levelsCache = Object.freeze(exportsMap);
    return levelsCache;
  }

  async function loadTheme() {
    if (themeCache) return themeCache;

    const themeSrcDir = path.join(rootDir, 'assets/scripts/theme');
    if (!fs.existsSync(themeSrcDir) || !fs.statSync(themeSrcDir).isDirectory()) {
      throw new CoreBridgeError(
        'THEME_MISSING',
        `assets/scripts/theme/ not found under ${rootDir} (expected from M3)`,
      );
    }

    const themeOutDir = compileSubtree('scripts/theme');
    const indexPath = path.join(themeOutDir, 'index.mjs');
    const tokensPath = path.join(themeOutDir, 'tokens.mjs');

    const exportsMap = {};
    if (fs.existsSync(indexPath)) {
      Object.assign(exportsMap, await importMjsFile(indexPath));
    }
    if (fs.existsSync(tokensPath)) {
      const tokensMod = await importMjsFile(tokensPath);
      Object.assign(exportsMap, tokensMod);
      if (!exportsMap.tokens) {
        exportsMap.tokens = tokensMod;
      }
    }

    themeCache = Object.freeze(exportsMap);
    return themeCache;
  }

  async function runSnippetInCore(code, globals = {}) {
    if (typeof code !== 'string' || code.trim().length === 0) {
      throw new CoreBridgeError('INVALID_SNIPPET', 'runSnippetInCore(code): code must be a non-empty string');
    }

    const core = await loadCore();
    if (fs.existsSync(path.join(rootDir, 'assets/scripts/levels'))) {
      compileSubtree('scripts/levels');
    }
    if (fs.existsSync(path.join(rootDir, 'assets/scripts/theme'))) {
      compileSubtree('scripts/theme');
    }

    const outRoot = ensureTempRoot();
    const aliasMap = new Map([
      ['@core', './scripts/core/index.mjs'],
      ['./core', './scripts/core/index.mjs'],
      ['@levels', './scripts/levels/index.mjs'],
      ['./levels', './scripts/levels/index.mjs'],
      ['@theme', fs.existsSync(path.join(outRoot, 'scripts/theme/index.mjs')) ? './scripts/theme/index.mjs' : './scripts/theme/tokens.mjs'],
      ['./theme', fs.existsSync(path.join(outRoot, 'scripts/theme/index.mjs')) ? './scripts/theme/index.mjs' : './scripts/theme/tokens.mjs'],
    ]);

    const snippetId = randomUUID();
    const virtualTsPath = path.join(outRoot, `_snippet_${snippetId}.ts`);
    const snippetPath = path.join(outRoot, `_snippet_${snippetId}.mjs`);
    const compiled = transpileSource(code, virtualTsPath, aliasMap);
    fs.writeFileSync(snippetPath, compiled, 'utf8');

    try {
      const mod = await importMjsFile(snippetPath);
      if (typeof mod.run === 'function') {
        return await mod.run(core, globals);
      }
      if (typeof mod.default === 'function') {
        return await mod.default(core, globals);
      }
      return { ...mod };
    } finally {
      try {
        fs.rmSync(snippetPath, { force: true });
      } catch {
        // ignore
      }
    }
  }

  function dispose() {
    if (exitGuardRegistered) {
      process.removeListener('exit', onProcessExit);
      exitGuardRegistered = false;
    }
    cleanupSync();
  }

  return Object.freeze({
    rootDir,
    getTempDir: () => tempRoot,
    loadCore,
    loadLevels,
    loadTheme,
    runSnippetInCore,
    dispose,
    cleanup: dispose,
  });
}
