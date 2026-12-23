import { describe, expect, it } from 'vitest';
import {
  COLORBLIND_SHAPES,
  COLOR_KEYS,
  LIGHTING,
  MOTION,
  PALETTE,
  RADII,
  SHADOW,
  STROKES,
  TOUCH,
  TYPOGRAPHY,
  darkenHex,
  generateSeededYarnEnds,
} from '../assets/scripts/theme';

interface FsLike {
  existsSync(p: string): boolean;
  readFileSync(p: string): Uint8Array;
  readFileSync(p: string, encoding: 'utf8'): string;
  readdirSync(p: string): string[];
  statSync(p: string): { size: number };
  mkdirSync(p: string, opts?: { recursive?: boolean }): void;
  rmSync(p: string, opts?: { recursive?: boolean; force?: boolean }): void;
}

interface PathLike {
  join(...parts: string[]): string;
  resolve(...parts: string[]): string;
  basename(p: string, ext?: string): string;
}

interface ChildProcessLike {
  execFileSync(file: string, args: string[], opts?: { encoding?: 'utf8' }): string;
}

interface ZlibLike {
  inflateSync(buf: Uint8Array): Uint8Array;
}

interface CryptoLike {
  createHash(alg: string): {
    update(data: Uint8Array): { digest(enc: 'hex'): string };
  };
}

interface ProcessLike {
  cwd(): string;
  getBuiltinModule(id: string): unknown;
}

function getNodeBuiltins(): {
  fs: FsLike;
  path: PathLike;
  cp: ChildProcessLike;
  zlib: ZlibLike;
  crypto: CryptoLike;
  rootDir: string;
} {
  const proc = (
    globalThis as unknown as {
      process: ProcessLike;
    }
  ).process;
  const fsMod = proc.getBuiltinModule('node:fs') as FsLike;
  const pathMod = proc.getBuiltinModule('node:path') as PathLike;
  const cpMod = proc.getBuiltinModule('node:child_process') as ChildProcessLike;
  const zlibMod = proc.getBuiltinModule('node:zlib') as ZlibLike;
  const cryptoMod = proc.getBuiltinModule('node:crypto') as CryptoLike;
  return {
    fs: fsMod,
    path: pathMod,
    cp: cpMod,
    zlib: zlibMod,
    crypto: cryptoMod,
    rootDir: pathMod.resolve(proc.cwd()),
  };
}

const { fs, path, cp, zlib, crypto, rootDir: ROOT_DIR } = getNodeBuiltins();

function readPngDimensions(pngPath: string): { width: number; height: number } {
  const bytes = fs.readFileSync(pngPath);
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) {
    expect(bytes[i]).toBe(sig[i]);
  }
  const ihdr = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  expect(ihdr).toBe('IHDR');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    width: view.getUint32(16, false),
    height: view.getUint32(20, false),
  };
}

function decodeRgbaPng(pngPath: string): {
  width: number;
  height: number;
  rgba: Uint8Array;
} {
  const bytes = fs.readFileSync(pngPath);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks: Uint8Array[] = [];

  let offset = 8;
  while (offset + 12 <= bytes.byteLength) {
    const len = view.getUint32(offset, false);
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7]
    );
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    if (type === 'IHDR') {
      width = view.getUint32(dataStart, false);
      height = view.getUint32(dataStart + 4, false);
      bitDepth = bytes[dataStart + 8];
      colorType = bytes[dataStart + 9];
    } else if (type === 'IDAT') {
      idatChunks.push(bytes.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  expect(width).toBeGreaterThan(0);
  expect(height).toBeGreaterThan(0);
  expect(bitDepth).toBe(8);
  expect(colorType).toBe(6);

  const totalIdat = idatChunks.reduce((acc, c) => acc + c.byteLength, 0);
  const merged = new Uint8Array(totalIdat);
  let cursor = 0;
  for (const chunk of idatChunks) {
    merged.set(chunk, cursor);
    cursor += chunk.byteLength;
  }

  const raw = zlib.inflateSync(merged);
  const stride = width * 4;
  expect(raw.byteLength).toBe(height * (stride + 1));

  const rgba = new Uint8Array(width * height * 4);
  const paeth = (a: number, b: number, c: number): number => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    if (pb <= pc) return b;
    return c;
  };

  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const srcRow = y * (stride + 1) + 1;
    const dstRow = y * stride;
    for (let x = 0; x < stride; x++) {
      const val = raw[srcRow + x];
      const left = x >= 4 ? rgba[dstRow + x - 4] : 0;
      const up = y > 0 ? rgba[dstRow - stride + x] : 0;
      const upLeft = y > 0 && x >= 4 ? rgba[dstRow - stride + x - 4] : 0;
      let recon = val;
      if (filter === 1) recon = (val + left) & 0xff;
      else if (filter === 2) recon = (val + up) & 0xff;
      else if (filter === 3) recon = (val + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) recon = (val + paeth(left, up, upLeft)) & 0xff;
      rgba[dstRow + x] = recon;
    }
  }

  return { width, height, rgba };
}

