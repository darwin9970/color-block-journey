// Dual-channel browser automation driver (Playwright + Node 24 WebSocket CDP fallback)
// with managed preview server lifecycle and 9:16 mobile viewport/touch helpers.

import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const DEFAULT_ROOT_DIR = path.resolve(import.meta.dirname, '../..');
const DEFAULT_PORT = 4173;
const PREVIEW_TOKEN_ENV = 'CBJ_E2E_PREVIEW_TOKEN';

export class BrowserDriverError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'BrowserDriverError';
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

export const VIEWPORT_PRESETS = Object.freeze({
  mobile: Object.freeze({ width: 390, height: 844, deviceScaleFactor: 2 }),
  '9:16': Object.freeze({ width: 390, height: 844, deviceScaleFactor: 2 }),
  design: Object.freeze({ width: 750, height: 1334, deviceScaleFactor: 2 }),
  short: Object.freeze({ width: 360, height: 640, deviceScaleFactor: 2 }),
});

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
};

function resolveViewport(viewport) {
  if (!viewport) {
    return { ...VIEWPORT_PRESETS.mobile };
  }
  if (typeof viewport === 'string') {
    const preset = VIEWPORT_PRESETS[viewport];
    if (!preset) {
      throw new BrowserDriverError(
        'INVALID_VIEWPORT',
        `Unknown viewport preset "${viewport}" (valid: ${Object.keys(VIEWPORT_PRESETS).join(', ')})`,
      );
    }
    return { ...preset };
  }
  if (
    typeof viewport === 'object' &&
    Number.isFinite(viewport.width) &&
    Number.isFinite(viewport.height) &&
    viewport.width > 0 &&
    viewport.height > 0
  ) {
    return {
      width: Math.round(viewport.width),
      height: Math.round(viewport.height),
      deviceScaleFactor: Number.isFinite(viewport.deviceScaleFactor) ? viewport.deviceScaleFactor : 2,
    };
  }
  throw new BrowserDriverError('INVALID_VIEWPORT', 'Invalid viewport specification');
}

function findPuppeteerChrome() {
  const cacheRoot = path.join(os.homedir(), '.cache/puppeteer');
  if (!fs.existsSync(cacheRoot)) return null;
  const stack = [cacheRoot];
  while (stack.length > 0) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.endsWith('.app')) {
          const macBin = path.join(full, 'Contents/MacOS', entry.name.replace(/\.app$/, ''));
          if (fs.existsSync(macBin)) return macBin;
          const chromeTesting = path.join(full, 'Contents/MacOS/Google Chrome for Testing');
          if (fs.existsSync(chromeTesting)) return chromeTesting;
          const headlessShell = path.join(full, 'Contents/MacOS/chrome-headless-shell');
          if (fs.existsSync(headlessShell)) return headlessShell;
        }
        stack.push(full);
      } else if (
        entry.isFile() &&
        (entry.name === 'chrome' || entry.name === 'chrome-headless-shell' || entry.name === 'Google Chrome')
      ) {
        return full;
      }
    }
  }
  return null;
}

export function findChromeExecutable(playwrightChromium = null) {
  if (playwrightChromium && typeof playwrightChromium.executablePath === 'function') {
    try {
      const pwPath = playwrightChromium.executablePath();
      if (pwPath && fs.existsSync(pwPath)) {
        return pwPath;
      }
    } catch {
      // ignore and fall back to system Chrome
    }
  }

  const macCandidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ].filter(Boolean);

  for (const candidate of macCandidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return findPuppeteerChrome();
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function isPortAvailable(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => {
      srv.close(() => resolve(true));
    });
    srv.listen(port, '127.0.0.1');
  });
}

async function resolveListenPort(requestedPort) {
  if (!requestedPort || requestedPort === 0) {
    return getFreePort();
  }
  const available = await isPortAvailable(requestedPort);
  return available ? requestedPort : getFreePort();
}

function createStaticPreviewServer(rootDir, port) {
  const resolvedRoot = path.resolve(rootDir);
  const previewIndex = path.join(resolvedRoot, 'preview/index.html');

  const server = http.createServer((req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      let pathname = decodeURIComponent(reqUrl.pathname);

      let targetFile;
      if (pathname === '/' || pathname === '/index.html') {
        targetFile = previewIndex;
      } else {
        const stripped = pathname.replace(/^\/+/, '');
        targetFile = path.resolve(resolvedRoot, stripped);
        if (
          targetFile !== resolvedRoot &&
          !targetFile.startsWith(`${resolvedRoot}${path.sep}`)
        ) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Forbidden');
          return;
        }
        if (fs.existsSync(targetFile) && fs.statSync(targetFile).isDirectory()) {
          targetFile = path.join(targetFile, 'index.html');
        } else if (!fs.existsSync(targetFile)) {
          const underPreview = path.resolve(resolvedRoot, 'preview', stripped);
          if (
            underPreview.startsWith(`${path.join(resolvedRoot, 'preview')}${path.sep}`) &&
            fs.existsSync(underPreview) &&
            fs.statSync(underPreview).isFile()
          ) {
            targetFile = underPreview;
          }
        }
      }

      if (!fs.existsSync(targetFile) || !fs.statSync(targetFile).isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }

      const ext = path.extname(targetFile).toLowerCase();
      const mime = MIME_TYPES[ext] || 'application/octet-stream';
      res.writeHead(200, {
        'Content-Type': mime,
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(targetFile).pipe(res);
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(err.message);
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      const actualPort = typeof addr === 'object' && addr ? addr.port : port;
      resolve({
        url: `http://127.0.0.1:${actualPort}`,
        managed: true,
        close: () =>
          new Promise((resClose) => {
            server.close(() => resClose());
          }),
      });
    });
  });
}

