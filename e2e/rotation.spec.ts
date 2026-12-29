import { expect, test, type Page } from '@playwright/test';
import { readReplay } from './rotation-rows';

async function pickLock(page: Page, label: string, query: string, expected: string) {
  await page.getByRole('button', { name: new RegExp(`^${label}：`) }).click();
  await page.getByRole('textbox', { name: label }).fill(query);
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: query }).first().click();
  await expect(page.getByRole('button', { name: `${label}：${expected}` })).toBeVisible();
}

async function addSkillRow(page: Page, cardIndex: number, skillTitle: string, rowText?: string) {
  const card = page.locator('.rotation-skill-card').nth(cardIndex);
  const block = card.locator('.skill-block').filter({ hasText: skillTitle });
  if (!rowText) {
    await block.getByRole('button', { name: '加入轴' }).first().click();
    return;
  }
  const escaped = rowText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const row = block.locator('tr').filter({
    has: page.locator('td:first-child', { hasText: new RegExp(`^${escaped}$`) }),
  });
  await row.getByRole('button', { name: '加入轴' }).click();
}

async function addMainSkillRow(page: Page, skillTitle: string, rowText: string) {
  await addSkillRow(page, 0, skillTitle, rowText);
}

function damageNumber(text: string | null): number {
  return Number((text ?? '').replace(/[^\d.]/g, ''));
}

test('排轴模拟：独立分页、三人技能列、敌人编辑、详细回放和前 50 候选', async ({ page }) => {
  await page.goto('/rotation');
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.nav')).toContainText('排轴模拟');
  await expect(page.locator('.rotation-skill-card')).toHaveCount(3);
  await expect(page.locator('.pet-cards-row .pet-build-card')).toHaveCount(3);
  await expect(page.locator('.build-buffs')).toHaveCount(0);
  await expect(page.locator('.build-summary-row')).toHaveCount(0);
  await expect(page.locator('.build-settlement')).toContainText('输出轴详细');
  await expect(page.locator('.rotation-detail-split')).toHaveCount(1);

  // 三个角色列复用毕业搭配的技能段伤害卡：含参考行、吐司和加入轴，不显示数值伤害列。
  await expect(page.locator('.rotation-skill-panel')).toContainText('技能段伤害');
  await expect(page.locator('.rotation-skill-card .skill-add-cell button').first()).toHaveText('加入轴');
  await expect(page.locator('.rotation-skill-card .skill-dmg-table').first()).toContainText('段');
  const skillColumns = await page.locator('.rotation-skill-card .skill-dmg-table').first()
    .locator('thead th').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().width));
  expect(skillColumns).toHaveLength(4);
  expect(Math.abs(skillColumns[0] - skillColumns[1])).toBeLessThan(2);
  expect(Math.abs(skillColumns[1] - skillColumns[2])).toBeLessThan(2);
  expect(skillColumns[3]).toBeGreaterThanOrEqual(50);
  await expect(page.locator('.rotation-skill-card .ref-tag').first()).toBeVisible();
  await expect(page.locator('.rotation-skill-card .axis-result-damage')).toHaveCount(0);
  const skillTitle = page.locator('.rotation-skill-card .skill-head .term').first();
  await skillTitle.click();
  await expect(page.locator('.term-tip:not([hidden])')).toBeVisible();
  await page.keyboard.press('Escape');

  // 把默认敌人血量调低，方便手动添加的三段伤害直接确认击杀。
  await page.locator('.rotation-enemy-fields input').nth(1).fill('600');
  const addButtons = page.locator('.rotation-skill-card .skill-add-cell button');
  await addButtons.nth(0).click();
  await addButtons.nth(2).click();
  await addButtons.nth(5).click();
  await expect(page.locator('.axis-seg')).toHaveCount(3);
  await expect(page.locator('.rotation-detail-summary')).toContainText('已击杀全部敌人', { timeout: 15_000 });
  await expect(page.locator('.rotation-detail-left .axis-share')).toContainText('伤害占比');
  await expect(page.locator('.rotation-detail-row .axis-result-element[class*="skill-text-"]').first()).toBeVisible();
  const calc = page.locator('.rotation-detail-row .axis-result-calc').first();
  await expect(calc).toHaveText('查看计算过程');
  await calc.click();
  await expect(page.locator('.term-tip:not([hidden])')).toContainText('基础值');
  await expect(page.locator('.term-tip:not([hidden])')).toContainText('期望伤害');
  await page.keyboard.press('Escape');
  const rows = page.locator('.rotation-detail-row');
  await expect(rows.first()).toBeVisible();
  await rows.first().click();
  await expect(page.locator('.rotation-row-detail')).toContainText('生命');
  await expect(page.locator('.rotation-row-detail')).toContainText('当前生效 Buff');
  await rows.last().click();
  await expect(page.locator('.rotation-row-detail')).toContainText('时刻');

  // 自定义效果与敌人属性复用站点控件：属性图标多选，破架势/狂暴不再由开关写死。
  await expect(page.locator('.rotation-page select')).toHaveCount(0);
  await expect(page.locator('.rotation-page input[type="checkbox"]')).toHaveCount(0);
  await expect(page.locator('.rotation-enemy-states')).toHaveCount(0);
  await expect(page.locator('.rotation-rage-plan')).toContainText('无额外狂暴阶段');
  await expect(page.locator('.rotation-element-picker .pill-toggle')).toHaveCount(9);
  await expect(page.locator('.rotation-element-picker .pill-toggle img')).toHaveCount(9);
  const fireAttr = page.locator('.rotation-element-picker .pill-toggle[aria-label="火属性"]');
  const fireBefore = await fireAttr.getAttribute('aria-pressed');
  await fireAttr.click();
  await expect(fireAttr).toHaveAttribute('aria-pressed', fireBefore === 'true' ? 'false' : 'true');
  await fireAttr.click();
  const buffTrigger = page.getByRole('button', { name: '深渊增益预设' });
  await buffTrigger.click();
  const buffOptions = page.locator('.fx-pop .fx-option');
  await expect(buffOptions).toHaveCount(26);
  const firstDescription = await page.locator('.fx-pop .fx-option .fx-option-text small').first().textContent();
  expect(firstDescription?.length ?? 0).toBeGreaterThan(5);
  await page.locator('.fx-pop .fx-search').fill('溃伤');
  await expect(buffOptions).toHaveCount(1);
  await expect(buffOptions.first()).toContainText('敌方架势被破坏期间');
  await expect(buffOptions.first()).toContainText('220%');
  await buffOptions.first().click();
  await expect(page.locator('.rotation-effect-row')).toHaveCount(1);
  await expect(page.locator('.rotation-effect-row input[aria-label="效果名称"]')).toHaveValue('溃伤');
  await expect(page.locator('.rotation-effect-row .rotation-effect-desc')).toContainText('敌方架势被破坏期间');
  await expect(page.locator('.rotation-effect-row .rotation-effect-desc')).toContainText('220%');
  await expect(page.locator('.rotation-effect-row .cbx-display').first()).toBeVisible();
  await page.getByRole('button', { name: '添加自定义效果' }).click();
  await expect(page.locator('.rotation-effect-row')).toHaveCount(2);
  await expect(page.locator('.rotation-effect-row .axis-tab-close')).toHaveCount(2);
  for (const selector of ['.rotation-wave-head', '.rotation-inline-actions', '.rotation-effect-row']) {
    const heights = await page.locator(selector).last().locator('input, button').evaluateAll(nodes =>
      nodes.map(n => n.getBoundingClientRect().height).filter(Boolean));
    expect(heights.length).toBeGreaterThan(1);
    expect(new Set(heights).size, `${selector} 同行高度 ${heights}`).toBe(1);
  }
  const effectDeleteLayout = await page.locator('.rotation-effect-row').evaluateAll(rows => rows.map(row => {
    const box = row.getBoundingClientRect();
    const close = row.querySelector('.axis-tab-close')!.getBoundingClientRect();
    return { rowMid: box.top + box.height / 2, closeMid: close.top + close.height / 2, rowRight: box.right, closeRight: close.right };
  }));
  for (const item of effectDeleteLayout) {
    expect(Math.abs(item.rowMid - item.closeMid)).toBeLessThan(2);
    expect(item.rowRight - item.closeRight).toBeGreaterThan(2);
    expect(item.rowRight - item.closeRight).toBeLessThan(14);
  }

  await page.locator('.axis-solve-row button').first().click();
  await expect(page.locator('.rotation-solution-card').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.solution-row-head [role=status]')).toContainText(/前 \d+ 个|输出轴排布|击杀时间/);
  await expect(page.locator('.rotation-solution-row .solve-scheme')).toContainText('计算方案：CPU');
  const firstCard = page.locator('.rotation-solution-card').first();
  await expect(firstCard).toContainText('伤害');
  await firstCard.click();
  await expect(page.locator('.rotation-solution-card.on')).toHaveCount(1);
  expect(await page.locator('.rotation-detail-row').count()).toBeGreaterThan(0);

  // 新增波次和敌人。
  await page.getByRole('button', { name: '+ 添加波次' }).click();
  await expect(page.locator('.rotation-wave')).toHaveCount(2);
  await page.locator('.rotation-wave').nth(1).getByRole('button', { name: '+ 添加敌人' }).click();
  await expect(page.locator('.rotation-wave').nth(1).locator('.rotation-enemy-card')).toHaveCount(1);
});

test('排轴自动求解达到时限未击杀时仍返回候选而不清空结果', async ({ page }) => {
  await page.goto('/rotation');
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  await page.locator('.rotation-enemy-fields input').nth(1).fill('5000000');
  await page.locator('.axis-solve-row button').first().click();
  await expect(page.locator('.rotation-solution-card').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.solution-row-head [role=status]')).toContainText('未击杀的输出轴排布');
  await expect(page.locator('.rotation-solution-card').first()).toContainText('未击杀');
  await expect(page.locator('.rotation-detail-summary')).toContainText('未击杀');
});

test('排轴模拟的输出轴预设与毕业搭配完全隔离', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('symphoria.axis.presets.v1', JSON.stringify({
      __symphoria: 1,
      value: [{
        id: 'build-preset', name: '毕业预设U', heroId: '107001',
        segments: [], groups: [], savedAt: 1,
      }],
    }));
  });
  await page.goto('/rotation');
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.axis-preset-pick')).toHaveCount(0);
  await page.locator('.rotation-skill-card .skill-add-cell button').first().click();
  await page.getByRole('button', { name: /把当前输出轴的段与组存成一个预设/ }).click();
  await page.getByRole('textbox', { name: '预设名称' }).fill('排轴预设R');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.locator('.axis-preset-pick')).toBeVisible();
  const stores = await page.evaluate(() => ({
    builds: (JSON.parse(localStorage.getItem('symphoria.axis.presets.v1')!).value as { name: string }[]).map(item => item.name),
    rotation: (JSON.parse(localStorage.getItem('symphoria.rotation.presets.v1')!).value as { name: string }[]).map(item => item.name),
  }));
  expect(stores).toEqual({ builds: ['毕业预设U'], rotation: ['排轴预设R'] });
});

test('排轴源千代的正文合计不可加入轴，真实攻击可录入并刷新', async ({ page }) => {
  await page.goto('/rotation');
  const main = page.getByRole('region', {name:'排轴设置'});
  await main.getByRole('button', {name:/西芙莉雅/}).first().click();
  await page.locator('.cbx-input').fill('源千代');
  await page.getByRole('option').filter({ hasText: '源千代' }).first().click();
  const card = page.locator('.rotation-skill-card').first();
  await expect(card.locator('.is-reference')).toHaveCount(11);
  await expect(card.locator('.is-reference button')).toHaveCount(0);
  await expect(card.locator('.is-reference').first()).toContainText('1241%');
  await addMainSkillRow(page, '百斩·一瞬', '星鸣技 · 第1组');
  await expect(page.locator('.axis-seg')).toHaveCount(1);
  await expect(page.locator('.axis-seg')).toContainText('星鸣技 · 第1组');
  await page.reload();
  await expect(page.locator('.axis-seg')).toContainText('星鸣技 · 第1组');
});

