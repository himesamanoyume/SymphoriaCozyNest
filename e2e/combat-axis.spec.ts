import { expect, test } from '@playwright/test';
import { corrected } from '../test/combat/fixtures/symphoria';

test('47 行输出轴：派生绽放不改写存档，Worker 第一名与实际结算一致', async ({ page }) => {
  test.setTimeout(150_000);
  await page.addInitScript(share => localStorage.setItem('symphoria.axis.v1', JSON.stringify(share)), corrected);
  await page.goto('/builds');
  const results = page.getByRole('region', { name: '求解结果候选' });
  await expect(results).toContainText('搜索最优解', { timeout: 20_000 });
  await expect(results.locator('.solution-card')).toHaveCount(0);
  await expect(page.locator('.axis-result-name').filter({ hasText: '绽放' })).toHaveCount(6);
  await expect(page.locator('.axis-result-row')).toHaveCount(53);
  await page.getByRole('button', { name: '搜索最优解' }).click();
  await expect(results).toContainText('正在搜索配队方案');
  await expect(page.locator('.solve-summary')).toContainText('已填入队伍配装', { timeout: 115_000 });
  const backend = await page.evaluate(() => {
    const scope = window as Window & { __computeBackend?: string; __computeBackendStatus?: import('../src/logic/computeBackend').ComputeBackendStatus };
    return { actual: scope.__computeBackend, report: scope.__computeBackendStatus };
  });
  expect(backend.report?.compute?.backend).toBe(backend.actual);
  expect(backend.report?.detected).toBeTruthy();
  expect(backend.report!.compute!.gpuPanels + backend.report!.compute!.cpuPanels).toBeGreaterThan(0);
  const cards = page.locator('.solution-card');
  await expect(cards).toHaveCount(50);
  const labels = await cards.evaluateAll(nodes => nodes.map(node =>
    [node.querySelector('.solution-team')?.textContent, node.querySelector('.solution-pets')?.textContent].join('|')));
  expect(new Set(labels).size).toBe(50);
  expect(new Set(await cards.locator('b').allTextContents()).size).toBeGreaterThan(1);
  const best = await page.locator('.solution-card b').first().innerText();
  await expect(page.locator('.solve-score b')).toHaveText(best);
  const heading = page.getByRole('heading', { name: /^输出轴结算/ });
  await expect(heading).toContainText(best);
  await expect(page.getByText(/米砂星鸣命中后拾取4颗灵木之种/)).toBeVisible();
  // 拾取 4 点，主控实付 5 枚风印记再恢复 1.5 点。
  await expect(page.getByText(/消耗 100 点，已知恢复 5\.5 点/)).toBeVisible();
  await expect(page.getByText(/莉莉星决按全中取得上限3枚风印记估算/)).toBeVisible();
  await expect(page.getByText(/米砂消耗1枚风印记/)).toBeVisible();
  await page.getByText('星鸣冷却', { exact: true }).click();
  const echo = page.locator('.term-tip:not([hidden])');
  await expect(echo).toContainText('莉莉 · 星鸣 Lv12：基础 18 秒');
  await expect(echo).toContainText('米砂 · 星鸣 Lv12：基础 24 秒');
  await expect(echo).not.toContainText('西芙莉雅 · 星鸣');
  await expect(echo).toContainText('西芙莉雅 · 入场星携');
  await expect(echo).toContainText('米砂 · 离场星携');
  await expect(echo).toContainText('星鸣减秒不抵扣星携间隔');
  await page.getByText('星鸣冷却', { exact: true }).click();
  await page.getByText('角色与装备治疗', { exact: true }).click();
  const healing = page.locator('.term-tip:not([hidden])');
  await expect(healing).toContainText(/米砂 · 森之祈愿.*共 5 次/);
  await expect(healing).toContainText(/米砂 · 林隙留影.*共 4 次/);
  await expect(healing).toContainText('治疗加成与每位受益者的受疗加成相加，最后取整，恰好半点时取偶数');
  await page.getByText('角色与装备治疗', { exact: true }).click();
  const next = page.locator('.solution-card').last();
  const score = await next.locator('b').innerText();
  await next.click();
  await expect(page.locator('.solve-score b')).toHaveText(score);
  await expect(heading).toContainText(score);
  await page.getByRole('button', { name: '导出输出轴' }).click();
  const share = JSON.parse(await page.locator('.io-panel textarea').inputValue());
  expect(share.segments).toEqual(corrected.segments);
  expect(share.groups).toEqual(corrected.groups);
  await page.getByRole('button', { name: '受击', exact: false }).first().click();
  await expect(page.locator('.solution-card')).toHaveCount(0);
  await expect(page.locator('.solution-row')).toContainText('搜索最优解');
});

