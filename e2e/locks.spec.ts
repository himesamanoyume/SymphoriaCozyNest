import { expect, test, type Page } from '@playwright/test';
import { corrected } from '../test/combat/fixtures/symphoria';

const share = { ...corrected, segments: corrected.segments.slice(2, 5) };

async function pickLock(page: Page, label: string, query: string, expected: string) {
  const trigger = page.getByRole('button', { name: new RegExp(`^${label}：`) });
  await trigger.click();
  await page.getByRole('textbox', { name: label }).fill(query);
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: query }).first().click();
  await expect(page.getByRole('button', { name: `${label}：${expected}` })).toBeVisible();
}

test('锁定两名队友与三个奇波后，所有求解候选都遵守锁定，换锁会清空旧结果', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(value => localStorage.setItem('symphoria.axis.v1', JSON.stringify(value)), share);
  await page.goto('/builds');
  const locks = page.locator('.team-locks');
  await expect(locks).toBeVisible({ timeout: 20_000 });
  const teamCards = page.locator('.build-right > .team-row:not(.pet-cards-row) > .member-card');
  const pets = page.locator('.pet-cards-row .pet-build-card');

  await pickLock(page, '锁定队友1', '米砂', '米砂');
  await expect(teamCards.nth(1)).toContainText('米砂');
  await pickLock(page, '锁定队友2', '莉莉', '莉莉');
  await expect(teamCards.nth(2)).toContainText('莉莉');
  await pickLock(page, '主控奇波锁定', '炎灼角羊', '炎灼角羊');
  await expect(pets.nth(0)).toContainText('炎灼角羊');
  await pickLock(page, '队友1奇波锁定', '炎晶甲', '炎晶甲');
  await expect(pets.nth(1)).toContainText('炎晶甲');
  await pickLock(page, '队友2奇波锁定', '焰灵偶', '焰灵偶');
  await expect(pets.nth(2)).toContainText('焰灵偶');

  await page.getByRole('button', { name: '搜索最优解' }).click();
  const cards = page.locator('.solution-card');
  await expect(cards.first()).toBeVisible({ timeout: 90_000 });
  const rows = await cards.evaluateAll(nodes => nodes.map(node => ({
    team: node.querySelector('.solution-team')?.textContent?.trim() ?? '',
    pets: node.querySelector('.solution-pets')?.textContent?.trim() ?? '',
  })));
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) {
    expect(row.team).toBe('西芙莉雅 · 米砂 · 莉莉');
    expect(row.pets).toBe('炎灼角羊 / 炎晶甲 / 焰灵偶');
  }

  await pickLock(page, '锁定队友1', '枫糖', '枫糖');
  await expect(cards).toHaveCount(0);
  await expect(page.locator('.solution-row')).toContainText('搜索最优解');
});

test('毕业搭配与排轴模拟的角色奇波配置独立保存，互不复制', async ({ page }) => {
  await page.goto('/builds');
  await expect(page.locator('.team-locks')).toBeVisible({ timeout: 20_000 });
  const buildCards = page.locator('.build-right > .team-row:not(.pet-cards-row) > .member-card');
  const buildPets = page.locator('.pet-cards-row .pet-build-card');
  await pickLock(page, '锁定队友1', '米砂', '米砂');
  await pickLock(page, '主控奇波锁定', '炎灼角羊', '炎灼角羊');
  await expect(buildCards.nth(1)).toContainText('米砂');
  await expect(buildPets.nth(0)).toContainText('炎灼角羊');

  await page.getByRole('link', { name: '排轴模拟' }).click();
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  const rotationCards = page.locator('.build-right > .team-row:not(.pet-cards-row) > .member-card');
  const rotationPets = page.locator('.pet-cards-row .pet-build-card');
  await expect(page.getByRole('button', { name: '锁定队友1：不锁定' })).toBeVisible();
  await expect(page.getByRole('button', { name: '主控奇波锁定：不锁定' })).toBeVisible();
  await expect(rotationCards.nth(1).locator('.member-hero .cbx-display')).toContainText('未选择');
  await expect(rotationPets.nth(0).locator(':scope > .cbx .cbx-display')).toContainText('未携带');
  await expect(rotationCards.nth(1)).not.toContainText('米砂');
  await expect(rotationPets.nth(0)).not.toContainText('炎灼角羊');

  await pickLock(page, '锁定队友1', '莉莉', '莉莉');
  await pickLock(page, '主控奇波锁定', '炎晶甲', '炎晶甲');
  await expect(rotationCards.nth(1)).toContainText('莉莉');
  await expect(rotationPets.nth(0)).toContainText('炎晶甲');

  await page.getByRole('link', { name: '毕业搭配' }).click();
  await expect(page.locator('.team-locks')).toBeVisible({ timeout: 20_000 });
  await expect(buildCards.nth(1)).toContainText('米砂');
  await expect(buildPets.nth(0)).toContainText('炎灼角羊');
  await expect(buildCards.nth(1)).not.toContainText('莉莉');
  await expect(buildPets.nth(0)).not.toContainText('炎晶甲');

  await page.getByRole('link', { name: '排轴模拟' }).click();
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  await expect(rotationCards.nth(1)).toContainText('莉莉');
  await expect(rotationPets.nth(0)).toContainText('炎晶甲');
});