test('队友技能在技能列和添加伤害段菜单中匹配到各自图标', async ({ page }) => {
  await page.goto('/rotation');
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  const ally = page.locator('.build-right > .team-row:not(.pet-cards-row) > .member-card').nth(1);
  await ally.locator('.member-hero .cbx-display').click();
  await ally.locator('.member-hero .cbx-input').fill('芃芃');
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '芃芃' }).first().click();
  const allySkills = page.locator('.rotation-skill-card').nth(1);
  await expect(allySkills.locator('img.skill-icon[src="/data/media/skills/10100713.png"]')).toBeVisible();
  await page.locator('.axis-dock .axis-add-tab .cbx-display').click();
  await page.locator('.axis-dock .axis-add-tab .cbx-input').fill('猛虎扑食');
  const option = page.locator('.cbx-panel .cbx-option').filter({ hasText: '猛虎扑食' }).first();
  await expect(option.locator('img.cbx-icon')).toHaveAttribute('src', '/data/media/skills/10100713.png');
  await page.keyboard.press('Escape');
});

test('排轴模拟顶部复用毕业搭配工具栏、定弦卡与教学', async ({ page }) => {
  await page.goto('/rotation');
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  const toolbar = page.locator('.build-toolbar');
  await expect(toolbar.getByRole('button', { name: '清空配装' })).toBeVisible();
  await expect(toolbar.getByRole('button', { name: '导入排轴模拟' })).toHaveCount(0);
  await expect(toolbar.getByRole('button', { name: '导入精灵笔记' })).toBeVisible();
  await expect(toolbar.getByRole('button', { name: '重看教学' })).toBeVisible();
  await expect(page.locator('.hero-grades-panel')).toBeVisible();

  await toolbar.getByRole('button', { name: '重看教学' }).click();
  const dialog = page.getByRole('dialog', { name: '排轴模拟使用指引' });
  await expect(dialog).toContainText('排轴模拟 · 1 /');
  const titles: string[] = [];
  for (let i = 0; i < 20; i += 1) {
    titles.push(await dialog.locator('h2').innerText());
    if (await dialog.getByRole('button', { name: '完成', exact: true }).count()) break;
    await dialog.getByRole('button', { name: '下一步' }).click();
  }
  expect(titles).toContain('先选主控，按需锁定队友与奇波');
  expect(titles).toContain('三名角色的技能段参考');
  expect(titles).toContain('查看最短击杀候选');
  expect(titles).toContain('逐段回放输出轴详细');
  await dialog.getByRole('button', { name: '完成', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('排轴模拟无需先加伤害段即可自动搜索最短轴、填充锁定角色奇波并支持空闲段', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/rotation');
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  const mainCard = page.locator('.build-left > .member-card');
  await expect(mainCard.locator('.team-locks')).toBeVisible();
  const teamCards = page.locator('.build-right > .team-row:not(.pet-cards-row) > .member-card');
  const pets = page.locator('.pet-cards-row .pet-build-card');
  await pickLock(page, '锁定队友1', '米砂', '米砂');
  await expect(teamCards.nth(1)).toContainText('米砂');
  await pickLock(page, '锁定队友2', '莉莉', '莉莉');
  await expect(teamCards.nth(2)).toContainText('莉莉');
  await pickLock(page, '主控奇波锁定', '炎灼角羊', '炎灼角羊');
  await expect(pets.nth(0)).toContainText('炎灼角羊');
  await pickLock(page, '队友1奇波锁定', '炎晶甲', '炎晶甲');
  await expect(pets.nth(1)).toContainText('炎晶甲');
  await pickLock(page, '队友2奇波锁定', '焰灵偶', '焰灵偶');
  await expect(pets.nth(2)).toContainText('焰灵偶');
  // 选择角色/锁定队友不会自动补装备、灵子；主控和队友卡片保持空槽。
  for (const card of [teamCards.nth(0), teamCards.nth(1), teamCards.nth(2)]) {
    await expect(card.locator('.eq-line .cbx-display')).toHaveCount(5);
    expect((await card.locator('.eq-line .cbx-display').allTextContents()).every(text => text.includes('未装备'))).toBe(true);
    await expect(card.locator('.soul-row .cbx-display').first()).toContainText('未携带');
  }
  await expect(page.locator('.axis-seg')).toHaveCount(0);
  await page.locator('.rotation-enemy-fields input').nth(1).fill('1000');

  await page.locator('.axis-solve-row button').first().click();
  await expect(page.locator('.rotation-solution-card').first()).toBeVisible({ timeout: 90_000 });
  const firstSolutionCard = page.locator('.rotation-solution-card').first();
  await expect(firstSolutionCard.locator('.solution-team')).toHaveText('西芙莉雅 · 米砂 · 莉莉');
  await expect(firstSolutionCard.locator('.solution-pets').first()).toHaveText('炎灼角羊 / 炎晶甲 / 焰灵偶');
  await expect(firstSolutionCard.locator('b')).toContainText('伤害');
  await expect(firstSolutionCard.locator('.rotation-solution-stats')).toContainText(/共 \d+ 段 · 剩余生命/);
  await expect(firstSolutionCard).not.toContainText(' → ');
  await expect(page.locator('.rotation-solution-card.on')).toHaveCount(1);
  await expect(page.locator('.axis-seg').first()).toBeVisible();
  await expect(teamCards.nth(1)).toContainText('米砂');
  await expect(teamCards.nth(2)).toContainText('莉莉');
  await expect(pets.nth(0)).toContainText('炎灼角羊');
  await expect(pets.nth(1)).toContainText('炎晶甲');
  await expect(pets.nth(2)).toContainText('焰灵偶');

  while (await page.locator('.axis-seg').count()) await page.locator('.axis-seg .axis-tab-close').first().click();
  await page.locator('.axis-dock .axis-add-tab .cbx-display').click();
  const idleOptions = page.locator('.cbx-panel .cbx-option').filter({ hasText: '空闲' });
  await expect(idleOptions).toHaveCount(1);
  await expect(idleOptions.first()).toContainText('调整时间占用');
  const idleOption = page.locator('.cbx-panel .cbx-option').first();
  await expect(idleOption).toContainText('空闲');
  await idleOption.click();
  await expect(page.locator('.axis-seg')).toHaveCount(1);
  const idleRow = page.locator('.axis-seg').filter({ hasText: '空闲时间' }).first();
  await expect(idleRow).toContainText('0%');
  await expect(idleRow.locator('.axis-seg-time input')).toHaveValue('1');
  await expect(page.locator('.rotation-detail-row').filter({ hasText: '空闲' }).first()).toBeVisible();
});

test('排轴求解时顶部只显示总体状态，方案与详细进度统一在结果摘要里', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/rotation');
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  // 提高生命，确保搜索持续足够久以便检查求解中的两处文案。
  await page.locator('.rotation-enemy-fields input').nth(1).fill('999999999');
  const solveButton = page.locator('.axis-solve-row button').first();
  await solveButton.click();
  const headStatus = page.locator('.rotation-solution-row .solution-row-head [role=status]');
  await expect(headStatus).toHaveText('正在搜索最短击杀轴…');
  await expect(headStatus.locator('.solve-scheme')).toHaveCount(0);
  const summary = page.locator('.rotation-solution-summary');
  await expect(summary).toBeVisible();
  await expect(summary.locator('.solve-scheme')).toContainText('计算方案：CPU');
  expect(await summary.locator('.solve-msg').textContent()).not.toBe('正在搜索最短击杀轴…');
});

test('排轴目标敌人修改生命与架势上限会同步实际值', async ({ page }) => {
  await page.goto('/rotation');
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  // 用不造成伤害的空闲段打开逐段详细，直接观察敌人当前生命与架势快照。
  await page.locator('.axis-dock .axis-add-tab .cbx-display').click();
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '空闲' }).first().click();
  const fields = page.locator('.rotation-enemy-fields input');
  const life = fields.nth(1);
  const toughnessMax = fields.nth(3);
  const detail = page.locator('.rotation-row-detail');
  const lifeRow = detail.locator('.rotation-bar-row').filter({ hasText: '生命' });
  const toughnessRow = detail.locator('.rotation-bar-row').filter({ hasText: '架势' });
  await fields.nth(0).fill('999');
  await expect(fields.nth(0)).toHaveValue('110');

  await life.fill('1000');
  await expect(lifeRow).toContainText('1,000 / 1,000');
  await life.fill('2500');
  await expect(lifeRow).toContainText('2,500 / 2,500');
  await life.fill('1800');
  await expect(lifeRow).toContainText('1,800 / 1,800');

  await toughnessMax.fill('150');
  await expect(toughnessRow).toContainText('150 / 150');
  await toughnessMax.fill('90');
  await expect(toughnessRow).toContainText('90 / 90');
  // 当前架势仍可独立填写。
  await fields.nth(4).fill('60');
  await expect(toughnessRow).toContainText('60 / 90');
  await fields.nth(4).fill('999');
  await expect(toughnessRow).toContainText('90 / 90');
});

test('排轴普通普攻按来源破韧值扣少量架势，不再按目标架势上限百分比', async ({ page }) => {
  await page.goto('/rotation');
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  const head = page.locator('.rotation-enemy-head').first();
  await head.locator('.rotation-enemy-combo .cbx-display').click();
  await head.locator('.rotation-enemy-combo .cbx-input').fill('森彩灵蝶');
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '森彩灵蝶' }).last().click();
  await page.locator('.rotation-skill-card .skill-add-cell button').first().click();
  await expect(page.locator('.rotation-row-detail .rotation-bar-row').filter({ hasText: '架势' }))
    .toContainText('12,509 / 12,571');
  await expect(page.locator('.rotation-detail-summary')).toContainText('共 1 击');
  await expect(page.locator('.rotation-rage-plan')).toContainText('破架势持续 12 秒，前 11 秒逐渐回满');
  await page.locator('.rotation-enemy-fields input').nth(4).fill('1000');
  await expect(page.locator('.rotation-row-detail')).toContainText('预破 · 可星结合击');
  await expect(page.locator('.rotation-row-detail')).not.toContainText('星结合击机会（推算） · 剩余');
  await page.locator('.rotation-enemy-fields input').nth(4).fill('1');
  await expect(page.locator('.rotation-row-detail')).toContainText('已破韧 · 剩余 12.00s');
  // 开场已破架势，首行动作占用 4.5 秒，空闲段在其后开始。
  await page.locator('.rotation-enemy-fields input').nth(4).fill('0');
  await page.locator('.axis-dock .axis-add-tab .cbx-display').click();
  await page.locator('.cbx-panel .cbx-option').filter({hasText:'空闲'}).first().click();
  const idle=page.locator('.axis-seg').filter({hasText:'空闲时间'}).last().locator('.axis-seg-time input');
  const row=page.locator('.rotation-detail-row').filter({hasText:'空闲'}).last();
  await idle.fill('1');
  await row.click();
  await expect(page.locator('.rotation-row-detail')).toContainText('时刻 5.50s');
  await expect(page.locator('.rotation-row-detail')).toContainText('6,286 / 12,571');
  await idle.fill('6.5');
  await row.click();
  await expect(page.locator('.rotation-row-detail')).toContainText('时刻 11.00s');
  await expect(page.locator('.rotation-row-detail')).toContainText('已破韧（结束阶段）');
  await expect(page.locator('.rotation-row-detail')).toContainText('12,571 / 12,571');
  await idle.fill('7.5');
  await row.click();
  await expect(page.locator('.rotation-row-detail')).toContainText('时刻 12.00s');
  await expect(page.locator('.rotation-row-detail')).not.toContainText('已破韧');
});

