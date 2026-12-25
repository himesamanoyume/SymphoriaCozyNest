import { expect, test, type Page } from '@playwright/test';

async function pickLock(page: Page, label: string, query: string, expected: string) {
  await page.getByRole('button', { name: new RegExp(`^${label}：`) }).click();
  await page.getByRole('textbox', { name: label }).fill(query);
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: query }).first().click();
  await expect(page.getByRole('button', { name: `${label}：${expected}` })).toBeVisible();
}

test('毕业搭配顶部可把当前三名角色与三只奇波配置导入排轴模拟', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/builds');
  await expect(page.locator('.build-toolbar')).toBeVisible({ timeout: 20_000 });
  await pickLock(page, '锁定队友1', '米砂', '米砂');
  await pickLock(page, '锁定队友2', '莉莉', '莉莉');
  await pickLock(page, '主控奇波锁定', '炎灼角羊', '炎灼角羊');
  await pickLock(page, '队友1奇波锁定', '炎晶甲', '炎晶甲');
  await pickLock(page, '队友2奇波锁定', '焰灵偶', '焰灵偶');
  const combo = page.locator('.enemy-combo');
  await combo.locator('.cbx-display').click();
  await combo.locator('.cbx-input').fill('灾陨者');
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '灾陨者' }).first().click();

  const toolbar = page.locator('.build-toolbar');
  const labels = await toolbar.locator(':scope > button').allTextContents();
  expect(labels).toEqual(['清空配装', '导入排轴模拟', '导入精灵笔记', '重看教学']);
  const importButton = toolbar.getByRole('button', { name: '导入排轴模拟' });
  await expect(importButton).toBeEnabled();
  await importButton.click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('把当前毕业搭配的 3 名角色与 3 只奇波配置导入到排轴模拟');
  await dialog.getByRole('button', { name: '导入', exact: true }).click();

  const stored = await page.evaluate(() => ({
    build: JSON.parse(localStorage.getItem('symphoria.buildTeam.v1') ?? 'null'),
    rotation: JSON.parse(localStorage.getItem('symphoria.rotationTeam.v2') ?? 'null'),
  }));
  expect(stored.build).toBeTruthy();
  expect(stored.rotation).toEqual(stored.build);

  await page.getByRole('link', { name: '排轴模拟' }).click();
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  const cards = page.locator('.build-right > .team-row:not(.pet-cards-row) > .member-card');
  const pets = page.locator('.pet-cards-row .pet-build-card');
  await expect(cards.nth(0)).toContainText('西芙莉雅');
  await expect(cards.nth(1)).toContainText('米砂');
  await expect(cards.nth(2)).toContainText('莉莉');
  await expect(pets.nth(0)).toContainText('炎灼角羊');
  await expect(pets.nth(1)).toContainText('炎晶甲');
  await expect(pets.nth(2)).toContainText('焰灵偶');
  await expect(page.getByRole('button', { name: '锁定队友1：米砂' })).toBeVisible();
  await expect(page.getByRole('button', { name: '锁定队友2：莉莉' })).toBeVisible();
  await expect(page.getByRole('button', { name: '主控奇波锁定：炎灼角羊' })).toBeVisible();
  // 只导入角色和奇波配置，不把毕业搭配的目标敌人带进排轴模拟。
  await expect(page.locator('.rotation-enemy-combo .cbx-label-text')).toContainText('迅狼');
  await expect(page.locator('.rotation-enemy-combo .cbx-label-text')).not.toContainText('灾陨者');
});
