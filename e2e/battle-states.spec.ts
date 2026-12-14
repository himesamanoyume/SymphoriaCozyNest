import { expect, test } from '@playwright/test';

test('战斗状态：全程破架势与生命值/受击/闪避/击杀开关同一排', async ({ page }) => {
  await page.goto('/builds');
  const states = page.locator('.battle-states').first();
  await expect(states).toBeVisible();
  await expect(states.locator('.pill-toggle')).toHaveText(['全程破架势', '生命值高', '生命值低', '受击', '闪避·招架', '击杀']);
  // 破架势不再占敌人选择那一行
  await expect(page.locator('.enemy-row .pill-toggle')).toHaveCount(0);

  const toggle = async (name: string) => {
    const pill = states.locator('.pill-toggle', { hasText: name });
    await pill.click();
    await expect(pill).toHaveAttribute('aria-pressed', 'true');
    await pill.click();
    await expect(pill).toHaveAttribute('aria-pressed', 'false');
  };
  for (const name of ['全程破架势', '生命值高', '生命值低', '受击', '闪避·招架', '击杀']) await toggle(name);
});