test('自定义事件编辑器按命中叠层、支持主控暴击与星携筛选并刷新恢复',async({page})=>{
  await page.goto('/rotation');
  await page.locator('.rotation-enemy-fields input').nth(1).fill('10000000');
  await page.getByRole('button',{name:'添加自定义效果'}).click();
  const card=page.locator('.rotation-effect-row');
  const pick=async (label:string,value:string)=>{
    await card.getByRole('button',{name:new RegExp('^'+label+'：')}).click();
    await page.getByRole('option',{name:value,exact:true}).click();
  };
  await card.getByLabel('效果名称').fill('风箭叠层');
  await pick('触发事件','命中');
  await pick('触发来源','当前主控');
  await pick('技能类别','普攻');
  await pick('触发元素','风');
  await pick('效果类型','攻击力 +%');
  await card.getByLabel('持续秒').fill('12.5');
  await card.getByLabel('冷却秒').fill('0.1');
  await card.getByLabel('层数上限').fill('3');
  await pick('叠层计时','各层独立');
  await addMainSkillRow(page,'疾风之箭','普攻 第一段');
  await addMainSkillRow(page,'疾风之箭','普攻 第一段');
  await page.reload();
  await expect(card.getByLabel('冷却秒')).toHaveValue('0.1');
  await expect(card).toContainText('各层独立');
  const rows=page.locator('.rotation-detail-row');
  await rows.first().click();
  await expect(page.locator('.rotation-row-detail')).not.toContainText('风箭叠层');
  await rows.last().click();
  await expect(page.locator('.rotation-row-detail')).toContainText('风箭叠层');
  const damage=await rows.locator('.axis-result-damage').allTextContents();
  expect(damageNumber(damage[1])).toBeGreaterThan(damageNumber(damage[0]));
  await pick('触发事件','暴击');
  await pick('触发来源','当前主控');
  await rows.last().click();
  await expect(page.locator('.rotation-row-detail')).toContainText('期望');
  await pick('触发事件','施放技能');
  await pick('技能类别','星携技');
  await pick('施放相别','仅离场');
  await rows.last().click();
  await expect(page.locator('.rotation-row-detail')).not.toContainText('风箭叠层');
  await pick('触发事件','获得印记');
  await pick('叠层依据','每枚一层');
  await pick('触发事件','施放奇波特技');
  await pick('生效条件','敌方架势被破坏期间');
  await pick('作用对象','本次目标');
  await pick('冷却方式','各目标独立');
  await page.reload();
  await expect(card).toContainText('各目标独立');
  await pick('触发事件','施放最后一击');
  await pick('触发来源','奇波');
  await pick('技能类别','奇波特技');
  await pick('触发来源','角色本体');
  await expect(card).toContainText('不限技能');
  await expect(card).toContainText('最后一次直接命中');
  for(const width of [1280,390]) {
    await page.setViewportSize({width,height:900});
    const layout=await card.evaluate(node=>({overflow:node.scrollWidth-node.clientWidth,
      heights:[...new Set([...node.querySelectorAll('input,button')].map(n=>n.getBoundingClientRect().height).filter(Boolean))]}));
    expect(layout.overflow).toBeLessThanOrEqual(1);
    expect(layout.heights).toHaveLength(1);
  }
  await card.getByRole('button',{name:/删除效果/}).click();
  await expect(card).toHaveCount(0);
});

test('深渊锐进显示逐击概率分支，谐动只在获得风印后的同属性普攻生效',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('symphoria.heroGrades.v1',JSON.stringify({'107001':1})));
  await page.goto('/rotation');
  await page.locator('.rotation-enemy-fields input').nth(1).fill('10000000');
  for(const name of ['锐进','谐动','极锐']) {
    await page.getByRole('button',{name:'深渊增益预设'}).click();
    await page.locator('.fx-pop .fx-search').fill(name);
    await page.locator('.fx-pop .fx-option').first().click();
  }
  await addMainSkillRow(page,'疾风之箭','普攻 第一段');
  await addMainSkillRow(page,'穿流之舞','星鸣技 第一击');
  await addMainSkillRow(page,'疾风之箭','普攻 第一段');
  const rows=page.locator('.rotation-detail-row');
  await rows.first().click();
  await expect(page.locator('.rotation-row-detail')).not.toContainText('谐动');
  await rows.last().click();
  await expect(page.locator('.rotation-row-detail')).toContainText('谐动');
  await rows.last().locator('.axis-result-calc').click();
  await expect(page.locator('.term-tip:not([hidden])')).toContainText('锐进');
});

test('奇波实付与保留沿用印记编辑器，导入和刷新后保持选择', async ({page})=>{
  await page.goto('/rotation');
  await page.locator('.rotation-enemy-fields input').nth(1).fill('10000000');
  await pickLock(page,'主控奇波锁定','尾火羊','尾火羊');
  await addMainSkillRow(page,'疾风之箭','普攻 第一段');
  await addSkillRow(page,0,'尾火羊 · 奇波特技');
  await page.getByRole('button',{name:'导出输出轴'}).click();
  const io=page.locator('.io-panel.axis-io');
  const share=JSON.parse(await io.locator('textarea').inputValue());
  share.segments[0].produce={火:1};
  await page.getByRole('button',{name:'导入输出轴'}).click();
  await io.locator('textarea').fill(JSON.stringify(share));
  await io.getByRole('button',{name:'确认导入'}).click();
  const paid=page.locator('.rotation-detail-row').filter({hasText:'火印记超限'});
  await expect(paid).toHaveCount(1);
  const burn=page.locator('.rotation-detail-row').filter({hasText:'火印记灼烧'});
  await expect(burn).toHaveCount(6);
  const endTime=(text:string)=>Number(text.match(/→ (\d+\.\d+)s/)?.[1]);
  const start=endTime(await paid.innerText());
  for(const [i,text] of (await burn.allInnerTexts()).entries()) expect(endTime(text)).toBeCloseTo(start+i+1);
  await burn.last().locator('.axis-result-calc').click();
  await expect(page.locator('.term-tip.is-pinned')).toContainText(`${start.toFixed(2)}s 施加时`);
  await page.keyboard.press('Escape');
  const total=await page.locator('.rotation-detail-summary b').first().innerText();
  await page.reload();
  await expect(burn).toHaveCount(6);
  await expect(page.locator('.rotation-detail-summary b').first()).toHaveText(total);
  await page.getByRole('button',{name:'移除消耗火印记'}).click();
  await expect(paid).toHaveCount(0);
  await expect(burn).toHaveCount(0);
  await page.getByRole('button',{name:'导出输出轴'}).click();
  expect(JSON.parse(await io.locator('textarea').inputValue()).segments[1].keepPetMarks).toBe(true);
  await page.reload();
  await expect(page.locator('.axis-seg')).toHaveCount(2);
  await expect(paid).toHaveCount(0);
});

test('音霸蛙按五个演奏时点回能，刷新后不重复产风，结束治疗不多发一跳',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('symphoria.rotationTeam.v2',JSON.stringify(
    ['107001','',''].map(heroId=>({heroId,level:100,grade:0,pet:heroId?'500370':null,equipment:[]})))));
  await page.goto('/rotation');
  await addSkillRow(page,0,'音霸蛙 · 奇波特技');
  const rows=page.locator('.rotation-detail-row');
  await expect(rows).toHaveCount(5);
  const before=await readReplay(page);
  expect(before.rows.map(r=>r.marks.match(/→ ([\d.]+)s/)?.[1])).toEqual(['0.23','1.23','2.23','3.23','4.23']);
  await rows.last().click();
  await expect(page.locator('.rotation-skill-chip[data-kind="pet"][data-actor="0"]')).toContainText('奇波 8/100');
  await page.reload();
  await expect(rows).toHaveCount(5);
  expect((await readReplay(page)).rows).toEqual(before.rows);
});

test('电灵偶实付雷印只给首个目标标记麻痹，保留分支不产生控制',async({page})=>{
  await page.goto('/rotation');
  await page.locator('.rotation-enemy-fields input').nth(1).fill('10000000');
  await pickLock(page,'主控奇波锁定','电灵偶','电灵偶');
  await addMainSkillRow(page,'疾风之箭','普攻 第一段');
  await addSkillRow(page,0,'电灵偶 · 奇波特技');
  await page.getByRole('button',{name:'导出输出轴'}).click();
  const io=page.locator('.io-panel.axis-io');
  const share=JSON.parse(await io.locator('textarea').inputValue());
  share.segments[0].produce={雷:1};share.segments[1].consume={雷:1};
  await page.getByRole('button',{name:'导入输出轴'}).click();
  await io.locator('textarea').fill(JSON.stringify(share));
  await io.getByRole('button',{name:'确认导入'}).click();
  const first=page.locator('.rotation-detail-row').filter({hasText:'电灵偶'}).first();
  await first.click();
  await expect(page.locator('.rotation-enemy-snapshots')).toContainText('麻痹剩余 9.00s');
  await page.getByRole('button',{name:'移除消耗雷印记'}).click();
  await first.click();
  await expect(page.locator('.rotation-enemy-snapshots')).not.toContainText('麻痹剩余');
});

test('苗鸡和菜鸡按各自绑定的共用特技加入排轴，刷新后能重放', async ({ page }) => {
  await page.goto('/rotation');
  await page.locator('.rotation-enemy-fields input').nth(1).fill('1000000');
  await pickLock(page, '主控奇波锁定', '苗鸡', '苗鸡');
  await pickLock(page, '锁定队友1', '米砂', '米砂');
  await pickLock(page, '队友1奇波锁定', '菜鸡', '菜鸡');
  await addSkillRow(page, 0, '苗鸡 · 奇波特技');
  await addSkillRow(page, 1, '菜鸡 · 奇波特技');
  const rows = page.locator('.rotation-detail-row');
  await expect(rows.filter({ hasText: '苗鸡 · 奇波特技 · 扑通变菜' })).toHaveCount(3);
  await expect(rows.filter({ hasText: '菜鸡 · 奇波特技 · 鸡飞叶跳' })).toHaveCount(3);
  const total = await page.locator('.rotation-detail-summary b').first().innerText();
  expect(damageNumber(total)).toBeGreaterThan(0);
  await page.reload();
  await expect(page.locator('.rotation-detail-summary b').first()).toHaveText(total);
});

test('排轴森彩灵蝶的合击机会可用一次，英雄和迅狼各结算一击', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('symphoria.rotationTeam.v2', JSON.stringify(
    ['107001', '', ''].map((heroId, i) => ({ heroId, level: 100, grade: 0, pet: i ? null : '500001', equipment: [null, null, null, null, null] })),
  )));
  await page.goto('/rotation');
  const head = page.locator('.rotation-enemy-head').first();
  await head.locator('.rotation-enemy-combo .cbx-display').click();
  await head.locator('.rotation-enemy-combo .cbx-input').fill('森彩灵蝶');
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '森彩灵蝶' }).last().click();
  await expect(page.locator('.rotation-rage-plan')).toContainText('剩余架势降至 70%');
  const fields=page.locator('.rotation-enemy-fields input');
  const maximum=Number(await fields.nth(3).inputValue());
  expect(maximum).toBeGreaterThan(2750);
  await fields.nth(4).fill(String(Math.floor(maximum*0.7)+1));
  await page.locator('.rotation-skill-card .skill-add-cell button').first().click();
  await expect(page.locator('.rotation-row-detail')).toContainText('星结合击机会（推算）');
  await addMainSkillRow(page, '穿流之舞', '星结合击');
  const rows = page.locator('.rotation-detail-row');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(2)).toContainText('迅狼 · 星结合击 · 迅狼咬');
  for (const i of [1,2]) {
    const time=await rows.nth(i).locator('.axis-result-marks > .muted').first().innerText();
    const [start,end]=time.split(' → ').map(parseFloat);
    expect(end-start).toBeCloseTo(40/60,1);
  }
  await rows.nth(2).locator('.axis-result-calc').click();
  await expect(page.getByText(/星结合击削减架势 [1-9]\d*（本次命中）/)).toBeVisible();
  await addMainSkillRow(page, '穿流之舞', '星结合击');
  await expect(rows.nth(3)).toContainText('未触发');
  await expect(rows).toHaveCount(4);
});

