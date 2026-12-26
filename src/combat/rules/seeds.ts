import type { DamageComponent, ParsedSkill } from '../../logic/skills';
import type { FormRule } from '../engine/heroActions';
import { actionOf, type castSequence } from '../engine/casts';

export type Seed = '灵木之种' | '蝶生之种';
export interface SeedReceipt {
  item: Seed;
  generated: number;
  picked: number;
  energy: number;
  heals: number;
}
export function seedReceipt(item: Seed, generated: number, picked: number, grade: number): SeedReceipt {
  return { item, generated, picked, energy: item === '灵木之种' ? picked * (grade >= 6 ? 2 : 1) : 0,
    heals: item === '蝶生之种' ? picked : 0 };
}

/** 拾取是玩家操作，不是额外施放。旧轴没有这类操作时，不把场上物品当作已拾取。 */
export function compilePickups(skill: ParsedSkill) {
  if (skill.id !== '10700201' && skill.id !== '10700212') return;
  const item = skill.id === '10700201' ? '蝶生之种' : '灵木之种';
  if (!skill.description.includes(`「${item}」`)) throw Error(`缺少拾取来源 ${skill.id}@${skill.level}`);
  for (const all of [false, true]) {
    const name = `拾取${all ? '全部' : '一颗'}${item}`;
    const pickup: DamageComponent = { key: `${skill.id}:pickup:${all ? 'all' : 'one'}`, name, label: name,
      type: 'normal', element: '无', category: '拾取', basis: 'ATK', ratio: 0, hits: 0, canCrit: false,
      secondary: true, castOnly: true, pickup: { item, all }, sourceText: `只拾取已生成的${item}，不计为施放、命中或获得印记。` };
    skill.damage.push(pickup);
  }
}

interface Lot { count: number; end: number; ordinary: boolean }
export type SeedInventory = Record<Seed,Lot[]>;
export function seedActions(grade: number, casts: ReturnType<typeof castSequence>, held:SeedInventory={ 灵木之种: [], 蝶生之种: [] }): FormRule {
  let fastHeavy = false;
  const total = (item: Seed, ordinary = false) => held[item].reduce((n, lot) => n + (!ordinary || lot.ordinary ? lot.count : 0), 0);
  return { before(action) {
    const d = action.row.component, step = casts[action.parent], time = action.time ?? 0;
    if (action.blocked || action.derived || d.reference || d.inactiveVariant) return;
    held.蝶生之种 = held.蝶生之种.filter(lot => lot.end > time);
    if (d.pickup) {
      const { item, all } = d.pickup;
      const count = Math.min(all ? Infinity : 1, total(item));
      action.row = { component: d, hits: 1, produce: {}, consume: {} };
      if (!count) { action.blocked = `没有可拾取的${item}，请先生成且在过期前拾取`; return; }
      for (let left = count; left;) {
        const lot = held[item][0], take = Math.min(left, lot.count);
        lot.count -= take;
        left -= take;
        if (!lot.count) held[item].shift();
      }
      const receipt = seedReceipt(item, 0, count, grade);
      action.seed = receipt;
      action.note = `拾取${count}颗${item}，剩余${total(item)}颗。${receipt.heals ? `治疗全队${receipt.heals}次。` : `全队各恢复${receipt.energy}点星决蓄能。`}育树之风按拾取次数叠加，最多4层。`;
      return;
    }
    if (!step.start || !d.hits || step.summon || d.secondary || d.mark || d.markParent) return;
    if (grade >= 2 && actionOf(d) === '星决技') fastHeavy = true;
    if (fastHeavy && actionOf(d) === '重击') {
      fastHeavy = false;
      action.note = '二定弦星决后首次重击可快速施放，沿用录入的实际间隔，不追加命中。';
    }
    const notes: string[] = [];
    function spawn(item: Seed, amount: number, ordinary: boolean) {
      const count = ordinary ? Math.min(amount, 6 - total(item, true)) : amount;
      if (count) held[item].push({ count, ordinary, end: item === '蝶生之种' ? time + 15 : Infinity });
      notes.push(`生成${count}颗${item}${ordinary ? '（同类上限6颗）' : '（不占普通上限）'}，现有${total(item)}颗。`);
    }
    if (d.nativeSkillId === '10700203') spawn('蝶生之种', 1, true);
    if (actionOf(d) === '星鸣技') spawn('灵木之种', 4, true);
    if (actionOf(d) === '星决技') { spawn('蝶生之种', 3, false); spawn('灵木之种', 3, false); }
    if (notes.length) action.note = notes.join('') + '可在输出轴中选择拾取；蝶生之种按15秒保留，普攻第三段每次按1颗估算。';
  } };
}