test('配队锁定与右侧卡片双向联动，包含清空与不锁定', async ({ page }) => {
  await page.addInitScript(value => localStorage.setItem('symphoria.axis.v1', JSON.stringify(value)), share);
  await page.goto('/builds');
  await expect(page.locator('.team-locks')).toBeVisible({ timeout: 20_000 });
  const teamCards = page.locator('.build-right > .team-row:not(.pet-cards-row) > .member-card');
  const pets = page.locator('.pet-cards-row .pet-build-card');
  await pickLock(page, '锁定队友1', '米砂', '米砂');
  await expect(teamCards.nth(1)).toContainText('米砂');

  const ally2 = teamCards.nth(2);
  const ally2Display = ally2.locator('.member-hero .cbx-display');
  await ally2Display.click();
  await ally2.locator('.member-hero .cbx-input').fill('芃芃');
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '芃芃' }).first().click();
  await expect(page.getByRole('button', { name: '锁定队友2：芃芃' })).toBeVisible();
  await ally2Display.click();
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '未选择' }).first().click();
  await expect(page.getByRole('button', { name: '锁定队友2：不锁定' })).toBeVisible();
  await expect(ally2Display).toContainText('未选择');

  await pickLock(page, '锁定队友2', '莉莉', '莉莉');
  await expect(ally2).toContainText('莉莉');
  await page.getByRole('button', { name: /^锁定队友2：/ }).click();
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '不锁定' }).first().click();
  await expect(page.getByRole('button', { name: '锁定队友2：不锁定' })).toBeVisible();
  await expect(ally2Display).toContainText('未选择');

  const pet1 = pets.nth(1);
  const pet1Display = pet1.locator(':scope > .cbx .cbx-display');
  await pickLock(page, '队友1奇波锁定', '炎晶甲', '炎晶甲');
  await expect(pet1).toContainText('炎晶甲');
  await pet1Display.click();
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '未携带' }).first().click();
  await expect(page.getByRole('button', { name: '队友1奇波锁定：不锁定' })).toBeVisible();
  await expect(pet1Display).toContainText('未携带');

  await pickLock(page, '队友1奇波锁定', '炎晶甲', '炎晶甲');
  await expect(pet1).toContainText('炎晶甲');
  await page.getByRole('button', { name: /^队友1奇波锁定：/ }).click();
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '不锁定' }).first().click();
  await expect(page.getByRole('button', { name: '队友1奇波锁定：不锁定' })).toBeVisible();
  await expect(pet1Display).toContainText('未携带');
  await expect(pet1).not.toContainText('炎晶甲');

  const main = page.locator('.build-left > .member-card .member-hero .cbx-display');
  await main.click();
  await page.locator('.member-hero .cbx-input').fill('米砂');
  await expect(page.locator('.cbx-panel .cbx-option').filter({ hasText: '米砂' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '锁定队友1：米砂' })).toBeVisible();
});

test('移动端锁定控件收在主控卡内且不横向溢出', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.addInitScript(value => localStorage.setItem('symphoria.axis.v1', JSON.stringify(value)), share);
  await page.goto('/builds');
  const locks = page.locator('.team-locks');
  await expect(locks).toBeVisible({ timeout: 20_000 });
  const layout = await locks.evaluate(el => {
    const card = el.closest('.member-card')!.getBoundingClientRect();
    const buttons = [...el.querySelectorAll<HTMLElement>('.team-lock-combo .cbx-display')].map(node => {
      const box = node.getBoundingClientRect();
      return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
    });
    return { card: { left: card.left, right: card.right, top: card.top, bottom: card.bottom }, buttons, viewport: innerWidth };
  });
  expect(layout.buttons).toHaveLength(5);
  const teammates = layout.buttons.slice(0, 2);
  const pets = layout.buttons.slice(2);
  expect(Math.abs(teammates[0].top - teammates[1].top)).toBeLessThan(2);
  expect(new Set(pets.map(button => Math.round(button.top))).size).toBe(1);
  for (const button of layout.buttons) {
    expect(button.width).toBeGreaterThan(66);
    expect(button.height).toBeGreaterThanOrEqual(26);
    expect(button.left).toBeGreaterThanOrEqual(layout.card.left - 0.5);
    expect(button.right).toBeLessThanOrEqual(layout.card.right + 0.5);
    expect(button.right).toBeLessThanOrEqual(layout.viewport);
  }
});
