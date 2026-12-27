import {createHash} from 'node:crypto';
import {sourceTables} from './mechanism-source.mjs';
import {combatSource} from './combat-source.mjs';

// 与正文锁分开。按技能和机制保存摘要，保留播放器、槽位、父路径和先后次序。
// 跨页引用的行号和内存位置会随重新导出变化；资源身份看引用路径和元素编号。
function category(kind,path,type) {
  if(kind==='track'||path.endsWith('.hide')||/TrackGroup|TrackControl|BehaviorlineControl/.test(type))return '轨道';
  if(/Bullet|Shoot|\.get_bullet/.test(type+path))return '弹道';
  if(/Trigger|triggerEffect/.test(type+path))return '触发器';
  if(/ConsumePack|injectElementDataList_[12]/.test(type+path))return '消费分支';
  if(/Summon|summon/.test(type+path))return '召唤';
  if(/EventBridge|InputIgnore|SwitchSkill/.test(type))return '衔接与切换';
  if(/ChangeProperty|LayerControl|StackElement|SpElement/.test(type))return '属性与资源';
  if(kind==='ref'||kind==='link')return '引用';
  if(kind==='values'||/InjectTo|DamageElement|BuffElement|FormulaParams/.test(type))return '判定与参数';
}
export function mechanismLock(rows,skills) {
  const groups=new Map(),bullets=new Map(),projectiles=new Map();
  function add(key,data){
    if(!groups.has(key))groups.set(key,createHash('sha256'));
    groups.get(key).update(data).update('\n');
  }
  let count=0;
  for(const [kind,source,id,path,state,type,,text] of rows){
    count++;
    if(source!=='bullet'&&(source!=='skill'||!skills.has(id)))continue;
    if(!['track','ref','link','object','values'].includes(kind))continue;
    const group=source==='bullet'?'弹道':state==='OK'?category(kind,path,type):'解析状态';
    if(!group)continue;
    const value=(text??'').split(';').filter(field=>!/^(?:get_)?(?:pointerOffset|bodySize|behaviorIndexStr|behaviorIndex|groupGuid)=/.test(field)).join(';');
    const data=JSON.stringify([kind,path,state,type,value]);
    if(source==='bullet'){
      if(!projectiles.has(id))projectiles.set(id,[]);
      projectiles.get(id).push(data);
    }else{
      add(`${id}:${group}`,data);
      if(group==='弹道')for(const [,bullet] of value.matchAll(/(?:^|;)(?:get_)?bulletId=(\d+)/g)){
        if(!bullets.has(bullet))bullets.set(bullet,new Set());
        bullets.get(bullet).add(id);
      }
    }
  }
  for(const [bullet,owners] of bullets)for(const id of owners)for(const data of projectiles.get(bullet)??[])add(`${id}:弹道`,bullet+':'+data);
  const entries={};
  for(const [key,hash] of [...groups].sort(([a],[b])=>a.localeCompare(b,'en'))){
    const [id,name]=key.split(':');
    (entries[id]??={})[name]=hash.digest('base64url').slice(0,22);
  }
  return {count,entries};
}

export function readMechanismLock(dir,batch){
  const ids=new Set(Object.keys(batch['hero-skills']));
  const skills=new Set(Object.keys(batch.rotation.joint.skills).concat(Object.keys(batch.rotation.petTechniques)));
  for(const [id,[,parent]] of Object.entries(batch['hero-skill-tree'].skills)){
    if(ids.has(id.slice(0,6))||ids.has(String(parent).slice(0,6))||id.startsWith('48'))skills.add(id);
  }
  const {count,entries}=mechanismLock(sourceTables(dir).rows('precision-data'),skills);
  if(count!==combatSource.precisionRows||!Object.keys(entries).length)throw Error(`原始轨道索引异常 ${count}`);
  return {digest:combatSource.digest,entries};
}

export function formatMechanismLock({digest,entries}){
  return `{"digest":"${digest}","entries":{\n${Object.entries(entries).map(([id,row])=>`  "${id}":${JSON.stringify(row)}`).join(',\n')}\n}}\n`;
}
