import assert from 'node:assert/strict';

// 可按完整技能说明、付款包和档位确认的分支。索引从播放器开始，组号只作用于指定元素。
// 同号同帧并列的两种付款结果都要有证据；运行时每个节点仅选其一。
const plans={
  10100712:[[1,1,101007220,7,10,14,18,22,27,31],[1,1,101007141,38],[1,1,101007144,58]],
  11100112:[[0,0,111001061,11,29,38,46],[0,0,111001278,69],[0,0,111001319,73]],
  11100105:[[0,0,111001028,15],[0,0,111001025,20,25,30,35],[1,0,111001221,13,18,23],[1,0,111001502,60],[1,0,111001503,60],
    [1,0,111001280,65,70,75,80,85,90,95],[2,0,111001505,25],[2,0,111001506,25],[2,1,111001222,32,39,45],[2,2,111001250,32,39,45]],
  11200113:[[0,1,112001241,175,182,189],[0,1,112001265,234,240],[0,1,112001261,234,240],[0,1,112001245,246,253,259]],
  11200110:[[0,1,112001151,35,40],[0,1,112001262,71],[0,1,112001154,77,84],[3,1,112001180,17],[3,0,112001169,31,39,48,57,66,75,83,92]],
  11200141:[[0,1,112001163,26,31,36],[1,1,112001207,21,26],[1,1,112001263,45],[1,1,112001304,45],[1,1,112001161,51,57],[2,1,112001186,14,19,24],
    [3,1,112001190,19],[3,1,112001264,32],[3,1,112001196,39,46],[3,1,112001270,39,46]],
  19900313:[[0,0,199003423,94],[0,0,199003424,94],[0,1,199003058,104,113,143,156,162],[0,1,199003061,127],[0,1,199003063,203]],
  19900343:[[0,0,199003148,28],[0,0,199003151,78],[0,0,199003152,78],[0,0,199003213,85,90,95]],
};
const pairs=[[107003150,107003424],[111001333,111001334],[111001502,111001503],[111001505,111001506],[111001222,111001250],
  [112001265,112001261],[112001263,112001304],[199003423,199003424],[199003151,199003152]];
const fields=text=>Object.fromEntries(text.split(';').map(s=>s.split('=')));
export function conditionalHits(timings,elementRows) {
  const observed=new Map(),copies=new Map();
  const injections=[];
  let attack;
  function read(kind,id,path,type,via,text,track,control,index) {
    if(!plans[id] || !path.startsWith('player['))return;
    if(kind==='object' && /\.get_behaviorList\[\d+\]\.resolved\.view$/.test(path)) {
      attack=undefined;
      const f=fields(text);
      if(!/ConfigInjectToTarget(KeyFrame|BehaviorV2)/.test(type) || track?.id!==id || control?.id!==id || track.get_mute!=='false' ||
        f.get_timelineGroupIndex!==track.get_trackGroupIndex || f.get_targetExecutionEnvironment!=='3' || control.get_startFrame!==f.get_startFrame ||
        !(+f.get_frameCount===1 || +f.get_interval>1000*+f.get_frameCount/timings[id].fps))return;
      attack={id,path,player:+path.match(/^player\[(\d+)\]/)[1],group:+f.get_timelineGroupIndex,frame:+f.get_startFrame};
    }
    if(kind!=='ref')return;
    const el=+text.match(/ast_(\d+)\.asset$/)?.[1];
    if (!el || attack?.id!==id || !path.startsWith(attack.path+'.'))return;
    const route=path.slice(attack.path.length+1);
    if(!/^get_element(Base|Id)Datas\[\d+\]$/.test(route) && !/^get_toOwnElement(Base)?Datas\[\d+\]\.resolved\.view\.get_injectElementDataList_[12]\[\d+\]$/.test(route))return;
    const {player,group,frame}=attack;
    if(el===111001510 && id==='11100112')injections.push([player,frame]);
    if(!plans[id].some(([,g,e])=>g===group&&e===el))return;
    const key=[id,player,group,el].join(':');
    if(!observed.has(key))observed.set(key,[]);
    observed.get(key).push(frame);
    if(via.startsWith('row:')&&copies.has(+via.slice(4)))assert.equal(copies.get(+via.slice(4)),text);
    copies.set(index,text);
  }
  function finish(contacts) {
    assert.deepEqual(injections, [11,29,38,46,69,73].map(f=>[0,f]));
    for(const [id,rows] of Object.entries(plans)) for(const [player,group,el,...frames] of rows) {
      const check=p=>assert.deepEqual(observed.get([id,p,group,el].join(':'))?.sort((a,b)=>a-b),frames,`${id}/${p}/${el}`);
      check(player);
      if(id==='11100105')check(player+3);
      if(id==='19900343')check(1);
      if(id==='11200110' && player===3)check(4);
      (contacts[id]??={})[el]={player,frames};
    }
    const levels=el=>elementRows.filter(r=>+r[2]===el && r[5]==='OK').map(r=>[r[3],r[6]]);
    for(const [a,b] of [...pairs,[107003125,107003423],[112001196,112001270],[101007087,101007220],[101007122,101007141],[101007086,101007144]]) {
      assert.equal(levels(a).length,12);
      assert.deepEqual(levels(a),levels(b),`${a}/${b}`);
    }
    return Object.fromEntries(pairs);
  }
  return {read,finish};
}
