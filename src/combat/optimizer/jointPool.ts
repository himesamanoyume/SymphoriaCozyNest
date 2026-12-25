import type { HeroData, LoadoutData } from '../../logic/loadout';
import type { PetBuild } from '../../logic/petBuild';
import type { SoulChoice } from '../../logic/soulessence';
import type { TeamMemberState } from '../contracts';
import { maxChoice, slotCandidates } from './candidates';

interface PoolInput {
  data: LoadoutData;
  hero: HeroData;
  mainIndex: number;
  level: number;
  gradeOf: (id: string) => number;
  onlyMatched: boolean;
  pets: readonly string[];
  petsForSlot?: (slot: number) => readonly (string | null)[];
  buildFor: (slot: number, id: string | null) => PetBuild | undefined;
  souls: readonly SoulChoice[];
  pairs: readonly [HeroData, HeroData][];
}

/** 只对小目录补全笛卡尔积。每个非空部位按满强化试穿，灵子和奇波允许空位；
 * 奇波采用该槽位初排培养，不宣称覆盖全部学习因子、星级或时序组合。超过预算整批跳过，不截取前缀。 */
export function jointPool(input: PoolInput, limit = 1024): TeamMemberState[][] {
  const { data, hero, mainIndex, level, gradeOf, onlyMatched, pets, petsForSlot, buildFor, souls, pairs } = input;
  const shared = ((pets.length + 1) * (souls.length + 1)) ** 3;
  if (!pairs.length || shared * pairs.length > limit) return [];
  const catalogs = new Map<string, ReturnType<typeof slotCandidates>[]>();
  const slotsFor = (carrier: HeroData) => {
    let options = catalogs.get(carrier.id);
    if (!options) {
      options = [1, 2, 3, 4, 5].map(slot => slotCandidates(data, carrier, slot, onlyMatched));
      catalogs.set(carrier.id, options);
    }
    return options;
  };
  let size = 0;
  for (const pair of pairs) {
    size += [hero, ...pair].reduce((n, carrier) => slotsFor(carrier).reduce((m, items) => m * Math.max(1, items.length), n), shared);
    if (size > limit) return [];
  }
  const bySlot = new Map<string, TeamMemberState[]>();
  const choices = (carrier: HeroData, slot: number) => {
    const key = `${carrier.id}:${slot}`;
    const known = bySlot.get(key);
    if (known) return known;
    let outfits: TeamMemberState['equipment'][] = [[]];
    for (const items of slotsFor(carrier)) {
      const options = items.length ? items.map(maxChoice) : [null];
      outfits = outfits.flatMap(outfit => options.map(item => [...outfit, item]));
    }
    const result: TeamMemberState[] = [];
    for (const equipment of outfits) for (const soul of [null, ...souls]) for (const pet of petsForSlot ? petsForSlot(slot) : [null, ...pets]) {
      result.push({ heroId: carrier.id, grade: gradeOf(carrier.id), level, equipment, soul, pet, petBuild: buildFor(slot, pet) });
    }
    bySlot.set(key, result);
    return result;
  };
  const teams: TeamMemberState[][] = [];
  for (const pair of pairs) {
    const actors = [...pair];
    actors.splice(mainIndex, 0, hero);
    const [first, second, third] = actors.map(choices);
    for (const a of first) for (const b of second) for (const c of third) teams.push([a, b, c]);
  }
  return teams;
}
