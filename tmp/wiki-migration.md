# promilia.wiki 抓取规范化：重跑一致性报告

基准：本次迁移前的 `public/data`（媒体搬到 `public/data/media/<kind>`、并把 JSON 内本地引用改成 `/data/media/...` 之后）。
方法：把该基准复制到 `tmp/wiki-baseline`，再用新的 `scripts/wiki/*` 重跑全部维度，逐字段对拍（对象按 id / id|level 作键，数组按 id；键顺序与文件顺序不计）。

## 总览

| 维度 | 产物 | 重跑一致性 | 备注 |
| --- | --- | --- | --- |
| 属性 | `loadout.json#attributes` | 193/193 一致 | `ratio` 统一为 `false`（既有数据即如此，维基为 `true`） |
| 角色 | `loadout.json#heroes` | 23/23 一致 | 名称取自 hero 目录，头像/技能图标落 `media/heroes`、`media/skills` |
| 角色技能 | `hero-skills.json` | 23/23 一致 | 被动技能2（id `*62`）维基无图标，按字段级一致省略 `icon` |
| 物品（装备） | `loadout.json#equipment` | 147/147 一致 | 聚合接口直出；`href/levels/imageSource` 丢弃，`professionMatch` 固定 null，`icon` 落 `media/equipment` |
| 词条 | `loadout.json#entries` | 654/654 一致 | 由聚合 `entries` 按 id 展平，丢弃 `runs/image/sourceId` |
| 灵子 | `soulessence.json` | 77/77 一致 | `version` 取当次抓取的资源号，`maxStar` 固定 5 |
| 奇波技能 | `pet-skills.json` | 215/215 一致 | `factors=petFactors.innate`，`specialFactors=petFactors.specialInnate`，技能取 `petSkills.battle` |
| 奇波培养 | `pet-builds.json` | 215/215 一致 | 六维、因子池、培育底子均来自 `pet-attribute-model.json` / `pet-factor-pools.json` |
| 敌人 | `enemies.json` | 390/390 一致 | 等级表取 `[level, defense, hp]`；`world` 取 `enemyStats.presets(kind=world)` |
| 基础媒体 | `media/{marks,icons,labor}` | 37 个文件存在 | 来自属性模型与固定路径，不参与 JSON 对拍 |

结论：**全部维度均可从现行维基数据复原，无静默丢失的字段。**

## 逐维度说明与已知差异（不影响字段级一致）

1. **`loadout.json#attributes.ratio`**：维基 `ratio=true`（百分比属性），既有数据全部 `false`。为保持字段级一致，脚本按既有约定统一写 `false`。这是唯一“维基值 → 本项目约定值”的归一化，已在代码注释标明。
2. **`enemies.json` 排序与索引键**：既有文件是数组，但顺序不是当前 enemy 目录顺序（应为旧版目录顺序）。脚本按当前目录顺序输出数组；消费端按数组遍历、按 `id` 使用，顺序无意义。按 `id` 对拍 390 条完全一致。
3. **占位敌人 `maxLevel`**：`320001/320002/320003` 维基详情没有 `enemyStats`，既有数据给 `110`。脚本用当前游戏等级上限常量 `110` 兜底（代码注释已说明）。
4. **6 个敌人的图标**：目录 `image.url` 指向 `/api/dataset/v1/objects/...` 且返回 404；既有数据 `icon=null`。脚本对 `/api/dataset` 前缀直接置 `null`，不下载。
5. **角色技能图标**：`*62`（被动技能2）维基无 `image`，既有数据无 `icon` 字段；脚本按“有图才写 icon”处理，字段级一致。
6. **角色详情没有 `growthSources`**：版本守卫取角色 + 装备两个详情里的 `CN_PC_<gameVersion>_<resourceVersion>`，两者必须一致；不一致时中止，`--accept-version` 才会显式改 `meta.json`。
7. **媒体下载**：文件已存在即跳过（迁移已把既有媒体搬到 `public/data/media`，因此重跑不会重复下载）；`skills` 固定 `.png`，其余 `.webp`，与既有命名一致。

## 复跑方式

```bash
node scripts/wiki/heroes.mjs        # loadout.json 的 attributes + heroes，以及 hero-skills.json
node scripts/wiki/equipment.mjs     # loadout.json 的 equipment + entries
node scripts/wiki/pets.mjs          # pet-skills.json + pet-builds.json
node scripts/wiki/soulessence.mjs   # soulessence.json
node scripts/wiki/enemies.mjs       # enemies.json
node scripts/wiki/media.mjs         # marks/icons/labor 图标
node scripts/wiki/index.mjs         # 依次跑全部，最后写 meta.json
```

版本不一致时默认中止；确认要更新数据时，先改 `public/data/meta.json`，或显式：
```bash
node scripts/wiki/index.mjs --accept-version
```
