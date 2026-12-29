import { conditionText } from './conditionText';

export type Verdict = 'yes' | 'no' | 'unknown';
export interface Event {
  kind: 'enter' | 'fieldEnter' | 'cast' | 'hit' | 'spend' | 'gain' | 'heal' | 'break' | 'broken' | 'restored' | 'dodge' | 'hurt' | 'hellfire' | 'spearImpact'
    | 'mapleAttack' | 'mapleDamage' | 'mapleField' | 'skillEffect'
    | 'shield' | 'shieldLost' | 'pickup' | 'highHp' | 'notHighHp' | 'lowHp' | 'inventory' | 'critical' | 'petCast' | 'brokenHit' | 'wind' | 'kill' | 'second' | 'chase' | 'enhancedBasic' | 'enhancedHeavy' | 'finishHit'
    | 'lastHit' | 'heavyContact' | 'detonate' | 'ignite' | 'refill' | 'bond' | 'courage' | 'radiance' | 'combo' | 'comboCast' | 'comboFollow' | 'fullCharge' | 'chargedArrow' | 'arrow' | 'chargeRelease' | 'waterSpirit' | 'thorns' | 'derivedHeavy' | 'fourthBasic' | 'enhancedEcho' | 'will' | 'coffinSummon' | 'coffinUpgrade' | 'soulShadow';
  inventory?: Readonly<Record<string, number>>;
  actor: string;
  owner?: number;
  controlled?: boolean;
  /** 排轴中本事件实际作用的敌人实例；target 另用于区分施放、命中、入离场等语义。 */
  enemies?: readonly string[];
  target?: string;
  action?: string;
  skill?: string;
  element?: string;
  damageType?: string;
  cast?: number;
  hit?: number;
  count?: number;
  time?: number;
}
export type Query = Partial<Pick<Event, 'kind' | 'actor' | 'owner' | 'controlled' | 'target' | 'element' | 'action' | 'skill' | 'damageType'>>;
export type Condition =
  | { all: Condition[] } | { any: Condition[] } | { not: Condition }
  | { status: string; atLeast: number }
  | { marks: string | '*'; atLeast: number }
  | { previous: Query; within?: number; sameEnemy?: boolean }
  | { event: Query };
export interface Trigger {
  /** 对有标记的各受击实例分别授予并消耗。单目标毕业轴沿用无实例的状态。 */
  perEnemy?:boolean;
  id: string;
  on: Query;
  when?: Condition;
  limit?: { oncePer?: 'cast' | 'hit' | 'target'; maximum?: number; cooldown?: number; cooldownPerEnemy?:boolean };
  /** 只授予事件命中的实例；没有目标时不消耗限次或冷却。 */
  targetsOnly?:boolean;
  actions: Action[];
}
export interface Stack {
  id: string;
  max: number;
  mode: 'add' | 'refresh' | 'replace' | 'strongest';
  seconds?: number;
  independent?: boolean;
}
export type Action =
  | { grant: Stack; amount: number | 'event' | { from: string } }
  | { consume: string; count: number }
  | { remove: string }
  /** 从首次失去条件开始倒计时。重复不满足不续期，重新授予状态会覆盖旧期限。 */
  | { expireAfter: string; seconds: number }
  | { emit: Query & Pick<Event, 'kind'> };
export interface Trace {
  event: Event;
  rule: string;
  verdict: Verdict;
  reason?: string;
}
export interface StateChange {
  status: string;
  cause: 'grant' | 'expire' | 'consume' | 'remove' | 'reject';
  before: number;
  after: number;
  event?: Event['kind'];
  time?: number;
  rule?: string;
  reason?: string;
}
interface Instance { amount: number; end?: number }
interface LimitState { count: number; keys: Set<string>; last?: number; targets?:Map<string,number> }
/** 分叉后只追加本分支的事件。已派发事件和公共前缀均只读，查找前序命中从最近一击开始。 */
interface EventHistory { readonly event:Event; readonly prior?:EventHistory }
interface BattleSaved {
  states: Map<string,Instance[]>;
  limits: Map<string,LimitState>;
  history?: EventHistory;
  uncertain: Set<string>;
  lastTime: number | undefined;
  revision: number;
  clocked: boolean;
}
export type BattleHandle = ReturnType<typeof createBattle>;
/** 消除小数秒相加在到期边界引入的尾差，保留子毫秒时点。 */
export const endsAt=(time:number,seconds:number)=>Math.round((time+seconds)*1e9)/1e9;

