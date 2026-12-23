import type { LevelFile } from '../core/types';

import L01Raw from '../../boot/levels/L01.json';
import L02Raw from '../../boot/levels/L02.json';
import L03Raw from '../../boot/levels/L03.json';
import L04Raw from '../../boot/levels/L04.json';
import L05Raw from '../../boot/levels/L05.json';
import L06Raw from '../../boot/levels/L06.json';
import L07Raw from '../../boot/levels/L07.json';
import L08Raw from '../../boot/levels/L08.json';

import L09Raw from '../../chapters/levels/L09.json';
import L10Raw from '../../chapters/levels/L10.json';
import L11Raw from '../../chapters/levels/L11.json';
import L12Raw from '../../chapters/levels/L12.json';
import L13Raw from '../../chapters/levels/L13.json';
import L14Raw from '../../chapters/levels/L14.json';
import L15Raw from '../../chapters/levels/L15.json';
import L16Raw from '../../chapters/levels/L16.json';
import L17Raw from '../../chapters/levels/L17.json';
import L18Raw from '../../chapters/levels/L18.json';
import L19Raw from '../../chapters/levels/L19.json';
import L20Raw from '../../chapters/levels/L20.json';
import L21Raw from '../../chapters/levels/L21.json';
import L22Raw from '../../chapters/levels/L22.json';
import L23Raw from '../../chapters/levels/L23.json';
import L24Raw from '../../chapters/levels/L24.json';
import L25Raw from '../../chapters/levels/L25.json';
import L26Raw from '../../chapters/levels/L26.json';
import L27Raw from '../../chapters/levels/L27.json';
import L28Raw from '../../chapters/levels/L28.json';
import L29Raw from '../../chapters/levels/L29.json';
import L30Raw from '../../chapters/levels/L30.json';
import L31Raw from '../../chapters/levels/L31.json';
import L32Raw from '../../chapters/levels/L32.json';
import L33Raw from '../../chapters/levels/L33.json';
import L34Raw from '../../chapters/levels/L34.json';
import L35Raw from '../../chapters/levels/L35.json';
import L36Raw from '../../chapters/levels/L36.json';
import L37Raw from '../../chapters/levels/L37.json';
import L38Raw from '../../chapters/levels/L38.json';
import L39Raw from '../../chapters/levels/L39.json';
import L40Raw from '../../chapters/levels/L40.json';

import D01Raw from '../../chapters/levels/D01.json';
import D02Raw from '../../chapters/levels/D02.json';
import D03Raw from '../../chapters/levels/D03.json';
import D04Raw from '../../chapters/levels/D04.json';
import D05Raw from '../../chapters/levels/D05.json';
import D06Raw from '../../chapters/levels/D06.json';
import D07Raw from '../../chapters/levels/D07.json';
import D08Raw from '../../chapters/levels/D08.json';
import D09Raw from '../../chapters/levels/D09.json';
import D10Raw from '../../chapters/levels/D10.json';
import D11Raw from '../../chapters/levels/D11.json';
import D12Raw from '../../chapters/levels/D12.json';
import D13Raw from '../../chapters/levels/D13.json';
import D14Raw from '../../chapters/levels/D14.json';

function asLevelFile(raw: unknown): LevelFile {
  return raw as LevelFile;
}

export const CAMPAIGN_LEVELS: readonly LevelFile[] = [
  asLevelFile(L01Raw),
  asLevelFile(L02Raw),
  asLevelFile(L03Raw),
  asLevelFile(L04Raw),
  asLevelFile(L05Raw),
  asLevelFile(L06Raw),
  asLevelFile(L07Raw),
  asLevelFile(L08Raw),
  asLevelFile(L09Raw),
  asLevelFile(L10Raw),
  asLevelFile(L11Raw),
  asLevelFile(L12Raw),
  asLevelFile(L13Raw),
  asLevelFile(L14Raw),
  asLevelFile(L15Raw),
  asLevelFile(L16Raw),
  asLevelFile(L17Raw),
  asLevelFile(L18Raw),
  asLevelFile(L19Raw),
  asLevelFile(L20Raw),
  asLevelFile(L21Raw),
  asLevelFile(L22Raw),
  asLevelFile(L23Raw),
  asLevelFile(L24Raw),
  asLevelFile(L25Raw),
  asLevelFile(L26Raw),
  asLevelFile(L27Raw),
  asLevelFile(L28Raw),
  asLevelFile(L29Raw),
  asLevelFile(L30Raw),
  asLevelFile(L31Raw),
  asLevelFile(L32Raw),
  asLevelFile(L33Raw),
  asLevelFile(L34Raw),
  asLevelFile(L35Raw),
  asLevelFile(L36Raw),
  asLevelFile(L37Raw),
  asLevelFile(L38Raw),
  asLevelFile(L39Raw),
  asLevelFile(L40Raw),
];

export const DAILY_PUZZLES: readonly LevelFile[] = [
  asLevelFile(D01Raw),
  asLevelFile(D02Raw),
  asLevelFile(D03Raw),
  asLevelFile(D04Raw),
  asLevelFile(D05Raw),
  asLevelFile(D06Raw),
  asLevelFile(D07Raw),
  asLevelFile(D08Raw),
  asLevelFile(D09Raw),
  asLevelFile(D10Raw),
  asLevelFile(D11Raw),
  asLevelFile(D12Raw),
  asLevelFile(D13Raw),
  asLevelFile(D14Raw),
];

const LEVEL_BY_ID: Record<string, LevelFile> = {};
for (let i = 0; i < CAMPAIGN_LEVELS.length; i++) {
  LEVEL_BY_ID[CAMPAIGN_LEVELS[i].id] = CAMPAIGN_LEVELS[i];
}
for (let i = 0; i < DAILY_PUZZLES.length; i++) {
  LEVEL_BY_ID[DAILY_PUZZLES[i].id] = DAILY_PUZZLES[i];
}

export function getLevelById(id: string): LevelFile | undefined {
  return Object.prototype.hasOwnProperty.call(LEVEL_BY_ID, id)
    ? LEVEL_BY_ID[id]
    : undefined;
}

export function getChapterLevels(chapter: number): readonly LevelFile[] {
  const result: LevelFile[] = [];
  for (let i = 0; i < CAMPAIGN_LEVELS.length; i++) {
    if (CAMPAIGN_LEVELS[i].chapter === chapter) {
      result.push(CAMPAIGN_LEVELS[i]);
    }
  }
  return result;
}

export function getAllLevels(): readonly LevelFile[] {
  return CAMPAIGN_LEVELS.concat(DAILY_PUZZLES);
}
