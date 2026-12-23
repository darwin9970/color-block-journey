import { Block, Cell, KnotPoint, StrandStatus, Thread } from './types';

export interface YarnSegment {
  strandId: string;
  subIdx: number;
  a: Cell;
  b: Cell;
}

export interface TopologyResult {
  strands: Record<string, StrandStatus>;
  knots: KnotPoint[];
  segments: YarnSegment[];
}

export function cellsEqual(a: Cell, b: Cell): boolean {
  return a[0] === b[0] && a[1] === b[1];
}

export function cellKey(c: Cell): string {
  return `${c[0]},${c[1]}`;
}

export function cross(p: Cell, q: Cell, r: Cell): number {
  return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
}

export function onSegment(p: Cell, q: Cell, r: Cell): boolean {
  return (
    r[0] >= Math.min(p[0], q[0]) &&
    r[0] <= Math.max(p[0], q[0]) &&
    r[1] >= Math.min(p[1], q[1]) &&
    r[1] <= Math.max(p[1], q[1])
  );
}

export function onSegOverlap(a1: Cell, a2: Cell, b1: Cell, b2: Cell): boolean {
  return (
    Math.max(Math.min(a1[0], a2[0]), Math.min(b1[0], b2[0])) <=
      Math.min(Math.max(a1[0], a2[0]), Math.max(b1[0], b2[0])) &&
    Math.max(Math.min(a1[1], a2[1]), Math.min(b1[1], b2[1])) <=
      Math.min(Math.max(a1[1], a2[1]), Math.max(b1[1], b2[1]))
  );
}

export function shareEndpointCells(a1: Cell, a2: Cell, b1: Cell, b2: Cell): boolean {
  return (
    cellsEqual(a1, b1) ||
    cellsEqual(a1, b2) ||
    cellsEqual(a2, b1) ||
    cellsEqual(a2, b2)
  );
}

export function shareEndpoint(s1: YarnSegment, s2: YarnSegment): boolean {
  return shareEndpointCells(s1.a, s1.b, s2.a, s2.b);
}

export function expandThreadSegments(
  threads: ReadonlyArray<Thread>,
  blocks: ReadonlyArray<Block>
): YarnSegment[] {
  const blockMap = new Map<string, Block>();
  for (let i = 0; i < blocks.length; i++) {
    blockMap.set(blocks[i].id, blocks[i]);
  }

  const segments: YarnSegment[] = [];
  for (let tIdx = 0; tIdx < threads.length; tIdx++) {
    const thread = threads[tIdx];
    let subIdx = 0;
    for (let i = 0; i < thread.through.length - 1; i++) {
      const fromBlock = blockMap.get(thread.through[i]);
      const toBlock = blockMap.get(thread.through[i + 1]);
      if (!fromBlock || !toBlock) {
        continue;
      }
      const bends = thread.bends && thread.bends[i] ? thread.bends[i] : [];
      const pts: Cell[] = [fromBlock.cell];
      for (let b = 0; b < bends.length; b++) {
        pts.push(bends[b]);
      }
      pts.push(toBlock.cell);

      for (let j = 0; j < pts.length - 1; j++) {
        const pA = pts[j];
        const pB = pts[j + 1];
        if (!cellsEqual(pA, pB)) {
          segments.push({
            strandId: thread.id,
            subIdx: subIdx++,
            a: pA,
            b: pB,
          });
        }
      }
    }
  }
  return segments;
}

export function segIntersect(a1: Cell, a2: Cell, b1: Cell, b2: Cell): boolean {
  if (shareEndpointCells(a1, a2, b1, b2)) {
    return false;
  }

  const d1 = cross(b1, b2, a1);
  const d2 = cross(b1, b2, a2);
  const d3 = cross(a1, a2, b1);
  const d4 = cross(a1, a2, b2);

  // Collinear case: both endpoints of A lie on line B
  if (d1 === 0 && d2 === 0) {
    return onSegOverlap(a1, a2, b1, b2);
  }

  // Strict proper straddle
  if (
    ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
    ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
  ) {
    return true;
  }

  // Symmetric T-junction checks (one endpoint strictly on the other segment)
  if (d1 === 0 && onSegment(b1, b2, a1)) return true;
  if (d2 === 0 && onSegment(b1, b2, a2)) return true;
  if (d3 === 0 && onSegment(a1, a2, b1)) return true;
  if (d4 === 0 && onSegment(a1, a2, b2)) return true;

  return false;
}

