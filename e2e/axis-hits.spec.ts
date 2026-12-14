import { expect, test } from '@playwright/test';

test('多击段只写区间：红宝石普攻 46 击是「第一击~第四十六击」', async ({ page }) => {
  await page.goto('/builds');
  const hero = page.locator('.member-card').first().locator('.cbx-display').first();
  await hero.click();
  await page.getByRole('option', { name: /红宝石/ }).click();

  await page.locator('.axis-add-tab .cbx-display').click();
  const options = page.getByRole('option');
  await expect(options.filter({ hasText: '普攻 第一击~第四十六击' })).toHaveCount(1);
  // 所有多击段都写区间，不再出现斜杠逐个列。
  await expect(options.filter({ hasText: '第一/二' })).toHaveCount(0);

  await options.filter({ hasText: '普攻 第一击~第四十六击' }).click();
  await expect(page.locator('.axis-seg')).toContainText('第一击~第四十六击');
});
