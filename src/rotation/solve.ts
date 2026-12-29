import { ROTATION_TIME_LIMIT_MS, createRotationRunner, remainingEnemyHp, simulateRotation, type RotationRunner } from './engine';
import { delayedCast, restoreCast } from './replay';
import { contactSchedule, electricTiming, enhancedBoxing, frameMs, jointSchedule, petBranchTimes, petHealFrames, petShieldFrames, playerDuration, recoveryWindows, skillClock, splitUltimate, waterSchedule } from './contacts';
import { petEventFrames } from '../data/combatRules';
import { bladeDelays } from './petCombat';
import { heatContact, techniqueTiming } from '../combat/rules/petHits';
import { heatRoutes } from '../combat/rules/petProgram';
import { healingCast } from '../combat/formulas/healing';
import { isSummonHit } from '../combat/formulas/summons';
import { skillShield } from '../combat/rules/katalu';
import { MARK_CAP } from '../combat/rules/marks';
import type {
  RotationSegment, RotationSolution, RotationSolveInput, RotationSolveOutput, RotationSimulation,
} from './types';

const yieldTick = () => new Promise<void>(resolve => setTimeout(resolve, 0));

function candidateUsable(result: RotationSimulation): boolean {
  return result.completed === true;
}

function sortSolutions(a: RotationSolution, b: RotationSolution): number {
  if (a.killed !== b.killed) return a.killed ? -1 : 1;
  if (a.killed && b.killed) return a.killTimeMs - b.killTimeMs || a.totalDamage - b.totalDamage;
  return a.remainingHp - b.remainingHp || b.totalDamage - a.totalDamage || a.killTimeMs - b.killTimeMs;
}

function actionKey(action:RotationSegment) {
  return JSON.stringify({...action,id:undefined,parts:action.parts?.map(p=>({...p,id:undefined}))});
}

/** 倒推每段先支付再产出的最低起手库存，忽略超出库存上限的手填组合。 */
function openingMarks(action:RotationSegment) {
  const marks=new Map<string,number>();
  const parts=action.parts??[action];
  for(let i=parts.length-1;i>=0;i--){
    const {consume,produce}=parts[i];
    for(const [el,n] of Object.entries(produce))if(marks.has(el))marks.set(el,Math.max(0,marks.get(el)!-n));
    for(const [el,n] of Object.entries(consume))if(n>0){
      const need=(marks.get(el)??0)+n;
      if(need>MARK_CAP)return;
      marks.set(el,need);
    }
  }
  return [...marks].filter(([,n])=>n>0);
}

function simulateOrder(input: RotationSolveInput, pool: readonly RotationSegment[], order: string[]): RotationSimulation {
  const byId = new Map(pool.map(segment => [segment.id, segment]));
  const segments: RotationSegment[] = [];
  for (const id of order) {
    const segment = restoreCast(id,byId);
    if (!segment) throw Error(`无法恢复施放：${id}`);
    segments.push(segment);
  }
  const maxMs = input.maxMs ?? ROTATION_TIME_LIMIT_MS;
  return simulateRotation({
    segments, actors: input.actors, waves: input.waves, effects: input.effects, data: input.data,
    maxMs,
    collectRows: false, strict: true, signal: input.signal,
  });
}

function makeSolution(order: string[], segments: RotationSegment[], result: RotationSimulation): RotationSolution {
  // 保留整次施放供复算，只有写入可编辑输出轴时才展平。
  return {
    rank: 0, order, killTimeMs: result.killTimeMs, totalDamage: result.totalDamage,
    killed: result.killed, totalMs: result.killTimeMs,
    remainingHp: remainingEnemyHp(result.finalEnemies), segments,
  };
}