function nz(v: number): number {
  return v === 0 ? 0 : v;
}

export function computeIntersectionPoint(
  a1: Cell,
  a2: Cell,
  b1: Cell,
  b2: Cell
): { x: number; y: number; collinear: boolean } {
  if (cross(b1, b2, a1) === 0 && cross(b1, b2, a2) === 0) {
    const xLo = Math.max(Math.min(a1[0], a2[0]), Math.min(b1[0], b2[0]));
    const xHi = Math.min(Math.max(a1[0], a2[0]), Math.max(b1[0], b2[0]));
    const yLo = Math.max(Math.min(a1[1], a2[1]), Math.min(b1[1], b2[1]));
    const yHi = Math.min(Math.max(a1[1], a2[1]), Math.max(b1[1], b2[1]));
    return {
      x: nz((xLo + xHi) / 2),
      y: nz((yLo + yHi) / 2),
      collinear: true,
    };
  }

  const dx1 = a2[0] - a1[0];
  const dy1 = a2[1] - a1[1];
  const dx2 = b2[0] - b1[0];
  const dy2 = b2[1] - b1[1];
  const denom = dx1 * dy2 - dy1 * dx2;
  if (denom === 0) {
    const xLo = Math.max(Math.min(a1[0], a2[0]), Math.min(b1[0], b2[0]));
    const xHi = Math.min(Math.max(a1[0], a2[0]), Math.max(b1[0], b2[0]));
    const yLo = Math.max(Math.min(a1[1], a2[1]), Math.min(b1[1], b2[1]));
    const yHi = Math.min(Math.max(a1[1], a2[1]), Math.max(b1[1], b2[1]));
    return {
      x: nz((xLo + xHi) / 2),
      y: nz((yLo + yHi) / 2),
      collinear: true,
    };
  }

  const t = ((b1[0] - a1[0]) * dy2 - (b1[1] - a1[1]) * dx2) / denom;
  return {
    x: nz(a1[0] + t * dx1),
    y: nz(a1[1] + t * dy1),
    collinear: false,
  };
}

export function evaluateTopology(
  threads: ReadonlyArray<Thread>,
  blocks: ReadonlyArray<Block>
): TopologyResult {
  const segments = expandThreadSegments(threads, blocks);
  const lockedSet = new Set<string>();
  const knots: KnotPoint[] = [];

  for (let i = 0; i < segments.length; i++) {
    const s1 = segments[i];
    for (let j = i + 1; j < segments.length; j++) {
      const s2 = segments[j];
      if (shareEndpoint(s1, s2)) {
        continue;
      }
      if (
        s1.strandId === s2.strandId &&
        Math.abs(s1.subIdx - s2.subIdx) === 1
      ) {
        continue;
      }
      if (segIntersect(s1.a, s1.b, s2.a, s2.b)) {
        lockedSet.add(s1.strandId);
        lockedSet.add(s2.strandId);
        const pt = computeIntersectionPoint(s1.a, s1.b, s2.a, s2.b);
        knots.push({
          x: pt.x,
          y: pt.y,
          threadA: s1.strandId,
          segA: s1.subIdx,
          threadB: s2.strandId,
          segB: s2.subIdx,
          collinear: pt.collinear,
        });
      }
    }
  }

  const strands: Record<string, StrandStatus> = {};
  for (let i = 0; i < threads.length; i++) {
    const id = threads[i].id;
    strands[id] = lockedSet.has(id) ? 'locked' : 'free';
  }

  return { strands, knots, segments };
}
