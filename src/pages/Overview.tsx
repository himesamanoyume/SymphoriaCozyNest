import { Fragment, useMemo } from "react";
import { buildOverview, FACILITY_BY_ID, LABOR_ICON, ranch, WANT_HINT, WANT_LABEL, petImage } from "../logic";
import PetRow from "../components/PetRow";
import MountSpeedTable from "../components/MountSpeedTable";
import { useProgress } from "../store";
import { Card, CardHead } from "../ui/Card";
import { confirmAction, toast } from "../ui/feedback";

interface Props {
  world: { level: number; bonus: number };
}

export default function Overview({ world }: Props) {
  const cards = useMemo(() => buildOverview(world.bonus), [world.bonus]);
  const prog = useProgress();

  /** 点卡片右上角的设施名：在精灵笔记里为这个设施新建一张进度记录卡。 */
  const addFacility = async (facilityId: string) => {
    const fac = FACILITY_BY_ID.get(facilityId);
    if (!fac) return;
    const used = prog.items.filter((it) => it.fac === facilityId).length;
    if (used >= fac.limit) {
      toast(`「${fac.name}」已有 ${used} 张记录卡（上限 ${fac.limit} 张）`, "info");
      return;
    }
    const slots = fac.slots ? `（包含${fac.slots.map(slot => slot.label).join('、')}）` : '';
    const ok = await confirmAction({
      title: '加入精灵笔记？',
      message: `为「${fac.name}」新建一张设施进度卡${slots}。`,
      confirmLabel: '新建',
    });
    if (!ok) return;
    prog.add(facilityId, fac.slots ? fac.slots.map((s) => s.key) : [null], fac.limit);
    toast(`已把「${fac.name}」加入精灵笔记`);
  };

  return (
    <>
      <p className="lede">
        每个工种按设施体型筛选，列出资质达到<b>野外可抓最高值</b>及以上的候选，来源（野外 /
        Boss / 孵蛋）都标出来。资质上界已按<b>世界等级 {world.level}（+{world.bonus}）</b>换算。
        右侧百分比为资质本身的效果，天赋单独列出。点卡片右上角的设施名，可在<b>精灵笔记</b>里新建设施记录。
      </p>

      <div className="grid grid-top">
        {cards.map((card) => (
          <Card key={card.key}>
            <CardHead>
              {LABOR_ICON[card.laborId] && <img className="labor-icon" src={LABOR_ICON[card.laborId]} alt="" loading="lazy" />}
              <h3>{card.labor}</h3>
              <span className="card-where">
                {card.facilities.map(({ id, name }, i) => (
                  <Fragment key={`${id}-${name}`}>
                    {i > 0 && <span className="card-where-sep" aria-hidden="true">/</span>}
                    <button
                      type="button"
                      className="card-where-item"
                      aria-label={`把「${name}」加入精灵笔记`}
                      onClick={() => { void addFacility(id); }}
                    >
                      {name}
                    </button>
                  </Fragment>
                ))}
              </span>
            </CardHead>
            <div className="card-rule">
              {card.want === 'other' ? '按资质选择，无指定天赋' : <>
                天赋建议装 <b>{WANT_LABEL[card.want]}</b>
                {WANT_HINT[card.want] ? `（${WANT_HINT[card.want]}）` : ""}
              </>}
            </div>
            {card.candidates.map((e) => (
              <PetRow key={e.pet.id} e={e} />
            ))}
          </Card>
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
            <Card key={r.id}>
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
            </Card>
          ))}
        </div>
      </section>

      <MountSpeedTable />

      <section className="notes">
        <article>
          <h4>工种候选规则</h4>
          <ul>
            <li>门槛 = 符合设施体型的野外奇波最高资质</li>
            <li>资质 ≥ 门槛的野外 / Boss / 孵蛋全部列出</li>
            <li>同演化线且同资质，只留最低阶段</li>
            <li>低于门槛的一律过滤，不看来源</li>
          </ul>
        </article>
        <article>
          <h4>天赋怎么装</h4>
          <ul>
            <li>
              <b>熔炉 / 熔炼铺 / 锻造铺</b>：小胃口的好帮手省饱食
            </li>
            <li>
              <b>手工</b>：磨坊用磨制先锋；制革、纺织设施用对应天性返材料
            </li>
            <li>
              <b>元素</b>：元素石炉用提炼天性；祭坛按产物元素选择对应能手，列出多个时任选其一
            </li>
            <li>
              <b>采集</b>：先锋减间隔
            </li>
            <li>
              <b>耕作小屋</b>：种植先锋用于播种，浇水先锋用于浇水，收获不要求种植先锋
            </li>
            <li>
              <b>孵化桩</b>：资质缩短孵化时间，促进孵化天赋另按秒减时
            </li>
            <li>
              天赋等级：<b className="lv-1">1 蓝</b> / <b className="lv-2">2 紫</b> /{" "}
              <b className="lv-3">3 金</b>；本页按 3 级展示，悬停可看数值与描述
            </li>
          </ul>
        </article>
        <article>
          <h4>资质效果怎么看</h4>
          <ul>
            <li>右侧百分比按资质查表，不含天赋、科技或其他加成，不代表实际产量。</li>
            <li>加工、锻造、采集、浇水和孵化分别计算减时。如资质 88，加工减时 84%，采集间隔缩短 27.98%。</li>
            <li>播种提高不消耗种子的概率；收获提高获得种子的概率。</li>
            <li>自定义资质超出 1–100 的整数档时，效果显示「—」，不影响候选筛选。</li>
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
