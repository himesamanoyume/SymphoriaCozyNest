import type { TeamMemberState } from '../../logic/teamSolve';
import type { PetBuildData } from '../../logic/petBuild';
import type { SoulessenceData } from '../../logic/soulessence';
import { valuesFor } from './values';

/** 仅轴首施放前/施放时有效的奇波效果。施放后或命中后产生的效果不得倒灌本次特技。 */
export interface PetOpening {
  attributes: Record<string, number>;
  allElement: number;
}
const partyFactors: Record<string, Record<string, number>> = {
  '533805': { '21': 2000 }, '533806': { '7': 800, '8': 2000 },
  '533807': {}, '533808': { '1001': 900, '21': 1250 },
};
const ownTraits: Record<string, Record<string, number>> = {
  '5101316': { '8': 2200 }, '5101201': { '1001': 470, '1003': 470, '1005': 470 },
  '5101617': { '29': 1800 }, '5101220': { '7': 550, '222': 1300 }, '5101225': { '57': 1400 },
  '5101514': { '1001': 1400, '222': 1400 }, '5101102': { '1003': 1800 }, '5101107': { '1003': 2800 },
  '5101318': { '8': -1000, '1229': 1300 }, '520169': { '21': 5400 }, '5101302': { '105': 1200 },
};
export function openingBonuses(team: readonly TeamMemberState[], mainIndex: number, data?: PetBuildData, souls?: SoulessenceData): PetOpening {
  const main = team[mainIndex];
  const attributes: Record<string, number> = {};
  let allElement = 0;
  const add = (record: Record<string, number>) => {
    for (const [id, value] of Object.entries(record)) attributes[id] = (attributes[id] ?? 0) + value;
  };
  const seen = new Set<string>();
  for (const member of team) {
    if (!member.heroId || !member.pet || !data?.pets[member.pet]) continue;
    const shiny = member.petBuild?.shiny && member.petBuild.shinyFactor;
    if (!shiny || seen.has(shiny)) continue;
    seen.add(shiny);
    if (partyFactors[shiny]) add(partyFactors[shiny]);
    if (shiny === '533807') allElement += 12;
  }
  const skill = main.soul && souls?.items[main.soul.id]?.skill;
  if (main.soul && skill && (skill.id === '1900770' || skill.id === '1900760')) {
    add({ [skill.id === '1900770' ? '21' : '52']: valuesFor(skill.id, main.soul.star)[0] });
  }
  return { attributes, allElement };
}

export function applyOpening(panel: Record<string, number>, base: Record<string, number>, traits: readonly { id: string }[],
  factors: readonly { id: string }[], opening: PetOpening) {
  let allElement = opening.allElement;
  const add = (record: Record<string, number>) => {
    for (const [id, value] of Object.entries(record)) {
      const axis = ['1001', '1003', '1005', '1229'].includes(id) ? String(Number(id) - 1000) : id;
      panel[axis] = (panel[axis] ?? 0) + (axis === id ? value : (base[axis] ?? 0) * value / 10000);
    }
  };
  add(opening.attributes);
  for (const { id } of traits) {
    if (ownTraits[id]) add(ownTraits[id]);
    if (id === '5101221') allElement += 14;
    if (id === '5101103') allElement += 7;
  }
  for (const { id } of factors) {
    if (id === '533812') add({ 21: 3750 });
    if (id === '533814') add({ 21: -750 });
    if (id === '533813') add({ 229: 59 });
    if (id === '532065' || id === '532066' || id === '532067') add({ 7: -200, 231: -200 });
  }
  return { allElement };
}