test('枫糖切换后只追加主控本体连击，卸下定弦后恢复，分享仍是原来的轴', async ({ page }) => {
  const share = { ...corrected, segments: corrected.segments.slice(2, 5) };
  await page.addInitScript(value => localStorage.setItem('symphoria.axis.v1', JSON.stringify(value)), share);
  await page.goto('/builds');
  const ally = page.locator('.build-right .member-card:not(.active):not(.pet-build-card)').first();
  await ally.locator('.member-hero .cbx-display').click();
  await page.getByRole('option', { name: /枫糖/ }).click();
  const rows = page.locator('.axis-result-row');
  await expect(rows).toHaveCount(3);
  await ally.locator('.grade-btn').first().click();
  await expect(rows).toHaveCount(5);
  const combos = rows.filter({ hasText: '枫糖 · 喵喵连击' });
  await expect(combos).toHaveCount(2);
  await combos.first().locator('.axis-result-calc').click();
  await expect(page.locator('.term-tip:not([hidden])')).toContainText('主控本体各击快照');
  await page.getByRole('button', { name: '导出输出轴' }).click();
  expect(JSON.parse(await page.locator('.io-panel textarea').inputValue()).segments).toEqual(share.segments);
  await ally.locator('.grade-btn').first().click();
  await expect(rows).toHaveCount(3);
});

test('莉莉二定弦的名称和类型都能打开、固定和关闭详细说明', async ({ page }) => {
  await page.addInitScript(share => localStorage.setItem('symphoria.axis.v1', JSON.stringify(share)),
    { ...corrected, segments: corrected.segments.slice(2, 5) });
  await page.goto('/builds');
  const ally = page.locator('.build-right .member-card:not(.active):not(.pet-build-card)').first();
  await ally.locator('.member-hero .cbx-display').click();
  await page.getByRole('option', { name: /莉莉/ }).click();
  await ally.locator('.grade-btn').nth(1).click();
  await page.keyboard.press('Escape'); // 先收起定弦选择器本身的说明
  const item = ally.locator('.combat-item').filter({ hasText: '随风绒羽' });
  const tip = page.locator('.term-tip:not([hidden])');
  await expect(item).not.toContainText('风属性伤害提高');
  for (const label of ['随风绒羽', '定弦 2']) {
    const trigger = item.getByText(label, { exact: true });
    await trigger.hover();
    await expect(tip).toContainText('全队造成的风属性伤害提高15%，持续15秒');
    await trigger.click();
    await page.mouse.move(1, 1);
    await expect(tip).toHaveClass(/is-pinned/);
    await page.keyboard.press('Escape');
    await expect(tip).toHaveCount(0);
  }
});

