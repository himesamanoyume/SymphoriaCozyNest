import assert from 'node:assert/strict';

// 按播放器保存非零发射的毫秒时点。资源归属、同一目标的接触次数和时点分别核对。
const counts={
  50004401:[1],50004501:[1],50005504:[6],50005601:[9],50007903:[1],50008003:[1],50008102:[1],
  50008201:[8],50008503:[1],50011701:[4,7,10],50011801:[7,13,19],50012602:[1],50012702:[1],50012802:[1],
  50015702:[1],50015802:[1],50018001:[2],50022001:[11],50025801:[1],50025901:[4],50026001:[9],
  50030401:[1],50030501:[2],50030601:[2],50031302:[27],50035601:[28],50054401:[6],50057501:[1],
  50060901:[1,3],50061001:[3,6],50061101:[9,10],50071401:[9],50071501:[9],50074702:[5],50075301:[7,13,19],50087101:[17],
};
const buffs={500044001:20,500045026:42,540012:172,500056002:140,540070:36,540071:45,500085050:90,
  540004:36,540005:25,500180007:20,500220029:134,500258018:21,500259020:21,500260014:34,540020:28,500544002:75,520174004:0};
const reset=new Set([500117009,500118009,500753057]);
export function petProjectiles(timings,fields) {
  const rows={},links={},nodes={};
  let behavior;
  function read(kind,id,path,type,text,track,control) {
    if(!counts[id])return;
    if(kind==='link' && path.startsWith('resources.get_skillResourceMaps[0].get_bulletElements[')) (links[id]??=[]).push(+text);
    if(kind==='object' && /\.Config(CreateBullet|InjectToOwnElement)BehaviorData$/.test(type)) {
      behavior=undefined;
      const player=+path.match(/^player\[(\d+)\]/)?.[1];
      if(!counts[id][player] || track?.id!==id || control?.id!==id || !path.startsWith(control.path+'.get_behaviorList[') ||
        !control.path.startsWith(track.path+'.get_behaviorlineControl[') || track.get_mute!=='false' || track.get_trackGroupIndex!=='0')return;
      const f=fields(text);
      if(f.get_timelineGroupIndex!=='0'||f.get_targetExecutionEnvironment!=='3'||f.get_startFrame!==control.get_startFrame)return;
      behavior={id,path,player,frame:+f.get_startFrame};
      return;
    }
    if(behavior?.id!==id || !path.startsWith(behavior.path+'.'))return;
    const {player,frame}=behavior;
    if(kind==='object' && type.endsWith('.ConfigBulletBornConfig')) {
      const f=fields(text),bullet=+f.get_bulletId,delay=+f.get_delayTime;
      if(!bullet)return;
      assert(frame>0&&Number.isInteger(delay)&&delay>=0);
      ((rows[id]??=[])[player]??=[]).push({frame,delay,bullet,at:Math.round(frame*1000/timings[id].fps)+delay});
    }
    if(kind!=='ref'||!/^\.get_elementDataList\[\d+\]$/.test(path.slice(behavior.path.length)))return;
    const el=+text.match(/ast_(\d+)\.asset$/)?.[1];
    const key=el in buffs?'buff':reset.has(el)?'reset':[150,350,450,550,750,950].includes(el)?'mark':undefined;
    if(!key)return;
    if(buffs[el])assert.equal(frame,buffs[el]);
    const node=((nodes[id]??=[])[player]??={});
    if(node[key])assert.equal(node[key],frame);
    node[key]=frame;
    if(el===950||el===520174004)node.count=(node.count??0)+1;
  }
  function finish(events,direct) {
    const marks={},effects={};
    for(const [id,expected] of Object.entries(counts)) {
      const shots=rows[id];
      assert.deepEqual(shots?.map(p=>p.length),expected,`有效发射数 ${id}`);
      const event=events[id]??={};
      event.bursts=shots.map(p=>p.map(s=>s.at).sort((a,b)=>a-b));
      const n=nodes[id]?.[0];
      if(n?.buff)effects[id]=event.buff=n.buff;
      if(n?.mark)marks[id]=event.mark=n.mark;
      if(n?.reset)event.reset=nodes[id].map(x=>x.reset);
      if(expected.length>1&&!n?.reset)assert.deepEqual(nodes[id],[{...n,count:6},{...n,count:6}]);
    }
    assert.deepEqual(marks,{50007903:34,50008003:34,50008102:34,50012602:22,50012702:22,50012802:19,50015702:30,50015802:34,
      50018001:20,50025801:20,50025901:21,50026001:45,50031302:21,50061001:55,50061101:70,50087101:54});
    assert.deepEqual(effects,{50004401:20,50004501:42,50005504:172,50005601:140,50007903:36,50008003:36,50008102:45,50008503:90,
      50015702:36,50015802:25,50018001:20,50022001:134,50025801:21,50025901:21,50026001:34,50035601:28,50054401:75,50060901:40,50061001:55,50061101:70});
    for(const id of [50011701,50011801,50075301])assert.deepEqual(events[id].reset,id===50011701?[153,194,250]:[139,194,249]);
    assert.equal(nodes[50031302][0].count,2);
    assert.deepEqual([2,3,4,11,14].map(k=>rows[50031302][0].filter(s=>s.bullet===500313000+k).length),[11,10,4,1,1]);
    assert.deepEqual(rows[50031302][0].filter(s=>s.bullet>500313004).map(s=>s.frame),[161,205]);
    assert.equal(rows[50022001][0].filter(s=>s.bullet===50022002).length,10);
    assert.equal(rows[50022001][0].find(s=>s.bullet===50022003).frame,134);
    for(const [id,el] of [[50008102,500081036],[50022001,500220002],[50031302,500313001],[50031302,500313002]])assert(links[id].includes(el));
    assert(!links[50008102].includes(500081024));
    assert.deepEqual(direct[50074702],[[105,500747102],[105,500747102]]);
    events[50074702].impact=direct[50074702][0][0];
  }
  return {read,finish};
}