test('水岩卫共享碰撞轨道在第40帧命中，寒悠悠第50帧接星鸣并可刷新重放',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('symphoria.rotationTeam.v2',JSON.stringify(
    ['101003','',''].map((heroId,i)=>({heroId,level:100,grade:0,pet:i?null:'500098',equipment:[null,null,null,null,null]})),
  )));
  await page.goto('/rotation');
  const head=page.locator('.rotation-enemy-head').first();
  await head.locator('.rotation-enemy-combo .cbx-display').click();
  await head.locator('.rotation-enemy-combo .cbx-input').fill('森彩灵蝶');
  await page.locator('.cbx-panel .cbx-option').filter({hasText:'森彩灵蝶'}).last().click();
  const fields=page.locator('.rotation-enemy-fields input');
  await fields.nth(4).fill(String(Math.floor(Number(await fields.nth(3).inputValue())*0.7)+1));
  await addSkillRow(page,0,'鸢回影');
  await addMainSkillRow(page,'花照夜','星结合击');
  await addSkillRow(page,0,'花照夜');
  const pet=page.locator('.rotation-detail-row').filter({hasText:'水岩卫 · 星结合击'});
  const check=async()=>{
    await expect(pet).toContainText('衔接点');
    const [start,end]=(await pet.locator('.axis-result-marks > .muted').first().innerText()).split(' → ').map(parseFloat);
    expect(end-start).toBeCloseTo(40/60,1);
    const echo=page.locator('.rotation-detail-row').filter({hasText:'花照夜'}).first();
    const next=parseFloat(await echo.locator('.axis-result-marks > .muted').first().innerText());
    expect(next-start).toBeCloseTo(50/60,1);
  };
  await check();
  await page.reload();
  await check();
});

test('森彩灵蝶第二管血显示狂暴触发，按自定义时长和比例逐击减伤', async ({ page }) => {
  await page.goto('/rotation');
  const head = page.locator('.rotation-enemy-head').first();
  await head.locator('.rotation-enemy-combo .cbx-display').click();
  await head.locator('.rotation-enemy-combo .cbx-input').fill('森彩灵蝶');
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '森彩灵蝶' }).last().click();
  const plan = page.locator('.rotation-rage-plan');
  await expect(plan).not.toContainText('吸血');
  await expect(plan).toContainText('狂暴 15 秒，伤害减免设为 80%');
  await expect(plan).toContainText('架势下限 0.5%，期间无法合击');
  const add = page.locator('.rotation-skill-card .skill-add-cell button').first();
  await add.click();
  const rows = page.locator('.rotation-detail-row');
  const damage = damageNumber(await rows.first().locator('.axis-result-damage').textContent());
  expect(damage).toBeGreaterThan(10);
  await page.locator('.rotation-enemy-fields input').nth(1).fill(String(damage * 2));
  await expect(page.locator('.rotation-row-detail')).toContainText('闹脾气减伤 80% · 剩余 15.00s');
  await page.getByRole('button', { name: '添加自定义效果' }).click();
  const effect = page.locator('.rotation-effect-row');
  await effect.locator('.rotation-effect-kind .cbx-display').click();
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '森彩灵蝶转阶段减伤' }).click();
  await effect.getByLabel('数值').fill('75');
  await effect.getByLabel('持续秒').fill('20');
  await expect(page.locator('.rotation-row-detail')).toContainText('自定义减伤 75% · 剩余 20.00s');
  await add.click();
  expect(damageNumber(await rows.nth(1).locator('.axis-result-damage').textContent())).toBeLessThan(damage);
  await rows.nth(1).locator('.axis-result-calc').click();
  await expect(page.getByText(/自定义减伤 75% 已计入/)).toBeVisible();
});

test('排轴目标敌人的狂暴阶段来自解包血条权重，选择框与删除按钮同高', async ({ page }) => {
  await page.goto('/rotation');
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  const head = page.locator('.rotation-enemy-head').first();
  const combo = head.locator('.rotation-enemy-combo .cbx-display');
  const remove = head.locator('.rotation-enemy-delete');
  const [comboBox, removeBox] = await Promise.all([combo.boundingBox(), remove.boundingBox()]);
  expect(comboBox && removeBox).toBeTruthy();
  expect(Math.abs(comboBox!.height - removeBox!.height)).toBeLessThan(0.6);
  expect(removeBox!.width).toBeGreaterThanOrEqual(50);

  await combo.click();
  await head.locator('.rotation-enemy-combo .cbx-input').fill('炎鬃霸主');
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '炎鬃霸主' }).first().click();
  const plan = page.locator('.rotation-rage-plan');
  await expect(plan).toContainText('血条权重 4 : 7');
  await expect(plan).toContainText('累计伤害 36.4%');
  await expect(plan).toContainText('第 1 条血条耗尽');
  await expect(plan).toContainText('第 2 阶段');
  await expect(plan).not.toContainText('吸血');
  await expect(plan).not.toContainText('\\n');
  await expect(plan).not.toContainText('50%');

  await combo.click();
  await head.locator('.rotation-enemy-combo .cbx-input').fill('灾陨者');
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '灾陨者' }).first().click();
  await expect(plan).toContainText('血条权重 2 : 4');
  await expect(plan).toContainText('累计伤害 33.3%');
  await expect(plan).toContainText('剩余总生命 66.7%');
});

test('排轴模拟配队锁定与右侧角色奇波卡双向联动，包含清空与不锁定', async ({ page }) => {
  await page.goto('/rotation');
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  const teamCards = page.locator('.build-right > .team-row:not(.pet-cards-row) > .member-card');
  const ally2 = teamCards.nth(2);
  const ally2Display = ally2.locator('.member-hero .cbx-display');

  // 锁定角色选项右侧显示职业名称，例如米砂=赋予、枫糖=增幅，而不是原始职业编号。
  await page.getByRole('button', { name: '锁定队友1：不锁定' }).click();
  const lockOptions = page.locator('.cbx-panel .cbx-option');
  await expect(lockOptions.filter({ hasText: '米砂' })).toContainText('赋予');
  await expect(lockOptions.filter({ hasText: '枫糖' })).toContainText('增幅');
  await page.keyboard.press('Escape');

  // 右 → 左：右侧选队友、左侧锁定跟着变；恢复未选择，锁定回到不锁定。
  await ally2Display.click();
  await ally2.locator('.member-hero .cbx-input').fill('芃芃');
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '芃芃' }).first().click();
  await expect(page.getByRole('button', { name: '锁定队友2：芃芃' })).toBeVisible();
  await ally2Display.click();
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '未选择' }).first().click();
  await expect(page.getByRole('button', { name: '锁定队友2：不锁定' })).toBeVisible();
  await expect(ally2Display).toContainText('未选择');

  // 左 → 右：左侧选队友时卡片切换；选择不锁定后卡片清空。
  await pickLock(page, '锁定队友2', '米砂', '米砂');
  await expect(ally2).toContainText('米砂');
  await page.getByRole('button', { name: /^锁定队友2：/ }).click();
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '不锁定' }).first().click();
  await expect(page.getByRole('button', { name: '锁定队友2：不锁定' })).toBeVisible();
  await expect(ally2Display).toContainText('未选择');
  await expect(ally2).not.toContainText('米砂');

  const pets = page.locator('.pet-cards-row .pet-build-card');
  const mainPet = pets.nth(0);
  const mainPetDisplay = mainPet.locator(':scope > .cbx .cbx-display');
  await mainPetDisplay.click();
  await mainPet.locator(':scope > .cbx .cbx-input').fill('炎晶甲');
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '炎晶甲' }).first().click();
  await expect(mainPet).toContainText('炎晶甲');
  await expect(page.getByRole('button', { name: '主控奇波锁定：炎晶甲' })).toBeVisible();
  await mainPetDisplay.click();
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '未携带' }).first().click();
  await expect(page.getByRole('button', { name: '主控奇波锁定：不锁定' })).toBeVisible();
  await expect(mainPetDisplay).toContainText('未携带');

  await pickLock(page, '主控奇波锁定', '炎灼角羊', '炎灼角羊');
  await expect(mainPet).toContainText('炎灼角羊');
  await page.getByRole('button', { name: /^主控奇波锁定：/ }).click();
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '不锁定' }).first().click();
  await expect(page.getByRole('button', { name: '主控奇波锁定：不锁定' })).toBeVisible();
  await expect(mainPetDisplay).toContainText('未携带');
  await expect(mainPet).not.toContainText('炎灼角羊');
});

test('排轴模拟奇波六维数值输入与「数值」表头右侧对齐', async ({ page }) => {
  await page.goto('/rotation');
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  await pickLock(page, '主控奇波锁定', '炎灼角羊', '炎灼角羊');
  const petCard = page.locator('.pet-cards-row .pet-build-card').first();
  await expect(petCard.locator('.pet-six-input').first()).toBeVisible();
  const geometry = await petCard.evaluate(card => {
    const head = card.querySelector('.pet-six-head > span:nth-child(2)')!;
    const row = card.querySelector('.pet-six-row')!;
    const dimension = row.querySelector('span')!;
    const input = row.querySelector('.pet-six-input')!;
    const hb = head.getBoundingClientRect();
    const ib = input.getBoundingClientRect();
    const db = dimension.getBoundingClientRect();
    return {
      headRight: hb.right, inputRight: ib.right, inputLeft: ib.left, dimensionRight: db.right,
      headAlign: getComputedStyle(head).textAlign,
    };
  });
  expect(geometry.headAlign).toBe('right');
  expect(Math.abs(geometry.headRight - geometry.inputRight)).toBeLessThan(1.5);
  // 数值输入框落在数值列内，不挤到左侧维度列下方。
  expect(geometry.inputLeft).toBeGreaterThan(geometry.dimensionRight);
});

async function inheritedAttack(card: import('@playwright/test').Locator) {
  const text = await card.locator('.pet-note').filter({ hasText: '牵绊 Lv' }).innerText();
  const atk = Number(/攻击 \+(\d+)/.exec(text)?.[1]);
  expect(atk).toBeGreaterThan(0);
  return atk;
}

test('排轴奇波六维数值与潜能双向联动', async ({ page }) => {
  await page.goto('/rotation');
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  await pickLock(page, '主控奇波锁定', '炎灼角羊', '炎灼角羊');
  const petCard = page.locator('.pet-cards-row .pet-build-card').first();
  const attackRow = petCard.locator('.pet-six-row').filter({ hasText: '攻击' });
  const input = attackRow.getByLabel('攻击数值');
  const potential = attackRow.locator('.potential-select .cbx-label-text');
  const atk = await inheritedAttack(petCard);
  const withBond = (base: number) => String(Number((base + atk).toFixed(2)));
  await expect(input).toHaveValue(withBond(1679.48));
  await expect(potential).toHaveText('SSS');

  // 调整潜能：没有手填覆盖时数值随档位下限变化。
  await attackRow.getByLabel('攻击潜能等级').click();
  await page.getByRole('option', { name: 'F', exact: true }).click();
  await expect(potential).toHaveText('F');
  await expect(input).toHaveValue(withBond(1046.11));

  // 手填数值低于当前潜能下限：潜能自动落到对应档位，数值保留输入值。
  await input.fill(withBond(1200));
  await expect(potential).toHaveText('D');
  await expect(input).toHaveValue(withBond(1200));

  // 已有手填数值后再改潜能：保留手动差值并同步改变数值。
  await attackRow.getByLabel('攻击潜能等级').click();
  await page.getByRole('option', { name: 'S', exact: true }).click();
  await expect(potential).toHaveText('S');
  await expect(input).toHaveValue(withBond(1498.06));

  await attackRow.getByLabel('攻击潜能等级').click();
  await page.getByRole('option', { name: 'D', exact: true }).click();
  await expect(potential).toHaveText('D');
  await expect(input).toHaveValue(withBond(1200));

  await input.fill(withBond(1100));
  await expect(potential).toHaveText('F');
  await expect(input).toHaveValue(withBond(1100));

  await attackRow.getByLabel('攻击潜能等级').click();
  await page.getByRole('option', { name: 'A', exact: true }).click();
  await expect(potential).toHaveText('A');
  await expect(input).toHaveValue(withBond(1472.57));

  // 留空回到自动计算时显示当前潜能的结算值。
  await input.fill('');
  await expect(input).toHaveValue(withBond(1418.68));
  await expect(potential).toHaveText('A');
});

