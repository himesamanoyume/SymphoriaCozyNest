import { expect, test } from '@playwright/test';

test('红宝石强化普攻和终结分别按命中区间加入轴，不将总倍率折成46击', async ({ page }) => {
  await page.goto('/builds');
  const hero = page.locator('.member-card').first().locator('.cbx-display').first();
  await hero.click();
  await page.getByRole('option', { name: /红宝石/ }).click();

  const add = page.locator('.axis-add-tab .cbx-display');
  await add.click();
  const options = page.getByRole('option');
  const basic = options.filter({ hasText: '强化普攻 第一击~第三击 42% ×3' });
  const end = options.filter({ hasText: '强化普攻终结 第一击~第四击 84% ×4' });
  await expect(basic).toHaveCount(1);
  await expect(end).toHaveCount(1);
  await expect(options.filter({ hasText: '第四十六击' })).toHaveCount(0);
  await expect(options.filter({ hasText: '第一/二' })).toHaveCount(0);
  await basic.click();
  await add.click();
  await end.click();
  await expect(page.locator('.axis-seg')).toHaveCount(2);
  await expect(page.locator('.axis-seg').first()).toContainText('强化普攻 第一击~第三击');
  await expect(page.locator('.axis-seg').last()).toContainText('强化普攻终结 第一击~第四击');
});