async function waitForHttpReady(url, childProcess, timeoutMs = 15_000, hooks = null) {
  const onPoll = typeof hooks === 'function' ? hooks : hooks?.onPoll ?? null;
  const onExit = typeof hooks === 'object' && hooks !== null ? hooks.onExit ?? null : null;
  const hasAliveDescendants =
    typeof hooks === 'object' && hooks !== null ? hooks.hasAliveDescendants ?? null : null;
  const postExitGraceMs =
    typeof hooks === 'object' && hooks !== null && Number.isFinite(hooks.postExitGraceMs)
      ? Math.max(0, hooks.postExitGraceMs)
      : 350;

  const startedAt = Date.now();
  const deadline = startedAt + timeoutMs;
  let exitInfo = null;
  let exitObservedAt = null;
  let spawnErr = null;

  const onChildExit = (code, signal) => {
    if (onExit) {
      try {
        onExit();
      } catch {
        // ignore exit hook errors
      }
    }
    exitInfo = { code, signal };
    if (exitObservedAt === null) {
      exitObservedAt = Date.now();
    }
  };
  const onChildError = (err) => {
    spawnErr = err;
  };

  if (childProcess) {
    if (childProcess.exitCode !== null || childProcess.signalCode !== null) {
      onChildExit(childProcess.exitCode, childProcess.signalCode);
    } else {
      childProcess.once('exit', onChildExit);
    }
    childProcess.once('error', onChildError);
  }

  try {
    while (Date.now() < deadline) {
      if (spawnErr) {
        throw new BrowserDriverError(
          'PREVIEW_SERVER_FAILED',
          `Failed to spawn preview server: ${spawnErr.message}`,
        );
      }
      if (onPoll) {
        try {
          onPoll();
        } catch {
          // ignore poll hook errors
        }
      }
      if (exitInfo) {
        if (exitObservedAt === null) {
          exitObservedAt = Date.now();
        }
        if (exitInfo.code === 0 && !exitInfo.signal) {
          try {
            const res = await fetch(url, { signal: AbortSignal.timeout(1000) });
            if (res.status < 500) {
              return;
            }
          } catch {
            // fall through to descendant check
          }
          let descendantsAlive = false;
          if (hasAliveDescendants) {
            try {
              descendantsAlive = Boolean(hasAliveDescendants());
            } catch {
              descendantsAlive = false;
            }
          }
          if (!descendantsAlive && Date.now() - exitObservedAt >= postExitGraceMs) {
            throw new BrowserDriverError(
              'PREVIEW_SERVER_FAILED',
              `Preview server exited prematurely (code=${exitInfo.code}, signal=${exitInfo.signal})`,
            );
          }
        } else {
          throw new BrowserDriverError(
            'PREVIEW_SERVER_FAILED',
            `Preview server exited prematurely (code=${exitInfo.code}, signal=${exitInfo.signal})`,
          );
        }
      } else {
        try {
          const res = await fetch(url, { signal: AbortSignal.timeout(1000) });
          if (res.status < 500) {
            return;
          }
        } catch {
          // retry until deadline
        }
      }
      const elapsedMs = Date.now() - startedAt;
      const intervalMs = elapsedMs < 300 ? 15 : elapsedMs < 2000 ? 50 : 120;
      await new Promise((r) => setTimeout(r, intervalMs));
    }

    throw new BrowserDriverError(
      'PREVIEW_SERVER_TIMEOUT',
      `Timed out waiting for preview server at ${url} after ${timeoutMs}ms`,
    );
  } finally {
    if (childProcess) {
      childProcess.removeListener('exit', onChildExit);
      childProcess.removeListener('error', onChildError);
    }
  }
}

function destroyChildStreams(child) {
  if (!child) return;
  for (const stream of [child.stdin, child.stdout, child.stderr]) {
    if (stream && typeof stream.destroy === 'function') {
      try {
        stream.destroy();
      } catch {
        // ignore
      }
    }
  }
}

