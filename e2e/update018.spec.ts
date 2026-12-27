import { expect, test } from '@playwright/test';

test('角色和敌人同名时按上下文显示；切到礼物页仍显示角色职业', async ({ page }) => {
  await page.goto('/builds');
  const tip = page.locator('.auto-term-tip');
  await expect(page.locator('.hero-grades')).toBeVisible({ timeout: 20000 });
  for (const [name, role, category] of [['涂山小玉', '猛攻', '普通'], ['源千代', '爆发', 'Boss']]) {
    await page.locator('.hero-grade-row b span').getByText(name, { exact: true }).or(page.locator(`.hero-grade-row [aria-label="${name}"]`)).first().hover();
    await expect(tip).toContainText(`角色 · ${role}`);
    await page.locator('.enemy-combo .cbx-display').click();
    await page.locator('.enemy-combo input').fill(name);
    const option = page.getByRole('option', { name: new RegExp(name) });
    await option.getByText(name, { exact: true }).hover({ position: { x: 7, y: 8 } });
    await expect(tip).toContainText(`敌人 · ${name}`);
    await expect(tip).toContainText(category);
    await option.click();
    await page.locator('.enemy-combo .cbx-label-text').hover();
    await expect(tip).toContainText(`敌人 · ${name}`);
  }
  await page.getByRole('link', { name: '礼物偏好' }).click();
  const names = page.getByText('源千代', { exact: true });
  await expect(names).toHaveCount(3);
  await names.first().hover();
  await expect(tip).toContainText('角色 · 爆发');
});

test('源千代主控、薄金鬼和新灵子可配置、结算并导入笔记', async ({ page }) => {
  await page.goto('/builds');
  async function pick(selector: string, name: string) {
    await page.locator(selector).first().click();
    await page.locator('.cbx-input').fill(name);
    await page.getByRole('option').filter({ hasText: name }).first().click();
  }
  await pick('.build-left .member-hero button', '源千代');
  await expect(page.locator('.build-left .member-hero')).toContainText('源千代');
  const basic = page.locator('.skill-block').filter({ hasText: '乱刀·断界' }).first();
  await expect(basic.locator('.is-reference')).toHaveCount(6);
  await expect(basic.locator('.is-reference').first()).toContainText('普攻');
  await expect(basic.locator('.is-reference').first()).toContainText('1241%');
  await basic.locator('.is-reference .term').first().click();
  await expect(page.locator('.term-tip.is-pinned')).toContainText('不会重复计入输出轴');
  await page.keyboard.press('Escape');
  await pick('.axis-dock .cbx-display', '百斩·一瞬');
  await pick('.axis-dock .cbx-display', '普攻第三段 · 第1组');
  await pick('.axis-dock .cbx-display', '鬼手 · 普攻第三段');
  await expect(page.locator('.axis-result-row.bad')).toHaveCount(0);
  await expect(page.locator('.axis-result-row')).toHaveCount(3);
  for (const name of ['庭有时雨', '不思议集市', '斩尽妖影']) await pick('.member-card.active .soul-main .cbx-display', name);
  await pick('.pet-cards-row .cbx-display', '薄金鬼');
  await expect(page.locator('.axis-result-row').first()).toContainText('狱火连斩');
  await expect(page.locator('.pet-build-card').first()).toContainText('心眼');
  await page.getByRole('button', { name: '导入精灵笔记' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '导入', exact: true }).click();
  await page.getByRole('link', { name: '精灵笔记' }).click();
  await expect(page.locator('.tracker-cards')).toContainText('源千代');
  await expect(page.locator('.tracker-cards')).toContainText('薄金鬼');
  await expect(page.locator('.tracker-cards')).toContainText('斩尽妖影');
});
