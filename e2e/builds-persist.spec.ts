import { expect, test } from '@playwright/test';
import { corrected } from '../test/combat/fixtures/symphoria';

const share = { ...corrected, segments: corrected.segments.slice(2, 4) };

test('毕业搭配求解结果在刷新和切页后保留，技能段卡可直接加入轴，清空配装后清除', async ({ page }) => {
  test.setTimeout(150_000);
  await page.addInitScript(value => {
    if (!localStorage.getItem('symphoria.axis.v1')) localStorage.setItem('symphoria.axis.v1', JSON.stringify(value));
  }, share);
  await page.goto('/builds');
  await expect(page.locator('.member-card').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.build-skills .ref-tag').first()).toBeVisible();
  const scheme = page.locator('.solution-row .solve-scheme');
  await expect(scheme).toHaveCount(0);
  const before = await page.locator('.axis-seg').count();
  await page.locator('.build-skills .skill-add-cell button').first().click();
  await expect(page.locator('.axis-seg')).toHaveCount(before + 1);

  await page.getByRole('button', { name: '搜索最优解' }).click();
  await expect(scheme).toContainText(/计算方案：(检测中|WebGPU|WebGL2|CPU)/);
  await expect(page.locator('.solution-row .solve-msg')).toContainText(/已评估 [\d,]+ 个配装组合/);
  const cards = page.locator('.solution-card');
  await expect(cards.first()).toBeVisible({ timeout: 120_000 });
  const count = await cards.count();
  const firstText = await cards.first().textContent();
  await expect(page.locator('.solution-row .solve-summary')).toContainText('已填入队伍配装');
  const backend = await page.evaluate(() => {
    const scope = window as Window & { __computeBackend?: string };
    return scope.__computeBackend;
  });
  const label = backend === 'webgpu' ? 'WebGPU' : backend === 'webgl2' ? 'WebGL2' : 'CPU';
  await expect(scheme).toHaveText(`计算方案：${label}`);
  const schemeText = await scheme.textContent();

  await page.reload();
  await expect(page.locator('.solution-card')).toHaveCount(count, { timeout: 20_000 });
  await expect.poll(() => page.locator('.solution-card').first().textContent()).toBe(firstText);
  await expect(page.locator('.solution-row .solve-summary')).toContainText('已填入队伍配装');
  await expect(scheme).toHaveText(schemeText ?? `计算方案：${label}`);

  await page.getByRole('link', { name: '排轴模拟' }).click();
  await expect(page).toHaveURL(/\/rotation$/);
  await page.getByRole('link', { name: '毕业搭配' }).click();
  await expect(page.locator('.solution-card')).toHaveCount(count, { timeout: 20_000 });
  await expect.poll(() => page.locator('.solution-card').first().textContent()).toBe(firstText);

  // 模拟同批静态数据下旧算法的缓存。只淘汰排名，仍保留所有手填行。
  const current = await page.evaluate(() => {
    const key = 'symphoria.buildSolve.v1';
    const raw = localStorage.getItem(key)!;
    const saved = JSON.parse(raw);
    const parts = JSON.parse(saved.value.key);
    if (parts.length !== 7) throw Error('缺少拆段版本');
    saved.value.key = JSON.stringify(parts.slice(0, -1));
    localStorage.setItem(key, JSON.stringify(saved));
    return raw;
  });
  await page.reload();
  await expect(page.locator('.axis-seg')).toHaveCount(before + 1);
  await expect(cards).toHaveCount(0);
  await page.evaluate(raw => localStorage.setItem('symphoria.buildSolve.v1', raw), current);
  await page.reload();
  await expect(cards).toHaveCount(count);
  await page.locator('.build-toolbar').getByRole('button', { name: '清空配装' }).click();
  await expect(page.locator('.solution-card')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.member-card').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.solution-card')).toHaveCount(0);
});