test('支援米砂的六定弦单列治疗叠层，降档后移除，不改变输出轴', async ({ page }) => {
  const share = { ...corrected, segments: corrected.segments.slice(2, 5) };
  await page.addInitScript(value => localStorage.setItem('symphoria.axis.v1', JSON.stringify(value)), share);
  await page.goto('/builds');
  const ally = page.locator('.build-right .member-card:not(.active):not(.pet-build-card)').first();
  await ally.locator('.member-hero .cbx-display').click();
  await page.getByRole('option', { name: /米砂/ }).click();
  const buffs = ally.locator('.member-buffs');
  await ally.locator('.grade-btn').nth(5).click();
  await expect(buffs).toContainText('果实于岁月中酝酿');
  await expect(buffs).toContainText('轴内最高 6 层');
  await ally.locator('.grade-btn').nth(4).click();
  await expect(buffs).not.toContainText('果实于岁月中酝酿');
  await expect(page.locator('.axis-result-row')).toHaveCount(3);
});

test('卡塔露离场盾展示来源、单次盾量和继承假设，不向轴插入攻击', async ({ page }) => {
  const share = { ...corrected, segments: corrected.segments.slice(2, 5) };
  await page.addInitScript(value => localStorage.setItem('symphoria.axis.v1', JSON.stringify(value)), share);
  await page.goto('/builds');
  const ally = page.locator('.build-right .member-card:not(.active):not(.pet-build-card)').first();
  await ally.locator('.member-hero .cbx-display').click();
  await page.getByRole('option', { name: /卡塔露/ }).click();
  await page.getByText('角色与装备护盾', { exact: true }).click();
  const tip = page.locator('.term-tip:not([hidden])');
  await expect(tip).toContainText('卡塔露：星决独立盾，持续24秒，离场后交给主控，不算新获得');
  await expect(tip).toContainText(/获得 \d+ 点/);
  await expect(page.locator('.axis-result-row')).toHaveCount(3);
});

test('红宝石新连段拒绝跳段且保留旧强化普攻键，分享不改写', async ({ page }) => {
  const share = { ...corrected, heroId: '103002', heroName: '红宝石',
    segments: ['reload', 'burst:2', 'burst:1', '1', 'reload', 'seg:1'].map((key, i) => ({ ...corrected.segments[i], componentKey: `10300201:${key}`, produce: {} })) };
  await page.addInitScript(value => localStorage.setItem('symphoria.axis.v1', JSON.stringify(value)), share);
  await page.goto('/builds');
  const rows = page.locator('.axis-result-row');
  await expect(rows).toHaveCount(6);
  await expect(rows.nth(3).locator('.axis-result-damage')).toHaveText('0');
  await rows.nth(3).locator('.axis-result-calc').click();
  await expect(page.locator('.term-tip:not([hidden])')).toContainText('正文合计仅作参考');
  await expect(rows.nth(1).locator('.axis-result-damage')).toHaveText('0');
  await rows.nth(1).locator('.axis-result-calc').click();
  await expect(page.locator('.term-tip:not([hidden])')).toContainText('下一段应为第1段');
  await expect(rows.nth(2).locator('.axis-result-damage')).not.toHaveText('0');
  await expect(rows.last()).toContainText('强化普攻终结');
  await page.getByRole('button', { name: '导出输出轴' }).click();
  expect(JSON.parse(await page.locator('.io-panel textarea').inputValue()).segments).toEqual(share.segments);
});

test('末音支援三轮产雷的操作提示与星鸣冷却账一致', async ({ page }) => {
  const share = { ...corrected, segments: [{ ...corrected.segments[2], consume: { 雷: 3 } }] };
  await page.addInitScript(value => localStorage.setItem('symphoria.axis.v1', JSON.stringify(value)), share);
  await page.goto('/builds');
  const ally = page.locator('.build-right .member-card:not(.active):not(.pet-build-card)').first();
  await ally.locator('.member-hero .cbx-display').click();
  await page.getByRole('option', { name: /末音/ }).click();
  const plan = page.locator('.panel', { hasText: '印记供给' }).first();
  await expect(plan).toContainText('末音入场后按普攻派生追击');
  await expect(plan).toContainText('末音第2次星鸣中按攻击键派生追击');
  await expect(plan).not.toContainText('法兰塔星鸣');
  await page.getByText('星鸣冷却', { exact: true }).click();
  await expect(page.locator('.term-tip:not([hidden])')).toContainText('初始按 2 次充能估算，施放 2 次');
});

