import { expect, test } from '@playwright/test';
import { corrected, original } from '../test/combat/fixtures/symphoria';

test('47 行输出轴：派生绽放不改写存档，Worker 第一名与实际结算一致', async ({ page }) => {
  test.setTimeout(150_000);
  await page.addInitScript(share => localStorage.setItem('symphoria.axis.v1', JSON.stringify(share)), corrected);
  await page.goto('/builds');
  await expect(page.locator('.axis-result-name').filter({ hasText: '绽放' })).toHaveCount(6);
  await expect(page.locator('.axis-result-row')).toHaveCount(53);
  await page.getByRole('button', { name: '搜索最优解' }).click();
  await expect(page.locator('.solve-summary')).toContainText('已填入队伍配装', { timeout: 115_000 });
  const best = await page.locator('.solution-card b').first().innerText();
  await expect(page.locator('.solve-score b')).toHaveText(best);
  await expect(page.getByRole('heading', { name: /^输出轴结算/ })).toContainText(best);
  await page.getByRole('button', { name: '导出输出轴' }).click();
  const share = JSON.parse(await page.locator('.io-panel textarea').inputValue());
  expect(share.segments).toEqual(corrected.segments);
  expect(share.groups).toEqual(corrected.groups);
  await page.getByRole('button', { name: '受击', exact: false }).first().click();
  await expect(page.locator('.solution-card')).toHaveCount(0);
});

test('失效组件键保留原行且不能静默求解，移除失效行后恢复', async ({ page }) => {
  const share = structuredClone(original);
  share.segments[0].componentKey = '10700121:seg:unknown';
  await page.addInitScript(value => localStorage.setItem('symphoria.axis.v1', JSON.stringify(value)), share);
  await page.goto('/builds');
  await expect(page.getByText(/有 1 行无法匹配/)).toBeVisible();
  const solve = page.getByRole('button', { name: '搜索最优解' });
  await expect(solve).toBeDisabled();
  await page.getByRole('button', { name: '移除未匹配的第1段' }).click();
  await expect(solve).toBeEnabled();
});
