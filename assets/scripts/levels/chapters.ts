export type TapestryId =
  | 'daisy'
  | 'strawberry'
  | 'butterfly'
  | 'starry'
  | 'forest_nest';

export type ChapterBgmKey = 'bgm_morning' | 'bgm_night';

export interface ChapterMeta {
  readonly id: 1 | 2 | 3 | 4 | 5;
  readonly roman: 'Ⅰ' | 'Ⅱ' | 'Ⅲ' | 'Ⅳ' | 'Ⅴ';
  readonly title: string;
  readonly tapestryId: TapestryId;
  readonly tapestryName: string;
  readonly levelIds: readonly string[];
  readonly shardCount: number;
  readonly levelCount: number;
  readonly accentHex: string;
  readonly bgmKey: ChapterBgmKey;
  readonly bundle: 'boot' | 'chapters';
}

export interface ChapterShardProgress {
  readonly chapterId: number;
  readonly tapestryId: TapestryId;
  readonly tapestryName: string;
  readonly lit: number;
  readonly total: number;
  readonly ratio: number;
  readonly completed: boolean;
}

export const CHAPTERS: readonly ChapterMeta[] = [
  {
    id: 1,
    roman: 'Ⅰ',
    title: '毛线初醒',
    tapestryId: 'daisy',
    tapestryName: '小雏菊',
    levelIds: ['L01', 'L02', 'L03', 'L04', 'L05', 'L06', 'L07', 'L08'],
    shardCount: 8,
    levelCount: 8,
    accentHex: '#E59AA9',
    bgmKey: 'bgm_morning',
    bundle: 'boot',
  },
  {
    id: 2,
    roman: 'Ⅱ',
    title: '色块归巢',
    tapestryId: 'strawberry',
    tapestryName: '小草莓',
    levelIds: ['L09', 'L10', 'L11', 'L12', 'L13', 'L14', 'L15', 'L16'],
    shardCount: 8,
    levelCount: 8,
    accentHex: '#8FC7B1',
    bgmKey: 'bgm_morning',
    bundle: 'chapters',
  },
  {
    id: 3,
    roman: 'Ⅲ',
    title: '缠线拾块',
    tapestryId: 'butterfly',
    tapestryName: '蝴蝶',
    levelIds: [
      'L17',
      'L18',
      'L19',
      'L20',
      'L21',
      'L22',
      'L23',
      'L24',
      'L25',
      'L26',
    ],
    shardCount: 10,
    levelCount: 10,
    accentHex: '#EFC873',
    bgmKey: 'bgm_night',
    bundle: 'chapters',
  },
  {
    id: 4,
    roman: 'Ⅳ',
    title: '织机机关',
    tapestryId: 'starry',
    tapestryName: '星空',
    levelIds: ['L27', 'L28', 'L29', 'L30', 'L31', 'L32', 'L33', 'L34'],
    shardCount: 8,
    levelCount: 8,
    accentHex: '#B4A6DE',
    bgmKey: 'bgm_night',
    bundle: 'chapters',
  },
  {
    id: 5,
    roman: 'Ⅴ',
    title: '绒丝迷阵',
    tapestryId: 'forest_nest',
    tapestryName: '林间小窝',
    levelIds: ['L35', 'L36', 'L37', 'L38', 'L39', 'L40'],
    shardCount: 6,
    levelCount: 6,
    accentHex: '#93B9DF',
    bgmKey: 'bgm_night',
    bundle: 'chapters',
  },
] as const;

export function getChapterById(chapterId: number): ChapterMeta | undefined {
  for (let i = 0; i < CHAPTERS.length; i++) {
    if (CHAPTERS[i].id === chapterId) {
      return CHAPTERS[i];
    }
  }
  return undefined;
}

export type CompletedLevelsInput =
  | ReadonlySet<string>
  | ReadonlyArray<string>
  | Readonly<Record<string, { readonly completed?: boolean } | boolean>>;

function isLevelCompleted(
  completed: CompletedLevelsInput,
  levelId: string
): boolean {
  if (completed instanceof Set) {
    return completed.has(levelId);
  }
  if (Array.isArray(completed)) {
    return completed.indexOf(levelId) !== -1;
  }
  const rec = (completed as Readonly<Record<string, { readonly completed?: boolean } | boolean>>)[levelId];
  if (typeof rec === 'boolean') {
    return rec;
  }
  return Boolean(rec && rec.completed);
}

export function getChapterShardProgress(
  chapterId: number,
  completedLevels: CompletedLevelsInput
): ChapterShardProgress {
  const chapter = getChapterById(chapterId);
  if (!chapter) {
    throw new Error(`Unknown chapterId: ${chapterId}`);
  }

  let lit = 0;
  for (let i = 0; i < chapter.levelIds.length; i++) {
    if (isLevelCompleted(completedLevels, chapter.levelIds[i])) {
      lit++;
    }
  }

  const total = chapter.shardCount;
  return {
    chapterId: chapter.id,
    tapestryId: chapter.tapestryId,
    tapestryName: chapter.tapestryName,
    lit,
    total,
    ratio: total > 0 ? lit / total : 0,
    completed: lit >= total,
  };
}
