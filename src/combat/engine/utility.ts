import type { TeamMemberState } from '../contracts';
import type { AxisLedgerRow } from '../../logic/axis';
import type { SupportPlan } from '../optimizer/supportPlan';
import { actionOf, castSequence, isChase } from './casts';
import { jessieFullHit } from '../rules/derivedHeavy';
import { vitality, vitalityTimes, vitalitySpawnMs } from '../../data/combatRules';
import { freezeDurationMs } from '../rules/marks';

export interface UtilityEvent {
  member: number;
  source: string;
  /** 0 表示准备；其余为编辑行号。 */
  line: number;
  target: '自身' | '主控' | '敌方' | '召唤物';
  effect: string;
  seconds?: number;
  begins?: number;
  expires?: number;
  endsAt?: number;
  activeAtEnd?: boolean;
}

type Row = Pick<AxisLedgerRow, 'component' | 'parent' | 'time' | 'skipped' | 'signal' | 'derived' | 'resources'> & { triggeredWill?: boolean };
type Grant = (target: UtilityEvent['target'], effect: string, seconds?: number, source?: string) => void;
type Utility = (grant: Grant, row: Row, grade: number, action: string) => void;
const heavy: Utility = (grant, _, grade, action) => {
  if (action === '重击' && grade >= 1) grant('自身', '重击期间韧性提高1级');
};
function courageSpirit(grant: Grant, grade: number) {
  grant('召唤物', `勇气之灵，生命上限为来源的${grade >= 6 ? 400 : 200}%`, 40);
  grant('敌方', '嘲讽', 40);
}
const rules: Record<string, Utility> = {
  '10400101': (grant, { component }, _, action) => {
    if (action === '重击') grant('自身', '蓄力期间韧性提高、减伤80%');
    if (component.basicStage === 5) grant('自身', '下次重击蓄力加快');
  },
  '10400112': (grant, _, __, action) => { if (action === '星鸣技') grant('自身', '下次重击蓄力加快'); },
  '10400113': grant => grant('自身', '下次重击蓄力加快'),
  '10100301': heavy,
  '10100322': (grant, _, __, action) => { if (action === '星携技') grant('敌方', '聚拢'); },
  '10100701': (grant, { component: d }, grade) => {
    if (d.block === '10100701:2') grant('自身', '派生重击期间韧性提高1级');
    if (grade >= 1 && d.nativeSkillId === '10100704') grant('自身', '普攻第四段韧性提高1级');
  },
  '10100801': (grant, { component: d }) => { if (d.balanceStage) grant('自身', '强化重击期间韧性提高1级'); },
  '10100812': (grant, _, __, action) => { if (action === '星鸣技') grant('敌方', '聚拢'); },
  '10101001': (grant, { component: d }) => {
    if (['10101001:1', '10101001:5'].includes(d.block ?? d.key)) grant('自身', '结缘攻击期间韧性提高1级');
  },
  '10101401': (grant, _, __, action) => { if (action === '重击') grant('召唤物', '重击召唤魂影及魄影，按首次命中触发一次魂影估算'); },
  '10101422': (grant, _, __, action) => { if (action === '星携技') grant('敌方', '冰冻', 1); },
  '10300213': (grant, _, __, action) => { if (action === '星决技') grant('自身', '射击方向可控'); },
  '10700112': (grant, _, __, action) => { if (action === '星鸣技') grant('自身', '施放时可按方向键移动'); },
  '10700201': (grant, row, grade, action) => {
    heavy(grant, row, grade, action);
    if (row.component.nativeSkillId === '10700201') grant('自身', '普攻第一段后浮空，可移动');
    if (action === '重击') grant('敌方', '聚拢敌方与生成物，不自动拾取');
  },
  '10700212': (grant, _, __, action) => { if (action === '星鸣技') grant('自身', '浮空，可移动'); },
  '10700301': (grant, { component: d }) => {
    if (d.block === '10700301:2') grant('敌方', '聚拢');
    if (d.castGroup === '10700301:3') grant('自身', '蓄力期间韧性提高1级');
  },
  '10700313': (grant, _, __, action) => { if (action === '星决技') grant('自身', '施放时可小范围移动'); },
  '10700321': (grant, _, grade, action) => { if (action === '星携技' && grade >= 1) grant('自身', '韧性提高1级', 8); },
  '10800101': (grant, { component: d }) => { if (d.block === '10800101:2') grant('自身', '派生重击期间韧性提高1级'); },
  '10800201': (grant, _, __, action) => { if (action === '重击') grant('自身', '蓄力及攻击期间韧性提高1级'); },
  '10800212': (grant, _, grade, action) => { if (action === '星鸣技') grant('召唤物', '智慧之灵', grade >= 1 ? 20 : 10); },
  '10800213': (grant, _, grade) => courageSpirit(grant, grade),
  '10800222': (grant, _, __, action) => { if (action === '星携技') grant('召唤物', '活力之灵', vitality.life/1000); },
  '10800501': (grant, _, __, action) => {
    if (action === '重击') grant('自身', '防御姿态减伤95%、韧性提高2级，反击时无敌');
  },
  '10900101': (grant, { component: d }, grade) => {
    if (grade >= 1 && ['10900104', '10900105'].includes(d.nativeSkillId ?? '')) grant('自身', '普攻第四或第五段韧性提高');
  },
  '11200101': (grant, { signal }) => { if (signal?.kind === 'derivedHeavy') grant('自身', '蓄力期间韧性提高1级'); },
  '19900301': (grant, { signal }, _, action) => {
    if (action === '重击') grant('自身', '蓄力期间韧性提高1级');
    if (signal?.kind === 'fullCharge') grant('自身', '满蓄力破韧提高1级');
  },
  '19900312': (grant, _, __, action) => { if (action === '星鸣技') grant('自身', '施放时可移动'); },
  '19900313': (grant, _, __, action) => { if (action === '星决技') grant('自身', '施放时可移动'); },
  '19900321': (grant, _, __, action) => { if (action === '星携技') grant('自身', '破韧提高1级'); },
};