function getOwnPgid() {
  if (process.platform === 'win32') return null;
  try {
    const out = execFileSync('ps', ['-o', 'pgid=', '-p', String(process.pid)], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const pgid = Number.parseInt(out.trim(), 10);
    return Number.isInteger(pgid) && pgid > 0 ? pgid : null;
  } catch {
    return null;
  }
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function isProcessGroupAlive(pgid) {
  if (!Number.isInteger(pgid) || pgid <= 1) return false;
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sanitizePsEnv() {
  if (!(PREVIEW_TOKEN_ENV in process.env)) {
    return process.env;
  }
  const envCopy = { ...process.env };
  delete envCopy[PREVIEW_TOKEN_ENV];
  return envCopy;
}

function findTokenPidsLinux(token) {
  const matched = new Set();
  if (!token || process.platform !== 'linux') {
    return matched;
  }
  const expectedEntry = Buffer.from(`${PREVIEW_TOKEN_ENV}=${token}`, 'utf8');
  const selfUid = typeof process.getuid === 'function' ? process.getuid() : null;
  let scannedProc = false;
  try {
    const entries = fs.readdirSync('/proc', { withFileTypes: true });
    scannedProc = true;
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^\d+$/.test(entry.name)) continue;
      const pid = Number.parseInt(entry.name, 10);
      if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) continue;
      if (selfUid !== null) {
        try {
          const st = fs.statSync(`/proc/${pid}`);
          if (st.uid !== selfUid) continue;
        } catch {
          continue;
        }
      }
      try {
        const buf = fs.readFileSync(`/proc/${pid}/environ`);
        let start = 0;
        while (start < buf.length) {
          const nulIdx = buf.indexOf(0, start);
          const end = nulIdx === -1 ? buf.length : nulIdx;
          if (end - start === expectedEntry.length && buf.subarray(start, end).equals(expectedEntry)) {
            matched.add(pid);
            break;
          }
          start = end + 1;
        }
      } catch {
        // Ignore ENOENT / EACCES for exited or unowned processes
      }
    }
  } catch {
    scannedProc = false;
  }
  if (!scannedProc) {
    try {
      const out = execFileSync('ps', ['axeww', '-o', 'pid=,command='], {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        env: sanitizePsEnv(),
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const tokenRegex = new RegExp(
        `(?:^|\\s)${PREVIEW_TOKEN_ENV}=${escapeRegExp(token)}(?=\\s|$)`,
      );
      for (const line of out.split('\n')) {
        const m = /^\s*(\d+)\s+(.*)$/.exec(line);
        if (!m) continue;
        const pid = Number.parseInt(m[1], 10);
        if (Number.isInteger(pid) && pid > 1 && pid !== process.pid && tokenRegex.test(m[2])) {
          matched.add(pid);
        }
      }
    } catch {
      // ignore
    }
  }
  return matched;
}

function collectDescendantTargets(rootPids, seedPgids = [], options = {}) {
  const pids = new Set();
  const pgids = new Set();
  if (process.platform === 'win32') {
    return { pids, pgids, ownPgid: null };
  }

  const previewToken =
    typeof options?.previewToken === 'string' && options.previewToken ? options.previewToken : null;
  const usePsEnv = Boolean(previewToken) && process.platform !== 'linux';
  const psArgs = usePsEnv
    ? ['-E', '-x', '-w', '-w', '-o', 'pid=,ppid=,pgid=,command=']
    : ['-eo', 'pid=,ppid=,pgid='];
  const maxBuffer = usePsEnv ? 64 * 1024 * 1024 : 16 * 1024 * 1024;

  let output = '';
  try {
    output = execFileSync('ps', psArgs, {
      encoding: 'utf8',
      maxBuffer,
      env: sanitizePsEnv(),
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return { pids, pgids, ownPgid: getOwnPgid() };
  }

  const byPid = new Map();
  const childrenByPpid = new Map();
  const membersByPgid = new Map();
  const tokenRegex = usePsEnv
    ? new RegExp(`(?:^|\\s)${PREVIEW_TOKEN_ENV}=${escapeRegExp(previewToken)}(?=\\s|$)`)
    : null;
  const tokenMatchedPids = new Set();

  for (const line of output.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)(?:\s+(.*))?$/.exec(line);
    if (!m) continue;
    const pid = Number.parseInt(m[1], 10);
    const ppid = Number.parseInt(m[2], 10);
    const pgid = Number.parseInt(m[3], 10);
    if (!Number.isInteger(pid) || !Number.isInteger(ppid) || !Number.isInteger(pgid)) continue;

    if (tokenRegex && m[4] && tokenRegex.test(m[4])) {
      tokenMatchedPids.add(pid);
    }

    const row = { pid, ppid, pgid };
    byPid.set(pid, row);

    let kids = childrenByPpid.get(ppid);
    if (!kids) {
      kids = [];
      childrenByPpid.set(ppid, kids);
    }
    kids.push(row);

    let groupMembers = membersByPgid.get(pgid);
    if (!groupMembers) {
      groupMembers = [];
      membersByPgid.set(pgid, groupMembers);
    }
    groupMembers.push(row);
  }

  if (previewToken && process.platform === 'linux') {
    for (const tp of findTokenPidsLinux(previewToken)) {
      tokenMatchedPids.add(tp);
    }
  }

  const ownPgid = byPid.get(process.pid)?.pgid ?? getOwnPgid();
  const isSafePid = (p) => Number.isInteger(p) && p > 1 && p !== process.pid;
  const isSafePgid = (g) =>
    Number.isInteger(g) && g > 1 && Number.isInteger(ownPgid) && ownPgid > 1 && g !== ownPgid;

  const queue = [];
  const visited = new Set();

  const enqueuePid = (p) => {
    const num = Number(p);
    if (isSafePid(num) && !visited.has(num)) {
      visited.add(num);
      queue.push(num);
    }
  };

  for (const rp of rootPids || []) {
    enqueuePid(rp);
  }

  for (const tp of tokenMatchedPids) {
    enqueuePid(tp);
  }

  for (const sg of seedPgids || []) {
    const g = Number(sg);
    if (isSafePgid(g)) {
      pgids.add(g);
      for (const member of membersByPgid.get(g) || []) {
        enqueuePid(member.pid);
      }
    }
  }

  for (let i = 0; i < queue.length; i += 1) {
    const curr = queue[i];
    const row = byPid.get(curr);
    if (row) {
      if (isSafePid(row.pid)) {
        pids.add(row.pid);
      }
      if (isSafePgid(row.pgid) && !pgids.has(row.pgid)) {
        pgids.add(row.pgid);
        for (const member of membersByPgid.get(row.pgid) || []) {
          enqueuePid(member.pid);
        }
      }
    }
    for (const childRow of childrenByPpid.get(curr) || []) {
      enqueuePid(childRow.pid);
    }
  }

  return { pids, pgids, ownPgid };
}

function discoverListeningPids(port) {
  if (process.platform === 'win32' || !Number.isInteger(port) || port <= 0) {
    return [];
  }
  try {
    const out = execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out
      .split(/\s+/)
      .map((s) => Number.parseInt(s.trim(), 10))
      .filter((p) => Number.isInteger(p) && p > 1 && p !== process.pid);
  } catch {
    return [];
  }
}

function terminateChild(child, options = {}) {
  const opts = typeof options === 'number' ? { graceMs: options } : options;
  const graceMs = opts.graceMs ?? 1000;
  const killWaitMs = opts.killWaitMs ?? 1500;
  const pollIntervalMs = opts.pollIntervalMs ?? 20;
  const useProcessGroup = Boolean(opts.processGroup);

  if (!child) {
    return Promise.resolve();
  }

  const pid = child.pid;
  const isChildExited = () => child.exitCode !== null || child.signalCode !== null;

  if (!pid) {
    destroyChildStreams(child);
    return Promise.resolve();
  }

  if (useProcessGroup && process.platform === 'win32') {
    if (isChildExited()) {
      destroyChildStreams(child);
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let done = false;
      let timer = null;
      const finish = () => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        child.removeListener('exit', finish);
        destroyChildStreams(child);
        resolve();
      };
      child.once('exit', finish);
      try {
        const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true,
        });
        killer.once('error', () => {
          try {
            child.kill('SIGKILL');
          } catch {
            // ignore
          }
        });
      } catch {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
      timer = setTimeout(finish, graceMs + killWaitMs);
    });
  }

  if (useProcessGroup && process.platform !== 'win32') {
    const ownPgid = getOwnPgid();
    const isSafePid = (p) => Number.isInteger(p) && p > 1 && p !== process.pid;
    const isSafePgid = (g) =>
      Number.isInteger(g) && g > 1 && Number.isInteger(ownPgid) && ownPgid > 1 && g !== ownPgid;
    const previewToken =
      typeof opts.previewToken === 'string' && opts.previewToken ? opts.previewToken : null;
    const listenPort =
      Number.isInteger(opts.listenPort) && opts.listenPort > 0 ? opts.listenPort : null;

    const targetPids = new Set();
    const targetPgids = new Set();

    for (const p of opts.extraPids || []) {
      if (isSafePid(p)) targetPids.add(p);
    }
    if (isSafePgid(pid)) targetPgids.add(pid);
    for (const g of opts.extraPgids || []) {
      if (isSafePgid(g)) targetPgids.add(g);
    }

    const refreshTargets = () => {
      const roots = [pid, ...targetPids];
      if (listenPort) {
        for (const lp of discoverListeningPids(listenPort)) {
          if (isSafePid(lp)) {
            roots.push(lp);
            targetPids.add(lp);
          }
        }
      }
      const { pids, pgids } = collectDescendantTargets(roots, targetPgids, { previewToken });
      for (const p of pids) {
        if (isSafePid(p)) targetPids.add(p);
      }
      for (const g of pgids) {
        if (isSafePgid(g)) targetPgids.add(g);
      }
    };

    const isAllDead = () => {
      if (!isChildExited()) return false;
      if (isSafePgid(pid) && isProcessGroupAlive(pid)) return false;
      for (const g of targetPgids) {
        if (isSafePgid(g) && isProcessGroupAlive(g)) return false;
      }
      for (const p of targetPids) {
        if (isSafePid(p) && isPidAlive(p)) return false;
      }
      return true;
    };

    refreshTargets();
    if (isAllDead()) {
      destroyChildStreams(child);
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      let done = false;
      let pollTimer = null;
      let graceTimer = null;
      let killTimer = null;

      const checkDone = () => {
        if (done) return;
        if (isAllDead()) {
          finish();
        }
      };

      const finish = () => {
        if (done) return;
        done = true;
        if (pollTimer) clearInterval(pollTimer);
        if (graceTimer) clearTimeout(graceTimer);
        if (killTimer) clearTimeout(killTimer);
        child.removeListener('exit', checkDone);
        destroyChildStreams(child);
        resolve();
      };

      const signalTargets = (signal) => {
        for (const g of targetPgids) {
          if (!isSafePgid(g)) continue;
          try {
            process.kill(-g, signal);
          } catch {
            // ignore ESRCH / EPERM
          }
        }
        for (const p of targetPids) {
          if (!isSafePid(p)) continue;
          try {
            process.kill(p, signal);
          } catch {
            // ignore ESRCH / EPERM
          }
        }
        if (!isChildExited()) {
          try {
            child.kill(signal);
          } catch {
            // ignore
          }
        }
      };

      try { child.stdout?.resume?.(); } catch {}
      try { child.stderr?.resume?.(); } catch {}

      child.once('exit', checkDone);
      signalTargets('SIGTERM');
      checkDone();
      if (done) return;

      pollTimer = setInterval(checkDone, pollIntervalMs);

      graceTimer = setTimeout(() => {
        if (done) return;
        refreshTargets();
        signalTargets('SIGKILL');
        checkDone();
        if (done) return;
        killTimer = setTimeout(finish, killWaitMs);
      }, graceMs);
    });
  }

  if (isChildExited()) {
    destroyChildStreams(child);
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let done = false;
    let timer = null;
    let killTimer = null;
    const finish = () => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      child.removeListener('exit', finish);
      destroyChildStreams(child);
      resolve();
    };
    try { child.stdout?.resume?.(); } catch {}
    try { child.stderr?.resume?.(); } catch {}
    child.once('exit', finish);
    try {
      child.kill('SIGTERM');
    } catch {
      finish();
      return;
    }
    timer = setTimeout(() => {
      if (!done) {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
        killTimer = setTimeout(finish, 500);
      }
    }, graceMs);
  });
}

