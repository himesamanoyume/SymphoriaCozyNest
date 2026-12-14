import { expect, test } from '@playwright/test';

test('红宝石强化普攻和终结分别按命中区间加入轴，不将总倍率折成46击', async ({ page }) => {
  await page.goto('/builds');
  const hero = page.locator('.member-card').first().locator('.cbx-display').first();
  await hero.click();
  await page.getByRole('option', { name: /红宝石/ }).click();

  const add = page.locator('.axis-add-tab .cbx-display');
  await add.click();
  const options = page.getByRole('option');
  const stages = options.filter({ hasText: '强化普攻' });
  await expect(stages).toHaveCount(12);
  for (let stage = 1; stage <= 12; stage++) {
    const ratio = stage === 12 ? '（终结） 84%' : ' 42%';
    await expect(stages.nth(stage - 1)).toContainText(`强化普攻 第${stage}段${ratio} ×${stage <= 6 ? 3 : 4}`);
  }
  await expect(options.filter({ hasText: '1932%' })).toHaveCount(0);
  await expect(options.filter({ hasText: '第四十六击' })).toHaveCount(0);
  await expect(options.filter({ hasText: '第一/二' })).toHaveCount(0);
  await options.filter({ hasText: '重击补充' }).click();
  await add.click();
  await stages.first().click();
  await add.click();
  await stages.last().click();
  const rows = page.locator('.axis-seg');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(1)).toContainText('强化普攻 第1段');
  await expect(rows.last()).toContainText('强化普攻 第12段（终结）');
  await page.getByRole('button', { name: '导出输出轴' }).click();
  const share = JSON.parse(await page.locator('.io-panel textarea').inputValue());
  expect(share.segments.map((s: { componentKey: string }) => s.componentKey))
    .toEqual(['10300201:reload', '10300201:burst:1', '10300201:burst:12']);
});
