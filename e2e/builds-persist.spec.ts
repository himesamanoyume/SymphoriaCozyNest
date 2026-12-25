import { expect, test } from '@playwright/test';
import { corrected } from '../test/combat/fixtures/symphoria';

const share = { ...corrected, segments: corrected.segments.slice(2, 4) };

test('毕业搭配求解结果在刷新和切页后保留，技能段卡可直接加入轴，清空配装后清除', async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(value => {
    if (!localStorage.getItem('symphoria.axis.v1')) localStorage.setItem('symphoria.axis.v1', JSON.stringify(value));
  }, share);
  await page.goto('/builds');
  await expect(page.locator('.member-card').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.build-skills .ref-tag').first()).toBeVisible();
  const before = await page.locator('.axis-seg').count();
  await page.locator('.build-skills .skill-add-cell button').first().click();
  await expect(page.locator('.axis-seg')).toHaveCount(before + 1);

  await page.getByRole('button', { name: '搜索最优解' }).click();
  const cards = page.locator('.solution-card');
  await expect(cards.first()).toBeVisible({ timeout: 75_000 });
  const count = await cards.count();
  const firstText = await cards.first().textContent();
  await expect(page.locator('.solution-row .solve-summary')).toContainText('已填入队伍配装');

  await page.reload();
  await expect(page.locator('.solution-card')).toHaveCount(count, { timeout: 20_000 });
  await expect.poll(() => page.locator('.solution-card').first().textContent()).toBe(firstText);
  await expect(page.locator('.solution-row .solve-summary')).toContainText('已填入队伍配装');

  await page.getByRole('link', { name: '排轴模拟' }).click();
  await expect(page).toHaveURL(/\/rotation$/);
  await page.getByRole('link', { name: '毕业搭配' }).click();
  await expect(page.locator('.solution-card')).toHaveCount(count, { timeout: 20_000 });
  await expect.poll(() => page.locator('.solution-card').first().textContent()).toBe(firstText);

  await page.locator('.build-toolbar').getByRole('button', { name: '清空配装' }).click();
  await expect(page.locator('.solution-card')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.member-card').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.solution-card')).toHaveCount(0);
});