async function removeDirWithRetry(dirPath, maxAttempts = 10, delayMs = 50) {
  if (!dirPath) return;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      fs.rmSync(dirPath, { recursive: true, force: true });
      if (!fs.existsSync(dirPath)) {
        return;
      }
    } catch {
      // Transient Chrome subprocess lock/ENOTEMPTY/EBUSY right after exit; retry briefly
    }
    if (attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

function buildInitScript({ storageSeed, dateMock }) {
  const parts = [];

  if (storageSeed && typeof storageSeed === 'object') {
    const entries = Object.entries(storageSeed).map(([k, v]) => [
      String(k),
      typeof v === 'string' ? v : JSON.stringify(v),
    ]);
    parts.push(`(() => {
      const entries = ${JSON.stringify(entries)};
      try {
        for (const [k, v] of entries) {
          window.localStorage.setItem(k, v);
        }
      } catch (_) {}
    })();`);
  }

  if (dateMock !== undefined && dateMock !== null) {
    const fixedMs =
      typeof dateMock === 'number' ? dateMock : new Date(dateMock).getTime();
    if (Number.isFinite(fixedMs)) {
      parts.push(`(() => {
        const FIXED_MS = ${fixedMs};
        const RealDate = window.Date;
        class MockDate extends RealDate {
          constructor(...args) {
            if (args.length === 0) {
              super(FIXED_MS);
            } else {
              super(...args);
            }
          }
          static now() {
            return FIXED_MS;
          }
        }
        MockDate.UTC = RealDate.UTC;
        MockDate.parse = RealDate.parse;
        window.Date = MockDate;
        globalThis.Date = MockDate;
      })();`);
    }
  }

  return parts.join('\n');
}

function unwrapPage(pageOrSession) {
  if (pageOrSession && typeof pageOrSession === 'object' && pageOrSession.page) {
    return pageOrSession.page;
  }
  return pageOrSession;
}

class CdpClient {
  constructor(wsUrl, defaultTimeoutMs = 10_000) {
    this.wsUrl = wsUrl;
    this.defaultTimeoutMs = defaultTimeoutMs;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.eventHandlers = new Map();
  }

  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      const timer = setTimeout(() => {
        reject(new BrowserDriverError('CDP_CONNECT_TIMEOUT', `Timed out connecting to CDP ${this.wsUrl}`));
      }, this.defaultTimeoutMs);

      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      });
      ws.addEventListener('error', (evt) => {
        clearTimeout(timer);
        reject(new BrowserDriverError('CDP_WS_ERROR', `CDP WebSocket error: ${evt.message || 'unknown'}`));
      });
      ws.addEventListener('message', (evt) => {
        let msg;
        try {
          msg = JSON.parse(String(evt.data));
        } catch {
          return;
        }
        if (msg.id !== undefined) {
          const req = this.pending.get(msg.id);
          if (req) {
            this.pending.delete(msg.id);
            clearTimeout(req.timer);
            if (msg.error) {
              req.reject(
                new BrowserDriverError(
                  'CDP_COMMAND_ERROR',
                  `CDP ${req.method} failed: ${msg.error.message}`,
                  msg.error,
                ),
              );
            } else {
              req.resolve(msg.result);
            }
          }
          return;
        }
        if (msg.method) {
          const handlers = this.eventHandlers.get(msg.method);
          if (handlers) {
            for (const fn of handlers) {
              fn(msg.params || {}, msg.sessionId);
            }
          }
        }
      });
      ws.addEventListener('close', () => {
        for (const [id, req] of this.pending.entries()) {
          clearTimeout(req.timer);
          req.reject(new BrowserDriverError('CDP_CLOSED', `CDP closed while awaiting ${req.method}`));
          this.pending.delete(id);
        }
      });
    });
  }

  on(method, fn) {
    if (!this.eventHandlers.has(method)) {
      this.eventHandlers.set(method, new Set());
    }
    this.eventHandlers.get(method).add(fn);
    return () => this.eventHandlers.get(method)?.delete(fn);
  }

  send(method, params = {}, sessionId = undefined, timeoutMs = this.defaultTimeoutMs) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new BrowserDriverError('CDP_NOT_OPEN', `Cannot send ${method}: WebSocket not open`));
    }
    const id = this.nextId++;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new BrowserDriverError('CDP_TIMEOUT', `CDP ${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, method });
      this.ws.send(JSON.stringify(payload));
    });
  }

  close() {
    try {
      this.ws?.close();
    } catch {
      // ignore
    }
  }
}

async function launchChromeCdp(chromeExe, { baseUrl, viewport, storageSeed, dateMock }) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cbj-cdp-'));
  const chromeArgs = [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--mute-audio',
    '--no-proxy-server',
    '--proxy-bypass-list=<-loopback>',
    'about:blank',
  ];

  let chromeChild = null;
  let cdp = null;

  try {
    const useProcessGroup = process.platform !== 'win32';
    chromeChild = spawn(chromeExe, chromeArgs, {
      detached: useProcessGroup,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    try { chromeChild.stdout?.resume?.(); } catch {}

    let stderrBuf = '';
    const wsUrl = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(
          new BrowserDriverError(
            'CHROME_LAUNCH_TIMEOUT',
            `Timed out waiting for Chrome DevTools WS URL. stderr=${stderrBuf.slice(0, 500)}`,
          ),
        );
      }, 12_000);

      chromeChild.once('error', (err) => {
        clearTimeout(timer);
        reject(
          new BrowserDriverError(
            'CHROME_LAUNCH_FAILED',
            `Failed to launch Chrome (${chromeExe}): ${err.message}`,
          ),
        );
      });

      chromeChild.once('exit', (code, signal) => {
        clearTimeout(timer);
        reject(
          new BrowserDriverError(
            'CHROME_EXITED',
            `Chrome exited before DevTools listening (code=${code}, signal=${signal}). stderr=${stderrBuf.slice(0, 500)}`,
          ),
        );
      });

      chromeChild.stderr.on('data', (chunk) => {
        stderrBuf += chunk.toString('utf8');
        const match = /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderrBuf);
        if (match) {
          clearTimeout(timer);
          resolve(match[1]);
        }
      });
    });

    cdp = new CdpClient(wsUrl, 10_000);
    await cdp.connect();

    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });

    const consoleErrors = [];
    const pageErrors = [];

    cdp.on('Runtime.consoleAPICalled', (params, evtSid) => {
      if (evtSid === sessionId && params.type === 'error') {
        const text = (params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        consoleErrors.push(text || 'console.error');
      }
    });
    cdp.on('Runtime.exceptionThrown', (params, evtSid) => {
      if (evtSid === sessionId) {
        const desc = params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || 'Uncaught exception';
        pageErrors.push(desc);
      }
    });

    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Runtime.enable', {}, sessionId);
    await cdp.send('DOM.enable', {}, sessionId);

    await cdp.send(
      'Emulation.setDeviceMetricsOverride',
      {
        width: viewport.width,
        height: viewport.height,
        deviceScaleFactor: viewport.deviceScaleFactor ?? 2,
        mobile: true,
        screenWidth: viewport.width,
        screenHeight: viewport.height,
      },
      sessionId,
    );
    await cdp.send(
      'Emulation.setTouchEmulationEnabled',
      { enabled: true, maxTouchPoints: 5 },
      sessionId,
    );

    const initScript = buildInitScript({ storageSeed, dateMock });
    if (initScript) {
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: initScript }, sessionId);
    }

    async function evaluate(fnOrExpr, arg) {
      const expression =
        typeof fnOrExpr === 'function'
          ? `(${fnOrExpr.toString()})(${arg === undefined ? '' : JSON.stringify(arg)})`
          : String(fnOrExpr);
      const res = await cdp.send(
        'Runtime.evaluate',
        {
          expression: `(async () => (${expression}))()`,
          awaitPromise: true,
          returnByValue: true,
        },
        sessionId,
      );
      if (res.exceptionDetails) {
        throw new BrowserDriverError(
          'PAGE_EVAL_ERROR',
          res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Evaluation error',
        );
      }
      return res.result?.value;
    }

    async function goto(url) {
      const nav = await cdp.send('Page.navigate', { url }, sessionId);
      if (nav?.errorText) {
        throw new BrowserDriverError(
          'NAVIGATION_FAILED',
          `Failed to navigate to ${url}: ${nav.errorText}`,
        );
      }
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline) {
        const state = await evaluate(() => ({
          readyState: document.readyState,
          currentUrl: window.location.href,
        }));
        if (typeof state?.currentUrl === 'string' && state.currentUrl.startsWith('chrome-error://')) {
          throw new BrowserDriverError(
            'NAVIGATION_FAILED',
            `Failed to navigate to ${url}: landed on ${state.currentUrl}`,
          );
        }
        if (
          state?.readyState === 'complete' &&
          (url === 'about:blank' || state.currentUrl !== 'about:blank')
        ) {
          return;
        }
        await new Promise((r) => setTimeout(r, 50));
      }
      const finalUrl = await evaluate(() => window.location.href).catch(() => '');
      if (typeof finalUrl === 'string' && finalUrl.startsWith('chrome-error://')) {
        throw new BrowserDriverError(
          'NAVIGATION_FAILED',
          `Failed to navigate to ${url}: landed on ${finalUrl}`,
        );
      }
      throw new BrowserDriverError(
        'NAVIGATION_TIMEOUT',
        `Timed out navigating to ${url} after 15000ms`,
      );
    }

    async function waitForSelector(selector, { timeout = 8000 } = {}) {
      const deadline = Date.now() + timeout;
      while (Date.now() < deadline) {
        const visible = await evaluate((sel) => {
          const el = document.querySelector(sel);
          if (!el) return false;
          const style = window.getComputedStyle(el);
          const rect = el.getBoundingClientRect();
          return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
        }, selector);
        if (visible) return true;
        await new Promise((r) => setTimeout(r, 60));
      }
      throw new BrowserDriverError('SELECTOR_TIMEOUT', `Timed out waiting for selector "${selector}"`);
    }

    async function click(selector) {
      const box = await evaluate((sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      }, selector);
      if (!box) {
        throw new BrowserDriverError('ELEMENT_NOT_FOUND', `Cannot click missing element: ${selector}`);
      }
      await cdp.send(
        'Input.dispatchTouchEvent',
        { type: 'touchStart', touchPoints: [{ x: box.x, y: box.y, id: 0 }] },
        sessionId,
      );
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, sessionId);
    }

    const page = {
      engine: 'cdp',
      evaluate,
      goto,
      waitForSelector,
      click,
      url: () => evaluate(() => window.location.href),
      title: () => evaluate(() => document.title),
      content: () => evaluate(() => document.documentElement.outerHTML),
      viewportSize: () => ({ width: viewport.width, height: viewport.height }),
      $: (selector) => evaluate((sel) => Boolean(document.querySelector(sel)), selector),
      $$: (selector) => evaluate((sel) => document.querySelectorAll(sel).length, selector),
      screenshot: async () => {
        const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
        return Buffer.from(data, 'base64');
      },
      _dispatchTouchEvent: (payload) => cdp.send('Input.dispatchTouchEvent', payload, sessionId),
      _setLifecycleHidden: async (hidden) => {
        try {
          await cdp.send(
            'Page.setWebLifecycleState',
            { state: hidden ? 'frozen' : 'active' },
            sessionId,
          );
        } catch {
          // optional
        }
      },
      close: async () => {
        cdp?.close();
        await terminateChild(chromeChild, { processGroup: process.platform !== 'win32' });
        await removeDirWithRetry(userDataDir);
      },
    };

    await goto(baseUrl);

    return {
      page,
      consoleErrors,
      pageErrors,
      close: page.close,
    };
  } catch (err) {
    cdp?.close();
    await terminateChild(chromeChild, { processGroup: process.platform !== 'win32' });
    await removeDirWithRetry(userDataDir);
    throw err;
  }
}

async function launchPlaywright(rootDir, { baseUrl, viewport, storageSeed, dateMock }) {
  const pkgPath = path.join(rootDir, 'package.json');
  const req = fs.existsSync(pkgPath)
    ? createRequire(pkgPath)
    : createRequire(import.meta.url);

  const pw = req('playwright');
  const executablePath = findChromeExecutable(pw.chromium);
  if (!executablePath) {
    throw new BrowserDriverError('CHROME_MISSING', 'No Playwright or system Chrome executable found');
  }

  const browser = await pw.chromium.launch({
    headless: true,
    executablePath,
    args: [
      '--mute-audio',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--no-proxy-server',
      '--proxy-bypass-list=<-loopback>',
    ],
  });

  let context = null;
  let cdpSession = null;
  try {
    context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      deviceScaleFactor: viewport.deviceScaleFactor ?? 2,
      isMobile: true,
      hasTouch: true,
    });

    const initScript = buildInitScript({ storageSeed, dateMock });
    if (initScript) {
      await context.addInitScript(initScript);
    }

    const page = await context.newPage();
    const consoleErrors = [];
    const pageErrors = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err?.message || String(err));
    });

    page._dispatchTouchEvent = async (payload) => {
      if (!cdpSession) {
        cdpSession = await context.newCDPSession(page);
      }
      return cdpSession.send('Input.dispatchTouchEvent', payload);
    };

    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });

    return {
      page,
      consoleErrors,
      pageErrors,
      close: async () => {
        try {
          await cdpSession?.detach?.();
        } catch {
          // ignore
        }
        await context.close();
        await browser.close();
      },
    };
  } catch (err) {
    try {
      await cdpSession?.detach?.();
    } catch {
      // ignore
    }
    try {
      await context?.close();
    } catch {
      // ignore
    }
    try {
      await browser.close();
    } catch {
      // ignore
    }
    throw err;
  }
}

export function createBrowserDriver(options = {}) {
  const rootDir = path.resolve(options.rootDir ?? DEFAULT_ROOT_DIR);
  const defaultPort = options.port ?? DEFAULT_PORT;

  const activeSessions = new Set();
  const managedServers = new Set();

  async function ensurePreviewServer(opts = {}) {
    const explicitUrl = opts.url || process.env.E2E_PREVIEW_URL;
    if (explicitUrl) {
      return { url: explicitUrl, managed: false, close: async () => {} };
    }

    const requestedPort = opts.port ?? defaultPort;
    const pkgPath = path.join(rootDir, 'package.json');
    let pkg = null;
    if (fs.existsSync(pkgPath)) {
      try {
        pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      } catch {
        pkg = null;
      }
    }

    if (pkg?.scripts?.preview) {
      const listenPort = await resolveListenPort(requestedPort);
      const baseUrl = `http://127.0.0.1:${listenPort}`;
      const useProcessGroup = process.platform !== 'win32';
      const previewToken = useProcessGroup ? `cbj_e2e_${process.pid}_${randomUUID()}` : null;
      const spawnEnv = previewToken
        ? { ...process.env, PORT: String(listenPort), [PREVIEW_TOKEN_ENV]: previewToken }
        : { ...process.env, PORT: String(listenPort) };
      const child = spawn('pnpm', ['preview', '--', '--port', String(listenPort)], {
        cwd: rootDir,
        env: spawnEnv,
        detached: useProcessGroup,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      try { child.stdout?.resume?.(); } catch {}
      try { child.stderr?.resume?.(); } catch {}

      const ownPgid = useProcessGroup ? getOwnPgid() : null;
      const isSafePid = (p) => Number.isInteger(p) && p > 1 && p !== process.pid;
      const isSafePgid = (g) =>
        Number.isInteger(g) && g > 1 && Number.isInteger(ownPgid) && ownPgid > 1 && g !== ownPgid;

      const trackedPids = new Set();
      const trackedPgids = new Set();
      if (useProcessGroup && isSafePgid(child.pid)) {
        trackedPgids.add(child.pid);
      }
      const snapshotTargets = (includePortFallback = false, includeToken = false) => {
        if (!useProcessGroup || !child.pid) return;
        const roots = [child.pid, ...trackedPids];
        if (includePortFallback) {
          for (const lp of discoverListeningPids(listenPort)) {
            if (isSafePid(lp)) {
              roots.push(lp);
              trackedPids.add(lp);
            }
          }
        }
        const { pids, pgids } = collectDescendantTargets(roots, trackedPgids, {
          previewToken: includeToken ? previewToken : null,
        });
        for (const p of pids) {
          if (isSafePid(p)) trackedPids.add(p);
        }
        for (const g of pgids) {
          if (isSafePgid(g)) trackedPgids.add(g);
        }
      };

      const hasAliveDescendants = () => {
        for (const p of trackedPids) {
          if (isSafePid(p) && isPidAlive(p)) return true;
        }
        for (const g of trackedPgids) {
          if (isSafePgid(g) && isProcessGroupAlive(g)) return true;
        }
        snapshotTargets(false, true);
        for (const p of trackedPids) {
          if (isSafePid(p) && isPidAlive(p)) return true;
        }
        for (const g of trackedPgids) {
          if (isSafePgid(g) && isProcessGroupAlive(g)) return true;
        }
        return false;
      };

      snapshotTargets(false, false);
      try {
        await waitForHttpReady(baseUrl, child, 15_000, {
          onPoll: () => snapshotTargets(false, false),
          onExit: () => snapshotTargets(false, true),
          hasAliveDescendants,
        });
      } catch (err) {
        snapshotTargets(true, true);
        await terminateChild(child, {
          processGroup: useProcessGroup,
          extraPids: trackedPids,
          extraPgids: trackedPgids,
          previewToken,
          listenPort,
        });
        throw err;
      }
      snapshotTargets(true, true);

      const srv = {
        url: baseUrl,
        managed: true,
        close: () =>
          terminateChild(child, {
            processGroup: useProcessGroup,
            extraPids: trackedPids,
            extraPgids: trackedPgids,
            previewToken,
            listenPort,
          }),
      };
      managedServers.add(srv);
      return srv;
    }

    const previewIndex = path.join(rootDir, 'preview/index.html');
    if (fs.existsSync(previewIndex)) {
      const listenPort = await resolveListenPort(requestedPort);
      const srv = await createStaticPreviewServer(rootDir, listenPort);
      managedServers.add(srv);
      return srv;
    }

    throw new BrowserDriverError(
      'PREVIEW_MISSING',
      `Neither package.json "scripts.preview" nor preview/index.html exists under ${rootDir} (expected from M4)`,
    );
  }

  async function waitScreen(pageOrSession, name, timeoutMs = 8000) {
    const page = unwrapPage(pageOrSession);
    const deadline = Date.now() + timeoutMs;
    let lastScreens = [];

    while (Date.now() < deadline) {
      const status = await page.evaluate((target) => {
        const visible = [];
        for (const el of document.querySelectorAll('[data-screen]')) {
          const style = window.getComputedStyle(el);
          const rect = el.getBoundingClientRect();
          const isVisible =
            style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            style.opacity !== '0' &&
            rect.width > 0 &&
            rect.height > 0;
          if (isVisible) {
            visible.push(el.getAttribute('data-screen'));
          }
        }
        return { matched: visible.includes(target), visible };
      }, name);

      lastScreens = status?.visible || [];
      if (status?.matched) {
        return true;
      }
      await new Promise((r) => setTimeout(r, 60));
    }

    throw new BrowserDriverError(
      'WAIT_SCREEN_TIMEOUT',
      `Timed out waiting for [data-screen="${name}"] after ${timeoutMs}ms (currently visible: ${JSON.stringify(lastScreens)})`,
    );
  }

  async function clickHud(pageOrSession, btn) {
    const page = unwrapPage(pageOrSession);
    const selector = `[data-hud-btn="${btn}"]`;
    const box = await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const style = window.getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      if (style.display === 'none' || style.visibility === 'hidden' || rect.width <= 0 || rect.height <= 0) {
        return { hidden: true };
      }
      return {
        hidden: false,
        disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'),
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
        width: rect.width,
        height: rect.height,
      };
    }, selector);

    if (!box) {
      throw new BrowserDriverError('HUD_BUTTON_MISSING', `HUD button not found: ${selector}`);
    }
    if (box.hidden) {
      throw new BrowserDriverError('HUD_BUTTON_HIDDEN', `HUD button is not visible: ${selector}`);
    }
    if (box.disabled) {
      throw new BrowserDriverError('HUD_BUTTON_DISABLED', `HUD button is disabled: ${selector}`);
    }

    await page.click(selector);
    return box;
  }

  async function getBoardMetrics(pageOrSession) {
    const page = unwrapPage(pageOrSession);
    const metrics = await page.evaluate(() => {
      const canvas = document.querySelector('[data-board-canvas]');
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      const cols = Number(canvas.getAttribute('data-cols') || canvas.dataset.cols || 0);
      const rows = Number(canvas.getAttribute('data-rows') || canvas.dataset.rows || 0);
      return {
        rect: {
          x: rect.left,
          y: rect.top,
          width: rect.width,
          height: rect.height,
        },
        cols,
        rows,
      };
    });

    if (!metrics) {
      throw new BrowserDriverError('BOARD_MISSING', 'Element [data-board-canvas] not found on page');
    }
    if (!Number.isFinite(metrics.cols) || metrics.cols <= 0 || !Number.isFinite(metrics.rows) || metrics.rows <= 0) {
      throw new BrowserDriverError(
        'BOARD_METRICS_INVALID',
        `Invalid [data-board-canvas] grid dimensions: cols=${metrics.cols}, rows=${metrics.rows}`,
      );
    }

    const cellWidth = metrics.rect.width / metrics.cols;
    const cellHeight = metrics.rect.height / metrics.rows;

    return {
      rect: metrics.rect,
      cols: metrics.cols,
      rows: metrics.rows,
      cellWidth,
      cellHeight,
      cellCenter(col, row) {
        return {
          x: metrics.rect.x + (col + 0.5) * cellWidth,
          y: metrics.rect.y + (row + 0.5) * cellHeight,
        };
      },
    };
  }

  async function dragBoardCells(pageOrSession, fromCell, toCell, opts = {}) {
    const page = unwrapPage(pageOrSession);
    const steps = Math.max(2, opts.steps ?? 10);
    const stepDelayMs = opts.stepDelayMs ?? 16;
    const metrics = await getBoardMetrics(page);
    const start = Array.isArray(fromCell) ? metrics.cellCenter(fromCell[0], fromCell[1]) : fromCell;
    const end = Array.isArray(toCell) ? metrics.cellCenter(toCell[0], toCell[1]) : toCell;

    if (typeof page._dispatchTouchEvent === 'function') {
      await page._dispatchTouchEvent({
        type: 'touchStart',
        touchPoints: [{ x: start.x, y: start.y, id: 0 }],
      });
      for (let i = 1; i <= steps; i += 1) {
        const t = i / steps;
        const x = start.x + (end.x - start.x) * t;
        const y = start.y + (end.y - start.y) * t;
        await page._dispatchTouchEvent({
          type: 'touchMove',
          touchPoints: [{ x, y, id: 0 }],
        });
        if (stepDelayMs > 0) {
          await new Promise((r) => setTimeout(r, stepDelayMs));
        }
      }
      if (!opts.hold) {
        await page._dispatchTouchEvent({
          type: 'touchEnd',
          touchPoints: [],
        });
      }
      return { start, end, steps };
    }

    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps });
    if (!opts.hold) {
      await page.mouse.up();
    }
    return { start, end, steps };
  }

  async function multiTouchBoard(pageOrSession, p1, p2) {
    const page = unwrapPage(pageOrSession);
    const metrics = await getBoardMetrics(page);
    const pt1 = Array.isArray(p1) ? metrics.cellCenter(p1[0], p1[1]) : p1;
    const pt2 = Array.isArray(p2) ? metrics.cellCenter(p2[0], p2[1]) : p2;

    if (typeof page._dispatchTouchEvent !== 'function') {
      throw new BrowserDriverError('TOUCH_UNSUPPORTED', 'Multi-touch dispatch requires CDP touch support');
    }

    await page._dispatchTouchEvent({
      type: 'touchStart',
      touchPoints: [{ x: pt1.x, y: pt1.y, id: 0 }],
    });
    await page._dispatchTouchEvent({
      type: 'touchStart',
      touchPoints: [
        { x: pt1.x, y: pt1.y, id: 0 },
        { x: pt2.x, y: pt2.y, id: 1 },
      ],
    });
    await page._dispatchTouchEvent({
      type: 'touchMove',
      touchPoints: [
        { x: pt1.x + 12, y: pt1.y, id: 0 },
        { x: pt2.x + 24, y: pt2.y + 24, id: 1 },
      ],
    });
    await page._dispatchTouchEvent({
      type: 'touchEnd',
      touchPoints: [{ x: pt1.x + 12, y: pt1.y, id: 0 }],
    });
    await page._dispatchTouchEvent({
      type: 'touchEnd',
      touchPoints: [],
    });

    return { pt1, pt2 };
  }

  async function seedLocalStorage(pageOrSession, entries) {
    const page = unwrapPage(pageOrSession);
    await page.evaluate((data) => {
      for (const [k, v] of Object.entries(data)) {
        window.localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
      }
    }, entries);
  }

  async function readLocalStorage(pageOrSession, keys = null) {
    const page = unwrapPage(pageOrSession);
    return page.evaluate((targetKeys) => {
      const out = {};
      if (Array.isArray(targetKeys)) {
        for (const k of targetKeys) {
          out[k] = window.localStorage.getItem(k);
        }
        return out;
      }
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i);
        if (k !== null) {
          out[k] = window.localStorage.getItem(k);
        }
      }
      return out;
    }, keys);
  }

  async function triggerVisibilityChange(pageOrSession, hidden = true) {
    const page = unwrapPage(pageOrSession);
    await page.evaluate((isHidden) => {
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => isHidden,
      });
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => (isHidden ? 'hidden' : 'visible'),
      });
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event(isHidden ? 'blur' : 'focus'));
      window.dispatchEvent(new Event(isHidden ? 'pagehide' : 'pageshow'));
    }, hidden);
  }

  async function getComputedStyles(pageOrSession, selector, props) {
    const page = unwrapPage(pageOrSession);
    const result = await page.evaluate(
      ({ sel, propList }) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const cs = window.getComputedStyle(el);
        const out = {};
        for (const prop of propList) {
          out[prop] = cs[prop] ?? cs.getPropertyValue(prop);
        }
        return out;
      },
      { sel: selector, propList: props },
    );
    if (!result) {
      throw new BrowserDriverError('ELEMENT_NOT_FOUND', `Cannot read computed styles; missing element: ${selector}`);
    }
    return result;
  }

  async function inspectCanvas(pageOrSession, selector = '[data-board-canvas]') {
    const page = unwrapPage(pageOrSession);
    const info = await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      const canvas = el.tagName === 'CANVAS' ? el : el.querySelector('canvas');
      if (!canvas) {
        return {
          found: true,
          isCanvas: false,
          rect: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
          width: 0,
          height: 0,
          nonUniformPixels: false,
          dataUrlLength: 0,
        };
      }

      let nonUniformPixels = false;
      let sampledPixels = 0;
      const w = canvas.width;
      const h = canvas.height;
      const ctx2d = canvas.getContext('2d');

      if (ctx2d && w > 0 && h > 0) {
        try {
          if (w * h <= 2_000_000) {
            const data = ctx2d.getImageData(0, 0, w, h).data;
            const r0 = data[0];
            const g0 = data[1];
            const b0 = data[2];
            const a0 = data[3];
            for (let i = 0; i < data.length; i += 4) {
              sampledPixels += 1;
              if (
                data[i] !== r0 ||
                data[i + 1] !== g0 ||
                data[i + 2] !== b0 ||
                data[i + 3] !== a0
              ) {
                nonUniformPixels = true;
                break;
              }
            }
          } else {
            const gridCols = 64;
            const gridRows = 64;
            const first = ctx2d.getImageData(0, 0, 1, 1).data;
            const r0 = first[0];
            const g0 = first[1];
            const b0 = first[2];
            const a0 = first[3];
            outer2d: for (let gy = 0; gy < gridRows; gy += 1) {
              const py = Math.min(h - 1, Math.round((gy * (h - 1)) / Math.max(1, gridRows - 1)));
              for (let gx = 0; gx < gridCols; gx += 1) {
                const px = Math.min(w - 1, Math.round((gx * (w - 1)) / Math.max(1, gridCols - 1)));
                const d = ctx2d.getImageData(px, py, 1, 1).data;
                sampledPixels += 1;
                if (d[0] !== r0 || d[1] !== g0 || d[2] !== b0 || d[3] !== a0) {
                  nonUniformPixels = true;
                  break outer2d;
                }
              }
            }
          }
        } catch {
          sampledPixels = 0;
          nonUniformPixels = false;
        }
      } else if (!ctx2d && w > 0 && h > 0) {
        try {
          const gl =
            canvas.getContext('webgl2') ||
            canvas.getContext('webgl') ||
            canvas.getContext('experimental-webgl');
          const gw = gl?.drawingBufferWidth ?? 0;
          const gh = gl?.drawingBufferHeight ?? 0;
          if (gl && gw > 0 && gh > 0 && gw * gh <= 2_000_000) {
            const buf = new Uint8Array(gw * gh * 4);
            gl.readPixels(0, 0, gw, gh, gl.RGBA, gl.UNSIGNED_BYTE, buf);
            const r0 = buf[0];
            const g0 = buf[1];
            const b0 = buf[2];
            const a0 = buf[3];
            for (let i = 0; i < buf.length; i += 4) {
              sampledPixels += 1;
              if (
                buf[i] !== r0 ||
                buf[i + 1] !== g0 ||
                buf[i + 2] !== b0 ||
                buf[i + 3] !== a0
              ) {
                nonUniformPixels = true;
                break;
              }
            }
          }
        } catch {
          sampledPixels = 0;
          nonUniformPixels = false;
        }
      }

      let dataUrl = null;
      let dataUrlLength = 0;
      try {
        dataUrl = canvas.toDataURL();
        dataUrlLength = dataUrl.length;
      } catch {
        dataUrl = null;
        dataUrlLength = 0;
      }

      let finalNonUniform = nonUniformPixels;
      if (sampledPixels === 0 && dataUrl !== null && dataUrlLength > 0) {
        try {
          const refCanvas = document.createElement('canvas');
          refCanvas.width = w;
          refCanvas.height = h;
          const refDataUrl = refCanvas.toDataURL();
          finalNonUniform = dataUrl !== refDataUrl;
        } catch {
          finalNonUniform = dataUrlLength > 200;
        }
      }

      return {
        found: true,
        isCanvas: true,
        rect: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
        width: w,
        height: h,
        sampledPixels,
        nonUniformPixels: finalNonUniform,
        dataUrlLength,
      };
    }, selector);

    if (!info) {
      throw new BrowserDriverError('CANVAS_MISSING', `Canvas element not found: ${selector}`);
    }
    return info;
  }

  async function openSession(sessionOpts = {}) {
    const viewport = resolveViewport(sessionOpts.viewport);
    const server = await ensurePreviewServer({
      url: sessionOpts.url,
      port: sessionOpts.port,
    });

    const launchArgs = {
      baseUrl: server.url,
      viewport,
      storageSeed: sessionOpts.storageSeed,
      dateMock: sessionOpts.dateMock,
    };

    let launched;
    let engine;

    try {
      const preferCdp = sessionOpts.engine === 'cdp';
      if (!preferCdp) {
        try {
          launched = await launchPlaywright(rootDir, launchArgs);
          engine = 'playwright';
        } catch (pwErr) {
          const chromeExe = findChromeExecutable();
          if (!chromeExe) {
            throw new BrowserDriverError(
              'BROWSER_UNAVAILABLE',
              `Playwright launch failed (${pwErr.message}) and no Chrome executable found`,
            );
          }
          launched = await launchChromeCdp(chromeExe, launchArgs);
          engine = 'cdp';
        }
      } else {
        const chromeExe = findChromeExecutable();
        if (!chromeExe) {
          throw new BrowserDriverError('BROWSER_UNAVAILABLE', 'No Chrome executable found for CDP channel');
        }
        launched = await launchChromeCdp(chromeExe, launchArgs);
        engine = 'cdp';
      }
    } catch (err) {
      if (server.managed) {
        managedServers.delete(server);
        try {
          await server.close();
        } catch {
          // ignore
        }
      }
      throw err;
    }

    let closed = false;
    const session = {
      page: launched.page,
      baseUrl: server.url,
      engine,
      viewport,
      consoleErrors: launched.consoleErrors,
      pageErrors: launched.pageErrors,
      waitScreen: (name, timeoutMs) => waitScreen(launched.page, name, timeoutMs),
      clickHud: (btn) => clickHud(launched.page, btn),
      getBoardMetrics: () => getBoardMetrics(launched.page),
      dragBoardCells: (fromCell, toCell, opts) => dragBoardCells(launched.page, fromCell, toCell, opts),
      multiTouchBoard: (p1, p2) => multiTouchBoard(launched.page, p1, p2),
      seedLocalStorage: (entries) => seedLocalStorage(launched.page, entries),
      readLocalStorage: (keys) => readLocalStorage(launched.page, keys),
      triggerVisibilityChange: (hidden) => triggerVisibilityChange(launched.page, hidden),
      getComputedStyles: (selector, props) => getComputedStyles(launched.page, selector, props),
      inspectCanvas: (selector) => inspectCanvas(launched.page, selector),
      close: async () => {
        if (closed) return;
        closed = true;
        activeSessions.delete(session);
        try {
          await launched.close();
        } finally {
          if (server.managed) {
            managedServers.delete(server);
            await server.close();
          }
        }
      },
    };

    activeSessions.add(session);
    return session;
  }

  async function closeAll() {
    const sessions = [...activeSessions];
    for (const s of sessions) {
      try {
        await s.close();
      } catch {
        // ignore
      }
    }
    const servers = [...managedServers];
    for (const srv of servers) {
      managedServers.delete(srv);
      try {
        await srv.close();
      } catch {
        // ignore
      }
    }
  }

  return Object.freeze({
    rootDir,
    port: defaultPort,
    openSession,
    waitScreen,
    clickHud,
    getBoardMetrics,
    dragBoardCells,
    multiTouchBoard,
    seedLocalStorage,
    readLocalStorage,
    triggerVisibilityChange,
    getComputedStyles,
    inspectCanvas,
    closeAll,
  });
}
