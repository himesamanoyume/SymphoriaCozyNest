import assert from 'node:assert/strict';

const fields=text=>Object.fromEntries(text.split(';').map(s=>s.split('=')));
const slot=/^player\[0\]\.track\[(\d+)\]$/;
const behavior='.resolved.view.get_behaviorlineControl[0].get_behaviorList[0].resolved.view';
const grouped={10100726:[5,101007154],11200126:[6,112001251]};

// 水岩卫合击复用的是整条轨道。只回放确实引用到的对象，不能把原技能下另一条
// 同帧碰撞、资源目录或第 40 帧的自身特效当作本次攻击。
export function jointTiming(ids,owners,timings) {
  const shared=new Map(),active=new Map(),unmasked=new Set(),locks={},groups={};
  const story=[];
  function read(index,kind,id,path,type,via,text) {
    if (['40007562','40007563'].includes(id) && kind==='ref' && text.endsWith('/ast_500072017.asset') && path.startsWith('player[0].')) story.push([id,path.split('.resolved.view.').at(-1)]);
    if (id==='40007562' && path.startsWith('player[0].') && type.endsWith('ConfigTSwitchSkillIndexElementParams') && kind==='object') {
      const f=fields(text);
      if(f.get_elementConfigId==='500072017') story.push([f.get_elementName,f.get_skillID,f.get_subSkillIndex]);
    }
    if (!ids.has(id) && id!=='50009802' && !grouped[id]) return;
    if (kind==='ref' && slot.test(path)) {
      if (id==='50009802') shared.set(index,{path,text,rows:[]});
      if (id==='50009804' && via.startsWith('row:')) {
        const source=shared.get(+via.slice(4));
        assert(source && source.text===text && !active.has(path),`水岩卫整轨引用冲突 ${path}`);
        active.set(path,source);
      }
      return;
    }
    if (kind!=='object') return;
    if (id==='50009802') {
      for (const source of shared.values()) if (path.startsWith(source.path+'.resolved.view')) {
        source.rows.push({path:path.slice(source.path.length),type,text});
      }
      return;
    }
    if (grouped[id] && path==='player[0].hide') {
      const f=fields(text);
      assert.deepEqual([type,f.get_TrackGroupHideMask,f.get_HideConditionMask],['Azur.Core.MMap.ConfigTrackGroupHideData','0','0']);
      unmasked.add(id);
    }
  }
  function check(id,path,type,text,track,control) {
    if (!ids.has(id) || !path.startsWith('player[0].') || !type.endsWith('.ConfigInputIgnoreData')) return;
    const f=fields(text);
    assert(!locks[id] && track.id===id && control.id===id && path===track.path+'.get_behaviorlineControl[0].get_behaviorList[0].resolved.view');
    assert.equal(path,control.path+'.get_behaviorList[0].resolved.view');
    assert.deepEqual([track.get_mute,track.get_trackGroupIndex,control.get_trackGroupIndex,control.get_startFrame,control.get_endFrame,
      f.get_timelineGroupIndex,f.get_targetExecutionEnvironment,f.get_startFrame,f.get_ignoreAll,f.get_independentUse],
    ['false','0','0','0',f.get_frameCount,'0','3','0','true','false']);
    locks[id]=+f.get_frameCount;
  }
  function enabledGroup(id,path,type,f,track,control) {
    if (!grouped[id]) return false;
    const [n,element]=grouped[id];
    if (path!==`player[0].track[${n}]${behavior}`) return false;
    assert(unmasked.has(id) && owners.get(id)?.size===1 && owners.get(id).has(element));
    assert.deepEqual([type,track.get_trackGroupIndex,control.get_trackGroupIndex,control.get_endFrame,f.get_timelineGroupIndex,
      f.get_startFrame,f.get_frameCount,f.get_behaviorGroupId,f.get_independentUse],
    ['Azur.Core.MMap.ConfigInjectToTargetKeyFrameBehaviorData','1','1','41','1','40','1','0','false']);
    groups[id]=1;
    return true;
  }
  function finish(contacts) {
    // 乌尔的播放器 1 由剧情专用技能切入，普通合击不叠加剧情吼叫。
    assert.deepEqual(story,[['40007562','get_elementDataList[0]'],['剧情用合击','50007204','1'],['40007563','get_elementDataList[0]']]);
    assert.deepEqual(timings['50007204'].players,{0:130,1:219});
    assert.deepEqual(contacts['50007204']?.[500072007],{player:0,frames:[40]});
    assert.equal(active.size,8);
    const id='50009804';
    for (const [path,source] of active) {
      const get=suffix=>fields(source.rows.find(r=>r.path===suffix).text);
      const track={...get('.resolved.view'),id,path:path+'.resolved.view'};
      const sub='.resolved.view.get_behaviorlineControl[0]';
      const control={...get(sub),id,path:path+sub};
      for (const row of source.rows) {
        check(id,path+row.path,row.type,row.text,track,control);
        if (!row.type.endsWith('.ConfigInjectToTargetBehaviorV2Data')) continue;
        const f=fields(row.text);
        assert.equal(row.path,behavior);
        assert.deepEqual([track.get_mute,track.get_trackGroupIndex,control.get_startFrame,control.get_endFrame,
          f.get_timelineGroupIndex,f.get_targetExecutionEnvironment,f.get_startFrame,f.get_frameCount,f.get_interval],
        ['false','0','40','43','0','3','40','3','1000']);
        const damage=source.rows.filter(r=>r.type.endsWith('.ConfigTDamageElementParams'));
        assert.equal(damage.length,1);
        assert.equal(damage[0].path,behavior+'.get_elementIdDatas[0].resolved.view');
        const el=+fields(damage[0].text).get_elementConfigId;
        assert(!contacts[id] && owners.get(id)?.has(el) && el===500098000);
        contacts[id]={[el]:{player:0,frames:[+f.get_startFrame]}};
      }
    }
    assert(contacts[id]);
    for (const [key,[,el]] of Object.entries(grouped)) {
      assert.deepEqual(contacts[key]?.[el],{player:0,frames:[40]});
      assert.equal(groups[key],1);
    }
    for (const key of ids) assert(locks[key]>0 && locks[key]<(timings[key].players?.[0]??timings[key].frames),`合击按键屏蔽 ${key}`);
    return {locks,groups};
  }
  return {read,check,enabledGroup,finish};
}
