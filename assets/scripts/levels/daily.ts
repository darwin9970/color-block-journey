import type { LevelFile } from '../core/types';
import { DAILY_PUZZLES } from './registry';

const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function padZero(value: number, width: number): string {
  let s = String(value);
  while (s.length < width) {
    s = '0' + s;
  }
  return s;
}

export function formatLocalDateKey(date: Date = new Date()): string {
  if (!Number.isFinite(date.getTime())) {
    throw new Error('Invalid Date passed to formatLocalDateKey');
  }
  const year = padZero(date.getFullYear(), 4);
  const month = padZero(date.getMonth() + 1, 2);
  const day = padZero(date.getDate(), 2);
  return `${year}-${month}-${day}`;
}

export function parseLocalDateKey(
  dateKey: string
): { readonly year: number; readonly month: number; readonly day: number } | null {
  const match = DATE_KEY_RE.exec(dateKey);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export function getDayIndexFromDateKey(dateKey: string): number {
  const parsed = parseLocalDateKey(dateKey);
  if (!parsed) {
    throw new Error(`Invalid local date key "${dateKey}"; expected YYYY-MM-DD`);
  }
  return Math.floor(
    Date.UTC(parsed.year, parsed.month - 1, parsed.day) / 86400000
  );
}

export function selectDailyPuzzle(dateKey?: string): LevelFile {
  if (DAILY_PUZZLES.length === 0) {
    throw new Error('DAILY_PUZZLES pool is empty');
  }
  const key = dateKey === undefined ? formatLocalDateKey() : dateKey;
  const dayIndex = getDayIndexFromDateKey(key);
  const poolLen = DAILY_PUZZLES.length;
  const idx = ((dayIndex % poolLen) + poolLen) % poolLen;
  return DAILY_PUZZLES[idx];
}
