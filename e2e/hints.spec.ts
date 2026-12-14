import { expect, test } from '@playwright/test';

test('说明不用原生 title：点/触摸弹可固定的吐司', async ({ page }) => {
  for (const url of ['/builds', '/overview', '/progress']) {
    await page.goto(url);
    await page.waitForTimeout(500);
    await expect(page.locator('[title]')).toHaveCount(0);
  }

  await page.goto('/builds');
  // 顶部世界标签：点一下出说明吐司，再点一次收起
  await page.locator('.world-label').click();
  const tip = page.locator('.hint-tip').filter({ hasText: '资质上界按世界等级累增' });
  await expect(tip).toBeVisible();
  await page.locator('.world-label').click();
  await expect(page.locator('.hint-tip')).toHaveCount(0);

  // 点别处也收起
  await page.locator('.world-label').click();
  await expect(page.locator('.hint-tip')).toHaveCount(1);
  await page.mouse.click(2, 2);
  await expect(page.locator('.hint-tip')).toHaveCount(0);

  // 战斗状态：点亮时把说明弹在胶囊旁边（不是右下角提示）
  const hurt = page.locator('.battle-states .pill-toggle', { hasText: '受击' });
  await hurt.click();
  await expect(hurt).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.hint-tip').filter({ hasText: '受到伤害时' })).toBeVisible();
});