/** 自动模式：从 t=0 连续生成动作段（可重复施放同一动作，受冷却/能量约束），直到击杀或达到搜索上限。 */
async function solveAutoRotation(input: RotationSolveInput): Promise<RotationSolveOutput> {
  // 仅合并内容完全相同、只有施放编号不同的动作。资源、来源和延迟都保留在比较中。
  const unique=new Set<string>();
  const actions = (input.actions ?? []).filter(action => {
    if (!action.component.pickup && (action.chainMs ?? action.durationMs)<=0 && action.delayMs<=0) return false;
    const key=actionKey(action);
    if (unique.has(key)) return false;
    unique.add(key);
    return true;
  });
  if (!actions.length) return { solutions: [], evaluated: 0, reason: '当前队伍没有可供搜索的伤害动作。' };
  const byId = new Map(actions.map(action => [action.id, action]));
  const fastImpact=new Map<string,number[]>();
  const heatWaits=new Map<string,number[]>();
  const procTimes=new Map<string,number[]>();
  const surgeTimes=new Map<string,number[]>();
  type Trigger=Parameters<RotationRunner['triggerBoundary']>[1];
  const triggerTimes=new Map<string,Map<Trigger,number[]>>();
  const maple=input.actors.find(m=>m.heroId==='199008'&&(m.grade??0)>=2);
  const gift=input.effects.some(e=>e.kind==='abyss'&&e.presetId==='1020004');
  // 触发冷却可以在首击之前到期。把所属动作的施放、产印和独立状态帧一并作为候选偏移。
  const waitForTrigger=input.effects.some(e=>e.trigger?.cooldownMs);
  function eventTimes(owner:string,player:number,times:number[],cast?:number,offset=0){
    if(!waitForTrigger)return [...new Set(times)];
    const clock=skillClock(owner,player);
    const extra=clock?[clock.cast,clock.effect,clock.will,...clock.marks?.slice(1)??[],...clock.heals??[]]
      .filter((frame):frame is number=>typeof frame==='number').map(f=>frameMs(f+offset)):[];
    if(petHealFrames[owner])extra.push(...petHealFrames[owner].map(frameMs));
    if(petShieldFrames[owner]!==undefined)extra.push(frameMs(petShieldFrames[owner]));
    if(cast!==undefined)extra.push(cast);
    return [...new Set([...times,...extra])];
  }
  const impact=new Map(actions.map(a=>{
    const pet=a.kind==='星结合击' ? input.actors.find(actor=>actor.index===a.actor)?.jointPet?.part : undefined;
    const duration=pet ? Math.max(a.durationMs,pet.durationMs) : a.chainMs??a.durationMs;
    const parts=(a.parts??[a]).map(part=>({part}));
    if(a.component.nativeSkillId==='10800342'||a.component.nativeSkillId==='10800341'){
      const owner=a.component.nativeSkillId,timing=input.data.skills[owner];
      const arrow=electricTiming(a.component,timing);
      if(arrow&&duration===arrow.duration){
        const fast=electricTiming(a.component,timing,true)!;
        if(maple||gift){
          const offsets=new Map<Trigger,number[]>();
          if(maple)offsets.set('mapleBurst',[arrow.impact,fast.impact]);
          if(gift&&a.kind==='重击')offsets.set('starGift',[0]);
          triggerTimes.set(a.id,offsets);
        }
        if(owner==='10800342')fastImpact.set(a.id,eventTimes(owner,0,[fast.impact],undefined,fast.release));
        return [a.id,eventTimes(owner,0,[arrow.impact],undefined,arrow.release)];
      }
    }
    const bursts=a.source==='pet' && petEventFrames[a.skillId]?.bursts;
    if(bursts && bursts.length>1 && duration===playerDuration(input.data.skills[a.skillId],0)) {
      const times=bursts.flatMap((_,i)=>petBranchTimes(a.skillId,input.data.skills[a.skillId],i)!.flat());
      return [a.id,[...new Set(times)]];
    }
    if (a.component.nativeSkillId==='10700210'||a.component.block==='10400101:3') {
      const fast=contactSchedule(parts,input.data.skills,duration,true);
      if (fast) fastImpact.set(a.id,fast.events.map(e=>e.at));
    }
    if(a.component.nativeSkillId==='10100712' && input.data.skills['10100712']?.players?.[1]) {
      const fast=contactSchedule(enhancedBoxing(a.parts??[a]).map(part=>({part})),input.data.skills,playerDuration(input.data.skills['10100712'],1));
      if(fast)fastImpact.set(a.id,eventTimes(fast.owner,fast.player,fast.events.map(e=>e.at)));
    }
    if(a.component.block==='10800201:3' && input.data.skills['10800242']){
      const duration=playerDuration(input.data.skills['10800242'],0);
      const instant=waterSchedule(parts,input.data.skills,duration,42);
      fastImpact.set(a.id,instant?[...new Set(instant.events.map(e=>e.at))]:[duration]);
    }
    const delays=bladeDelays(parts[0].part,input.data.skills[a.skillId]);
    if (delays) {
      const {rounds,interval}=techniqueTiming(a.skillId,parts[0].part.component)!;
      return [a.id,Array.from({length:rounds},(_,r)=>delays.map(d=>duration+(r+1)*interval+d)).flat()];
    }
    if(a.component.key==='10800212:0' && a.component.nativeHits){
      const hits=a.component.nativeHits.map(([f])=>500+frameMs(f));
      if(maple)triggerTimes.set(a.id,new Map([['mapleBurst',hits]]));
      return [a.id,eventTimes(a.skillId,0,hits,500)];
    }
    const split=a.kind==='星决技'?splitUltimate(a.skillId,parts,input.data.skills[a.skillId],duration):undefined;
    const body=a.component.mapleField?parts.filter(p=>p.part.component.key!==a.component.mapleField!.key):
      a.component.nativeSkillId==='10800342'?parts.filter(p=>p.part.component.category!=='闪电球'):parts;
    const schedule=pet ? jointSchedule([...parts,{part:pet}],input.data.skills,duration) : split??contactSchedule(body,input.data.skills,duration);
    if((pet||a.source==='pet')&&input.actors.find(m=>m.index===a.actor)?.petCombat?.factors.some(f=>/^53206[234]$/.test(f.id))){
      surgeTimes.set(a.id,[...new Set(schedule?schedule.events.filter(e=>!pet||e.index===parts.length).map(e=>e.at):[duration])]);
    }
    if((pet||a.source==='pet')&&input.actors.find(m=>m.index===a.actor)?.petCombat?.traits.some(t=>t.id==='5101515')){
      procTimes.set(a.id,schedule?schedule.events.filter(e=>!pet||e.index===parts.length).map(e=>e.at):[duration]);
    }
    if((pet||a.source==='pet')&&input.actors.find(m=>m.index===a.actor)?.petCombat?.traits.some(t=>t.id==='5101604')){
      const stops=pet&&schedule?[pet.durationMs,...recoveryWindows(schedule,input.data.skills[a.skillId].fps)
        .map(w=>w.start).filter(t=>t<pet.durationMs)]:[duration+parts.slice(1).reduce((n,p)=>n+p.part.delayMs,0)];
      procTimes.set(a.id,stops);
    }
    if(a.source==='hero'&&a.kind!=='星结合击'){
      const actor=input.actors.find(m=>m.index===a.actor),hero=actor?.heroId;
      const first=body[0].part.component,kind=a.kind??first.category;
      const clock=schedule&&skillClock(schedule.owner,schedule.player);
      const offsets=new Map<Trigger,number[]>();
      if(gift&&kind==='重击')offsets.set('starGift',[0]);
      const direct=({part}:typeof body[number])=>part.component.type==='normal'&&part.component.hits>0&&!part.component.secondary&&!isSummonHit(part.component);
      const hits=()=>schedule?[...new Set(schedule.events.filter(e=>body[e.index]&&direct(body[e.index])).map(e=>e.at))]:[duration];
      if(hero==='107003'){
        if((actor?.grade??0)>=4&&body.some(direct))offsets.set('abby',hits());
        if((actor?.grade??0)>=2&&body.some(({part:p})=>p.component.type==='overload'&&p.consume[p.component.element]))
          offsets.set('overload',[schedule?.paidAt??schedule?.events[schedule.events.length-1].at??duration]);
      }
      if(hero==='109002'&&first.block==='10900201:3')offsets.set('spear',[schedule?.owner==='10900241'&&schedule.player>0?0:schedule?.events[0].at??duration]);
      if(hero==='108005'&&skillShield(first,true))offsets.set('shield',[clock?.effect===undefined?schedule?.events[0].at??duration:frameMs(clock.effect)]);
      if(actor?.buffs?.energySoul?.id==='1901150'&&body.some(({part})=>healingCast(a.skillId,kind,part.component)))
        offsets.set('1901150',[Math.min(schedule?.events[0].at??duration,clock?frameMs(clock.cast):Infinity,split?.cast??Infinity)]);
      if(maple&&body.some(direct))offsets.set('mapleBurst',[...hits(),...fastImpact.get(a.id)??[]]);
      if(offsets.size)triggerTimes.set(a.id,offsets);
    }
    const heat=a.source==='pet'&&heatRoutes[a.skillId];
    if(heat && input.actors.find(actor=>actor.index===a.actor)?.petCombat?.traits.some(t=>t.id==='520168')) {
      const check=Math.round(heat.check*1000/60);
      const times=schedule?.events.map(e=>e.at)??[duration];
      heatWaits.set(a.id,[40000-check,...times.flatMap(at=>[20000-at,40000-at])]);
      // 跨越敌方减伤截止时，同一末段还要尝试子动作的命中时点。
      const hot=schedule?.events.map(e=>heatContact(a.skillId,{...body[e.index].part.component,element:'火'},e.hit)??e.at)??[];
      return [a.id,[...new Set([...times,...hot])]];
    }
    if(schedule?.owner==='19900813')return [a.id,eventTimes(schedule.owner,schedule.player,[...schedule.events.map(e=>e.at),...Array.from({length:10},(_,i)=>3183+i*1000)],0)];
    const pulse=a.source==='pet' && techniqueTiming(a.skillId,parts[0].part.component);
    if(pulse && pulse.immediate)return [a.id,Array.from({length:pulse.rounds},(_,i)=>(schedule?.events[0].at??duration)+i*pulse.interval)];
    const opening=schedule&&['10900113','19900343','10900212','10100812','50076601','19900810','19900849','19900812'].includes(schedule.owner);
    const cast=opening?schedule.charge:schedule&&'cast' in schedule?Number(schedule.cast):undefined;
    return [a.id,schedule ? eventTimes(schedule.owner,schedule.player,schedule.events.map(e=>e.at),cast) : [duration]];
  }));
  const beamWidth = Math.max(4, Math.min(64, input.beamWidth ?? 24));
  const spenders=actions.filter(a=>a.energyCost||(a.parts??[a]).some(p=>Object.values(p.consume).some(Boolean)));
  const goals=new Map<string,{action:RotationSegment;marks:[string,number][]}>();
  for(const action of spenders){
    const marks=openingMarks(action);
    if(!marks||(!marks.length&&!action.energyCost))continue;
    const key=JSON.stringify([action.energyCost&&[action.actor,action.energyPool??action.source,action.energyCost],marks]);
    if(!goals.has(key))goals.set(key,{action,marks});
  }
  const maxResults = Math.max(1, input.maxResults ?? 50);
  let evaluated = 0;
  let lastReason = '';
  let bestKill = Infinity;
  type BeamItem = { order: string[]; runner: RotationRunner; score: number; key: string; deferred?:boolean; tail?:RotationSimulation };
  const found: { order: string[]; killTimeMs: number }[] = [];
  const unfinished: { order: string[]; damage: number; timeMs: number }[] = [];
  let lastYield = performance.now();
  const runnerInput = {
    ...input, segments: [] as RotationSegment[], collectRows: false, strict: true,
    maxMs: input.maxMs ?? ROTATION_TIME_LIMIT_MS,
  };
  let beam: BeamItem[] = [{
    order: [], runner: createRotationRunner(runnerInput), score: 0, key: '',
  }];

  // 不限制连续施放次数：一直生成到击杀或 10 分钟时限；只有所有动作都无法再推进时间时才结束。
  for (let depth = 1; ; depth++) {
    input.signal?.throwIfAborted();
    const expanded: BeamItem[] = [];
    const seen = new Set<string>();
    for (const item of beam) {
      if (bestKill !== Infinity && item.runner.earliestMs >= bestKill) continue;
      // 召唤和持续伤害可自行完成击杀，不能为推进时钟在输出轴尾部凭空添一次施放。
      const tail = item.tail ?? (item.runner.canFinishWithPendingAttacks() || !found.length && item.runner.hasStackedDamage ? item.runner.clone().finish() : undefined);
      if (!item.tail && tail?.killed) {
        found.push({order:item.order, killTimeMs:tail.killTimeMs});
        bestKill = Math.min(bestKill,tail.killTimeMs);
      }
      let extended = false;
      const limit=Math.min(bestKill,item.runner.maxMs);
      const candidates:RotationSegment[]=[];
      const waits=new Map<string,number|undefined>();
      const previews=new Map<number,{runner:RotationRunner;immediate:RotationRunner;ends:number[];waves:number[];income?:ReturnType<RotationRunner['incomeEvents']>}>();
      for (const action of actions) {
        if (action.component.pickup && !item.runner.canPickup(action)) continue;
        if (action.component.pickup || action.kind==='星携技' || action.source==='idle') {
          candidates.push(action);
          continue;
        }
        let preview=previews.get(action.actor);
        if (!preview) {
          const {runner,immediate}=item.runner.previewActor(action);
          preview={runner,immediate,ends:runner.effectBoundaries(limit),waves:runner.waveStarts(limit)};
          previews.set(action.actor,preview);
        }
        const {runner,ends}=preview;
        // 不等待的分支仍走原始执行器，保留提前衔接和星携本身击杀的机会。
        if (runner.done || runner.timeMs>=limit) { candidates.push(action); continue; }
        const delays=new Set<number>();
        let ready=Math.max(runner.nextStart(action),runner.timeMs+action.delayMs);
        if (action.kind==='星结合击' && !runner.canJointStrike(action.actor)) {
          const wait=runner.jointWait(action.actor,limit);
          // 等待预览已结完后摇；原始分支可能在衔接窗内就能合击，或靠切人星携击杀。
          if(item.runner!==runner || wait!==undefined && wait<=action.delayMs)candidates.push(action);
          if(wait===undefined)continue;
          if(wait>action.delayMs)delays.add(wait);
          ready=Math.max(ready,runner.timeMs+wait);
        } else candidates.push(action);
        // 换波约束作用于起手；不能用命中偏移把起手反算到上一波。
        for(const at of preview.waves)if(at>ready)delays.add(Math.ceil(at-runner.timeMs));
        if(runner.pendingAttacks && (action.component.spiritMoves||action.component.mapleField||action.component.key==='10800212:0')){
          for(const at of runner.replacementTimes(action,ready,limit))delays.add(Math.ceil(at-runner.timeMs));
        }
        for(const at of heatWaits.get(action.id)??[])if(at>ready&&at<limit)delays.add(at-runner.timeMs);
        // 稳健从首次正时间更新起每十秒检查，按下一毫秒估算。
        for(const offset of surgeTimes.get(action.id)??[]){
          const due=Math.ceil((ready+offset)/10000)*10000+1;
          if(due<=limit)delays.add(due-offset-runner.timeMs);
        }
        if(action.source==='pet'||procTimes.has(action.id))for(const {due} of runner.petCooldowns(action.actor)){
          for(const at of procTimes.get(action.id)??[Math.max(...impact.get(action.id)!)])
            if(due<=limit&&due-at>ready)delays.add(Math.ceil(due-at-runner.timeMs));
        }
        if(action.source==='pet' && petEventFrames[action.skillId]?.reset) {
          const cleared=Math.floor(runner.starReset(action.actor)/20000);
          for(const at of [(cleared+1)*20000,(cleared+2)*20000])if(at>ready&&at<limit)delays.add(at-runner.timeMs);
        }
        if (action.energyCost) {
          const key=`${action.actor}:${action.energyPool??action.source}:${action.energyCost}:${action.delayMs}`;
          if (!waits.has(key)) waits.set(key,runner.energyWait(action,limit));
          const wait=waits.get(key);
          if (wait && runner.timeMs+wait>ready) delays.add(wait);
        }
        const income=runner.incomeWait(action,limit,()=>preview.income??=runner.incomeEvents(limit));
        if (income && runner.timeMs+income>ready) delays.add(income);
        // 仅对能触发该规则的动作反算。授盾、起手回能与逐击回能的检查帧不同。
        for(const [trigger,offsets] of triggerTimes.get(action.id)??[]){
          const due=runner.triggerBoundary(action.actor,trigger);
          if(!due||due<=ready||due>limit)continue;
          for(const at of offsets)if(due-at>ready)delays.add(Math.ceil(due-at-runner.timeMs));
        }
        // 后一击也可能恰好越过减伤边界；等到第一击才出狂暴会浪费前面的伤害。
        for (const end of ends) if (end<=limit) {
          const accelerated=fastImpact.has(action.id) && (runner.hasFastHeavy(action.actor)||runner.hasBoxing(action.actor)||runner.waterChargeUntil(action.actor)>ready);
          const times=accelerated ? fastImpact.get(action.id)! : impact.get(action.id)!;
          for (const at of accelerated && action.component.block==='10800201:3'?[...times,...impact.get(action.id)!]:times) {
            const delay=Math.ceil(end-runner.timeMs-at);
            if (delay>0 && runner.timeMs+delay>ready) delays.add(delay);
          }
        }
        for (const delay of delays) candidates.push(delayedCast(action,delay));
      }
      for (const action of candidates) {
        input.signal?.throwIfAborted();
        const beforeTime = item.runner.earliestMs;
        // 自动星携和切换本身可能击杀，手动星携、拾取与空闲也有独立规则。只复用完整且可继续的行前状态。
        const preview=action.component.pickup||action.kind==='星携技'||action.source==='idle'?undefined:previews.get(action.actor);
        const prepared=preview&&action.delayMs>0&&!preview.runner.done&&preview.runner.timeMs<preview.runner.maxMs
          ?preview.runner:preview?.immediate;
        const runner = (prepared??item.runner).clone();
        const outcome = runner.step(action);
        evaluated++;
        if (outcome.ok && (runner.earliestMs > beforeTime || action.component.pickup && runner.timeMs > 0)) {
          extended = true;
          const order = [...item.order, action.id];
          const key = `${item.key}|${action.id}`;
          if (runner.killed) {
            if (tail?.killed && runner.killTimeMs === tail.killTimeMs && runner.actions === item.runner.actions) continue;
            found.push({ order, killTimeMs: runner.killTimeMs });
            if (runner.killTimeMs < bestKill) bestKill = runner.killTimeMs;
          } else if (runner.earliestMs>=runner.maxMs && !found.length) {
            unfinished.push({order,damage:runner.totalDamage,timeMs:runner.maxMs});
          } else if (!runner.done && !seen.has(key)) {
            seen.add(key);
            // 同一施放深度可能差几十秒，按实际耗时（含切换、波次与等冷却）比较有效伤害率。
            expanded.push({ order, runner, score: runner.totalDamage / runner.earliestMs, key,
              deferred:runner.pendingAttacks && (depth===1 || !item.runner.pendingAttacks || runner.totalDamage===item.runner.totalDamage) });
          }
        } else if (runner.invalidReason) {
          lastReason = runner.invalidReason;
        }
        if (evaluated % 16 === 0 && performance.now() - lastYield >= 16) {
          input.onProgress?.(`正在连续生成最短击杀轴 · 已评估 ${evaluated.toLocaleString('zh-CN')} 个动作序列`);
          await yieldTick();
          lastYield = performance.now();
          input.signal?.throwIfAborted();
        }
      }
      if (item.order.length && !found.length && (!extended || tail?.completed && tail.totalDamage>item.runner.totalDamage)) {
        // 后继可能重召或替换旧层。即使还能扩展，也保留已经复算过的停手结果。
        const result=tail ?? (item.runner.pendingAttacks || item.runner.timeMs>limit ? item.runner.finish() : undefined);
        unfinished.push({ order: item.order, damage: result?.totalDamage ?? item.runner.totalDamage, timeMs: result?.killTimeMs ?? item.runner.timeMs });
      }
    }
    if (!expanded.length) break;
    expanded.sort((a, b) => b.score - a.score || a.runner.earliestMs - b.runner.earliestMs || a.key.localeCompare(b.key));
    // 连续生成越往后越收紧束宽，保证能一直算到击杀或时限而不会指数爆炸。
    const keep = depth <= 32 ? beamWidth : depth <= 80 ? Math.max(4, Math.ceil(beamWidth / 2)) : Math.max(2, Math.ceil(beamWidth / 4));
    beam = expanded.slice(0, keep);
    // 另留一条本层累计伤害最高的分支，避免只看短时爆发而失去能在时限内完成的长动作。
    const mostDamage = expanded.reduce((a, b) => a.runner.totalDamage >= b.runner.totalDamage ? a : b);
    if (!beam.includes(mostDamage)) beam[beam.length - 1] = mostDamage;
    // 同层的高伤前缀可能都缺同一笔费用。只为它们无法支付的动作留少量不同前缀，
    // 先挑速率最高者，避免大量同质产印动作挤掉前面的速攻分支。
    if(expanded.length>keep&&spenders.length&&depth<=32){
      const capacity=keep+(depth<=3?3:1);
      for(const spend of spenders){
        if(beam.some(b=>b.runner.canFund(spend)))continue;
        const prefix=expanded.find(b=>b.runner.earliestMs<bestKill&&b.runner.canFund(spend));
        if(prefix)beam.push(prefix);
        if(beam.length>=capacity)break;
      }
      // 第一笔收入可能仍不够支付。初期为更接近付款的分支保留余位，不挤掉可直接施放的分支。
      if(depth<=6&&beam.length<capacity)for(const {action,marks} of goals.values()){
        let gap=Math.min(...beam.map(b=>b.runner.fundingGap(action,marks)));
        if(!gap)continue;
        let prefix:BeamItem|undefined;
        for(const option of expanded){
          if(option.runner.earliestMs>=bestKill)continue;
          const next=option.runner.fundingGap(action,marks);
          if(next<gap){gap=next;prefix=option;}
          if(!gap)break;
        }
        if(prefix)beam.push(prefix);
        if(beam.length>=capacity)break;
      }
    }
    // 即时伤害为零的风刃、法阵等可能在下一击前就自行击杀。首层逐个检查；
    // 深层同一动作只复算被淘汰分支中评分最高的一条，不给每个前缀重放整段召唤。
    const checked=new Set<string>();
    let continuation:BeamItem|undefined;
    for (const item of expanded) {
      if (!item.deferred || item.runner.earliestMs>=bestKill || beam.includes(item)) continue;
      const id=item.order[item.order.length-1];
      if (checked.has(id)) continue;
      checked.add(id);
      input.signal?.throwIfAborted();
      // 在副本上计算停手结果，原分支仍可在首轮周期命中时接合击或切人。
      const result=item.runner.clone().finish();
      evaluated++;
      if (result.completed && result.totalDamage>item.runner.totalDamage &&
          (!continuation?.tail || result.totalDamage>continuation.tail.totalDamage ||
          (result.totalDamage===continuation.tail.totalDamage && result.killTimeMs<continuation.tail.killTimeMs))) {
        continuation=item;
        item.tail=result;
      }
      if (result.completed && result.killed) {
        found.push({order:item.order,killTimeMs:result.killTimeMs});
        bestKill=Math.min(bestKill,result.killTimeMs);
      } else if (result.completed && !found.length && result.totalDamage>item.runner.totalDamage) {
        unfinished.push({order:item.order,damage:result.totalDamage,timeMs:result.killTimeMs});
      }
      if (performance.now()-lastYield>=16) {await yieldTick();lastYield=performance.now();}
    }
    // 最多额外保留一个已验证的周期分支，不挤掉原先保留的速攻和高总伤候选。
    if (continuation && continuation.runner.earliestMs<bestKill) beam.push(continuation);
    if (depth === 1 || performance.now() - lastYield >= 16) {
      input.onProgress?.(`已连续生成 ${depth} 个动作 · 保留 ${beam.length} 个候选 · 找到 ${found.length} 个击杀轴`);
      await yieldTick();
      lastYield = performance.now();
    }
    if (bestKill !== Infinity && beam.every(item => item.runner.earliestMs >= bestKill)) break;
  }

  const picked = found.length ? found.sort((a, b) => a.killTimeMs - b.killTimeMs)
    : unfinished.sort((a, b) => b.damage - a.damage || a.timeMs - b.timeMs);
  // 在短轴前列尝试邻位互换。只接纳完整重放成功的改进，末击之后不写入多余动作。
  const tried=new Set(picked.map(p=>p.order.join('|')));
  for (const seed of picked.slice(0,3)) {
    if (seed.order.length>24) continue;
    for (let i=1;i<seed.order.length;i++) {
      input.signal?.throwIfAborted();
      const order=seed.order.slice();
      [order[i-1],order[i]]=[order[i],order[i-1]];
      const key=order.join('|');
      if (tried.has(key)) continue;
      tried.add(key);
      const runner=createRotationRunner(runnerInput);
      for (const [j,id] of order.entries()) {
        const outcome=runner.step(restoreCast(id,byId)!);
        evaluated++;
        if (!outcome.ok) break;
        if (runner.killed) {order.length=j+1;break;}
      }
      const result=runner.finish();
      if (result.completed && result.killed && result.killTimeMs<bestKill) {
        bestKill=result.killTimeMs;
        found.push({order,killTimeMs:bestKill});
      } else if(result.completed && !result.killed && !found.length && result.totalDamage>unfinished[0].damage) {
        unfinished.unshift({order,damage:result.totalDamage,timeMs:result.killTimeMs});
      }
      if (performance.now()-lastYield>=16) {await yieldTick();lastYield=performance.now();}
    }
  }
  if (found.length) found.sort((a,b)=>a.killTimeMs-b.killTimeMs);
  const solutions: RotationSolution[] = [];
  const seenSolutions = new Set<string>();
  for (const item of found.length?found:picked) {
    input.signal?.throwIfAborted();
    const ordered = item.order.map(id => restoreCast(id,byId)).filter((segment): segment is RotationSegment => !!segment);
    if (ordered.length !== item.order.length) continue;
    const key = item.order.join('|');
    if (seenSolutions.has(key)) continue;
    const result = simulateOrder(input, actions, item.order);
    evaluated++;
    if (!candidateUsable(result)) { lastReason = result.invalidReason ?? ''; continue; }
    seenSolutions.add(key);
    solutions.push(makeSolution(item.order, ordered, result));
    if (solutions.length >= maxResults) break;
    if (evaluated % 8 === 0) {
      input.onProgress?.(`正在复算击杀时间 · 已评估 ${evaluated.toLocaleString('zh-CN')} 个`);
      await yieldTick();
      input.signal?.throwIfAborted();
    }
  }
  solutions.sort(sortSolutions);
  const limited = solutions.slice(0, maxResults).map((solution, index) => ({ ...solution, rank: index + 1 }));
  const limitMs = input.maxMs ?? ROTATION_TIME_LIMIT_MS;
  const limitText = limitMs % 60_000 === 0 ? `${limitMs / 60_000} 分钟` : `${Math.max(1, Math.round(limitMs / 1000))} 秒`;
  return {
    solutions: limited,
    evaluated,
    reason: limited.length
      ? limited.some(solution => solution.killed)
        ? `从 ${actions.length} 个可用动作连续生成了 ${evaluated.toLocaleString('zh-CN')} 个动作序列，前 ${limited.length} 个按击杀时间排序。`
        : `在 ${limitText}时限内未能击杀全部敌人，返回 ${limited.length} 个未击杀候选，按剩余生命与总伤害比较。`
      : `没有找到可用的击杀轴${lastReason ? `：${lastReason}` : ''}`,
  };
}

