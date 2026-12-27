import assert from 'node:assert/strict';

// 属性对象可能被另一技能先加载；按元素号关联实际公式，再按施放技能和等级取覆盖参数。
const stats={MASTERY:229,ATK:1,DEF:3,MAXHP:5,CRI:7,BREAK_VALUE:230};
export function petScales(elementRows,formulas,fields) {
  const candidates=new Set(elementRows.filter(r=>r[1].startsWith('5')&&r[5]==='OK'&&/(^|;)8=/.test(r[6])).map(r=>r[2]));
  const effects=new Map();
  let property;
  function read(id,path,type,text) {
    if(type.endsWith('.ConfigTChangePropertyElementParams')) {
      const f=fields(text);
      property=candidates.has(f.get_elementConfigId)?{id,path,el:f.get_elementConfigId,attr:+f.get_attributeID,mode:+f.get_calculateType}:undefined;
    } else if(property?.id===id && path===property.path+'.get_formulaParams') {
      const f=fields(text),{el,attr,mode}=property;
      const config={attr,mode,formula:+f.get_function_2,condition:+f.get_function_1};
      if(effects.has(el))assert.deepEqual(effects.get(el),config,`同元素缩放冲突 ${el}`);
      effects.set(el,config);
      property=undefined;
    }
  }
  function finish(programs) {
    const result={};
    for(const [,id,el,lv,,state,params] of elementRows) {
      const fate=id==='520174'&&el==='520174002';
      if(!fate&&!programs[id]?.[0].scales)continue;
      const effect=effects.get(el);
      if(!effect||!/(^|;)8=/.test(params))continue;
      const {attr,mode,formula,condition}=effect;
      const negative=[2081,2085,2091].includes(formula),sign=negative?-1:1;
      const {1:a,2:b,7:g,8:h}=fields(params);
      const expr=formulas.get(String(formula)),stat=expr?.match(/source\.(\w+)\[4\]/)?.[1];
      assert(state==='OK'&&condition===1&&stats[stat]&&g==='10000'&&sign*a>0&&sign*b>sign*h&&sign*h>0,`缩放来源 ${id}/${el}/${lv}`);
      const term=`(source.${stat}[4]*A)/10000+H`;
      // 2051 不含 F_MIN；B 与五档正文均明确有上限，保留该上限并单列假设。
      assert.equal(expr,formula===2051?term:`F_${negative?'MAX':'MIN'}(B,${term})${mode===2?'/10000':''}`);
      const target=negative?(formula===2091?'attackReduction':'resistanceReduction'):String(mode===2?1000+attr:attr);
      const entries=(result[id]??={});
      const scale=entries[target]??={element:+el,formula,source:String(stats[stat]),levels:[]};
      assert.equal(scale.element,+el);
      assert.equal(scale.levels[lv-1],undefined);
      scale.levels[lv-1]=[sign*a,sign*b,sign*h];
    }
    const skills=Object.keys(programs).filter(id=>programs[id].some(p=>p.scales?.length));
    assert.deepEqual(new Set(Object.keys(result)),new Set(skills.map(id=>programs[id][0].fate?'520174':id)),'缩放来源不完整');
    for(const id of skills)verifyScaleRows(id,programs[id],result[programs[id][0].fate?'520174':id]);
    return result;
  }
  return {read,finish};
}

// 一条正文允许同时给水、光等多个属性；一个元素须在全部档位对应同一句，禁止逐档换绑。
export function verifyScaleRows(id,programs,entries) {
  const n=programs[0].scales?.length,shared=!!programs[0].fate;
  assert(n&&programs.every(p=>p.scales?.length===n&&!!p.fate===shared),`缩放档位错位 ${id}`);
  const seen=new Set();
  for(const scale of Object.values(entries)) {
    assert.equal(scale.levels.length,shared?1:programs.length,`缩放缺档 ${id}/${scale.element}`);
    const matches=programs[0].scales.flatMap((_,slot)=>programs.every((p,i)=>{
      const [a,b,h]=scale.levels[shared?0:i]??[],text=p.scales[slot];
      return Math.abs(h-text.base*100)<5.01&&Math.abs(b-text.cap*100)<5.01&&Math.abs(a*text.per/10000-text.gain*100)<5.01;
    })?[slot]:[]);
    assert.equal(matches.length,1,`缩放与正文冲突或归属不唯一 ${id}/${scale.element}`);
    seen.add(matches[0]);
  }
  assert.equal(seen.size,n,`缩放正文缺少属性 ${id}`);
}
