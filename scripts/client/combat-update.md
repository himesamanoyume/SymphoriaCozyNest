# 更新角色和奇波的战斗资料

## 来源和隔离复建

1. 保留原始 PC 全量导出和同版本国服 Android 表。检查 `export-<导出版本>.txt` 的全量完成标志、逐表行数、分页和错误。原始实采和派生修复副本分目录保存；`recover-export-421.mjs` 只适用于已核实的那次超时。
2. 在 `combat-source.mjs` 绑定游戏版本、导出版本、国服资源版本、目录、逐页指纹清单及清单的 SHA256。清单格式为 `{ "files": { "分片文件名": { "sha256": "…" } } }`。从导出报告分别核对 `precisionRows` 和 `slots`。`baseOnly` 仅登记已核实无升级记录的物种。缺页、同编号不同内容或跨端语义漂移均应先查来源。
3. 在仓库根目录运行 `node scripts/client/check-rotation-export.mjs <PC目录> <导出版本>`，然后运行 `node scripts/client/stage-combat.mjs <PC目录> <游戏版本> <导出版本>`。国服表默认从 `tmp/cn-<资源版本>` 读取，可用进程级 `SYMPHORIA_CN_DIR` 指向含 `version.json` 和 `tables/` 的目录。临时目录及缓存放在项目 `tmp/`。
4. 检查打印的 `tmp/combat-batch-*/review.json`。`extension` 记录新增角色、物种、变动档位、持有者和需核对的机制。`rules` 列出逐档正文与归属变化，`changes` 包括正文不变时的轨道、属性和逻辑参数变化。`costs` 单列星携面板与实际冷却的差异。生成器报错时先看 `incomplete` 和错误；生成中断的批次不能用于替换。
5. 查看 `extension.catalogs`。装备、品质、套装、词条、灵子、属性、敌人、阶段、深渊条目与分组、普攻衔接按编号列出 `added / removed / changed`。PC 的装备等级表还含未开放物品，校验时从可用主表找成长曲线。灵子星级和突破核对双向归属。套装、战斗属性、敌人及深渊与国服清单核对；当前国服快照缺完整装备和灵子主表，仍需核对 PC 完整报告、页哈希与关联表。

## 哪些部分可以复用

- `roster.mjs` 双向核对可用角色、战斗物种、角色槽位、定弦和技能档位。结构沿用六个角色技能（前四各十二级，后两各一级）、零至六定弦、奇波五档；共用特技和合击按技能去重，升级按物种保存。现有国服快照没有奇波升级表，门槛由 PC `pet-skill` 核对。结构本身改变时需同步修改界面和运行时。
- 角色按 `heroSegments.ts` 的父子关系和动作匹配。`directGroup` 只接受同一动作、同一基础播放器、完整且不交错的直接框，并与同档基础倍率合计对照。`mainSkills.ts` 的常规施放增益只处理限定句式。遇到条件、形态、资源、跨人交接，按实际来源登记规则；已有专属角色继续使用原规则。装备和自定义效果都走战斗事件时钟。
- `precision.basicLinks` 提取零偏移、播放器 0、明确指向下一个子动作的 `010` 候选。先查同档伤害与入口，再在 `basicChain.ts` 登记每段击数并补 `mechanism-audit.ts` 的原始判定回放。连续输入取各窗口起点，帧数累加后再转毫秒，末段保留完整后摇。空输入字段不能放开任意取消。多播放器、非默认组、手填段间等待与不完整连段单独核实。
- 消耗包先按父路径、技能、播放器、帧、组与槽位区分。两路相同的本体只算一次，再查实付专有元素。末音普五第 47 帧的雷印在 `109001049` 内，公式 `102100` 检查 `109001270`，与普四第 29 帧的消费包一致。正文省略的外层条件要从原始引用逐级核查。
- `pet-programs.mjs` 按正文编译施放及印记；`directPetGroups` 逐档验证轨道、元素、属性及顺序。可由同一轨道确定的异元素编号保留到每一击。弹道、条件、同帧多框、重复接触、混合播放器需要另外取证。`pet-scales.mjs` 按各档参数核对缩放；受益对象与生效时点仍须在 `petEffects.ts`、`petCombat.ts` 等处核查。
- `key / legacyKey` 决定旧轴恢复，`castGroup` 决定施放边界，`referenceKey ?? block` 只归集正文。调整命中数时要单独校验削韧、回能、暴击、印记、时限及多目标，并检查是否需要递增 `segmentRevision`。排轴自定义触发在 `customEffects.ts` 声明，事件在 `engine.ts` 的原事件源派发；同一事件不可在遍历每个队员的循环中重复发放。
- `lastHit` 取这次施放最后一个直接命中，`finishHit` 保留技能指定终结组。目标状态按波次内实例记录，旧冷却默认共享。自定义暴击与装备共用同一击的抽样，合并前核对到期和每个目标的冷却。超过 256 条历史时优先保留当前层数分布，层内的到期时间仍近似。新增触发应同时验证筛选项、手填轴、分叉、时限和重放。

## 验收与批次锁

先运行 `node node_modules/vitest/vitest.mjs run test/combat/roster.test.ts`。其中使用未登记编号演练同倍率分组、共用技能、新增施放增益、毕业搭配与排轴回放；只验证样本覆盖的结构。真实新版必须核对新增和变化的每个机制，不能从演练推断适配完成。

审阅候选批次后，再在开发工作树用 `node scripts/client/build-rotation-data.mjs <PC目录>` 生成正式资料。保持与隔离复建相同的双端来源。核准差异后按 `check-combat-data.mjs` 的提示使用 `--write --reviewed=<已复核批次指纹>`，核对变更范围，不随生成器自动放行规则。最后执行：

- `node scripts/client/check-catalog.mjs <PC目录> <国服目录>`：隔离复建应无差异。
- `node node_modules/vite-node/vite-node.mjs scripts/client/mechanism-audit.ts`：按原始配置反查，检查 `conditionalGroups` 中的播放器、帧、条件与样本数。特殊弹道、替换、召唤等仍有批次专属断言，出现新机制应先补充独立预期和反例。
- `node node_modules/vite-node/vite-node.mjs scripts/audit-combat.ts --evidence`：核对逐句来源、实队前置、支付和候选恢复。对照 `tmp/combat-coverage-*.json` 与 `tmp/mechanism-audit-*.json` 区分未核、估算和可直接验证的结论。
- 运行相关单元测试、类型检查、构建与串行无头 Edge 回归。保留原始证据、正式报告、手填条件及旧轴。
