import { expect, test } from '@playwright/test';

function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}

test('两页按实际 JSON 资源显示加载进度，动作包逐份计数，切页复用缓存', async ({ page }) => {
  const first = gate(), names = gate(), formulas = gate(), rotation = gate();
  const requests: string[] = [];
  await page.route(url => /^\/data\/[\w-]+\.json$/.test(url.pathname), async route => {
    const file = new URL(route.request().url()).pathname.split('/').pop()!;
    requests.push(file);
    await first.wait;
    if (file === 'hero-element-names.json') await names.wait;
    if (file === 'hero-formulas.json') await formulas.wait;
    if (file === 'rotation.json') await rotation.wait;
    await route.continue();
  });
  // Suspense 在切换期间会暂存已隐藏的旧页面，只核对用户能看到的提示。
  const status = page.locator('main .empty[role=status]:visible');
  try {
    await page.goto('/builds', { waitUntil: 'domcontentloaded' });
    await expect(status).toHaveText('正在加载毕业搭配数据… 0/12', { timeout: 15000 });
    first.release();
    await expect(status).toHaveText('正在加载毕业搭配数据… 10/12');
    names.release();
    await expect(status).toHaveText('正在加载毕业搭配数据（伤害公式）… 11/12');
    await page.getByRole('link', { name: '排轴模拟' }).click();
    await expect(status).toHaveText('正在加载排轴模拟数据… 11/13');
    formulas.release();
    await expect(status).toHaveText('正在加载排轴模拟数据（排轴规则）… 12/13');
    rotation.release();
    await expect(page.locator('.rotation-page')).toBeVisible();
    await page.getByRole('link', { name: '毕业搭配' }).click();
    await expect(page.locator('#build-controls')).toBeVisible();
    await expect(status).toHaveCount(0);
    expect(requests).toHaveLength(13);
    expect(new Set(requests).size).toBe(13);
  } finally {
    for (const task of [first, names, formulas, rotation]) task.release();
  }
});

test('排轴规则校验失败时停止显示加载进度并提示错误', async ({ page }) => {
  const last = gate();
  await page.route('**/data/rotation.json?*', async route => {
    await last.wait;
    await route.fulfill({ json: {} });
  });
  try {
    await page.goto('/rotation', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('main .empty[role=status]')).toContainText('12/13', { timeout: 15000 });
    last.release();
    await expect(page.getByText(/战斗数据版本不一致：rotation/)).toBeVisible();
    await expect(page.locator('main .empty[role=status]')).toHaveCount(0);
  } finally {
    last.release();
  }
});
