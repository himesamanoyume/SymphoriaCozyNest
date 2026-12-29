import { describe, expect, it } from "vitest";
import { computeDamage, DEFAULT_TARGET, type TargetProfile } from "../src/logic/damage";
import {packPanel,packRequestsInto} from '../src/logic/damageBatch';

const component = {
  key: "k",
  name: "普攻",
  label: "普攻",
  basis: "ATK" as const,
  ratio: 233,
  hits: 1,
  element: "风",
  type: "normal" as const,
  category: "普攻",
  canCrit: true,
  sourceText: "233%攻击力的风属性伤害",
};

const totals = {
  "1": 1000, // 攻击
  "7": 500, // 暴击率 5%
  "8": 5000, // 暴击伤害 50%
  "53": 1500, // 风属性增伤 15%
  "21": 1000, // 伤害增幅 10%
  "229": 4000, // 超限强度
};

describe("伤害计算过程", () => {
  it('同一面板按伤害元素逐键加算，独立附伤、双标签、召唤与无标签特技各读自己的键',()=>{
    const panel={1:1000,21:1000,125:9000,127:9000,'21:300':500,'21:301':800,'21:302':1200,'21:310':2000};
    const cases=[[108003126,1800],[108003129,1000],[107002137,2700],[107001159,1000],[480141008,2200],[500186001,3000],[500186002,1000]];
    const target={...DEFAULT_TARGET,defense:0,resistance:0,elementResistance:0,advantage:0,suppression:false};
    const requests=cases.map(([nativeElementId,bp])=>{
      const d={...component,nativeElementId,category:'重击',ratio:100,canCrit:false};
      const req={component:d,target,heroLevel:100,panel,mods:{}};
      expect(packPanel(req).genericAttr).toBe(bp);
      expect(computeDamage(d,panel,100,target).expected).toBe(1000+bp/10);
      for(const type of ['true','overload'] as const)expect(packPanel({...req,component:{...d,type}}).genericAttr).toBe(1000);
      return req;
    });
    const packed=new Float32Array(16*cases.length);
    packRequestsInto(requests,packed);
    expect(cases.map((_,i)=>packed[i*16+5])).toEqual(cases.map(t=>t[1]));
  });
  it('通用减免与元素抗性、独立易伤各自取值，先扣再封顶，着色器两种入口都保留',()=>{
    for(const [resistance,offset] of [[2000,-0.05],[-9900,1],[10500,-0.9]]) {
      const mods={mitigationReduction:15,resistanceReduction:{风:12},vulnerability:20};
      const target={...DEFAULT_TARGET,resistance,elementResistance:2200};
      const req={component,target,panel:totals,heroLevel:100,mods};
      const result=computeDamage(component,totals,100,target,mods);
      expect(result.breakdown.generic).toBeCloseTo(1.1+offset);
      expect(result.breakdown.element).toBeCloseTo(1.05);
      expect(result.breakdown.other).toBe(1.2);
      expect(packPanel(req).genericOffset).toBeCloseTo(offset);
      const packed=new Float32Array(16);
      packRequestsInto([req],packed);
      expect(packed[10]).toBeCloseTo(offset);
    }
  });
  it('类别增伤不进入伤害乘区，计算过程只保留实际读取的通用增伤',()=>{
    const boosted=computeDamage(component,{...totals,125:2000},100,DEFAULT_TARGET,{vulnerability:15});
    const plain=computeDamage(component,{...totals,125:0},100,DEFAULT_TARGET,{vulnerability:15});
    expect(boosted.expected).toBe(plain.expected);
    expect(boosted.breakdown.generic).toBeCloseTo(plain.breakdown.generic);
    expect(boosted.steps.find(s=>s.label==='通用增伤')?.expr).not.toContain('普攻增伤');
    expect(boosted.steps.some(s=>s.expr.includes('按加算估计'))).toBe(false);
  });
  it('风木减抗先降低目标抗性再封顶，与易伤分开，两种批量打包一致',()=>{
    const mods={resistanceReduction:{风:15,木:15},vulnerability:20};
    for(const [element,raw,offset] of [['风',3000,-0.15],['木',-9500,1],['火',3000,-0.3]] as const) {
      const target={...DEFAULT_TARGET,elementResistance:raw};
      const req={component:{...component,element},target,panel:totals,heroLevel:100,mods};
      const result=computeDamage(req.component,totals,100,target,mods);
      expect(result.breakdown.element).toBeCloseTo(1+offset+(element==='风'?0.15:0));
      expect(result.breakdown.other).toBe(1.2);
      expect(packPanel(req).elementOffset).toBeCloseTo(offset);
      const packed=new Float32Array(16);
      packRequestsInto([req],packed);
      expect(packed[9]).toBeCloseTo(offset);
    }
  });
  it('减伤和属性抗性各自限制在正式范围，计算过程显示实际入账值',()=>{
    const result=computeDamage(component,{...totals,229:-500},60,{...DEFAULT_TARGET,defense:800,resistance:12500,elementResistance:-12000});
    expect(result.breakdown.defense).toBe(0.5);
    expect(result.breakdown.generic).toBeCloseTo(0.15,9);
    expect(result.breakdown.element).toBeCloseTo(2.15,9);
    expect(result.steps[3].expr).toContain('95%');
    expect(result.breakdown.strength).toBe(1);
  });
  it("每一步相乘得到单段伤害，最终与结算一致", () => {
    const result = computeDamage(component, totals, 100, { ...DEFAULT_TARGET, defense: 0 } as TargetProfile, {});
    expect(result.steps.map((step) => step.label)).toEqual(["基础值", "防御", "属性增伤", "通用增伤", "强度"]);
    const product = result.steps.reduce((value, step) => value * step.value, 1);
    expect(product).toBeCloseTo(result.normal / component.hits, 0);

    // 基础值 = 攻击 × 倍率
    expect(result.steps[0].value).toBeCloseTo(1000 * 2.33, 5);
    // 属性增伤 = 1 + 15%
    expect(result.steps[2].value).toBeCloseTo(1.15, 5);
    // 通用增伤 = 1 + 10%
    expect(result.steps[3].value).toBeCloseTo(1.1, 5);
    // 强度 = 1 + 4000 / 4000
    expect(result.steps[4].value).toBeCloseTo(2, 5);
  });

  it("超限段用超限强度与 2 倍暴击，真伤不吃防御", () => {
    const overload = computeDamage({ ...component, type: "overload" }, totals, 100, { ...DEFAULT_TARGET, defense: 0 } as TargetProfile, {});
    expect(overload.strengthMode).toBe("overload");
    expect(overload.critMultiplier).toBe(2);
    expect(overload.steps[4].expr).toContain("/ 100");

    const trueDmg = computeDamage({ ...component, type: "true" }, totals, 100, { ...DEFAULT_TARGET, defense: 500 } as TargetProfile, {});
    expect(trueDmg.steps.map((step) => step.label)).toEqual(["基础值", "强度"]);
    expect(trueDmg.normal).toBeGreaterThan(0);
    expect(trueDmg.breakdown).toMatchObject({defense:1,element:1,generic:1,strength:2});
  });

  it("等级压制与属性克制只在实际生效时出现在过程里", () => {
    const suppressed = computeDamage(component, totals, 60, { ...DEFAULT_TARGET, defense: 0, level: 80 } as TargetProfile, {});
    expect(suppressed.steps.some((step) => step.label === "等级压制")).toBe(true);
    const advantage = computeDamage(component, totals, 60, { ...DEFAULT_TARGET, defense: 0, advantage: 1 } as TargetProfile, {});
    expect(advantage.steps.find((step) => step.label === "属性克制")?.value).toBeCloseTo(1.25, 5);
    const neutral = computeDamage(component, totals, 60, { ...DEFAULT_TARGET, defense: 0 } as TargetProfile, {});
    expect(neutral.steps.some((step) => step.label === "属性克制")).toBe(false);
  });
});
