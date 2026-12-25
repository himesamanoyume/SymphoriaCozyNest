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

  // 自定义效果的输入可见。
  await page.getByRole('button', { name: '添加自定义效果' }).click();
  await expect(page.locator('.rotation-effect-row')).toHaveCount(1);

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
