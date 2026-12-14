import { expect, test } from '@playwright/test';

test('晶晶萤的独立治疗与特技护盾分开列示，不产生轴首伤害行', async ({ page }) => {
  await page.goto('/builds');
  await page.locator('.axis-add-tab .cbx-display').click();
  await page.getByRole('option').first().click();
  const pet = page.locator('.pet-build-card').first();
  await pet.locator('.cbx-display').first().click();
  await page.getByRole('option', { name: /晶晶萤/ }).click();
  await expect(pet.locator('.combat-item').filter({ hasText: '治愈微光' })).toContainText(/理论治疗：.+ \d+/);
  await expect(pet.locator('.combat-item').filter({ hasText: '晶萤之舞' })).toContainText(/每人护盾 \d+/);
  await expect(page.locator('.axis-result-row')).toHaveCount(1);
});

test('主控奇波第 0 条计入轴总伤及占比，移除后角色段编号不变', async ({ page }) => {
  await page.goto('/builds');
  await page.locator('.axis-add-tab .cbx-display').click();
  await page.getByRole('option').first().click();

  const axis = page.locator('.panel').filter({ has: page.getByRole('heading', { name: /^输出轴结算/ }) });
  const rows = axis.locator('.axis-result-row');
  await expect(rows).toHaveCount(1);
  const label = axis.getByRole('heading');
  const damage = (text: string) => Number(text.replace(/[^\d]/g, ''));
  const before = damage(await label.innerText());

  const pet = page.locator('.pet-build-card').first();
  await pet.locator('.cbx-display').first().click();
  await page.getByRole('option', { name: /燎焰炽龙/ }).click();
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).locator('.axis-result-order')).toHaveText('0');
  await expect(rows.nth(0)).toContainText('龙炎降世');
  await expect(rows.nth(1).locator('.axis-result-order')).toHaveText('1');
  const petDamage = damage(await rows.nth(0).locator('.axis-result-damage').innerText());
  expect(petDamage).toBeGreaterThan(0);
  // 奇波的搭档因子也可能改变角色段，按当前的两行核对，不拿未携带时的数值相加。
  const heroDamage = damage(await rows.nth(1).locator('.axis-result-damage').innerText());
  const total = damage(await label.innerText());
  expect(total).toBe(heroDamage + petDamage);
  await expect(axis.locator('.axis-share-total b')).toHaveText(total.toLocaleString('zh-CN'));

  await pet.locator('.cbx-display').first().click();
  await page.getByRole('option', { name: /未携带/ }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.nth(0).locator('.axis-result-order')).toHaveText('1');
  expect(damage(await label.innerText())).toBe(before);
});
