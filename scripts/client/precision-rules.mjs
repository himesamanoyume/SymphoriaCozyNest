import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const sha = data => createHash('sha256').update(data).digest('hex');
const fields = text => Object.fromEntries(text.split(';').map(pair => pair.split('=')));
// 属性编号、计算方式、公式。只接受同一元素的独立查找结果和对应等级覆盖。
const properties = {
  101014142:[21,1,5], 107003263:[22,1,5], 112001272:[1,2,3],
  107002294:[3,2,3], 107002297:[3,2,3], 108002235:[3,2,3],
  199001049:[1,2,3], 199002266:[1,2,3], 480122004:[22,1,5],
  108002012:[7,1,5], 111001577:[222,1,5],
  107002266:[55,1,2063], 107002267:[53,1,2063], 107002284:[55,1,2063], 107002285:[53,1,2063],
  108002158:[7,1,2063], 108002118:[8,1,2063], 480066002:[8,1,2063],
  101014153:[0,1,2061], 101014154:[0,1,2061],
};

export function compilePrecision(dir, pages, rows, timings, elementRows) {
  const recovery = readFileSync(join(dir,'recovery.json'));
  const digest = sha(recovery);
  assert.equal(digest,'809233eeefff567656786e9e7e2a34808c33aace81262867bb1858b316337de8','需要核验过的恢复副本');
  const files = JSON.parse(recovery).files;
  for (const [file,record] of Object.entries(files)) {
    if (!file.includes('-precision-data-')) assert.equal(sha(readFileSync(join(dir,file))),record.sha256,file);
  }
  const formulas = new Map(rows('elementFormula').map(([id,...row]) => [id,row.find(s=>s.startsWith('get_functionOutput='))?.slice(19)]));
  for (const [id,expr] of Object.entries({3:'A/10000',5:'A',2061:'F_MIN(B,(source.MASTERY[4]*A)/10000+H)',
    2063:'F_MIN(B,(source.MAXHP[4]*A)/10000+H)',107205:'source.CONSUME_PACK_ELEMENT_COUNT [M]*source.ATK[0]*A/10000'})) {
    assert.equal(formulas.get(id),expr,`效果公式变化 ${id}`);
  }
  const profiles = {}, marks = {}, contacts = {}, owners = new Map();
  for (const [,skill,el,lv,,state,params] of elementRows) {
    if (state!=='OK') continue;
    if (!owners.has(skill)) owners.set(skill,new Set());
    owners.get(skill).add(+el);
    if (!properties[el]) continue;
    const profile = profiles[el] ??= { levels:{} };
    const {1:a,2:b,7:g,8:h} = fields(params);
    assert.equal(g,'10000');
    const values = b === undefined ? [+a] : [+a,+b,+h];
    assert(values.every(Number.isSafeInteger));
    if (profile.levels[lv]) assert.deepEqual(profile.levels[lv],values);
    profile.levels[lv] = values;
  }

  // row:N 引用的是原始数据行（不含表头），跨分页也不重置。只采集直连的注入行为，
  // 不把弹道出生、表现特效、资源预载、嵌套触发器计为直接命中。
  const resolved = new Map(), candidates = new Map(), excluded = new Set();
  const variants = new Map();
  let index=0, ref, track, control, behavior, trigger;
  for (const page of pages('precision-data')) {
    const buffer = readFileSync(join(dir,page));
    assert.equal(sha(buffer),files[page]?.sha256,page);
    for (const line of buffer.toString().trimEnd().split('\n').slice(1)) {
      index++;
      if (!line.startsWith('object\t') && !line.startsWith('ref\t') && !line.startsWith('values\telement\t')) continue;
      const [kind,source,id,path,state,type,via,text] = line.split('\t');
      if (state !== 'OK') continue;
      if (source==='element') {
        if (properties[id] && kind==='object') {
          const profile = profiles[id];
          if (path==='root.view') {
            const f=fields(text);
            assert.equal(type,'Azur.Core.MMap.ConfigTChangePropertyElementParams');
            assert.equal(f.get_elementConfigId,id);
            Object.assign(profile,{attribute:+f.get_attributeID,mode:+f.get_calculateType,time:+f.get_time});
          } else if (path==='root.view.get_formulaParams') profile.formula=+fields(text).get_function_2;
          else if (/^root\.view\.get_changePeopertyConditionArrayDatas\[\d+\]\.get_changeProperty$/.test(path)) {
            const f=fields(text);
            (profile.targets ??= []).push([+f.get_attributeID,+f.get_functionId]);
          }
        }
        if (['196','197','996','997'].includes(id)) {
          const record=marks[id] ??= {};
          if (path==='root.view') {
            const f=fields(text);
            assert.equal(f.get_elementConfigId,id);
            record.type=+f.get_damageType;
          } else if (path==='root.view.get_formulaParams') record.formula=+fields(text).get_function_2;
          else if (path==='root.view.get_functionParams') {
            const f=fields(text);
            record.ratio=+f[0]/100; record.pack=+f[12];
          }
        }
        if (id==='198' && kind==='object') {
          if (path==='root.view') trigger=fields(text);
          if (path==='root.view.get_triggerEffectList[0].get_targetElementUID.resolved.view') {
            assert.equal(fields(text).get_elementConfigId,'197');
            marks.burn={interval:+trigger.get_triggerParam2,duration:+trigger.get_duration,immediate:trigger.get_timeExeFirstFrame==='true'};
          }
        }
      }
      if (kind==='object' && type==='Azur.Core.MMap.ConfigTDamageElementParams' && path===ref?.path && ref.id===id) {
        const el=+fields(text).get_elementConfigId;
        resolved.set(ref.index,el);
        if (ref.event) append(ref.event,el);
      }
      if (kind==='ref') {
        const event = behavior && behavior.id===id && path.slice(0,path.lastIndexOf('.'))===behavior.path &&
          /\.get_element(?:Base|Id)Datas\[\d+\]$/.test(path) ? behavior : undefined;
        if (via.startsWith('row:')) {
          if (event) append(event,resolved.get(+via.slice(4)));
          if (source==='skill' && /^player\[\d+\]\.track\[\d+\]$/.test(path)) excluded.add(id);
        } else ref={id,index,path:path+'.resolved.view',event};
        continue;
      }
      if (source!=='skill' || !owners.has(id) || !timings[id] || !path.startsWith('player[')) continue;
      if (type==='Azur.Core.MMap.ConfigBehaviorlineTrackControlData') {
        track={path,...fields(text)};
      } else if (type==='Azur.Core.MMap.ConfigBehaviorlineControlData') {
        control={path,...fields(text)};
      } else if (type==='Azur.Core.MMap.ConfigInjectToTargetKeyFrameBehaviorData' || type==='Azur.Core.MMap.ConfigInjectToTargetBehaviorV2Data') {
        const f=fields(text), frame=+f.get_startFrame;
        const player=path.match(/^player\[(\d+)\]/)[1];
        const valid=path.startsWith(control?.path+'.get_behaviorList[') && control.path.startsWith(track?.path+'.get_behaviorlineControl[')
          && track.get_mute==='false' && track.get_trackGroupIndex==='0' && f.get_targetExecutionEnvironment==='3'
          && control.get_startFrame===f.get_startFrame && frame>0 && frame<=timings[id].frames && +f.get_frameCount>0
          && (+f.get_frameCount===1 || +f.get_interval>1000*+f.get_frameCount/timings[id].fps);
        behavior={id,path,player,frame,valid};
      }
    }
  }
  function append({id,player,frame,valid},el) {
    if (!owners.get(id)?.has(el)) return;
    const key=`${id}:${el}`;
    if (!valid || (variants.has(key) && variants.get(key)!==player)) excluded.add(key);
    variants.set(key,player);
    if (!candidates.has(key)) candidates.set(key,[]);
    candidates.get(key).push(frame);
  }
  for (const [key,frames] of candidates) {
    const [id,el]=key.split(':');
    if (excluded.has(id) || excluded.has(key) || new Set(frames).size!==frames.length) continue;
    (contacts[id] ??= {})[el]={player:+variants.get(key), frames:frames.sort((a,b)=>a-b)};
  }
  for (const [id,expected] of Object.entries(properties)) {
    const p=profiles[id];
    assert.deepEqual([p.attribute,p.mode,p.formula],expected,id);
    assert.equal(Object.keys(p.levels).length,12,id);
    if (p.formula===2061) assert.deepEqual(p.targets,Array.from({length:10},(_,i)=>[51+i,2061]));
    if (p.formula>=2061) assert(Object.values(p.levels).every(v=>String(v)===String(p.levels[1])));
  }
  for (const [id,pack,type] of [[196,150,10],[197,150,10],[996,950,6],[997,950,10]]) {
    assert.deepEqual(marks[id],{type,formula:107205,pack,ratio:({196:40,197:10,996:30,997:40})[id]});
  }
  assert.deepEqual(marks.burn,{interval:1000,duration:6100,immediate:false});
  assert.equal(index,3026641);
  return {digest,profiles,marks,contacts};
}