test('排轴奇波六维图按实际数值与上下限绘制，而非只看因子加成', async ({ page }) => {
  await page.goto('/rotation');
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  await pickLock(page, '主控奇波锁定', '炎灼角羊', '炎灼角羊');
  const petCard = page.locator('.pet-cards-row .pet-build-card').first();
  const hex = petCard.locator('.pet-hexagon');
  await expect(hex).toHaveAttribute('aria-label', /六维实际数值/);
  const shape = hex.locator('polygon').last();
  const attackRow = petCard.locator('.pet-six-row').filter({ hasText: '攻击' });
  const input = attackRow.getByLabel('攻击数值');
  const potential = attackRow.locator('.potential-select .cbx-label-text');

  const initial = await shape.getAttribute('points');
  const atk = await inheritedAttack(petCard);
  await input.fill(String(atk + 1200));
  await expect(potential).toHaveText('D');
  const at1200 = await shape.getAttribute('points');
  expect(at1200).not.toBe(initial);

  // 潜能档位不变时，实际数值变化也必须改变图形。
  await input.fill(String(atk + 1260));
  await expect(potential).toHaveText('D');
  const at1260 = await shape.getAttribute('points');
  expect(at1260).not.toBe(at1200);
});

test('未求解的队友技能等级独立保存，切换全局定弦后重新进入不会沿用旧档', async ({ page }) => {
  await page.goto('/rotation');
  await pickLock(page, '锁定队友1', '米砂', '米砂');
  const combo = page.getByRole('group', { name: '米砂的技能等级' }).locator('.member-skill-combo .cbx-display').first();
  await combo.click();
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: /^Lv2$/ }).first().click();
  await expect(combo).toContainText('Lv2');
  await page.evaluate(() => localStorage.setItem('symphoria.heroGrades.v1', JSON.stringify({ '107002': 3 })));
  await page.reload();
  await expect(combo).toContainText('Lv2');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('symphoria.rotationTeam.v2')!)[1].grade)).toBe(3);
});

test('排轴模拟的求解结果在刷新和切页后保留，清空配装后清除', async ({ page }) => {
  test.setTimeout(75_000);
  await page.goto('/rotation');
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  await page.locator('.rotation-enemy-fields input').nth(1).fill('1000');
  const addButtons = page.locator('.rotation-skill-card .skill-add-cell button');
  await addButtons.nth(0).click();
  await addButtons.nth(2).click();
  await addButtons.nth(5).click();
  await page.locator('.axis-solve-row button').first().click();
  const cards = page.locator('.rotation-solution-card');
  await expect(cards.first()).toBeVisible({ timeout: 30_000 });
  const count = await cards.count();
  const firstText = await cards.first().textContent();

  await page.reload();
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.rotation-solution-card')).toHaveCount(count);
  await expect.poll(() => page.locator('.rotation-solution-card').first().textContent()).toBe(firstText);

  await page.getByRole('link', { name: '毕业搭配' }).click();
  await expect(page).toHaveURL(/\/builds$/);
  await page.getByRole('link', { name: '排轴模拟' }).click();
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.rotation-solution-card')).toHaveCount(count);
  await expect.poll(() => page.locator('.rotation-solution-card').first().textContent()).toBe(firstText);

  const lines = await page.locator('.axis-seg').count();
  const current = await page.evaluate(() => {
    const key = 'symphoria.rotationSolve.v1';
    const raw = localStorage.getItem(key)!;
    const saved = JSON.parse(raw);
    const input = JSON.parse(saved.value.key);
    if (!input.segmentRevision) throw Error('缺少拆段版本');
    delete input.segmentRevision;
    saved.value.key = JSON.stringify(input);
    localStorage.setItem(key, JSON.stringify(saved));
    return raw;
  });
  await page.reload();
  await expect(page.locator('.rotation-skill-panel')).toBeVisible();
  await expect(page.locator('.axis-seg')).toHaveCount(lines);
  await expect(cards).toHaveCount(0);
  await page.evaluate(raw => localStorage.setItem('symphoria.rotationSolve.v1', raw), current);
  await page.reload();
  await expect(cards).toHaveCount(count);
  await page.locator('.build-toolbar').getByRole('button', { name: '清空配装' }).click();
  await expect(page.locator('.rotation-solution-card')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.rotation-solution-card')).toHaveCount(0);
});

test('排轴自动求解默认满能量并让三名角色与三只奇波参与，逐击汇总与刷新一致', async ({ page }) => {
  test.setTimeout(120_000);
  const team = [
    { heroId: '107001', level: 100, grade: 6, pet: '500039', equipment: [null, null, null, null, null] },
    { heroId: '102001', level: 100, grade: 6, pet: '500140', equipment: [null, null, null, null, null] },
    { heroId: '107002', level: 100, grade: 6, pet: '500007', equipment: [null, null, null, null, null] },
  ];
  await page.addInitScript(teamValue => {
    localStorage.setItem('symphoria.rotationTeam.v2', JSON.stringify(teamValue));
    localStorage.setItem('symphoria.heroGrades.v1', JSON.stringify(Object.fromEntries(teamValue.map(m => [m.heroId, m.grade]))));
  }, team);
  await page.goto('/rotation');
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  const head = page.locator('.rotation-enemy-head').first();
  await head.locator('.rotation-enemy-combo .cbx-display').click();
  await head.locator('.rotation-enemy-combo .cbx-input').fill('森彩灵蝶');
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '森彩灵蝶' }).last().click();
  await page.locator('.rotation-enemy-fields input').nth(0).fill('100');
  await page.locator('.axis-dock .axis-add-tab .cbx-display').click();
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '空闲' }).first().click();
  const status = page.locator('.rotation-row-detail .rotation-skill-chip');
  await expect(status.locator('xpath=self::*[@data-ready="true"]')).toHaveCount(9);
  const energy = await status.locator('.rotation-skill-chip-state').allInnerTexts();
  const pools = energy.flatMap(text => text.match(/\d+\/\d+/g) ?? []);
  expect(pools).toHaveLength(6);
  for (const pool of pools) {
    const [current, max] = pool.split('/').map(Number);
    expect(current).toBeGreaterThan(0);
    expect(current).toBe(max);
  }
  await page.waitForTimeout(300);
  await page.locator('.axis-solve-row button').first().click();
  const firstSolutionCard = page.locator('.rotation-solution-card').first();
  await expect(firstSolutionCard).toBeVisible({ timeout: 90_000 });
  await expect(firstSolutionCard.locator('.solution-team')).toHaveText('西芙莉雅 · 莉莉 · 米砂');
  await expect(firstSolutionCard.locator('.solution-pets').first()).toHaveText('炎灼角羊 / 炎晶甲 / 焰灵偶');

  const rows = page.locator('.rotation-detail-row');
  await expect(rows.first()).toBeVisible({ timeout: 30_000 });
  const replay = await readReplay(page);
  const texts = replay.rows.map(row=>row.text);
  const countOf = (name: string) => texts.filter(text => text.includes(name)).length;
  expect(countOf('星结合击')).toBeGreaterThanOrEqual(2);
  for (const name of ['西芙莉雅', '莉莉', '米砂', '炎灼角羊', '炎晶甲', '焰灵偶']) {
    expect(countOf(name), `${name} 应参与自动输出轴`).toBeGreaterThan(0);
  }
  // 主控奇波不是只在轴末放一次：开场满能量即施放，且整轴多次参与。
  expect(countOf('炎灼角羊')).toBeGreaterThan(1);
  const firstMainPet = texts.findIndex(text => text.includes('炎灼角羊 · 奇波特技'));
  expect(firstMainPet).toBeGreaterThanOrEqual(0);
  expect(firstMainPet).toBeLessThan(Math.max(10, Math.floor(texts.length / 4)));
  // 分段数随真实多弹特技而变；检查实际星决施放和候选、逐击、占比三处的总伤一致。
  expect(texts.some(text => text.includes('星决技'))).toBe(true);
  const total = await page.locator('.rotation-detail-summary b').first().innerText();
  await expect(firstSolutionCard.locator('b')).toContainText(`${total} 伤害`);
  await expect(page.locator('.rotation-detail-left .axis-share-total')).toContainText(`总伤 ${total}`);
  const replayTotal = replay.rows.reduce((sum,row)=>sum+row.damage,0);
  expect(replayTotal).toBe(damageNumber(total));

  // 自动候选可以不选穿流之舞；选中时仍逐次核对冷却。
  const starCastStarts = replay.rows.flatMap(({name,marks}) => {
    if (name !== '西芙莉雅 · 穿流之舞 · 星鸣技 第一击') return [];
    const match = /([\d.]+)s →/.exec(marks);
    return match ? [Number(match[1])] : [];
  });
  for (let i = 1; i < starCastStarts.length; i++) {
    expect(starCastStarts[i] - starCastStarts[i - 1]).toBeGreaterThanOrEqual(17.99);
  }
  const cached = await page.evaluate(() => localStorage.getItem('symphoria.rotationSolve.v1'));
  expect(cached?.length).toBeLessThan(1_000_000);
  expect(JSON.parse(cached!).value.solutions[0]).not.toHaveProperty('segments');
  await page.reload();
  await expect(firstSolutionCard.locator('b')).toContainText(`${total} 伤害`);
  await expect(page.locator('.rotation-detail-summary b').nth(2)).toHaveText(String(texts.length));
  expect((await readReplay(page)).rows).toEqual(replay.rows);
  await expect(page.locator('.rotation-detail-summary b').first()).toHaveText(total);
});

test('穿流之舞连续命中时两次起手严格相隔 18 秒，刷新后冷却不变',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('symphoria.rotationTeam.v2',JSON.stringify(
    ['107001','',''].map(heroId=>({heroId,level:100,grade:0,pet:null,equipment:[]})))));
  await page.goto('/rotation');
  await page.locator('.rotation-enemy-fields input').nth(1).fill('100000000');
  for(let i=0;i<2;i++) await addMainSkillRow(page,'穿流之舞','星鸣技 第一击');
  const hits=page.locator('.rotation-detail-row').filter({hasText:'穿流之舞 · 星鸣技 第一击'});
  const verify=async()=>{
    await expect(hits).toHaveCount(2);
    const times=await hits.locator('.axis-result-marks').allTextContents();
    expect(times.map(text=>Number(/([\d.]+)s →/.exec(text)?.[1]))).toEqual([0,18]);
    for(const value of await hits.locator('.axis-result-damage').allTextContents()) expect(damageNumber(value)).toBeGreaterThan(0);
  };
  await verify();
  await page.reload();
  await verify();
});

test('排轴西芙莉雅重击需风息期间累计四层绽放才触发额外伤害', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/rotation');
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  await page.locator('.rotation-enemy-fields input').nth(1).fill('100000000');
  await addMainSkillRow(page, '疾风之箭', '重击 第一击~第二击');
  await addMainSkillRow(page, '疾风之箭', '重击 第一击~第二击');
  const rows = page.locator('.rotation-detail-row');
  // 每次重击本体两击，另有一次五击的露米响应。露米不参与绽放叠层。
  await expect(rows.filter({ hasText: '· 重击' })).toHaveCount(4);
  await expect(rows.filter({ hasText: '· 露米' })).toHaveCount(10);
  await expect(rows.filter({ hasText: '· 绽放' })).toHaveCount(0);
  await expect(page.locator('.rotation-detail-summary')).toContainText('共 14 击');

  // 每轮普攻 1+2+3 击，两轮共 12 击进入风息；随后两次重击第 4 击派生一次绽放。
  for (let i = 0; i < 2; i++) {
    await addMainSkillRow(page, '疾风之箭', '普攻 第一段');
    await addMainSkillRow(page, '疾风之箭', '普攻 第二段 第一击~第二击');
    await addMainSkillRow(page, '疾风之箭', '普攻 第三段 第一击~第三击');
  }
  await addMainSkillRow(page, '疾风之箭', '重击 第一击~第二击');
  await addMainSkillRow(page, '疾风之箭', '重击 第一击~第二击');
  await expect(rows.filter({ hasText: '· 重击' })).toHaveCount(8);
  await expect(rows.filter({ hasText: '· 露米' })).toHaveCount(20);
  const bloomRows = rows.filter({ hasText: '· 绽放' });
  await expect(bloomRows).toHaveCount(1);
  await expect(bloomRows.first()).toContainText('木');
  await expect(page.locator('.rotation-detail-summary')).toContainText('共 41 击');
});

