import { expect, test } from '@playwright/test';

test('高世界等级的工种卡片与精灵笔记使用相同的资质、候选和天赋条件', async ({ page }) => {
  await page.goto('/');
  await page.locator('.world-combo .cbx-display').click();
  await page.getByRole('option', { name: '4', exact: true }).click();
  const card = (name: string) => page.locator('.grid-top .card').filter({ has: page.getByRole('button', { name: `把「${name}」加入精灵笔记` }) });
  await expect(card('磨坊').locator('.pet-row')).toHaveCount(4);
  await expect(card('磨坊').locator('.pv-num')).toHaveText(Array(4).fill('84%'));
  await expect(card('孵化桩').locator('.pet-row')).toHaveCount(2);
  await expect(card('工作台')).not.toContainText('制革天性');
  await expect(card('元素祭坛')).toContainText('光元素能手');
  await expect(card('耕作小屋·收获')).toContainText('获种概率提升');
  await card('工作台').locator('.card-where-item').first().click();
  await page.getByRole('button', { name: '新建', exact: true }).click();
  await page.getByRole('link', { name: '精灵笔记' }).click();
  const slot = page.locator('.t-slot').first();
  await slot.locator('.t-pet-combo .cbx-display').click();
  await page.getByRole('option', { name: /呼姆猴/ }).click();
  await expect(slot.locator('.t-talent-combo')).toHaveCount(0);
  await slot.locator('input[type=number]').fill('88');
  await expect(slot).toContainText('这一位已毕业');
  await expect(page.locator('.stats .stat-value').first()).toHaveText('1');
});