/** 不参与输出乘区。仅记录获选路线已发生的动作，不由效果名称猜测削韧值、受击量或额外命中。 */
export function utilityReport(team: TeamMemberState[], main: number, plan: SupportPlan | undefined, axis: { rows: readonly Row[] }) {
  const events: UtilityEvent[] = [];
  const timed = axis.rows[0]?.time !== undefined;
  const active = new Map<string, UtilityEvent[]>();
  let now = 0;
  function grantFor(member: number, line: number, skill: string): Grant {
    return (target, effect, seconds, source = skill) => {
      const event: UtilityEvent = { member, line, source, target, effect, seconds };
      events.push(event);
      if (!seconds || !timed) return;
      const key = `${member}:${source}:${target}`;
      const delay=source==='10800222' && (line || plan?.waitForHeal===false)?vitalitySpawnMs:0;
      const begins=(Math.round(now*1000)+delay)/1000;
      if(delay)event.begins=begins;
      const prior = (active.get(key) ?? []).filter(e => (e.endsAt ?? e.expires!) > begins);
      if (prior.length >= (source === '10800212' ? 2 : 1)) prior.shift()!.endsAt = begins;
      event.expires = Math.round((begins + seconds)*1000)/1000;
      active.set(key, [...prior, event]);
    };
  }
  function freeze(member:number,line:number,skill:string,count:number) {
    const duration=freezeDurationMs(skill,count);
    if(duration)grantFor(member,line,'iceResonance')('敌方','冰共鸣 · 冰冻（未计免疫）',duration/1000);
  }
  for (const { member, skill, extension, guard, paid } of plan?.steps ?? []) {
    const grant = grantFor(member, 0, skill);
    for(const p of paid)if(p.element==='冰')freeze(member,0,skill,p.count);
    if (guard) grant('自身', `${guard}格挡本次攻击`, undefined, `${team[member].heroId}22`);
    if (extension === 'guardShield') grant('自身', '精准防御格挡本次攻击');
    if (extension === 'heavyShield') grant('自身', '防御姿态减伤95%、韧性提高2级，反击时无敌');
    if (skill === '10100322' || skill === '10100812' || extension === 'thorns' || (skill === '10700301' && extension === 'heavyII')) grant('敌方', '聚拢');
    if (skill === '10101422') grant('敌方', '冰冻', 1);
    if (skill === '10101412') grant('召唤物', plan?.coffin ? `木棺第${plan.coffin.stage}型` : '木棺', 18);
    if (skill === '10800213') courageSpirit(grant, team[member].grade);
    if (skill === '10800222') grant('召唤物', '活力之灵',
      (vitality.life-(plan?.waitForHeal===false?0:vitalityTimes[0]-vitalitySpawnMs))/1000);
    if (skill === '10800212') grant('召唤物', '智慧之灵', team[member].grade >= 1 ? 20 : 10);
  }
  const casts = castSequence(axis.rows.map(r => r.component));
  const grade = team[main].grade;
  for (const [i, row] of axis.rows.entries()) {
    now = row.time ?? 0;
    if(!row.skipped&&row.component.mark&&row.component.element==='冰')freeze(main,(row.parent??i)+1,row.component.mark.skillId,row.resources?.paid.冰??0);
    if (row.skipped || row.derived || row.component.secondary || row.component.mark || row.component.markParent) continue;
    const d = row.component, id = d.key.split(':')[0];
    const line = (row.parent ?? i) + 1, grant = grantFor(main, line, id);
    if (row.triggeredWill) grantFor(plan?.will?.member ?? main, line, '10200161')('主控', '意志触发，韧性提高', 7);
    if (row.signal?.kind === 'radiance') grant('自身', '璀璨期间韧性提高1级', 8, '10900161');
    if (row.signal?.kind === 'courage') grant('自身', '勇毅期间韧性提高', 8, '10900201');
    if (row.signal?.kind === 'coffinSummon') grant('召唤物', '木棺', 18, '10101412');
    if (id === '11200101' && d.block === '11200101:2' && jessieFullHit(d)) grant('自身', '满蓄命中后韧性提高', 12);
    if (!casts[i].start) continue;
    const action = actionOf(d);
    if (id === '10400101' && action === '跃击' && i > 0 && !axis.rows[i - 1].skipped && actionOf(axis.rows[i - 1].component) === '极限反击') {
      grant('自身', '派生跃击期间无敌');
    }
    if (d.block === '10900201:3') {
      const prior = active.get(`${main}:10900201:自身`)?.[0];
      if (prior && prior.expires! > now) prior.endsAt = now;
    }
    if (action === '精准防御' || action === '完美招架') grant('自身', `${action}格挡本次攻击`);
    if (isChase(d) && team[main].heroId === '111001') grant('自身', '追击期间韧性提高');
    rules[id]?.(grant, row, grade, action);
  }
  for (const event of events) if (event.expires !== undefined) event.activeAtEnd = (event.begins??0)<=now && (event.endsAt ?? event.expires) > now;
  return events;
}