test('阿比重击只在可破架势目标说明中列出效率，不自动点亮破架势', async ({ page }) => {
  const share = { ...corrected, heroId: '107003', heroName: '阿比',
    segments: ['10700321:seg:0', '10700301:charge:1'].map((componentKey, i) => ({ ...corrected.segments[i], componentKey, produce: {} })) };
  await page.addInitScript(value => localStorage.setItem('symphoria.axis.v1', JSON.stringify(value)), share);
  await page.goto('/builds');
  const stagger = page.locator('.enemy-meta [role=note]');
  await expect(stagger).toHaveText('架势 不可破');
  await page.locator('.enemy-combo .cbx-display').click();
  await page.getByRole('option', { name: /霜刃狼/ }).first().click();
  await expect(stagger).toHaveText('架势 8857');
  await stagger.click();
  const tip = page.locator('.term-tip:not([hidden])');
  await expect(tip).toContainText('阿比 · 重击命中（第2行）：敌方架势被破坏效率提高30%');
  await expect(page.getByRole('button', { name: /全程破架势/ })).toHaveAttribute('aria-pressed', 'false');
});

test('已施放星决但没有风印记时报告库存不足，不误报缺少动作前置', async ({ page }) => {
  const share = { ...corrected, segments: corrected.segments.slice(12, 16) };
  await page.addInitScript(value => localStorage.setItem('symphoria.axis.v1', JSON.stringify(value)), share);
  await page.goto('/builds');
  const last = page.locator('.axis-result-row').last();
  await expect(last.locator('.axis-result-damage')).toHaveText('0×5');
  await last.locator('.axis-result-calc').click();
  await expect(page.locator('.term-tip:not([hidden])')).toContainText('印记不足，未触发');
});

test('计算中取消或修改战斗条件后终止旧任务，不应用旧队伍', async ({ page }) => {
  await page.addInitScript(share => localStorage.setItem('symphoria.axis.v1', JSON.stringify(share)), corrected);
  await page.goto('/builds');
  const search = page.getByRole('button', { name: '搜索最优解' });
  for (const button of [page.getByRole('button', { name: '取消计算' }), page.getByRole('button', { name: '受击', exact: false }).first()]) {
    await search.click();
    await expect(page.locator('.solve-msg')).toContainText(/第 1 轮/);
    await button.click();
    await expect(search).toBeEnabled();
    await expect(page.locator('.solve-summary, .solution-card')).toHaveCount(0);
    await expect(page.locator('.axis-result-row')).toHaveCount(53);
  }
});

test('浏览器禁用 Worker 时可在主线程搜索中取消，结果不回填', async ({ page }) => {
  await page.addInitScript(share => {
    localStorage.setItem('symphoria.axis.v1', JSON.stringify(share));
    Object.defineProperty(window, 'Worker', { value: undefined });
  }, corrected);
  await page.goto('/builds');
  const search = page.getByRole('button', { name: '搜索最优解' });
  await search.click();
  await expect(page.locator('.solve-msg')).toContainText(/第 1 轮/);
  await page.getByRole('button', { name: '取消计算' }).click();
  await expect(search).toBeEnabled();
  await expect(page.locator('.solve-summary, .solution-card')).toHaveCount(0);
  await expect(page.locator('.axis-result-row')).toHaveCount(53);
});

test('缓存返回不同批次的技能公式时显示具体文件，不把正文回退当成完整结果', async ({ page }) => {
  await page.addInitScript(share => localStorage.setItem('symphoria.axis.v1', JSON.stringify(share)), corrected);
  await page.route('**/data/hero-formulas.json?*', route => route.fulfill({ json: { source: { sha256: 'stale' } } }));
  await page.goto('/builds');
  await expect(page.getByText(/战斗数据版本不一致：hero-formulas/)).toBeVisible();
  await expect(page.getByRole('button', { name: '搜索最优解' })).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('symphoria.axis.v1')!).segments)).toEqual(corrected.segments);
});