function measureM4aDb(m4aPath: string): {
  rmsDb: number;
  peakDb: number;
  durationSec: number;
} {
  const afinfoOut = cp.execFileSync('/usr/bin/afinfo', [m4aPath], {
    encoding: 'utf8',
  });
  const durMatch = /estimated duration:\s*([0-9.]+)\s*sec/i.exec(afinfoOut);
  const durationSec = durMatch ? Number.parseFloat(durMatch[1]) : 0;

  const tmpDir = path.join(ROOT_DIR, 'tests', '.tmp_audio_decode');
  fs.mkdirSync(tmpDir, { recursive: true });
  const wavPath = path.join(tmpDir, `${path.basename(m4aPath, '.m4a')}.wav`);
  try {
    cp.execFileSync('/usr/bin/afconvert', [
      '-f',
      'WAVE',
      '-d',
      'LEI16',
      m4aPath,
      wavPath,
    ]);
    const wavBytes = fs.readFileSync(wavPath);
    const view = new DataView(
      wavBytes.buffer,
      wavBytes.byteOffset,
      wavBytes.byteLength
    );
    let offset = 12;
    let dataOffset = -1;
    let dataSize = 0;
    while (offset + 8 <= wavBytes.byteLength) {
      const chunkId = String.fromCharCode(
        wavBytes[offset],
        wavBytes[offset + 1],
        wavBytes[offset + 2],
        wavBytes[offset + 3]
      );
      const chunkSize = view.getUint32(offset + 4, true);
      if (chunkId === 'data') {
        dataOffset = offset + 8;
        dataSize = chunkSize;
        break;
      }
      offset += 8 + chunkSize + (chunkSize % 2);
    }
    expect(dataOffset).toBeGreaterThan(0);
    const sampleCount = Math.floor(dataSize / 2);
    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < sampleCount; i++) {
      const s = view.getInt16(dataOffset + i * 2, true) / 32768;
      sumSq += s * s;
      const a = Math.abs(s);
      if (a > peak) peak = a;
    }
    const rms = sampleCount > 0 ? Math.sqrt(sumSq / sampleCount) : 0;
    return {
      rmsDb: rms > 1e-9 ? 20 * Math.log10(rms) : -120,
      peakDb: peak > 1e-9 ? 20 * Math.log10(peak) : -120,
      durationSec,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

describe('Theme Tokens (F32, F38)', () => {
  it('contains zero Cocos, Node, or DOM imports in assets/scripts/theme/', () => {
    const themeDir = path.join(ROOT_DIR, 'assets/scripts/theme');
    const files = fs.readdirSync(themeDir).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThanOrEqual(2);
    for (const file of files) {
      const src = fs.readFileSync(path.join(themeDir, file), 'utf8');
      expect(src).not.toMatch(/from\s+['"]cc['"]/);
      expect(src).not.toMatch(/from\s+['"]node:/);
      expect(src).not.toMatch(/\b(?:window|document)\b/);
    }
  });

  it('matches exact GDD palette hexes, radii, strokes, shadow, and motion timings', () => {
    expect(PALETTE.paper).toBe('#F7F2EA');
    expect(PALETTE.paperAlt).toBe('#FBF6EE');
    expect(PALETTE.paperDim).toBe('#EFE7DA');
    expect(PALETTE.boardBg).toBe('#FAF7F2');
    expect(PALETTE.card).toBe('#FFFCF7');
    expect(PALETTE.ink).toBe('#2B2724');
    expect(PALETTE.ink2).toBe('#5B524A');
    expect(PALETTE.ink3).toBe('#8C8279');
    expect(PALETTE.line).toBe('#E4DACE');
    expect(PALETTE.lineStrong).toBe('#D8CBBA');
    expect(PALETTE.gridLine).toBe('#EFE6DA');
    expect(PALETTE.starEmpty).toBe('#E9E0D2');
    expect(PALETTE.pauseMask).toBe('#2B2724');
    expect(PALETTE.pauseMaskAlpha).toBeCloseTo(0.28, 5);
    expect(PALETTE.anchor).toBe('#D98289');
    expect(PALETTE.knotFill).toBe('#FFFCF7');
    expect(PALETTE.knotStroke).toBe('#C9525F');

    expect(PALETTE.colors.pink).toEqual({
      main: '#E59AA9',
      light: '#FBE6EA',
      dark: '#A85463',
    });
    expect(PALETTE.colors.mint).toEqual({
      main: '#8FC7B1',
      light: '#E4F2EC',
      dark: '#437A66',
    });
    expect(PALETTE.colors.butter).toEqual({
      main: '#EFC873',
      light: '#FBF0D8',
      dark: '#8C6A1E',
    });
    expect(PALETTE.colors.lav).toEqual({
      main: '#B4A6DE',
      light: '#EEE9FA',
      dark: '#6B5CA5',
    });
    expect(PALETTE.colors.sky).toEqual({
      main: '#93B9DF',
      light: '#E6F0FA',
      dark: '#456E96',
    });
    expect(PALETTE.colors.cream).toEqual({
      main: '#F5EBDC',
      light: '#FBF6EE',
      dark: '#8C8279',
      border: '#D8CBBA',
    });

    expect(TYPOGRAPHY.useSystemFont).toBe(true);
    expect(TYPOGRAPHY.serif).toBe('Noto Serif SC');
    expect(TYPOGRAPHY.sans).toBe('Noto Sans SC');
    expect(TYPOGRAPHY.mono).toBe('JetBrains Mono');
    expect(TYPOGRAPHY.sizes).toEqual({
      pageTitle: 24,
      sectionTitle: 15,
      body: 13,
      secondary: 10.5,
      footnote: 9,
    });

    expect(RADII).toEqual({ button: 12, card: 16, block: 7, slot: 7 });
    expect(STROKES.blockOutline).toBe(2);
    expect(STROKES.yarnMain).toBe(5);
    expect(STROKES.yarnHighlight).toBe(2);
    expect(STROKES.yarnHighlightAlpha).toBe(0.3);
    expect(STROKES.yarnHighlightOffset).toBe(-1);
    expect(STROKES.yarnBendRadius).toBe(12);
    expect(STROKES.yarnEndCount).toBe(3);
    expect(SHADOW.offsetY).toBe(6);
    expect(SHADOW.blur).toBe(18);
    expect(LIGHTING).toEqual({ orthoAngleDeg: 90, lightAngleDeg: 45 });
    expect(TOUCH.minTouchTargetPt).toBe(44);
    expect(TOUCH.dragHitPadPt).toBe(8);
    expect(TOUCH.minBoardSizePt).toBe(220);
    expect(TOUCH.boardMarginPt).toBe(12);

    expect(MOTION.untangleSec).toBe(0.45);
    expect(MOTION.placeSec).toBe(0.55);
    expect(MOTION.rejectShakeSec).toBe(0.28);
    expect(MOTION.weaveSec).toBe(1.2);
    expect(MOTION.pageSwitchSec).toBe(0.3);
    expect(MOTION.antApproachSec).toBe(0.25);
    expect(MOTION.hintCooldownSec).toBe(0.4);
    expect(MOTION.dragThresholdPx).toBe(6);
    expect(MOTION.dragLag).toBe(0.08);
    expect(MOTION.yarnSpringStiffness).toBe(0.35);
    expect(MOTION.slotDropRadius).toBe(0.4);
    expect(MOTION.bgmDuckDb).toBe(-6);
    expect(MOTION.hapticLightMs).toBe(20);
  });

  it('defines 6 distinct colorblind geometric shapes and deterministic yarn ends', () => {
    const shapes = COLOR_KEYS.map((c) => COLORBLIND_SHAPES[c].shape);
    const symbols = COLOR_KEYS.map((c) => COLORBLIND_SHAPES[c].symbol);
    expect(new Set(shapes).size).toBe(6);
    expect(new Set(symbols).size).toBe(6);

    const w1 = generateSeededYarnEnds('t1:b1');
    const w2 = generateSeededYarnEnds('t1:b1');
    expect(w1).toEqual(w2);
    expect(w1).toHaveLength(3);
    for (const end of w1) {
      expect(end.lengthPx).toBeGreaterThanOrEqual(6);
      expect(end.lengthPx).toBeLessThanOrEqual(9);
    }

    expect(darkenHex('#E59AA9', 0.06)).toBe('#D7919F');
  });
});

describe('Procedural Audio Assets (F36, F37)', () => {
  const bootAudioDir = path.join(ROOT_DIR, 'assets/boot/audio');
  const expectedBootAudio = [
    'bgm_morning.m4a',
    'sfx_pickup.m4a',
    'sfx_drag_rustle.m4a',
    'sfx_knot.m4a',
    'sfx_untangle.m4a',
    'sfx_place.m4a',
    'sfx_reject.m4a',
    'sfx_win.m4a',
    'sfx_star.m4a',
    'sfx_star_1.m4a',
    'sfx_star_2.m4a',
    'sfx_star_3.m4a',
    'sfx_ui_click.m4a',
  ];

  it('exists with expected BGM/SFX files and stays under 450KB in assets/boot/audio/', () => {
    let totalBytes = 0;
    for (const name of expectedBootAudio) {
      const full = path.join(bootAudioDir, name);
      expect(fs.existsSync(full), `Missing ${name}`).toBe(true);
      const sz = fs.statSync(full).size;
      expect(sz).toBeGreaterThan(1000);
      totalBytes += sz;
    }
    expect(totalBytes).toBeLessThan(450 * 1024);

    const night = path.join(ROOT_DIR, 'assets/chapters/audio/bgm_night.m4a');
    const gallery = path.join(ROOT_DIR, 'assets/gallery/audio/bgm_gallery.m4a');
    expect(fs.existsSync(night)).toBe(true);
    expect(fs.existsSync(gallery)).toBe(true);
    expect(fs.statSync(night).size).toBeGreaterThan(50000);
    expect(fs.statSync(gallery).size).toBeGreaterThan(50000);
  });

  it('enforces BGM durations and >= 6dB headroom between positive and negative SFX', () => {
    const bgmMorning = measureM4aDb(path.join(bootAudioDir, 'bgm_morning.m4a'));
    const bgmNight = measureM4aDb(
      path.join(ROOT_DIR, 'assets/chapters/audio/bgm_night.m4a')
    );
    const bgmGallery = measureM4aDb(
      path.join(ROOT_DIR, 'assets/gallery/audio/bgm_gallery.m4a')
    );

    expect(bgmMorning.durationSec).toBeGreaterThanOrEqual(89);
    expect(bgmMorning.durationSec).toBeLessThanOrEqual(91);
    expect(bgmNight.durationSec).toBeGreaterThanOrEqual(89);
    expect(bgmNight.durationSec).toBeLessThanOrEqual(91);
    expect(bgmGallery.durationSec).toBeGreaterThanOrEqual(44);
    expect(bgmGallery.durationSec).toBeLessThanOrEqual(46);

    const knot = measureM4aDb(path.join(bootAudioDir, 'sfx_knot.m4a'));
    const reject = measureM4aDb(path.join(bootAudioDir, 'sfx_reject.m4a'));
    const untangle = measureM4aDb(path.join(bootAudioDir, 'sfx_untangle.m4a'));
    const place = measureM4aDb(path.join(bootAudioDir, 'sfx_place.m4a'));
    const win = measureM4aDb(path.join(bootAudioDir, 'sfx_win.m4a'));
    const uiClick = measureM4aDb(path.join(bootAudioDir, 'sfx_ui_click.m4a'));

    const maxNegRms = Math.max(knot.rmsDb, reject.rmsDb);
    const minPosRms = Math.min(untangle.rmsDb, place.rmsDb, win.rmsDb);
    expect(minPosRms - maxNegRms).toBeGreaterThanOrEqual(6.0);

    const maxNegPeak = Math.max(knot.peakDb, reject.peakDb);
    const minPosPeak = Math.min(untangle.peakDb, place.peakDb, win.peakDb);
    expect(minPosPeak - maxNegPeak).toBeGreaterThanOrEqual(6.0);

    expect(uiClick.rmsDb).toBeLessThan(bgmMorning.rmsDb);
  });
});

describe('Procedural Textures, Tapestries & Cocos Bundles (F02, F22, F34)', () => {
  it('generates compact boot textures (< 250KB) with valid PNG dimensions', () => {
    const bootTexDir = path.join(ROOT_DIR, 'assets/boot/textures');
    const expected: Array<[string, number, number]> = [
      ['paper_grain.png', 256, 256],
      ['felt_tile.png', 128, 128],
      ['ant_spritesheet.png', 384, 288],
      ['finger_hint.png', 96, 96],
      ['particle_thread.png', 64, 64],
      ['particle_star.png', 64, 64],
      ['particle_dust.png', 64, 64],
    ];

    let totalBytes = 0;
    for (const [name, w, h] of expected) {
      const full = path.join(bootTexDir, name);
      expect(fs.existsSync(full), `Missing ${name}`).toBe(true);
      totalBytes += fs.statSync(full).size;
      expect(readPngDimensions(full)).toEqual({ width: w, height: h });

      const meta = JSON.parse(fs.readFileSync(`${full}.meta`, 'utf8'));
      expect(meta.importer).toBe('image');
      expect(meta.subMetas['f9941'].userData.width).toBe(w);
      expect(meta.subMetas['f9941'].userData.height).toBe(h);
    }
    expect(totalBytes).toBeLessThan(250 * 1024);
  });

  it('slices ant_spritesheet.png into 12 non-empty, pairwise-unique 96x96 RGBA frames', () => {
    const antPath = path.join(ROOT_DIR, 'assets/boot/textures/ant_spritesheet.png');
    const { width, height, rgba } = decodeRgbaPng(antPath);
    expect(width).toBe(384);
    expect(height).toBe(288);

    const frameSize = 96;
    const cols = 4;
    const rows = 3;
    const hashes: string[] = [];

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cell = new Uint8Array(frameSize * frameSize * 4);
        let nonEmptyPixels = 0;
        for (let y = 0; y < frameSize; y++) {
          const srcOffset = ((r * frameSize + y) * width + c * frameSize) * 4;
          const dstOffset = y * frameSize * 4;
          cell.set(rgba.subarray(srcOffset, srcOffset + frameSize * 4), dstOffset);
          for (let x = 0; x < frameSize; x++) {
            if (cell[dstOffset + x * 4 + 3] > 0) {
              nonEmptyPixels++;
            }
          }
        }
        expect(nonEmptyPixels).toBeGreaterThan(500);
        const hash = crypto.createHash('sha256').update(cell).digest('hex');
        hashes.push(hash);
      }
    }

    expect(hashes).toHaveLength(12);
    expect(new Set(hashes).size).toBe(12);
  });

  it('generates 5 distinct chapter tapestry PNGs in gallery subpackage', () => {
    const tapDir = path.join(ROOT_DIR, 'assets/gallery/tapestries');
    const names = [
      'tapestry_ch1_daisy.png',
      'tapestry_ch2_strawberry.png',
      'tapestry_ch3_butterfly.png',
      'tapestry_ch4_starry.png',
      'tapestry_ch5_forest_nest.png',
    ];
    const signatures = new Set<string>();
    for (const name of names) {
      const full = path.join(tapDir, name);
      expect(fs.existsSync(full), `Missing ${name}`).toBe(true);
      const dims = readPngDimensions(full);
      expect(dims.width).toBe(512);
      expect(dims.height).toBe(512);
      const raw = fs.readFileSync(full);
      signatures.add(`${raw.length}:${Array.from(raw.subarray(0, 128)).join(',')}`);
    }
    expect(signatures.size).toBe(5);
  });

  it('configures chapters and gallery subpackage bundles and forbids ParticleSystem2D / resources.load', () => {
    for (const bundle of ['chapters', 'gallery']) {
      const meta = JSON.parse(
        fs.readFileSync(path.join(ROOT_DIR, `assets/${bundle}.meta`), 'utf8')
      );
      expect(meta.userData.isBundle).toBe(true);
      expect(meta.userData.bundleName).toBe(bundle);
      expect(meta.userData.compressionType.wechatgame).toBe('subpackage');
      expect(meta.userData.compressionType['bytedance-mini-game']).toBe('subpackage');
    }

    const cocosDirs = [
      'assets/scripts/cocos/managers',
      'assets/scripts/cocos/board',
    ];
    for (const dir of cocosDirs) {
      const fullDir = path.join(ROOT_DIR, dir);
      for (const file of fs.readdirSync(fullDir).filter((f) => f.endsWith('.ts'))) {
        const src = fs.readFileSync(path.join(fullDir, file), 'utf8');
        expect(src).not.toContain('ParticleSystem2D');
        expect(src).not.toMatch(/\bresources\.load\b/);
      }
    }
  });
});
