export type Color = 'pink' | 'mint' | 'butter' | 'lav' | 'sky' | 'cream';

/** Integer grid coordinate [col, row] with [0, 0] at top-left. */
export type Cell = readonly [number, number];

export type Direction = 'up' | 'down' | 'left' | 'right';

export type BlockType = 'normal' | 'anchor' | 'linked';

export interface Block {
  id: string;
  color: Color;
  cell: Cell;
  type: BlockType;
  linkGroup?: string;
  placed: boolean;
}

export type ThreadStyle = 'single' | 'double';

export interface Thread {
  id: string;
  through: string[];
  color: Color;
  style: ThreadStyle;
  /** Optional static waypoints per segment index i (through[i] -> through[i+1]). */
  bends?: Record<number, Cell[]>;
}

export interface Slot {
  id: string;
  cell: Cell;
  accepts: Color;
  filled: boolean;
}

export interface Oneway {
  cell: Cell;
  dir: Direction;
}

export type LevelBlockDef = Omit<Block, 'placed'> & { placed?: boolean };
export type LevelSlotDef = Omit<Slot, 'filled'> & { filled?: boolean };

export interface HintMove {
  blockId: string;
  to: Cell;
}

export interface LevelFile {
  id: string;
  chapter: number;
  index: number;
  name: string;
  theme?: string;
  size: readonly [number, number]; // [cols, rows]
  par: number;
  blocks: ReadonlyArray<LevelBlockDef>;
  threads: ReadonlyArray<Thread>;
  slots: ReadonlyArray<LevelSlotDef>;
  walls: ReadonlyArray<Cell>;
  oneways?: ReadonlyArray<Oneway>;
  relays?: ReadonlyArray<Cell>;
  ghosts?: ReadonlyArray<Cell>;
  tutorial?: 'L01' | 'L02' | 'L04' | 'L09';
  isRecovery?: boolean;
  hint?: ReadonlyArray<HintMove>;
}

export type StrandStatus = 'locked' | 'free';

export interface KnotPoint {
  x: number; // grid space col coordinate (float)
  y: number; // grid space row coordinate (float)
  threadA: string;
  segA: number;
  threadB: string;
  segB: number;
  collinear: boolean;
}

export interface LinkedMoveDiff {
  blockId: string;
  from: Cell;
  to: Cell;
  placed?: { slotId: string };
}

export interface MoveRecord {
  blockId: string;
  from: Cell;
  to: Cell;
  linkedWith?: LinkedMoveDiff[];
  placed?: { slotId: string };
  revealedGhosts?: Cell[];
}

export interface GameState {
  readonly level: LevelFile;
  blocks: Block[];
  slots: Slot[];
  /** Canonical "col,row" keys of permanently revealed ghost cells. */
  revealedGhosts: string[];
  strands: Record<string, StrandStatus>;
  knots: KnotPoint[];
  steps: number;
  undoCount: number;
  undoStack: MoveRecord[];
  won: boolean;
  startTimeMs: number;
}

export type MoveRejectReason =
  | 'none'
  | 'block_not_found'
  | 'block_anchor'
  | 'block_placed'
  | 'same_cell'
  | 'out_of_bounds'
  | 'wall_blocked'
  | 'block_occupied'
  | 'oneway_blocked'
  | 'relay_occupied'
  | 'linked_blocked'
  | 'strand_locked'
  | 'slot_wrong_color'
  | 'slot_already_filled'
  | 'drop_too_far';

export interface MoveValidationResult {
  valid: boolean;
  reason: MoveRejectReason;
  blockedCell?: Cell;
  blockedByBlockId?: string;
  linkedMoves?: LinkedMoveDiff[];
  targetSlotId?: string;
  newlyRevealedGhosts?: Cell[];
}

export interface SettingsData {
  bgmEnabled: boolean;
  sfxEnabled: boolean;
  hapticsEnabled: boolean;
  colorblindMode: boolean;
  leftHandedMode: boolean;
}

export interface LevelProgressRecord {
  completed: boolean;
  bestStars: number; // 0..3
  bestSteps: number | null;
}

export interface PersistedInLevelState {
  levelId: string;
  isDaily?: boolean;
  blocks: Array<{ id: string; cell: Cell; placed: boolean }>;
  slots: Array<{ id: string; filled: boolean }>;
  revealedGhosts: string[];
  steps: number;
  undoCount: number;
  undoSnapshots: MoveRecord[]; // max 3
  elapsedMs: number;
}

export interface SaveData {
  version: number;
  hasSeenIntro: boolean;
  highestUnlockedLevel: number;
  levels: Record<string, LevelProgressRecord>;
  dailyCompletedDates: string[];
  tutorialsSeen: Record<string, boolean>;
  settings: SettingsData;
  activeLevel: PersistedInLevelState | null;
}

export type TelemetryEvent =
  | { type: 'level_start'; timestamp: number; levelId: string }
  | {
      type: 'level_finish';
      timestamp: number;
      levelId: string;
      steps: number;
      par: number;
      undo_count: number;
      duration: number;
    }
  | {
      type: 'level_quit';
      timestamp: number;
      levelId: string;
      steps: number;
      remaining_slots: number;
    }
  | { type: 'hint_click'; timestamp: number; levelId: string; steps: number }
  | { type: 'knot_created'; timestamp: number; levelId: string; knotCount: number };

export interface SolverMove {
  blockId: string;
  to: Cell;
  placeSlotId?: string;
}

export interface SolverResult {
  solvable: boolean;
  initialDeadlocked: boolean;
  optimalSteps: number | null;
  solutionMoves: SolverMove[];
  nextHintMove: SolverMove | null;
  exploredStates: number;
  timedOut: boolean;
}

export interface SolverOptions {
  maxStates?: number;
  maxDepth?: number;
  timeoutMs?: number;
}
