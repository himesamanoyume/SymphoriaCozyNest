import { expect, test } from '@playwright/test';
import { corrected } from '../test/combat/fixtures/symphoria';

test.use({ storageState: { cookies: [], origins: [] } });

for (const width of [1440, 1024, 360, 320]) {
  test(`首次进入毕业搭配逐步指引，聚焦区域不被说明遮挡，结束不改轴（${width}）`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: width === 1440 || width === 360 ? 'dark' : 'light' });
    await page.setViewportSize({ width, height: width === 1440 ? 840 : width === 360 ? 720 : 568 });
    if (width === 1440) await page.addInitScript(value => {
      if (!localStorage.getItem('symphoria.axis.v1')) localStorage.setItem('symphoria.axis.v1', JSON.stringify(value));
    }, corrected);
    await page.goto('/builds');
    const dialog = page.getByRole('dialog', { name: '毕业搭配使用指引' });
    await expect(page.locator('.build-axis')).toBeAttached({ timeout: 20_000 });
    await expect(dialog).toContainText('先选主控，再排输出轴');
    const state = () => page.evaluate(() => [localStorage.getItem('symphoria.axis.v1'), localStorage.getItem('symphoria.heroGrades.v1')]);
    const before = await state();
    const next = dialog.getByRole('button', { name: '下一步' });
    const textColor = await next.evaluate(button => getComputedStyle(button).color);
    await next.hover();
    await expect(next).toHaveCSS('color', textColor);
    expect(await next.evaluate(button => getComputedStyle(button).backgroundColor)).not.toBe(textColor);
    await next.click();
    await dialog.getByText('上一步').click();
    await expect(dialog).toContainText('先选主控');
    const titles = [];
    for (let i = 0; i < 20; i++) {
      const title = await dialog.locator('h2').innerText();
      titles.push(title);
      const rects = await dialog.evaluate(el => {
        const box = (s: string) => el.querySelector(s)!.getBoundingClientRect().toJSON();
        return { spot: box('.guide-spot'), card: box('.modal-card'), w: innerWidth, h: innerHeight };
      });
      const { spot, card, w, h } = rects;
      for (const r of [spot, card]) {
        expect(r.left, title).toBeGreaterThanOrEqual(0);
        expect(r.top, title).toBeGreaterThanOrEqual(0);
        expect(r.right, title).toBeLessThanOrEqual(w);
        expect(r.bottom, title).toBeLessThanOrEqual(h);
        expect(r.height, title).toBeGreaterThan(20);
      }
      expect(spot.right < card.left || spot.left > card.right || spot.bottom < card.top || spot.top > card.bottom, title).toBeTruthy();
      if (title.includes('添加伤害段')) {
        const add = await page.locator('.axis-dock .axis-add-tab').boundingBox();
        expect(spot.top).toBeLessThanOrEqual(add!.y);
        expect(spot.bottom).toBeGreaterThanOrEqual(add!.y + add!.height);
        await page.mouse.click(add!.x + 20, add!.y + 10);
        await expect(page.locator('.cbx-panel')).toHaveCount(0);
      }
      if (await dialog.getByText('完成', { exact: true }).count()) break;
      await dialog.getByText('下一步').click();
    }
    expect(titles).toContain('排好轴，再搜索最优解');
    expect(titles[titles.indexOf('排好轴，再搜索最优解') + 1]).toBe('求解结果不止一套');
    await expect(page.locator('.solution-row')).toContainText('搜索最优解');
    await expect(page.locator('.solution-card')).toHaveCount(0);
    expect(titles.includes('逐段核对输出轴结算')).toBe(width === 1440);
    await dialog.getByText('完成', { exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('.build-left > .member-card')).toBeInViewport();
    expect(await state()).toEqual(before);
    await page.reload();
    await page.getByRole('button', { name: '重看教学' }).waitFor();
    await expect(dialog).toHaveCount(0);
    await page.getByRole('button', { name: '重看教学' }).click();
    await expect(dialog).toContainText('先选主控');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });
}

test('跳过只记在本浏览器，不影响其他分页', async ({ page }) => {
  await page.goto('/gifts');
  await expect(page.locator('.gift-grid')).toBeVisible();
  await expect(page.locator('.build-guide')).toHaveCount(0);
  await page.getByRole('link', { name: '毕业搭配' }).click();
  await page.getByRole('button', { name: '跳过' }).click();
  await page.reload();
  await expect(page.locator('.build-axis')).toBeVisible();
  await expect(page.locator('.build-guide')).toHaveCount(0);
});
