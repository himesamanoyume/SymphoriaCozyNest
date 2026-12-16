import { expect, it } from 'vitest';
import { buildOverview, candidatesFor, facilities, gradeSlot, pets } from '../src/logic';
import { WORLD_DEFAULT_CUMULATIVE } from '../src/stores/world';

function card(name: string, bonus = 18) {
  return buildOverview(bonus).find(c => c.facilities.some(f => f.name === name))!;
}

it('按设施体型过滤后，七个世界的所有工位均保留野外最高资质及以上的每条演化线', () => {
  for (const bonus of Object.values(WORLD_DEFAULT_CUMULATIVE)) {
    for (const fac of facilities) for (const slot of fac.slots ?? [fac]) {
      const labor = slot.labor!;
      const eligible = pets.filter(p => p.sizeType <= fac.size && p.labor[labor] != null);
      const threshold = Math.max(...eligible.filter(p => p.avail === 1).map(p => p.labor[labor]));
      const stage = ['幼年期', '成长期', '成熟期', '超限体'];
      const expected = eligible.filter(p => p.labor[labor] >= threshold)
        .sort((a,b) => stage.indexOf(a.stage) - stage.indexOf(b.stage) || a.avail - b.avail);
      const selected = expected.filter((p, i) => expected.findIndex(q => p.line === q.line && p.labor[labor] === q.labor[labor]) === i);
      const result = candidatesFor(fac, bonus, 'key' in slot ? slot.key : null);
      expect(result.map(e => e.pet.id).sort(), `${fac.name} +${bonus}`).toEqual(selected.map(p => p.id).sort());
      expect(result.every(e => e.score === e.pet.labor[labor] + bonus)).toBe(true);
    }
  }
});

it('磨坊不丢 88 资质，工种分别查加工、锻造、采集、灌溉、种子和孵蛋效果，天赋不混入基础值', () => {
  const mill = card('磨坊');
  expect(mill.candidates.map(c => c.score)).toEqual([88, 88, 88, 88]);
  expect(mill.candidates[0].talents[0]?.name).toBe('磨制先锋');
  expect(card('熔炉', 10).candidates[0].display).toBe('80%');
  expect(card('熔炉', 11).candidates[0].display).toBe('80.5%');
  for (const [name, display] of [['磨坊', '84%'], ['制革台', '84%'], ['熔炼铺', '86.5%'], ['锻造铺', '74.31%'],
    ['林果园', '27.98%'], ['元素祭坛', '27.98%'], ['孵化桩', '70.45%'], ['耕作小屋·播种', '17.72%'],
    ['耕作小屋·浇水', '16.77%'], ['耕作小屋·收获', '17.72%']]) {
    expect(card(name).candidates[0].display, name).toBe(display);
  }
  expect(card('孵化桩').candidates[0].talents[0]?.sec[2]).toBe(1800);
  expect(card('耕作小屋·播种').candidates[0].unit).not.toBe(card('耕作小屋·收获').candidates[0].unit);
  expect(card('磨坊', 31).candidates[0].display).toBe('—');
});

it('设施与槽位不借用其他天赋，笔记不强制无关天赋；元素能手允许选匹配的第二种元素', () => {
  for (const name of ['工作台', '工作室', '料理铺', '烹饪锅', '炼金台', '共鸣石台', '耕作小屋·收获']) {
    const { candidates } = card(name);
    expect(candidates.every(c => !c.talents.length), name).toBe(true);
    const c = candidates[0];
    expect(gradeSlot(candidates, { pet: c.pet.id, score: String(c.score), talent: '', lv: 0 }, 18).ok).toBe(true);
  }
  const altar = card('元素祭坛').candidates;
  const mantis = altar.find(c => c.pet.name === '导电螳')!;
  const slot = { pet: mantis.pet.id, score: '88', talent: '200509', lv: 3 };
  expect(gradeSlot(altar, slot, 18).ok).toBe(true);
  expect(gradeSlot(altar, { ...slot, talent: '200503' }, 18).ok).toBe(false);
});
