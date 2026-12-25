import { expect, test } from '@playwright/test';

test('毕业搭配的目标敌人、等级与战斗状态刷新后保留', async ({ page }) => {
  await page.goto('/builds');
  await expect(page.locator('.build-target')).toBeVisible({ timeout: 20_000 });
  const combo = page.locator('.enemy-combo');
  await combo.locator('.cbx-display').click();
  await combo.locator('.cbx-input').fill('灾陨者');
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '灾陨者' }).first().click();
  await page.locator('.enemy-level input').fill('77');
  const hurt = page.locator('.battle-states .pill-toggle').filter({ hasText: '受击' });
  await hurt.click();
  await expect(hurt).toHaveAttribute('aria-pressed', 'true');

  await page.reload();
  await expect(page.locator('.build-target')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.enemy-combo .cbx-label-text')).toContainText('灾陨者');
  await expect(page.locator('.enemy-level input')).toHaveValue('77');
  await expect(page.locator('.battle-states .pill-toggle').filter({ hasText: '受击' })).toHaveAttribute('aria-pressed', 'true');
});

test('排轴模拟的目标敌人、波次与自定义效果刷新后保留', async ({ page }) => {
  await page.goto('/rotation');
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  const head = page.locator('.rotation-enemy-head').first();
  await head.locator('.rotation-enemy-combo .cbx-display').click();
  await head.locator('.rotation-enemy-combo .cbx-input').fill('炎鬃霸主');
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '炎鬃霸主' }).first().click();
  const fields = page.locator('.rotation-enemy-fields input');
  await fields.nth(1).fill('4321');
  await fields.nth(2).fill('777');
  await fields.nth(3).fill('321');
  await page.getByRole('button', { name: '添加自定义效果' }).click();
  await page.locator('.rotation-effect-row input[aria-label="效果名称"]').fill('深渊测试效果');
  await expect(page.locator('.rotation-effect-row')).toHaveCount(1);

  await page.reload();
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.rotation-enemy-combo .cbx-label-text')).toContainText('炎鬃霸主');
  await expect(page.locator('.rotation-enemy-fields input').nth(1)).toHaveValue('4321');
  await expect(page.locator('.rotation-enemy-fields input').nth(2)).toHaveValue('777');
  await expect(page.locator('.rotation-enemy-fields input').nth(3)).toHaveValue('321');
  await expect(page.locator('.rotation-rage-plan')).toContainText('血条权重 4 : 7');
  await expect(page.locator('.rotation-effect-row input[aria-label="效果名称"]')).toHaveValue('深渊测试效果');
});
