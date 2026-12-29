import { existsSync } from 'node:fs';
import { splitList } from './cn-tables.mjs';
import { identicalIds } from './roster.mjs';

// 三种敌人均按同一防御成长基准缩放。它给出各级参考值，未给出伤害端取哪一方的等级。
export function defenseReference(cn,templates) {
  const rows=cn.table('template_difficulty').rows.filter(r=>r.difficulty===1001 && r.level!==999);
  return Array.from({length:110},(_,i)=>{
    const tier=rows.filter(r=>r.level===i+1);
    const values=tier.map(r=>Number(templates.get(String(r.baseAttribute))?.[3]));
    if (new Set(tier.map(r=>r.type)).size!==3 || values.length!==3 || !(values[0]>0) || !values.every(v=>v===values[0])) throw Error(`基础防御曲线分化 Lv${i+1}`);
    return values[0];
  });
}

export function buildEnemies(cn, table, templates, phases) {
  const ref = cn.table('enemy'), catalog = new Map(ref.rows.map(r => [String(r.id),r]));
  const units = new Map(cn.table('unit_property').rows.map(r => [String(r.id),String(r.baseAttributeId)]));
  const packs = new Map(cn.table('enemy_pack').rows.map(r => [String(r.id),r]));
  const world = cn.table('world_difficulty_obj_level').rows;
  const byEnemy = new Map();
  identicalIds('双端敌人包',table('enemyPack').map(r=>r.get_id),cn.table('enemy_pack').rows.map(r=>String(r.id)));
  identicalIds('双端敌人',table('enemy').map(r=>r.get_id),ref.rows.map(r=>String(r.id)));
  for (const row of table('enemyPack')) {
    const pack = packs.get(row.get_id);
    if (!pack || pack.enemyId !== +row.get_enemyId || pack.templateID !== +row.get_templateID || pack.levelPolicy !== +row.get_levelPolicy
        || pack.levelParameter !== +row.get_levelParameter) throw Error(`敌人包关联变化 ${row.get_id}`);
    const entries = byEnemy.get(row.get_enemyId) ?? [];
    entries.push(pack);
    byEnemy.set(row.get_enemyId, entries);
  }
  // 计算器没有指定副本。同一敌人可有多套副本模板，统一使用基础难度 1001 的对应敌人类型。
  const curves = cn.table('template_difficulty').rows.filter(r => r.difficulty === 1001 && r.level !== 999);
  const enemies = [];
  for (const row of table('enemy')) {
    const id = row.get_id, source = catalog.get(id), name = row.get_name;
    if (!source || ref.texts['zh-CN'][source.name] !== name || source.propertyId !== +row.get_propertyId || source.enemyType !== +row.get_enemyType
      || `[${source.element}]` !== row.get_element) throw Error(`敌人关联变化 ${id}`);
    const property = units.get(row.get_propertyId) ?? row.get_propertyId;
    const base = templates.get(property);
    if (!base && ['320001','320002','320003'].includes(id)) continue;
    if (!base || !phases[id]) throw Error(`缺少敌人模板 ${id}/${property}`);
    if (+base[219] > 0) phases[id].breakDurationMs = +base[219];
    // 节点在敌人表，削韧系数在共用属性模板。巨刺凶鸟 400094 实际引用 400084。
    const points=splitList(source.kinsAtkPoint).map(Number);
    if (`[${source.kinsAtkPoint}]`!==row.get_kinsAtkPoint || source.breakPoint!==+row.get_breakPoint || source.diminishingReturns!==+row.get_diminishingReturns ||
        points.some(n=>!Number.isInteger(n)||n<=0||n>=10000)) throw Error(`敌人架势或合击节点变化 ${id}`);
    if (row.get_isCanBreak==='true') {
      if (!(source.breakPoint>0 && source.breakPoint<10000)) throw Error(`预破阈值无效 ${id}`);
      phases[id].preBreakBp=source.breakPoint;
      if (!(+base[217]>=0 && +base[218]>=0 && +base[219]>0 && +base[220]>=0 && source.kinsHitTime===+row.get_kinsHitTime)) throw Error(`架势恢复参数无效 ${id}`);
      phases[id].recovery={delayMs:+base[217],rateBp:+base[218],endMs:+base[220]};
      const packages=byEnemy.get(id)??[];
      const enabled=packages.filter(p=>p.EnableDynamicToughness===1).map(p=>p.id);
      if(enabled.length) phases[id].dynamicPacks=enabled.length===packages.length?'all':enabled;
    }
    if (points.length) {
      if (!(+base[224]>0)) throw Error(`缺少合击削韧系数 ${id}/${property}`);
      phases[id].joint={points,toughnessRate:+base[224]};
    }
    const levels = curves.filter(r => r.type === source.enemyType).sort((a,b) => a.level-b.level).map(r => {
      const growth = templates.get(String(r.baseAttribute));
      // SetWeaknessPoint 从属性 201 读上限。breakPoint 为另一项配置，不能代替等级成长。
      const max=row.get_isCanBreak==='true'?Math.round(base[201]*growth[201]/10000):0;
      if(row.get_isCanBreak==='true'&&!(max>0))throw Error(`缺少架势成长 ${id}/${r.level}`);
      return [r.level, Math.round(base[3]*growth[3]/10000), Math.round(base[5]*growth[5]/10000),max];
    });
    if (levels.length !== 110 || levels.some(([lv,def,hp],i) => lv !== i+1 || !(hp>0 && def>=0))) throw Error(`敌人曲线无效 ${id}`);
    const groups = new Set((byEnemy.get(id) ?? []).filter(p => p.levelPolicy === 1).map(p => p.levelParameter));
    const presets = world.filter(w => groups.has(w.groupid)).map(w => ({ map:String(w.mapid),wl:w.difficultLv,lv:w.monsterLevel }));
    const icon = `/data/media/enemies/${id}.webp`;
    enemies.push({ id, name, category: ['','Boss','精英','普通'][source.enemyType], element: splitList(source.element).map(n => '无火风地木冰水雷光暗'[n]).join('/'),
      icon: existsSync(new URL(`../../public${icon}`,import.meta.url)) ? icon : null, maxLevel:levels.length, critRate:+base[7], critDamage:+base[8], levels,
      world: presets.filter((w,i) => presets.findIndex(r => r.wl === w.wl) === i && !presets.some(r => r.wl === w.wl && r.lv !== w.lv)) });
  }
  identicalIds('可选敌人',enemies.map(r=>r.id),[...catalog.keys()].filter(id=>!['320001','320002','320003'].includes(id)));
  return enemies;
}
