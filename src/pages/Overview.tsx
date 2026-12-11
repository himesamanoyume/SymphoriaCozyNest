import { Fragment, useEffect, useMemo, useState } from "react";
import { buildOverview, FACILITY_BY_ID, LABOR_ICON, ranch, WANT_HINT, WANT_LABEL, petImage } from "../logic";
import PetRow from "../components/PetRow";
import { useProgress } from "../store";

interface Props {
  world: { level: number; bonus: number };
}

export default function Overview({ world }: Props) {
  const cards = useMemo(() => buildOverview(world.bonus), [world.bonus]);
  const prog = useProgress();
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3600);
    return () => window.clearTimeout(timer);
  }, [notice]);

  /** 点卡片右上角的设施名：在精灵笔记里为这个设施新建一张进度记录卡。 */
  const addFacility = (facilityId: string) => {
    const fac = FACILITY_BY_ID.get(facilityId);
    if (!fac) return;
    const used = prog.items.filter((it) => it.fac === facilityId).length;
    if (used >= fac.limit) {
      setNotice(`「${fac.name}」已有 ${used} 张记录卡（上限 ${fac.limit} 张）`);
      return;
    }
    const slots = fac.slots ? `（包含${fac.slots.map(slot => slot.label).join('、')}）` : '';
    if (!confirm(`在精灵笔记里为「${fac.name}」新建一张设施进度卡${slots}？`)) return;
    prog.add(facilityId, fac.slots ? fac.slots.map((s) => s.key) : [null], fac.limit);
    setNotice(`已把「${fac.name}」加入精灵笔记`);
  };

  return (
    <>
      <p className="lede">
        每个工种只列出<b>有不可替代之处</b>的奇波：资质达到「野外可抓最高值」以上的全部候选，来源（野外 /
        Boss / 孵蛋）都标出来。资质上界已按<b>世界等级 {world.level}（+{world.bonus}）</b>换算。
        点卡片右上角的设施名，可以在<b>精灵笔记</b>里新建对应的培养进度记录卡。
      </p>
      <div className="muted overview-notice" role="status">{notice}</div>

      <div className="grid grid-top">
        {cards.map((card) => (
          <article key={card.key} className="card">
            <header className="card-head">
              {LABOR_ICON[card.laborId] && <img className="labor-icon" src={LABOR_ICON[card.laborId]} alt="" loading="lazy" />}
              <h3>{card.labor}</h3>
              <span className="card-where">
                {card.facilities.map(({ id, name }, i) => (
                  <Fragment key={`${id}-${name}`}>
                    {i > 0 && <span className="card-where-sep" aria-hidden="true">/</span>}
                    <button
                      type="button"
                      className="card-where-item"
                      title="加入精灵笔记，记录这个设施的培养进度"
                      onClick={() => addFacility(id)}
                    >
                      {name}
                    </button>
                  </Fragment>
                ))}
              </span>
            </header>
            <div className="card-rule">
              天赋建议装 <b>{WANT_LABEL[card.want]}</b>
              {WANT_HINT[card.want] ? `（${WANT_HINT[card.want]}）` : ""}
            </div>
            {card.candidates.map((e) => (
              <PetRow key={e.pet.id} e={e} />
            ))}
          </article>
        ))}
      </div>

      <section className="section">
        <h2>
          牧场每日期望
          <span className="h2-hint">
            {ranch.roster.length} 只覆盖 {ranch.materials.length} 种素材 · 不吃天赋
          </span>
        </h2>
        <div className="grid">
          {ranch.roster.map((r) => (
            <article key={r.id} className="card">
              <div className="pet-row">
                <img src={petImage(r.id)} alt={r.name} loading="lazy" />
                <div className="pet-info">
                  <div className="pet-name">{r.name}</div>
                  <div className="pet-sub">
                    {r.stage} · {r.element} · {r.maps || "—"}
                  </div>
                </div>
                <div className="pet-value">
                  <div className="pv-num">{r.items.length}</div>
                  <div className="pv-unit">类素材</div>
                </div>
              </div>
              <div className="ranch-items">
                {r.items.map((i) => (
                  <span key={i.name} className="ranch-item">
                    {i.name}
                    <b>{i.v}</b>
                  </span>
                ))}
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="notes">
        <article>
          <h4>候选规则</h4>
          <ul>
            <li>门槛 = 可野外获取奇波的最高资质</li>
            <li>资质 ≥ 门槛的野外 / Boss / 孵蛋全部列出</li>
            <li>同演化线且同资质，只留最低阶段</li>
            <li>低于门槛的一律过滤，不看来源</li>
          </ul>
        </article>
        <article>
          <h4>天赋怎么装</h4>
          <ul>
            <li>
              <b>燃火 / 锻造</b>：小胃口的好帮手
            </li>
            <li>
              <b>手工</b>：磨坊用磨制先锋，其余天性返材料
            </li>
            <li>
              <b>元素</b>：石炉类提炼天性；祭坛用元素能手
            </li>
            <li>
              <b>采集</b>：先锋减间隔
            </li>
            <li>
              <b>耕作 / 浇水</b>：金技能优先
            </li>
            <li>
              <b>孵化桩</b>：按秒直减
            </li>
            <li>
              天赋等级：<b className="lv-1">1 蓝</b> / <b className="lv-2">2 紫</b> /{" "}
              <b className="lv-3">3 金</b>；本页按 3 级展示，悬停可看数值与描述
            </li>
          </ul>
        </article>
        <article>
          <h4>两套算法</h4>
          <ul>
            <li>
              加工：<code>资质 ÷ (1 − 资质/100)</code>
            </li>
            <li>
              采集 / 耕作：<code>ceil(资质 ÷ 3) % 速度</code>
            </li>
            <li>
              孵化：<code>直接减秒</code>
            </li>
            <li>天赋与资质加算，所以时间 -10% 收益远大于双倍 10%</li>
          </ul>
        </article>
        <article>
          <h4>牧场</h4>
          <ul>
            <li>不吃天赋，只看资质与每日期望</li>
            <li>焰光石原石 12/日 是素材自身上限</li>
            <li>新鲜的蛋 / 醇厚的奶 / 蜜汁 144/日</li>
            <li>9 只互不交叉，22 种素材各归一只</li>
          </ul>
        </article>
      </section>
    </>
  );
}
