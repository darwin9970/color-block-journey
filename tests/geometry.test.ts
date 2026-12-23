import { describe, expect, it } from 'vitest';
import {
  cellKey,
  cellsEqual,
  computeIntersectionPoint,
  evaluateTopology,
  expandThreadSegments,
  onSegOverlap,
  segIntersect,
} from '../assets/scripts/core/geometry';
import { Block, Thread } from '../assets/scripts/core/types';

function mkBlock(id: string, x: number, y: number): Block {
  return { id, color: 'pink', cell: [x, y], type: 'normal', placed: false };
}

describe('geometry: segment expansion, bends, and intersection rules (F06, F07, E01-E05)', () => {
  it('expands straight threads and static bends, skipping collapsed zero-length segments', () => {
    const blocks: Block[] = [
      mkBlock('b1', 0, 0),
      mkBlock('b2', 2, 0), // b2 moved onto bend [2, 0]
      mkBlock('b3', 4, 2),
    ];
    const threads: Thread[] = [
      {
        id: 't1',
        color: 'pink',
        style: 'single',
        through: ['b1', 'b2', 'b3'],
        bends: {
          0: [[2, 0]], // b2 is at [2, 0], so second sub-segment [2,0]->[2,0] collapses
          1: [[2, 2]],
        },
      },
    ];

    const segs = expandThreadSegments(threads, blocks);
    expect(segs).toHaveLength(3);
    expect(segs.map((s) => s.subIdx)).toEqual([0, 1, 2]);
    expect(segs[0].a).toEqual([0, 0]);
    expect(segs[0].b).toEqual([2, 0]);
    expect(segs[1].a).toEqual([2, 0]);
    expect(segs[1].b).toEqual([2, 2]);
    expect(segs[2].a).toEqual([2, 2]);
    expect(segs[2].b).toEqual([4, 2]);
  });

  it('detects proper crossing X and computes exact float KnotPoint', () => {
    const blocks: Block[] = [
      mkBlock('a1', 0, 0),
      mkBlock('a2', 2, 2),
      mkBlock('b1', 0, 2),
      mkBlock('b2', 2, 0),
    ];
    const threads: Thread[] = [
      { id: 'tA', color: 'pink', style: 'single', through: ['a1', 'a2'] },
      { id: 'tB', color: 'mint', style: 'single', through: ['b1', 'b2'] },
    ];

    const topo = evaluateTopology(threads, blocks);
    expect(topo.strands).toEqual({ tA: 'locked', tB: 'locked' });
    expect(topo.knots).toHaveLength(1);
    expect(topo.knots[0]).toEqual({
      x: 1,
      y: 1,
      threadA: 'tA',
      segA: 0,
      threadB: 'tB',
      segB: 0,
      collinear: false,
    });

    // Asymmetric float intersection (0,0)-(3,1) and (1,2)-(2,0)
    const pt = computeIntersectionPoint([0, 0], [3, 1], [1, 2], [2, 0]);
    expect(pt.collinear).toBe(false);
    expect(pt.x).toBeCloseTo(12 / 7, 6);
    expect(pt.y).toBeCloseTo(4 / 7, 6);
  });

  it('E01: shared endpoint (orthogonal or collinear touching at vertex) is NOT intersecting', () => {
    expect(segIntersect([0, 0], [2, 0], [2, 0], [2, 2])).toBe(false);
    expect(segIntersect([0, 0], [2, 0], [2, 0], [4, 0])).toBe(false);
    expect(segIntersect([0, 0], [2, 0], [0, 0], [-2, 0])).toBe(false);
  });

  it('E02: same-strand adjacent segments (|subIdxA - subIdxB| === 1) are NOT locked', () => {
    const blocks: Block[] = [
      mkBlock('b1', 0, 0),
      mkBlock('b2', 3, 0),
      mkBlock('b3', 1, 0), // folds back on itself along y=0 (collinear adjacent)
    ];
    const threads: Thread[] = [
      { id: 't1', color: 'pink', style: 'single', through: ['b1', 'b2', 'b3'] },
    ];

    const topo = evaluateTopology(threads, blocks);
    expect(topo.strands.t1).toBe('free');
    expect(topo.knots).toHaveLength(0);

    // Also test with bend producing adjacent sub-segments in reverse order check
    const topoReverse = evaluateTopology(
      [
        {
          id: 't2',
          color: 'mint',
          style: 'single',
          through: ['b3', 'b2', 'b1'],
        },
      ],
      blocks
    );
    expect(topoReverse.strands.t2).toBe('free');
    expect(topoReverse.knots).toHaveLength(0);
  });

  it('E03: same-strand non-adjacent self-intersection (|diff| >= 2) locks strand and creates knot', () => {
    // Path: (0,0) -> (2,2) -> (2,0) -> (0,2): seg 0 crosses seg 2 at (1,1)
    const blocks: Block[] = [
      mkBlock('b1', 0, 0),
      mkBlock('b2', 2, 2),
      mkBlock('b3', 2, 0),
      mkBlock('b4', 0, 2),
    ];
    const threads: Thread[] = [
      {
        id: 'self',
        color: 'lav',
        style: 'double',
        through: ['b1', 'b2', 'b3', 'b4'],
      },
    ];

    const topo = evaluateTopology(threads, blocks);
    expect(topo.strands.self).toBe('locked');
    expect(topo.knots).toHaveLength(1);
    expect(topo.knots[0].threadA).toBe('self');
    expect(topo.knots[0].threadB).toBe('self');
    expect(topo.knots[0].segA).toBe(0);
    expect(topo.knots[0].segB).toBe(2);
    expect(topo.knots[0].x).toBe(1);
    expect(topo.knots[0].y).toBe(1);
  });

  it('E04: collinear overlap (horizontal, vertical, +/- diagonal, containment) vs disjoint collinear', () => {
    // Horizontal partial overlap: [0,0]-[3,0] and [1,0]-[4,0] -> midpoint x=2, y=0
    expect(segIntersect([0, 0], [3, 0], [1, 0], [4, 0])).toBe(true);
    expect(computeIntersectionPoint([0, 0], [3, 0], [1, 0], [4, 0])).toEqual({
      x: 2,
      y: 0,
      collinear: true,
    });

    // Vertical containment: [1,0]-[1,4] and [1,1]-[1,3] -> midpoint (1, 2)
    expect(segIntersect([1, 0], [1, 4], [1, 1], [1, 3])).toBe(true);
    expect(computeIntersectionPoint([1, 0], [1, 4], [1, 1], [1, 3])).toEqual({
      x: 1,
      y: 2,
      collinear: true,
    });

    // Positive diagonal overlap: [0,0]-[4,4] and [2,2]-[5,5] -> midpoint (3, 3)
    expect(segIntersect([0, 0], [4, 4], [2, 2], [5, 5])).toBe(true);
    expect(computeIntersectionPoint([0, 0], [4, 4], [2, 2], [5, 5])).toEqual({
      x: 3,
      y: 3,
      collinear: true,
    });

    // Negative diagonal overlap: [0,4]-[4,0] and [1,3]-[3,1] -> midpoint (2, 2)
    expect(segIntersect([0, 4], [4, 0], [1, 3], [3, 1])).toBe(true);
    expect(computeIntersectionPoint([0, 4], [4, 0], [1, 3], [3, 1])).toEqual({
      x: 2,
      y: 2,
      collinear: true,
    });

    // Disjoint collinear -> false
    expect(segIntersect([0, 0], [1, 0], [2, 0], [4, 0])).toBe(false);
    expect(onSegOverlap([0, 0], [1, 0], [2, 0], [4, 0])).toBe(false);
  });

  it('handles symmetric T-junctions from both orientations', () => {
    // Endpoint (1, 1) of second segment lies strictly on (0, 1)-(2, 1)
    expect(segIntersect([0, 1], [2, 1], [1, 1], [1, 3])).toBe(true);
    expect(segIntersect([1, 1], [1, 3], [0, 1], [2, 1])).toBe(true);
    expect(computeIntersectionPoint([1, 1], [1, 3], [0, 1], [2, 1])).toEqual({
      x: 1,
      y: 1,
      collinear: false,
    });
    // Endpoint (3, 1) collinear outside [0, 1]-[2, 1] -> false
    expect(segIntersect([0, 1], [2, 1], [3, 1], [3, 3])).toBe(false);
    expect(segIntersect([3, 1], [3, 3], [0, 1], [2, 1])).toBe(false);
  });

  it('E05: multi-strand selective locking keeps non-crossing strands free', () => {
    const blocks: Block[] = [
      mkBlock('p1', 0, 0),
      mkBlock('p2', 2, 2),
      mkBlock('m1', 0, 2),
      mkBlock('m2', 2, 0),
      mkBlock('s1', 3, 0),
      mkBlock('s2', 3, 3),
    ];
    const threads: Thread[] = [
      { id: 'pink', color: 'pink', style: 'single', through: ['p1', 'p2'] },
      { id: 'mint', color: 'mint', style: 'single', through: ['m1', 'm2'] },
      { id: 'sky', color: 'sky', style: 'single', through: ['s1', 's2'] },
    ];

    const topo = evaluateTopology(threads, blocks);
    expect(topo.strands).toEqual({
      pink: 'locked',
      mint: 'locked',
      sky: 'free',
    });
    expect(topo.knots).toHaveLength(1);
    expect(cellsEqual([1, 2], [1, 2])).toBe(true);
    expect(cellKey([3, 4])).toBe('3,4');
  });
});