test('璐璐卡星鸣旧键可选加速蓄力，追加后仅保存真实动作',async({page})=>{
  const share={...corrected,heroId:'108002',heroName:'璐璐卡',groups:[],
    segments:[{...corrected.segments[0],componentKey:'10800212:0',produce:{},consume:{},groupId:null}]};
  await page.addInitScript(value=>localStorage.setItem('symphoria.axis.v1',JSON.stringify(value)),share);
  await page.goto('/builds');
  await expect(page.locator('.axis-seg')).toHaveCount(1);
  await page.locator('.axis-dock .axis-add-tab .cbx-display').click();
  await page.locator('.cbx-panel .cbx-option').filter({hasText:'星鸣后加速二段蓄力'}).click();
  await expect(page.locator('.axis-seg')).toHaveCount(3);
  const keys=await page.evaluate(()=>JSON.parse(localStorage.getItem('symphoria.axis.v1')!).value.segments.map((s:{componentKey:string})=>s.componentKey));
  expect(keys[0]).toBe('10800212:0');
  expect(keys.slice(1).every((k:string)=>k.startsWith('10800201:seg:'))).toBe(true);
});

test('反击后沿用原下拉选接完整普攻，保存实际段和支援条件，不保存快捷选项', async ({ page }) => {
  const supportFacts = { '107002': { ultimateToHeavyMs: 3000 } };
  const share = { ...corrected, heroId: '112001', heroName: '姬瑟贝露', groups: [], supportFacts, favorability: { '112001': 10, '107002': 0 },
    segments: [{ ...corrected.segments[0], componentKey: '11200121:seg:4', produce: {}, groupId: null }] };
  await page.addInitScript(value => localStorage.setItem('symphoria.axis.v1', JSON.stringify(value)), share);
  await page.goto('/builds');
  await expect(page.locator('.axis-seg')).toHaveCount(1);
  await page.locator('.axis-dock .axis-add-tab .cbx-display').click();
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '极限反击后接普攻第二段' }).click();
  await expect(page.locator('.axis-seg')).toHaveCount(3);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('symphoria.axis.v1')!).value);
  expect(stored.segments.map((s: { componentKey: string }) => s.componentKey)).toEqual(['11200121:seg:4', '11200101:seg:1', '11200101:seg:2']);
  expect(stored.supportFacts).toEqual(supportFacts);
  expect(stored.favorability).toEqual(share.favorability);
  await expect(page.locator('.stat-note').filter({ hasText: '好感度' })).toContainText('姬瑟贝露 Lv10');
});

test('红宝石长按按当前弹药展开，存入实际动作，耗尽后不再显示长按项', async ({ page }) => {
  const share = { ...corrected, heroId: '103002', heroName: '红宝石', groups: [],
    segments: [{ ...corrected.segments[0], componentKey: '10300201:reload', produce: {}, groupId: null }] };
  await page.addInitScript(value => localStorage.setItem('symphoria.axis.v1', JSON.stringify(value)), share);
  await page.goto('/builds');
  const add = page.locator('.axis-dock .axis-add-tab .cbx-display');
  await add.click();
  const hold = page.locator('.cbx-panel .cbx-option').filter({ hasText: '长按强化普攻' });
  await expect(hold).toContainText('第1段');
  await hold.click();
  await expect(page.locator('.axis-seg')).toHaveCount(2);
  await add.click();
  await expect(page.locator('.cbx-panel')).toBeVisible();
  await expect(hold).toHaveCount(0);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('symphoria.axis.v1')!).value);
  expect(stored.segments.map((s: { componentKey: string }) => s.componentKey)).toEqual(['10300201:reload', '10300201:burst:1']);
});