test('排轴输出轴支持导出、校验与导入 JSON 并刷新保留', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/rotation');
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  await addMainSkillRow(page, '疾风之箭', '普攻 第一段');
  await addMainSkillRow(page, '穿流之舞', '星鸣技 第一击');
  await expect(page.locator('.axis-seg')).toHaveCount(2);

  await page.getByRole('button', { name: '导出输出轴' }).click();
  const io = page.locator('.io-panel.axis-io');
  await expect(io).toBeVisible();
  const textarea = io.locator('textarea');
  const exported = await textarea.inputValue();
  const share = JSON.parse(exported);
  expect(share.version).toBe(1);
  expect(share.heroId).toBe('107001');
  expect(share.segments).toHaveLength(2);
  expect(Array.isArray(share.groups)).toBe(true);

  while (await page.locator('.axis-seg').count()) await page.locator('.axis-seg .axis-tab-close').first().click();
  await expect(page.locator('.axis-seg')).toHaveCount(0);
  await page.getByRole('button', { name: '导入输出轴' }).click();
  await expect(io).toBeVisible();
  await expect(textarea).toHaveValue('');
  await textarea.fill('{bad json');
  await io.getByRole('button', { name: '确认导入' }).click();
  await expect(io.locator('.io-foot')).toContainText('导入失败');
  await expect(page.locator('.axis-seg')).toHaveCount(0);

  await textarea.fill(exported);
  await io.getByRole('button', { name: '确认导入' }).click();
  await expect(io.locator('.io-foot')).toContainText('导入成功：2 个伤害段');
  await expect(page.locator('.axis-seg')).toHaveCount(2);
  await expect.poll(() => page.evaluate(() => {
    const raw = localStorage.getItem('symphoria.rotationAxis.v1');
    return raw ? JSON.parse(raw).value?.segments?.length ?? 0 : 0;
  })).toBe(2);
  await page.reload();
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.axis-seg')).toHaveCount(2);
});

test('排轴会计算队友技能释放后的全队增益并在详情列出', async ({ page }) => {
  test.setTimeout(60_000);
  const team = [
    { heroId: '107001', level: 100, grade: 6, pet: null, equipment: [null, null, null, null, null] },
    { heroId: '102001', level: 100, grade: 6, pet: null, equipment: [null, null, null, null, null] },
    { heroId: '', level: 100, grade: 0, pet: null, equipment: [null, null, null, null, null] },
  ];
  await page.addInitScript(teamValue => {
    localStorage.setItem('symphoria.rotationTeam.v2', JSON.stringify(teamValue));
  }, team);
  await page.goto('/rotation');
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.rotation-skill-card').nth(1)).toContainText('莉莉');
  await page.locator('.rotation-enemy-fields input').nth(1).fill('1000000');

  // 莉莉星鸣技命中后，使全队风属性伤害提高 20%（持续 24 秒）。
  await addSkillRow(page, 1, '不屈之心');
  await addMainSkillRow(page, '疾风之箭', '普攻 第一段');
  const rows = page.locator('.rotation-detail-row');
  // 莉莉星鸣技 4 行 + 切到主控时触发莉莉离场星携 1 行与西芙莉雅入场星携 2 行 + 主控普攻 1 行。
  await expect(rows).toHaveCount(8);
  await expect(rows.filter({ hasText: '骑士加护' })).toHaveCount(1);
  await expect(rows.filter({ hasText: '余音之痕' })).toHaveCount(2);
  await rows.last().click();
  await expect(page.locator('.rotation-row-detail .rotation-buffs-snapshot')).toContainText('莉莉 · 不屈之心');
  const buffedDamage = damageNumber(await rows.last().locator('.axis-result-damage').textContent());
  // 生效中的队友增益按来源写进「查看计算过程」的乘区分项。
  await rows.last().locator('.axis-result-calc').click();
  await expect(page.locator('.term-tip:not([hidden])')).toContainText('莉莉 · 不屈之心');
  await page.keyboard.press('Escape');

  // 去掉莉莉星鸣技后，主控普攻失去该队友增益，伤害应明显下降且增益不再列出。
  await page.locator('.axis-seg').first().locator('.axis-tab-close').click();
  await expect(page.locator('.axis-seg')).toHaveCount(1);
  await expect(rows).toHaveCount(1);
  await rows.first().click();
  await expect(page.locator('.rotation-row-detail .rotation-buffs-snapshot')).not.toContainText('莉莉 · 不屈之心');
  const plainDamage = damageNumber(await rows.first().locator('.axis-result-damage').textContent());
  expect(plainDamage).toBeGreaterThan(0);
  expect(buffedDamage / plainDamage).toBeGreaterThan(1.15);
});

test('排轴会计算装备数值与奇波牵绊/固有增益并显示在详情里', async ({ page }) => {
  test.setTimeout(60_000);
  const bare = [
    { heroId: '107001', level: 100, grade: 6, pet: null, equipment: [null, null, null, null, null] },
    { heroId: '', level: 100, grade: 0, pet: null, equipment: [null, null, null, null, null] },
    { heroId: '', level: 100, grade: 0, pet: null, equipment: [null, null, null, null, null] },
  ];
  await page.addInitScript(teamValue => {
    if (!localStorage.getItem('symphoria.rotationTeam.v2')) {
      localStorage.setItem('symphoria.rotationTeam.v2', JSON.stringify(teamValue));
    }
  }, bare);
  await page.goto('/rotation');
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  await page.locator('.rotation-enemy-fields input').nth(1).fill('1000000');
  await addMainSkillRow(page, '疾风之箭', '普攻 第一段');
  const rows = page.locator('.rotation-detail-row');
  await expect(rows).toHaveCount(1);
  const bareDamage = damageNumber(await rows.first().locator('.axis-result-damage').textContent());

  // 换上五件装备并携带森境鹿后刷新，同一段普攻的伤害应显著提高。
  const equipped = [
    { heroId: '107001', level: 100, grade: 6, pet: '500209', equipment: [
      { id: '1010211', level: 15, star: 6, quality: 5 }, { id: '1370111', level: 15, star: 6, quality: 5 },
      { id: '1370211', level: 15, star: 6, quality: 5 }, { id: '1370311', level: 15, star: 6, quality: 5 },
      { id: '1370411', level: 15, star: 6, quality: 5 },
    ] },
    bare[1], bare[2],
  ];
  await page.evaluate(teamValue => {
    localStorage.setItem('symphoria.rotationTeam.v2', JSON.stringify(teamValue));
  }, equipped);
  await page.reload();
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  await expect(rows).toHaveCount(1);
  await rows.first().click();
  const snapshot = page.locator('.rotation-row-detail .rotation-buffs-snapshot');
  await expect(snapshot).not.toContainText('森林祝福');
  const equippedDamage = damageNumber(await rows.first().locator('.axis-result-damage').textContent());
  expect(equippedDamage).toBeGreaterThan(bareDamage * 1.2);
  await addSkillRow(page, 0, '余音之痕');
  await addMainSkillRow(page, '疾风之箭', '普攻 第一段');
  await expect(rows).toHaveCount(3);
  await rows.last().click();
  await expect(snapshot).toContainText('森境鹿 · 固有特性');
  await expect(snapshot).toContainText('森林祝福');
});

test('星临者与阿比星鸣按客户端十二档总倍率各结算九击', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('symphoria.rotationTeam.v2', JSON.stringify(
    ['199001', '107003', ''].map(heroId => ({ heroId, level: 100, grade: 0, pet: null, equipment: [null, null, null, null, null] })),
  )));
  await page.goto('/rotation');
  await page.locator('.rotation-enemy-fields input').nth(1).fill('100000000');
  for (const [actor, title, groups] of [[0, '明耀之光', 2], [1, '阿比突击', 3]] as const) {
    const block = page.locator('.rotation-skill-card').nth(actor).locator('.skill-block').filter({ hasText: title });
    for (let i = 0; i < groups; i++) await block.getByRole('button', { name: '加入轴' }).nth(i).click();
    await expect(page.locator('.rotation-detail-row').filter({ hasText: title })).toHaveCount(9);
  }
});

test('阿比先花掉开场能量后，星鸣逐击显示额外蓄能，刷新保留九击',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('symphoria.rotationTeam.v2',JSON.stringify(
    ['107003','',''].map(heroId=>({heroId,level:100,grade:0,pet:null,equipment:[]})))));
  await page.goto('/rotation');
  await page.locator('.rotation-enemy-fields input').nth(1).fill('100000000');
  await addSkillRow(page,0,'饿龙吐息');
  const echo=page.locator('.rotation-skill-card').first().locator('.skill-block').filter({hasText:'阿比突击'});
  for(let i=0;i<3;i++)await echo.getByRole('button',{name:'加入轴'}).nth(i).click();
  const hits=page.locator('.rotation-detail-row').filter({hasText:'阿比突击'});
  const ult=page.locator('.rotation-skill-chip[data-kind="ult"]').first();
  const energy=async(i:number)=>{
    await hits.nth(i).click();
    return Number((await ult.innerText()).match(/星决 ([\d.]+)\//)![1]);
  };
  await expect(hits).toHaveCount(9);
  const first=await energy(0);
  expect(await energy(4)-first).toBeCloseTo(2,3);
  // 第六和第七击各开启一个新攻击框，框内回能相同，额外回能相差半点。
  const sixth=await energy(5),seventh=await energy(6);
  expect((sixth-first-2)-(seventh-sixth)).toBeCloseTo(.5,2);
  expect(await energy(8)-seventh).toBeCloseTo(1,3);
  await page.reload();
  await expect(hits).toHaveCount(9);
  expect(await energy(5)).toBe(sixth);
});

test('排轴的嘟噜灵子按星级给艾妮丝回能，卸下后原轴复算', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('symphoria.rotationTeam.v2', JSON.stringify(
    ['112002', '', ''].map(heroId => ({ heroId, level: 100, grade: 0, pet: null, equipment: [null, null, null, null, null] })),
  )));
  await page.goto('/rotation');
  await page.locator('.rotation-enemy-fields input').nth(1).fill('100000000');
  await addSkillRow(page, 0, '治疗时间到');
  const chip = page.locator('.rotation-skill-chip[data-kind="ult"]').first();
  const amount = async () => Number((await chip.innerText()).match(/星决 ([\d.]+)\//)![1]);
  const initial = await amount();
  expect(initial).toBe(1);
  const soul = page.locator('.soul-main').first();
  await soul.locator('.cbx-display').click();
  await soul.locator('.cbx-input').fill('嘟噜的自我修养');
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '嘟噜的自我修养' }).first().click();
  await expect.poll(amount).toBeCloseTo(initial + 3.2, 3);
  await soul.locator('.cbx-display').click();
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '未携带' }).first().click();
  await expect.poll(amount).toBeCloseTo(initial, 3);
});

test('法兰塔零定弦星鸣接三段追击，导入刷新后不被两秒入口截断',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('symphoria.rotationTeam.v2',JSON.stringify(
    ['111001','',''].map(heroId=>({heroId,level:100,grade:0,pet:null,equipment:[]})))));
  await page.goto('/rotation');
  await page.locator('.rotation-enemy-fields input').nth(1).fill('100000000');
  await page.getByRole('button',{name:'导入输出轴'}).click();
  const io=page.locator('.io-panel.axis-io');
  const keys=['12:seg:0','12:seg:1','12:seg:2',...[8,9,15,20,21,18,22].map(i=>`01:seg:${i}`)];
  const segments=keys.map((key,i)=>({id:`wing-${i}`,componentKey:`111001${key}`,consume:{},produce:i?{}:{风:2},hits:1,groupId:null}));
  await io.locator('textarea').fill(JSON.stringify({version:1,heroId:'111001',groups:[],segments}));
  await io.getByRole('button',{name:'确认导入'}).click();
  await expect(io.locator('.io-foot')).toContainText('导入成功：10 个伤害段');
  await expect(page.locator('.rotation-detail-summary')).toContainText('共 26 击');
  const {rows}=await readReplay(page);
  expect(rows.slice(-4).every(r=>r.damage>0)).toBe(true);
  await page.reload();
  await expect(page.locator('.rotation-detail-summary')).toContainText('共 26 击');
  expect((await readReplay(page)).rows).toEqual(rows);
});

