import { expect, test } from '@playwright/test';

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

  // 三个角色列各自展示技能段且不显示伤害数值。
  await expect(page.locator('.rotation-skill-row').first()).toContainText('加入轴');
  await expect(page.locator('.rotation-skill-card .axis-result-damage')).toHaveCount(0);

  // 把默认敌人血量调低，方便在少量循环内确认击杀。
  await page.locator('.rotation-enemy-fields input').nth(1).fill('1000');
  const addButtons = page.locator('.rotation-skill-row button');
  await addButtons.nth(0).click();
  await addButtons.nth(2).click();
  await addButtons.nth(5).click();
  await expect(page.locator('.axis-seg')).toHaveCount(3);
  await expect(page.locator('.rotation-detail-summary')).toContainText('已击杀全部敌人', { timeout: 15_000 });
  const rows = page.locator('.rotation-detail-row');
  await expect(rows.first()).toBeVisible();
  await rows.first().click();
  await expect(page.locator('.rotation-row-detail')).toContainText('生命');
  await expect(page.locator('.rotation-row-detail')).toContainText('当前主控 Buff');
  await rows.last().click();
  await expect(page.locator('.rotation-row-detail')).toContainText('时刻');

  // 自定义效果的输入可见，控件复用站点下拉与胶囊开关，不用原生 select/checkbox。
  await expect(page.locator('.rotation-page select')).toHaveCount(0);
  await expect(page.locator('.rotation-page input[type="checkbox"]')).toHaveCount(0);
  await expect(page.locator('.rotation-enemy-states .pill-toggle')).toHaveCount(2);
  await page.locator('.rotation-enemy-states .pill-toggle').filter({ hasText: '狂暴' }).click();
  await expect(page.locator('.rotation-enemy-states .pill-toggle').filter({ hasText: '狂暴' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: /^深渊增益预设/ }).click();
  await page.locator('.cbx-panel .cbx-option').first().click();
  await expect(page.locator('.rotation-effect-row')).toHaveCount(1);
  await expect(page.locator('.rotation-effect-row .cbx-display').first()).toBeVisible();
  await page.getByRole('button', { name: '添加自定义效果' }).click();
  await expect(page.locator('.rotation-effect-row')).toHaveCount(2);

  await page.locator('.axis-solve-row button').first().click();
  await expect(page.locator('.rotation-solution-card').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.solution-row-head [role=status]')).toContainText(/前 \d+ 个|输出轴排布|击杀时间/);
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
  await page.locator('.rotation-skill-row button').first().click();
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