test('删除轴预设要确认，保留当前轴和其他角色的同名预设，刷新后不恢复', async ({ page }) => {
  await page.goto('/builds');
  const pick = page.locator('.axis-preset-pick .cbx-display');
  const add = page.locator('.axis-dock .axis-add-tab .cbx-display');
  await add.click();
  await page.locator('.cbx-panel .cbx-option').first().click();
  await page.locator('.axis-preset-save-open').click();
  await page.getByLabel('预设名称').fill('测试轴');
  await page.getByLabel('预设名称').press('Enter');
  await expect(pick).toBeVisible();
  await page.evaluate(() => {
    const key = 'symphoria.axis.presets.v1';
    const data = JSON.parse(localStorage.getItem(key)!);
    data.value.push({ ...data.value[0], heroId: 'other', id: 'other-preset' });
    localStorage.setItem(key, JSON.stringify(data));
  });
  await page.reload();
  await add.click();
  await page.locator('.cbx-panel .cbx-option').first().click();
  const segments = page.locator('.axis-seg');
  await expect(segments).toHaveCount(2);
  const remove = page.getByRole('button', { name: '删除预设：测试轴' });
  await pick.click();
  await remove.click();
  const dialog = page.getByRole('alertdialog', { name: '删除轴预设？' });
  await expect(dialog).toContainText('测试轴');
  await dialog.getByRole('button', { name: '取消' }).click();
  await expect(segments).toHaveCount(2);
  await pick.click();
  await remove.click();
  await dialog.getByRole('button', { name: '删除' }).click();
  await expect(pick).toHaveCount(0);
  await expect(segments).toHaveCount(2);
  await page.reload();
  await expect(segments).toHaveCount(2);
  await expect(pick).toHaveCount(0);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('symphoria.axis.presets.v1')!).value);
  expect(saved).toMatchObject([{ id: 'other-preset', name: '测试轴' }]);
});

test('兰香子旧星携反击随原等级解码，换级和跨等级读取预设始终保留原动作', async ({ page }) => {
  const share = { ...corrected, heroId: '101014', heroName: '兰香子', skillLevels: { '10101422': 3 }, groups: [],
    segments: [{ ...corrected.segments[0], componentKey: '10101422:seg:2', produce: {}, groupId: null }] };
  await page.addInitScript(value => localStorage.setItem('symphoria.axis.v1', JSON.stringify(value)), share);
  await page.goto('/builds');
  const row = page.locator('.axis-seg');
  await expect(row).toContainText('精准防御');
  await page.locator('.axis-preset-save-open').click();
  await page.getByLabel('预设名称').fill('旧反击');
  await page.getByLabel('预设名称').press('Enter');
  await page.getByRole('button', { name: /兰香子 星携技.*Lv3$/ }).click();
  await page.getByRole('option', { name: /Lv12/ }).click();
  await expect(row).toContainText('精准防御');
  await page.locator('.axis-preset-pick .cbx-display').click();
  await page.getByRole('option', { name: /旧反击/ }).click();
  await expect(row).toContainText('精准防御');
  await page.getByRole('button', { name: '导出输出轴' }).click();
  const saved = JSON.parse(await page.locator('.io-panel textarea').inputValue());
  expect(saved.skillLevels['10101422']).toBe(12);
  expect(saved.segments[0]).toMatchObject({ id: share.segments[0].id, componentKey: '10101422:native:10101449:101014091' });
});

test('失效组件键保留原行且不能静默求解，移除失效行后恢复', async ({ page }) => {
  const share = structuredClone(corrected);
  share.segments[0].componentKey = '10700121:seg:unknown';
  await page.addInitScript(value => localStorage.setItem('symphoria.axis.v1', JSON.stringify(value)), share);
  await page.goto('/builds');
  await expect(page.getByText(/有 1 行无法匹配/)).toBeVisible();
  const solve = page.getByRole('button', { name: '搜索最优解' });
  await expect(solve).toBeDisabled();
  await page.getByRole('button', { name: '移除未匹配的第1段' }).click();
  await expect(solve).toBeEnabled();
});