test('枫糖星决本体七击之后再结算法阵十跳和连击爆炸四击，刷新不增发',async({page})=>{
  await page.addInitScript(()=>{
    localStorage.setItem('symphoria.heroGrades.v1',JSON.stringify({'199008':2}));
    localStorage.setItem('symphoria.rotationTeam.v2',JSON.stringify(['199008','',''].map(heroId=>({heroId,level:100,grade:2,pet:null,equipment:[]}))));
  });
  await page.goto('/rotation');
  await page.locator('.rotation-enemy-fields input').nth(1).fill('100000000');
  const block=page.locator('.rotation-skill-card').first().locator('.skill-block').filter({hasText:'肉垫冲击'});
  for(let i=0;i<2;i++)await block.getByRole('button',{name:'加入轴'}).nth(i).click();
  await expect(page.locator('.rotation-detail-summary')).toContainText('共 31 击');
  const {rows}=await readReplay(page);
  const at=(r:typeof rows[number])=>r.marks.match(/→ ([\d.]+)s/)?.[1];
  expect([0,6,7,29].map(i=>at(rows[i]))).toEqual(['2.00','2.30','3.18','12.18']);
  expect(rows.filter(r=>r.name.includes('二定弦爆炸')).map(at)).toEqual(['4.10','4.15','4.20','4.25']);
  expect(rows.slice(9,15).map(at)).toEqual(['4.10','4.15','4.18','4.18','4.20','4.25']);
  await page.reload();
  await expect(page.locator('.rotation-detail-summary')).toContainText('共 31 击');
  expect((await readReplay(page)).rows).toEqual(rows);
});

test('米砂旧轴导入保留四段普攻、星鸣逐击和两种拾取，刷新后时钟不变',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('symphoria.rotationTeam.v2',JSON.stringify(
    ['107002','',''].map(heroId=>({heroId,level:100,grade:0,pet:null,equipment:[]})))));
  await page.goto('/rotation');
  await page.locator('.rotation-enemy-fields input').nth(1).fill('100000000');
  await page.getByRole('button',{name:'导入输出轴'}).click();
  const io=page.locator('.io-panel.axis-io');
  const keys=[...Array.from({length:5},(_,i)=>`01:seg:${i}`),'12:seg:0','12:seg:1','01:pickup:all','12:pickup:all'];
  const segments=keys.map((key,i)=>({id:`misa-${i}`,componentKey:`107002${key}`,consume:{},produce:i===5?{风:1}:{},hits:1,groupId:null}));
  await io.locator('textarea').fill(JSON.stringify({version:1,heroId:'107002',groups:[],segments}));
  await io.getByRole('button',{name:'确认导入'}).click();
  await expect(io.locator('.io-foot')).toContainText('导入成功：9 个伤害段');
  const summary=page.locator('.rotation-detail-summary');
  await expect(summary).toContainText('共 46 击');
  const {rows}=await readReplay(page);
  expect([0,25,26,38,43].map(i=>rows[i].marks.match(/→ ([\d.]+)s/)?.[1])).toEqual(['0.17','4.93','5.27','6.17','6.83']);
  expect(rows[44].name).toContain('拾取6颗蝶生之种');
  expect(rows[45].name).toContain('拾取4颗灵木之种');
  await page.reload();
  await expect(summary).toContainText('共 46 击');
  expect((await readReplay(page)).rows).toEqual(rows);
});

test('米砂二弦切换重击播放器，第四击详情展示风木减抗，第二次重击恢复原时钟',async({page})=>{
  await page.addInitScript(()=>{
    localStorage.setItem('symphoria.heroGrades.v1',JSON.stringify({'107002':2}));
    localStorage.setItem('symphoria.rotationTeam.v2',JSON.stringify(['107002','',''].map(heroId=>({heroId,level:100,grade:2,pet:null,equipment:[]}))));
  });
  await page.goto('/rotation');
  await page.locator('.rotation-enemy-fields input').nth(1).fill('100000000');
  await page.getByRole('button',{name:'导入输出轴'}).click();
  const io=page.locator('.io-panel.axis-io');
  const segments=['13:seg:5','01:seg:5','01:seg:5'].map((key,i)=>({id:`heavy-${i}`,componentKey:`107002${key}`,consume:{},produce:{},hits:1,groupId:null}));
  await io.locator('textarea').fill(JSON.stringify({version:1,heroId:'107002',groups:[],segments}));
  await io.getByRole('button',{name:'确认导入'}).click();
  await expect(page.locator('.rotation-detail-summary')).toContainText('共 19 击');
  const heavy=page.locator('.rotation-detail-row').filter({hasText:'轻语'});
  await expect(heavy).toHaveCount(14);
  await expect(heavy.first().locator('.axis-result-marks')).toContainText('3.60s → 3.88s');
  await expect(heavy.nth(7).locator('.axis-result-marks')).toContainText('4.68s → 5.48s');
  const buffs=page.locator('.rotation-row-detail .rotation-buffs-snapshot');
  await heavy.nth(2).click();
  await expect(buffs).not.toContainText('风木减抗');
  await heavy.nth(3).click();
  await expect(buffs).toContainText('风木减抗');
});

test('绒心炸弹保留两行旧轴，逐枚展示小弹和巨大炸弹，刷新不重复施放',async({page})=>{
  await page.goto('/rotation');
  await page.locator('.rotation-enemy-fields input').nth(1).fill('100000000');
  await pickLock(page,'主控奇波锁定','绒心布里尼','绒心布里尼');
  const block=page.locator('.rotation-skill-card').first().locator('.skill-block').filter({hasText:'绒心布里尼 · 奇波特技'});
  const add=block.getByRole('button',{name:'加入轴'});
  await add.first().click();
  if(await page.locator('.axis-seg').count()===1)await add.nth(1).click();
  await expect(page.locator('.axis-seg')).toHaveCount(2);
  await expect(page.locator('.rotation-detail-summary b').nth(2)).toHaveText('29');
  const {rows}=await readReplay(page);
  expect(rows[0].marks).toContain('0.00s → 0.40s');
  expect(rows[24].name).toContain('第 25/25 击');
  expect(rows.slice(25).every(r=>r.marks.includes('0.00s → 4.02s')&&r.damage>0)).toBe(true);
  await page.reload();
  await expect(page.locator('.axis-seg')).toHaveCount(2);
  expect((await readReplay(page)).rows).toEqual(rows);
});

test('迅狼一次特技分六轮命中，每轮三枚间隔三十毫秒，重载不追加施放',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('symphoria.rotationTeam.v2',JSON.stringify(
    ['107001','',''].map(heroId=>({heroId,level:100,grade:0,pet:heroId?'500001':null,equipment:[]})))));
  await page.goto('/rotation');
  await page.locator('.rotation-enemy-fields input').nth(1).fill('100000000');
  await addSkillRow(page,0,'迅狼 · 奇波特技');
  const rows=page.locator('.rotation-detail-row');
  await expect(rows).toHaveCount(19);
  const before=await readReplay(page);
  const [cast,...hits]=before.rows;
  expect(cast.name).toContain('迅风刃（施放）');
  expect(cast.damage).toBe(0);
  expect(cast.marks).toContain('0.00s → 1.42s');
  expect(hits.every((r,i)=>r.name.includes(`第 ${i+1}/18 击`)&&r.damage>0)).toBe(true);
  const times=hits.map(r=>Number(r.marks.match(/→ ([\d.]+)s/)?.[1]));
  expect(times).toEqual(Array.from({length:18},(_,i)=>(192+Math.floor(i/3)*50+(i%3)*3)/100));
  await page.reload();
  await expect(page.locator('.axis-seg')).toHaveCount(1);
  await expect(rows).toHaveCount(19);
  expect((await readReplay(page)).rows).toEqual(before.rows);
});

test('飞绒风场在特技结束两秒后生效，最后一次刷新后到期',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('symphoria.rotationTeam.v2',JSON.stringify(
    ['107001','',''].map(heroId=>({heroId,level:100,grade:0,pet:heroId?'500124':null,equipment:[]})))));
  await page.goto('/rotation');
  await addSkillRow(page,0,'风灵朵 · 奇波特技');
  await page.locator('.axis-dock .axis-add-tab .cbx-display').click();
  await page.locator('.cbx-panel .cbx-option').filter({hasText:'空闲'}).first().click();
  const idle=page.locator('.axis-seg').last().locator('.axis-seg-time input');
  const buff=page.locator('.rotation-buff-line').filter({hasText:'飞绒风域'});
  for(const [seconds,count] of [[0,0],[2,1],[4,2],[6,3],[8,3],[12,0]]) {
    await idle.fill(String(seconds));
    await page.locator('.rotation-detail-row').last().click();
    if (count) await expect(buff).toContainText(`层数 ${count} · 剩余 4.00s`);
    else await expect(buff).toHaveCount(0);
  }
});

test('璐璐卡两次星鸣只保存两个动作，延长的两只智慧之灵共160击且刷新不重复',async({page})=>{
  await page.addInitScript(()=>{
    localStorage.setItem('symphoria.heroGrades.v1',JSON.stringify({'108002':1}));
    if(!localStorage.getItem('symphoria.rotationTeam.v2'))localStorage.setItem('symphoria.rotationTeam.v2',JSON.stringify(
      ['108002','',''].map(heroId=>({heroId,level:100,grade:1,pet:null,equipment:[]}))));
  });
  await page.goto('/rotation');
  await page.locator('.rotation-enemy-fields input').nth(1).fill('100000000');
  await addSkillRow(page,0,'洑流之源');
  await addSkillRow(page,0,'洑流之源');
  await expect(page.locator('.axis-seg')).toHaveCount(2);
  await expect(page.locator('.rotation-detail-summary b').nth(2)).toHaveText('162');
  const {rows}=await readReplay(page);
  expect(rows.filter(r=>r.damage>0)).toHaveLength(160);
  expect(rows[1].text).toContain('1.20s');
  await page.reload();
  await expect(page.locator('.axis-seg')).toHaveCount(2);
  expect((await readReplay(page)).rows).toEqual(rows);
});

test('璐璐卡一次星决自动降临与轮换攻击，换人和刷新后保持同一条轴',async({page})=>{
  await page.addInitScript(()=>{
    localStorage.setItem('symphoria.heroGrades.v1',JSON.stringify({'108002':6}));
    if (!localStorage.getItem('symphoria.rotationTeam.v2')) localStorage.setItem('symphoria.rotationTeam.v2',JSON.stringify(
      ['108002','107002',''].map(heroId=>({heroId,level:100,grade:6,pet:null,equipment:[]}))));
  });
  await page.goto('/rotation');
  await page.locator('.rotation-enemy-fields input').nth(1).fill('100000000');
  await addSkillRow(page,0,'万灵的誓约');
  await expect(page.locator('.rotation-skill-card').first().locator('tbody tr').filter({hasText:'勇气之灵'})).toHaveCount(0);
  const rows=page.locator('.rotation-detail-row');
  await expect(rows.filter({hasText:'降临'})).toHaveCount(1);
  await expect(rows.filter({hasText:'降临'})).toContainText('3.25s');
  await addSkillRow(page,1,'浮茵');
  await expect(page.locator('.axis-seg')).toHaveCount(2);
  await expect(rows.filter({hasText:'幽浪之声'})).toHaveCount(1);
  await expect(rows.filter({hasText:'啃咬'}).first()).toBeVisible();
  await rows.filter({hasText:'啃咬'}).first().click();
  await expect(page.locator('.rotation-buff-line').filter({hasText:'万灵的誓约'})).toContainText('剩余 1.93s');
  await rows.filter({hasText:'啃咬'}).first().locator('.axis-result-calc').click();
  await expect(page.locator('.term-tip:not([hidden])')).toContainText('降低 20%');
  await page.keyboard.press('Escape');
  const replay=await readReplay(page);
  expect(replay.rows.filter(r=>r.name.includes('冰锥')).length).toBeGreaterThan(5);
  await page.reload();
  await expect(page.locator('.axis-seg')).toHaveCount(2);
  await expect(rows.filter({hasText:'降临'})).toHaveCount(1);
  expect((await readReplay(page)).rows).toEqual(replay.rows);
});