/** 在已有输出轴的段集合上搜索顺序排列；自动模式则从当前队伍动作池连续生成完整输出轴。 */
export async function solveRotation(input: RotationSolveInput): Promise<RotationSolveOutput> {
  input.signal?.throwIfAborted();
  if (!input.waves.some(wave => wave.enemies.some(enemy => enemy.hp > 0))) return { solutions: [], evaluated: 0, reason: '没有存活的敌人。' };
  if (input.auto) return solveAutoRotation(input);
  const segments = input.segments;
  if (!segments.length) return { solutions: [], evaluated: 0, reason: '输出轴为空，无法搜索排轴。' };
  if (segments.length > 18) {
    return { solutions: [], evaluated: 0, reason: `输出轴包含 ${segments.length} 段，超过排轴搜索上限 18 段。` };
  }
  const beamWidth = Math.max(8, Math.min(160, input.beamWidth ?? 64));
  const maxResults = Math.max(1, input.maxResults ?? 50);
  const total = segments.length;
  // 把完整施放内容预先编为小整数，避免同一动作不同面板、时长或费用相互覆盖。
  const classes=new Map<string,number>();
  const byId=new Map(segments.map(segment=>{
    const key=actionKey(segment);
    if(!classes.has(key))classes.set(key,classes.size);
    return [segment.id,classes.get(key)!];
  }));
  // 相同施放只枚举一次。用多重集合的不同排列数限定穷举规模，六段以内最多 720 种。
  const counts=new Map<number,number>();
  let permutations=1;
  for(const [i,segment] of segments.entries()){
    const key=byId.get(segment.id)!;
    const n=(counts.get(key)??0)+1;
    counts.set(key,n);
    permutations=Math.round(permutations*(i+1)/n);
    if(permutations>720)break;
  }
  const exhaustive=permutations<=720;
  let evaluated = 0;
  type BeamItem = { order: string[]; mask: number; runner:RotationRunner };
  let beam: BeamItem[] = [{ order: [], mask: 0,runner:createRotationRunner({...input,segments:[],strict:true,collectRows:false}) }];
  let lastReason = '';
  for (let depth = 0; depth < total; depth++) {
    input.signal?.throwIfAborted();
    const expanded: BeamItem[] = [];
    for (const item of beam) {
      const used=new Set<number>();
      for (let i = 0; i < total; i++) {
        if (item.mask & (1 << i)) continue;
        const key=byId.get(segments[i].id)!;
        if(used.has(key))continue;
        used.add(key);
        const order = [...item.order, segments[i].id];
        // 未排完的前缀保留后继选择；提前 finish 会把后摇与周期结算到末尾再参与排序。
        const runner=item.runner.clone();
        if (!runner.done) runner.step(segments[i]);
        evaluated++;
        if(depth+1===total)runner.finish();
        if (!runner.valid) { lastReason = runner.invalidReason ?? ''; continue; }
        expanded.push({ order, mask: item.mask | (1 << i),runner });
        if (evaluated % 24 === 0) {
          input.onProgress?.(`正在搜索排轴候选 · 已评估 ${evaluated.toLocaleString('zh-CN')} 个`);
          await yieldTick();
          input.signal?.throwIfAborted();
        }
      }
    }
    if (!expanded.length) {
      return { solutions: [], evaluated, reason: `没有满足印记、能量与时间约束的排轴方案${lastReason ? `：${lastReason}` : ''}` };
    }
    const final=depth+1===total;
    if(final||!exhaustive)expanded.sort(({runner:a},{runner:b})=>{
      if(a.killed!==b.killed)return a.killed?-1:1;
      if(a.killed)return a.killTimeMs-b.killTimeMs;
      if(final)return a.remainingHp()-b.remainingHp()||b.totalDamage-a.totalDamage||a.killTimeMs-b.killTimeMs;
      return b.totalDamage-a.totalDamage||a.earliestMs-b.earliestMs;
    });
    beam=final?expanded.slice(0,maxResults):exhaustive?expanded:expanded.slice(0,beamWidth);
    input.onProgress?.(`已排 ${depth + 1}/${total} 段，保留 ${beam.length} 个候选`);
    await yieldTick();
  }
  const solutions: RotationSolution[] = [];
  for (const item of beam) {
    if (item.order.length !== total) continue;
    const result = simulateOrder(input, segments, item.order);
    evaluated++;
    if (!candidateUsable(result)) { lastReason = result.invalidReason ?? ''; continue; }
    const ordered = item.order.map(id => segments.find(segment => segment.id === id)!);
    solutions.push(makeSolution(item.order, ordered, result));
    if (evaluated % 8 === 0) {
      input.onProgress?.(`正在复算击杀时间 · 已评估 ${evaluated.toLocaleString('zh-CN')} 个`);
      await yieldTick();
      input.signal?.throwIfAborted();
    }
  }
  solutions.sort(sortSolutions);
  const limited = solutions.slice(0, maxResults).map((solution, index) => ({ ...solution, rank: index + 1 }));
  return {
    solutions: limited,
    evaluated,
    reason: limited.length
      ? `按当前输出轴的段集合搜索了 ${evaluated.toLocaleString('zh-CN')} 个排列，前 ${limited.length} 个按击杀时间排序。`
      : `没有可用的排轴结果${lastReason ? `：${lastReason}` : ''}`,
  };
}