/** 合并方式 1：一个注入包占一个实例，倍率按包内实付枚数计算。容量满时移除最早的匹配项。 */
export interface TimedGrant {amount:number;end:number}
export function appendGrant(prior:readonly TimedGrant[],now:number,end:number,amount:number,limit:number){
  const list=prior.filter(g=>g.end>now);
  list.push({amount,end});
  return list.slice(-limit);
}
export const grantTotal=(list:readonly TimedGrant[])=>list.reduce((sum,g)=>sum+g.amount,0);
export const matches = (event: Event, query: Query) =>
  (query.kind === undefined || event.kind === query.kind) &&
  (query.owner === undefined || event.owner === query.owner) &&
  (query.controlled === undefined || event.controlled === query.controlled) &&
  (query.actor === undefined || event.actor === query.actor) &&
  (query.target === undefined || event.target === query.target) &&
  (query.element === undefined || event.element === query.element) &&
  (query.action === undefined || event.action === query.action) &&
  (query.skill === undefined || event.skill === query.skill) &&
  (query.damageType === undefined || event.damageType === query.damageType);

/** 每次模拟单独实例化。规则和事件可序列化；没有时间戳只保证先后，不捏造秒数。 */
export function createBattle(rules: readonly Trigger[], trace?: (entry: Trace) => void, observe?: (change: StateChange) => void, restore?: BattleSaved,
  enemyStatuses?: ReadonlySet<string>) {
  const states = new Map<string, Instance[]>();
  const limits = new Map<string, LimitState>();
  let history=restore?.history;
  const uncertain = new Set<string>(restore?.uncertain ?? []);
  const byKind = new Map<Event['kind'], Trigger[]>();
  let lastTime: number | undefined = restore?.lastTime;
  let revision = restore?.revision ?? 0;
  let clocked = restore?.clocked ?? false;
  if (restore) {
    for (const [id,list] of restore.states) if (list.length) states.set(id,list.map(item=>({...item})));
    for (const [id,state] of restore.limits) limits.set(id,{...state,keys:new Set(state.keys),targets:state.targets&&new Map(state.targets)});
  }
  for (const rule of rules) {
    if (!restore && limits.has(rule.id)) throw Error(`重复规则 ${rule.id}`);
    if (!restore) limits.set(rule.id, { count: 0, keys: new Set() });
    if (!rule.on.kind) throw Error(`缺少触发事件 ${rule.id}`);
    const list = byKind.get(rule.on.kind) ?? [];
    list.push(rule);
    byKind.set(rule.on.kind, list);
  }
  const keyFor = (id: string, enemy?: string) => enemy === undefined ? id : `${id}@${enemy}`;
  const scoped=new Set(enemyStatuses);
  for(const rule of rules) if(rule.perEnemy && rule.when && 'status' in rule.when) scoped.add(rule.when.status);
  const stacks = (id: string, enemy?: string) => states.get(keyFor(id, enemy))?.reduce((n, s) => n + s.amount, 0) ?? 0;
  function previous(query: Query, enemies?:readonly string[]) {
    for (let node=history;node;node=node.prior) {
      const prior=node.event;
      if (matches(prior, query) && (!enemies || prior.enemies?.some(id=>enemies.includes(id)))) return prior;
    }
  }
  function test(condition: Condition, event: Event): Verdict {
    if ('all' in condition || 'any' in condition) {
      const all = 'all' in condition;
      const parts = all ? condition.all : condition.any;
      let result: Verdict = all ? 'yes' : 'no';
      for (const part of parts) {
        const value = test(part, event);
        if (value === (all ? 'no' : 'yes')) return value;
        if (value === 'unknown') result = value;
      }
      return result;
    }
    if ('not' in condition) {
      const value = test(condition.not, event);
      return value === 'unknown' ? value : value === 'yes' ? 'no' : 'yes';
    }
    if ('status' in condition) return stacks(condition.status) >= condition.atLeast ? 'yes' : 'no';
    if ('marks' in condition) {
      if (!event.inventory) return 'unknown';
      const count = condition.marks === '*' ? Object.values(event.inventory).reduce((n, v) => n + v, 0)
        : event.inventory[condition.marks] ?? 0;
      return count >= condition.atLeast ? 'yes' : 'no';
    }
    if ('event' in condition) return matches(event, condition.event) ? 'yes' : 'no';
    const prior = previous(condition.previous,condition.sameEnemy ? event.enemies : undefined);
    if (!prior) return 'no';
    if (condition.within === undefined) return 'yes';
    if (event.time === undefined || prior.time === undefined) return 'unknown';
    return event.time <= endsAt(prior.time,condition.within) ? 'yes' : 'no';
  }
  function grant(def: Stack, amount: number, time?: number) {
    const current = stacks(def.id);
    const end = def.seconds !== undefined && time !== undefined ? endsAt(time,def.seconds) : undefined;
    if (def.seconds !== undefined && time === undefined) uncertain.add(def.id);
    if (def.independent && def.mode === 'add') {
      const list = [...(states.get(def.id) ?? []), { amount: Math.min(def.max, amount), end }];
      let excess = current + Math.min(def.max, amount) - def.max;
      while (excess > 0) {
        const first = list[0];
        if (first.amount > excess) { list[0] = { ...first, amount: first.amount - excess }; break; }
        excess -= first.amount;
        list.shift();
      }
      states.set(def.id, list);
    } else {
      const next = def.mode === 'add' ? current + amount : def.mode === 'strongest' ? Math.max(amount, current)
        : def.mode === 'refresh' ? current || amount : amount;
      states.set(def.id, [{ amount: Math.min(def.max, next), end }]);
    }
    if (stacks(def.id) !== current) revision++;
  }
  /** 有时钟的回放只在跨时刻时清理到期状态，同一时刻的事件共享当前时间。 */
  function advance(time: number) {
    if (!Number.isFinite(time) || time < 0 || (lastTime !== undefined && time < lastTime)) throw Error('事件时间倒退或无效');
    if (time === lastTime) return;
    lastTime = time;
    for (const [id, list] of states) {
      const active = list.filter(s => s.end === undefined || s.end > time);
      if (active.length !== list.length) {
        if (observe) {
          let before = stacks(id);
          for (const item of list) if (item.end !== undefined && item.end <= time) {
            observe({ status: id, before, after: before - item.amount, cause: 'expire', time: item.end });
            before -= item.amount;
          }
        }
        states.set(id, active);
        revision++;
      }
    }
  }
  // 仅主动接入轴时钟时继承当前时刻。单条独立事件携带时间，不证明下一条也在该时刻。
  function dispatch(input: Event) {
    const queue = [clocked && input.time === undefined ? { ...input, time: lastTime } : input];
    for (let i = 0; i < queue.length; i++) {
      if (i >= 256) throw Error(`派生事件循环：${input.actor}/${input.kind}`);
      const event = queue[i];
      if (event.time !== undefined) advance(event.time);
      for (const rule of byKind.get(event.kind) ?? []) {
        if (!matches(event, rule.on)) continue;
        const limit = rule.limit, state = limits.get(rule.id)!;
        const required=rule.perEnemy && rule.when && 'status' in rule.when ? rule.when : undefined;
        let eligible=required && event.enemies?.filter(id=>stacks(required.status,id)>=required.atLeast);
        let verdict:Verdict = eligible ? eligible.length?'yes':'no' : rule.when ? test(rule.when, event) : 'yes';
        if(rule.targetsOnly) {
          eligible=[...new Set(eligible??event.enemies)];
          if(!eligible.length)verdict='no';
        }
        let reason = verdict !== 'yes' && rule.when && (observe || trace)
          ? conditionText(rule.when, event, test, stacks, previous) : undefined;
        let key: string | undefined;
        if (limit && verdict === 'yes') {
          const per = limit.oncePer;
          if (per && event[per] === undefined) { verdict = 'unknown'; reason = '缺少事件标识'; }
          else if (per) key = per === 'hit' ? `${event.cast}:${event.hit}` : String(event[per]);
          if ((key && state.keys.has(key)) || state.count >= (limit.maximum ?? Infinity)) {
            verdict = 'no'; reason = '次数限制';
          } else if(limit.cooldown&&limit.cooldownPerEnemy&&eligible) {
            const {time}=event,cd=limit.cooldown;
            if(time===undefined){verdict='unknown';reason='缺少冷却时间依据';}
            else {
              eligible=eligible.filter(id=>{
                const last=state.targets?.get(id);
                return last===undefined||time>=endsAt(last,cd);
              });
              if(!eligible.length){verdict='no';reason='冷却中';}
            }
          } else if (limit.cooldown && state.count) {
            if (state.last === undefined || event.time === undefined) { verdict = 'unknown'; reason = '缺少冷却时间依据'; }
            else if (event.time < endsAt(state.last,limit.cooldown)) { verdict = 'no'; reason = '冷却中'; }
          }
        }
        trace?.({ event, rule: rule.id, verdict, reason });
        if (verdict === 'unknown') uncertain.add(rule.id);
        if (verdict !== 'yes') {
          if (observe) for (const action of rule.actions) if ('grant' in action) {
            const status = action.grant.id, before = stacks(status);
            observe({ status, before, after: before, event: event.kind, rule: rule.id, time: event.time, cause: 'reject', reason });
          }
          continue;
        }
        if (key) state.keys.add(key);
        state.count++;
        state.last = event.time;
        if(limit?.cooldownPerEnemy&&limit.cooldown&&eligible)for(const id of eligible)(state.targets??=new Map()).set(id,event.time!);
        for (const action of rule.actions) {
          if ('grant' in action) {
            const amount = typeof action.amount === 'object' ? stacks(action.amount.from) : action.amount === 'event' ? event.count ?? 1 : action.amount;
            if (amount > 0) {
              const status = action.grant.id, before = observe ? stacks(status) : 0;
              if(!rule.targetsOnly)grant(action.grant, amount, event.time);
              // 事件限次和角色自身状态仍按一次命中处理。仅敌方乘区按受击实例单独计层与到期。
              if (rule.targetsOnly||scoped.has(status)) for (const enemy of eligible??event.enemies??[]) {
                grant({ ...action.grant, id: keyFor(status, enemy) }, amount, event.time);
              }
              observe?.({ status, before, after: stacks(status), event: event.kind, rule: rule.id, time: event.time, cause: 'grant' });
            }
          } else if ('consume' in action) {
            let left = action.count;
            const next: Instance[] = [];
            for (const item of states.get(action.consume) ?? []) {
              const take = Math.min(item.amount, left);
              left -= take;
              if (item.amount > take) next.push({ ...item, amount: item.amount - take });
            }
            if (left !== action.count) {
              const status = action.consume;
              observe?.({ status, before: stacks(status), after: stacks(status) - action.count + left,
                event: event.kind, rule: rule.id, time: event.time, cause: 'consume' });
              states.set(status, next);
              revision++;
            }
          } else if ('expireAfter' in action) {
            const active = states.get(action.expireAfter);
            if (!active?.length) continue;
            if (event.time === undefined) uncertain.add(rule.id);
            else for (const item of active) item.end ??= endsAt(event.time,action.seconds);
          } else if ('remove' in action) {
            const status = action.remove, before = observe ? stacks(status) : 0;
            if(eligible) for(const enemy of eligible) if(states.delete(keyFor(status,enemy))) revision++;
            if (states.delete(status)) revision++;
            if (before) observe?.({ status, before, after: 0, event: event.kind, rule: rule.id, time: event.time, cause: 'remove' });
          } else queue.push({ ...event, ...action.emit });
        }
      }
      history={event,prior:history};
    }
    return queue;
  }
  return {
    advance(time: number) { advance(time); clocked = true; },
    dispatch, stacks, test, uncertain,
    lastTrigger(id:string,enemy?:string) {
      const state=limits.get(id);
      return enemy===undefined?state?.last:state?.targets?.get(enemy);
    },
    /** 排轴自定义目标状态使用波次内的唯一实例，不跨波继承。 */
    forgetEnemies(enemies:readonly string[]) {
      for(const enemy of enemies) {
        for(const id of scoped)if(states.delete(keyFor(id,enemy)))revision++;
        for(const state of limits.values())state.targets?.delete(enemy);
      }
    },
    /** 独立计时的各批层数可能在不同时刻失效。返回绝对秒数，避免重复加上当前时钟。 */
    expirations(id:string,enemy?:string) {
      return (states.get(keyFor(id,enemy))??[]).flatMap(item=>item.end===undefined?[]:[item.end]);
    },
    remainingSeconds(id: string, enemy?: string) {
      const entries = states.get(keyFor(id, enemy));
      if (!entries?.length || lastTime === undefined) return null;
      const end = Math.min(...entries.map(item => item.end ?? Infinity));
      return Number.isFinite(end) ? Math.max(0, end - lastTime) : null;
    },
    get revision() { return revision; },
    grantCounts() {
      return JSON.stringify([...states].filter(([,list])=>list.length).map(([id])=>[id,stacks(id)]).sort());
    },
    /** 仅用于没有 previous、oncePer、maximum 的暴击授予规则。过冷却后可合并同态历史。 */
    grantKey() {
      const active=[...states].filter(([,items])=>items.length).sort(([a],[b])=>a<b?-1:a>b?1:0);
      const due=rules.map(rule=>{
        const limit=limits.get(rule.id),last=limit?.last,cd=rule.limit?.cooldown;
        if(cd&&rule.limit?.cooldownPerEnemy)return [...limit?.targets??[]].flatMap(([id,at])=>{
          const end=endsAt(at,cd);
          return end>(lastTime??0)?[[id,end]]:[];
        }).sort();
        const end=last!==undefined&&cd?endsAt(last,cd):0;
        return end>(lastTime??0)?end:0;
      });
      return JSON.stringify([active,due]);
    },
    clone: () => createBattle(rules, trace, observe, {states,limits,history,uncertain,lastTime,revision,clocked}, enemyStatuses),
  };
}