test('米蒂的手填闪电球与蓄电三箭共用两秒放电，刷新回放不重算施放', async ({page})=>{
  await page.addInitScript(()=>{
    if (!localStorage.getItem('symphoria.rotationTeam.v2')) localStorage.setItem('symphoria.rotationTeam.v2',JSON.stringify(
      ['108003','',''].map(heroId=>({heroId,level:100,grade:0,pet:null,equipment:[]}))));
  });
  await page.goto('/rotation');
  await page.locator('.rotation-enemy-fields input').nth(1).fill('100000000');
  await addSkillRow(page,0,'迅风箭');
  await addMainSkillRow(page,'破空箭','重击 第三击');
  await addMainSkillRow(page,'破空箭','闪电球');
  await page.locator('.axis-seg').last().locator('.axis-seg-time input').fill('0.5');
  const rows=page.locator('.rotation-detail-row');
  const ticks=rows.filter({hasText:'闪电球'});
  await expect(ticks).toHaveCount(36);
  const endTime=(text:string)=>Number(text.match(/→ (\d+\.\d+)s/)?.[1]);
  const arrow=endTime(await rows.filter({hasNotText:'闪电球'}).last().innerText());
  expect(endTime(await ticks.last().innerText())-arrow).toBeCloseTo(2.5);
  const replay=await readReplay(page);
  await page.reload();
  await expect(ticks).toHaveCount(36);
  expect((await readReplay(page)).rows).toEqual(replay.rows);
});

test('艾妮丝星决周期到点回能，空闲超过持续时间也只结算十跳', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('symphoria.rotationTeam.v2', JSON.stringify(
    ['112002', '', ''].map(heroId => ({ heroId, level: 100, grade: 0, pet: null, equipment: [null, null, null, null, null] })),
  )));
  await page.goto('/rotation');
  await page.locator('.rotation-enemy-fields input').nth(1).fill('100000000');
  await addSkillRow(page, 0, '治疗时间到');
  const ult = page.locator('.rotation-skill-chip[data-kind="ult"]').first();
  const amount = async () => Number((await ult.innerText()).match(/星决 ([\d.]+)\//)![1]);
  await page.locator('.rotation-detail-row').last().click();
  const initial = await amount();
  expect(initial).toBe(1);
  await page.locator('.axis-dock .axis-add-tab .cbx-display').click();
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '空闲' }).first().click();
  const idle = page.locator('.axis-seg').filter({ hasText: '空闲时间' }).last().locator('.axis-seg-time input');
  const row = page.locator('.rotation-detail-row').filter({ hasText: '空闲' }).last();
  // 第128帧首跳为2133ms，后摇结束4117ms，距离第二跳还剩16ms。
  for (const [seconds, gain] of [[0,0],[0.015,0],[0.016,1],[2,1],[16.016,9],[25,9]]) {
    await idle.fill(String(seconds));
    await row.click();
    await expect.poll(amount).toBeCloseTo(initial + gain, 3);
  }
});

test('末音连续两次星鸣耗尽充能，星决后两格恢复，刷新重放一致', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('symphoria.rotationTeam.v2', JSON.stringify(
    ['109001', '', ''].map(heroId => ({ heroId, level: 100, grade: 0, pet: null, equipment: [null, null, null, null, null] })),
  )));
  await page.goto('/rotation');
  await page.locator('.rotation-enemy-fields input').nth(1).fill('100000000');
  const chip = page.locator('.rotation-skill-chip[data-kind="star"]').first();
  const rows = page.locator('.rotation-detail-row');
  await addSkillRow(page, 0, '涌雷动之跃');
  await expect(chip).toContainText('可用 · 充能 1/2');
  const chase = page.locator('.rotation-skill-card').first().locator('.skill-block').filter({ hasText: '涌雷动之跃' })
    .locator('tr').filter({ hasText: '追击' }).getByRole('button', { name: '加入轴' }).first();
  await chase.click();
  await rows.last().click();
  await expect(rows.last()).toContainText('追击');
  await expect(chip).toContainText('可用 · 充能 1/2');
  await addSkillRow(page, 0, '涌雷动之跃');
  await rows.last().click();
  await expect(chip).toContainText('充能 0/2');
  await expect(chip).toHaveAttribute('data-ready', 'false');
  await addSkillRow(page, 0, '绽华章之舞');
  await rows.last().click();
  await expect(chip).toContainText('可用 · 充能 2/2');
  await page.reload();
  await rows.last().click();
  await expect(chip).toContainText('可用 · 充能 2/2');
});

test('排轴详情用图标集中展示技能冷却与能量，并用站点印记组件展示变化与持有', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/rotation');
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  await page.locator('.rotation-enemy-fields input').nth(1).fill('100000000');

  // 星携技施放后获得 1 枚木印记：左右两侧都复用毕业搭配的印记变化/持有 chip。
  await addSkillRow(page, 0, '余音之痕');
  await expect(page.locator('.rotation-detail-row')).toHaveCount(1);
  const detail = page.locator('.rotation-row-detail');
  await expect(detail.locator('.rotation-mark-ledger .axis-mark-chip.gain')).toContainText('木');
  await expect(detail.locator('.rotation-mark-ledger .axis-mark-chip.gain')).toContainText('+1');
  await expect(detail.locator('.rotation-mark-ledger .axis-held-chip')).toContainText('木');
  await expect(detail.locator('.rotation-mark-ledger .axis-held-chip img.mark-icon')).toBeVisible();
  const firstRow = page.locator('.rotation-detail-row').first();
  await expect(firstRow.locator('.axis-result-marks .axis-mark-chip.gain')).toContainText('木');
  await expect(firstRow.locator('.axis-result-marks .axis-held-chip')).toContainText('木');

  // 第二段为星鸣技：选中后右侧按角色列出星鸣技/星决技图标与剩余冷却、当前星决能量。
  await addSkillRow(page, 0, '穿流之舞', '星鸣技 第一击');
  const echo = page.locator('.rotation-detail-row').filter({ hasText: '穿流之舞 · 星鸣技 第一击' });
  await expect(echo).toHaveCount(1);
  await expect(page.locator('.rotation-detail-row').filter({ hasText: '穿流之舞 · 露米' })).toHaveCount(5);
  await echo.click();
  const status = detail.locator('.rotation-skill-status-section');
  await expect(status).toBeVisible();
  await expect(status).toContainText('技能冷却与能量');
  const star = status.locator('.rotation-skill-chip[data-kind="star"]').first();
  await expect(star.locator('img.skill-icon')).toBeVisible();
  await expect(star).toContainText('冷却');
  await expect(star).toHaveClass(/cooling/);
  await expect(star).toHaveAttribute('data-ready', 'false');
  const ult = status.locator('.rotation-skill-chip[data-kind="ult"]').first();
  await expect(ult.locator('img.skill-icon')).toBeVisible();
  await expect(ult).toContainText('可用');
  await expect(ult).toContainText('星决 100/100');
  await expect(ult).toHaveClass(/ready/);
  await expect(ult).toHaveAttribute('data-ready', 'true');
});

test('后台队友等待超过入场增益时长后，首次切入和星携冷却中再次切入都能触发璇枢',async({page})=>{
  await page.addInitScript(()=>{
    localStorage.setItem('symphoria.rotationTeam.v2',JSON.stringify(['107002','107001',''].map((heroId,i)=>({
      heroId,level:100,grade:0,pet:null,equipment:[],...(i===1?{soul:{id:'10048',level:100,star:5}}:{}),
    }))));
  });
  await page.goto('/rotation');
  await page.locator('.rotation-enemy-fields input').nth(1).fill('100000000');
  const wait=async()=>{
    await page.locator('.axis-dock .axis-add-tab .cbx-display').click();
    await page.locator('.cbx-panel .cbx-option').filter({hasText:'空闲'}).first().click();
    await page.locator('.axis-seg').last().locator('.axis-seg-time input').fill('9');
  };
  const rows=page.locator('.rotation-detail-row');
  const detail=page.locator('.rotation-row-detail .rotation-buffs-snapshot');
  await wait();
  await addSkillRow(page,1,'疾风之箭','普攻 第一段');
  await rows.filter({hasText:'余音之痕'}).first().click();
  await expect(detail).toContainText('璇枢');
  // 星携 4.17 秒加普攻 4.50 秒，已超过璇枢的 8 秒；切回再切入仍在星携的 24 秒冷却内。
  await rows.last().click();
  await expect(detail).not.toContainText('璇枢');
  await addSkillRow(page,0,'轻语');
  await addSkillRow(page,1,'疾风之箭','普攻 第一段');
  await rows.last().click();
  await expect(detail).toContainText('璇枢');
  await expect(rows.filter({hasText:'余音之痕'})).toHaveCount(2);
});

test('切换角色会自动按入场/离场相别触发星携技并写入输出轴详细，冷却内不重复', async ({ page }) => {
  test.setTimeout(90_000);
  const team = [
    { heroId: '107002', level: 100, grade: 6, pet: null, equipment: [null, null, null, null, null] },
    { heroId: '107001', level: 100, grade: 6, pet: null, equipment: [null, null, null, null, null] },
    { heroId: '', level: 100, grade: 0, pet: null, equipment: [null, null, null, null, null] },
  ];
  await page.addInitScript(teamValue => {
    localStorage.setItem('symphoria.rotationTeam.v2', JSON.stringify(teamValue));
  }, team);
  await page.goto('/rotation');
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.rotation-skill-card').nth(0)).toContainText('米砂');
  await expect(page.locator('.rotation-skill-card').nth(1)).toContainText('西芙莉雅');
  await page.locator('.rotation-enemy-fields input').nth(1).fill('100000000');

  // 主控米砂先行动，再切到队友西芙莉雅：米砂离场星携（仅施放治疗）与西芙莉雅入场星携（伤害+木印记）都应触发。
  const mainSkill = page.locator('.rotation-skill-card').nth(0).locator('.skill-add-cell button');
  const allySkill = page.locator('.rotation-skill-card').nth(1).locator('.skill-add-cell button');
  await mainSkill.first().click();
  await allySkill.first().click();
  const rows = page.locator('.rotation-detail-row');
  // 米砂首组 2 击，离场 1 行，西芙莉雅入场 2 击，普攻首组 1 击。
  await expect(rows).toHaveCount(6, { timeout: 20_000 });
  await expect(rows.filter({hasText:'轻语'})).toHaveCount(2);
  await expect(rows.filter({ hasText: '林隙留影' })).toHaveCount(1);
  await expect(rows.filter({ hasText: '余音之痕' }).first()).toBeVisible();
  const leaveRow = rows.filter({ hasText: '林隙留影' }).first();
  await leaveRow.click();
  const detail = page.locator('.rotation-row-detail');
  await expect(detail.locator('.rotation-detail-meta')).toContainText('切换触发 · 离场星携技');
  await expect(detail).toContainText('离场星携（仅施放）');

  const enterRows = rows.filter({ hasText: '余音之痕' });
  const enterCount = await enterRows.count();
  expect(enterCount).toBeGreaterThan(0);
  await enterRows.first().click();
  await expect(detail.locator('.rotation-detail-meta')).toContainText('切换触发 · 入场星携技');
  await expect(detail.locator('.rotation-mark-ledger .axis-mark-chip.gain')).toContainText('木');
  await expect(detail.locator('.rotation-mark-ledger .axis-held-chip')).toContainText('木');

  // 仍在 24 秒冷却内再次切回米砂再切到西芙莉雅：星携技被冷却拦住，不重复插入行。
  await mainSkill.first().click();
  await allySkill.first().click();
  await expect(rows).toHaveCount(9, { timeout: 20_000 });
  await expect(rows.filter({hasText:'轻语'})).toHaveCount(4);
  await expect(rows.filter({ hasText: '林隙留影' })).toHaveCount(1);
  await expect(rows.filter({ hasText: '余音之痕' })).toHaveCount(enterCount);
});
