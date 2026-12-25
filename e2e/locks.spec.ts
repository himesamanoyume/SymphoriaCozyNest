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

  await pickLock(page, '锁定队友1', '米砂', '米砂');
  await pickLock(page, '锁定队友2', '莉莉', '莉莉');
  await pickLock(page, '主控奇波锁定', '炎灼角羊', '炎灼角羊');
  await pickLock(page, '队友1奇波锁定', '炎晶甲', '炎晶甲');
  await pickLock(page, '队友2奇波锁定', '焰灵偶', '焰灵偶');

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

test('主控换成与锁定队友同角色时自动解除冲突锁定', async ({ page }) => {
  await page.addInitScript(value => localStorage.setItem('symphoria.axis.v1', JSON.stringify(value)), share);
  await page.goto('/builds');
  await expect(page.locator('.team-locks')).toBeVisible({ timeout: 20_000 });
  await pickLock(page, '锁定队友1', '米砂', '米砂');
  await pickLock(page, '锁定队友2', '莉莉', '莉莉');

  const main = page.locator('.build-left > .member-card .member-hero .cbx-display');
  await main.click();
  await page.locator('.member-hero .cbx-input').fill('米砂');
  await page.locator('.cbx-panel .cbx-option').filter({ hasText: '米砂' }).first().click();

  await expect(page.getByRole('button', { name: '锁定队友1：不锁定' })).toBeVisible();
  await expect(page.getByRole('button', { name: '锁定队友2：莉莉' })).toBeVisible();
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
