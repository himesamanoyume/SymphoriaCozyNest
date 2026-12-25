import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { corrected } from '../test/combat/fixtures/symphoria';

const loadout = JSON.parse(readFileSync('public/data/loadout.json', 'utf8'));
const souls = JSON.parse(readFileSync('public/data/soulessence.json', 'utf8'));
const soulItem = Object.entries(souls.items)[0] as [string, { maxLevel: number }];
const equipment = [1, 2, 3, 4, 5].map(slot => {
  const list = loadout.equipment.filter((e: { slot: number }) => e.slot === slot);
  const eq = list[list.length - 1];
  return { id: eq.id, level: eq.maxLevel ?? 15, star: eq.maxStar ?? 6, quality: eq.quality?.length ?? 5 };
});
const team = ['107001', '101014', '107002'].map((heroId, index) => ({
  heroId, level: 100, grade: 0,
  pet: ['500039', '500140', '500007'][index],
  equipment,
  soul: { id: soulItem[0], level: soulItem[1].maxLevel, star: souls.maxStar },
}));
const widths = [1440, 1280, 1180, 1100, 1024, 981, 900, 768, 720, 600, 480, 420, 390, 360];

async function checkWidth(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.waitForTimeout(50);
  const result = await page.evaluate(() => {
    const outside: string[] = [];
    const containers = [...document.querySelectorAll(
      '.build-layout .member-card, .pet-build-card, .build-layout .panel, .solution-row',
    )];
    for (const box of containers) {
      const br = box.getBoundingClientRect();
      for (const el of box.querySelectorAll('*')) {
        if (el.closest('.table-wrap, .axis-result, .solution-cards, .hero-grades, .hero-grade-row')) continue;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        if (r.right > br.right + 1 || r.left < br.left - 1) {
          const cls = typeof el.className === 'string' ? el.className.replace(/\s+/g, '.') : '';
          outside.push(`${box.className.split(' ')[0]} > ${el.tagName}.${cls}`);
          if (outside.length >= 6) break;
        }
      }
      if (outside.length >= 12) break;
    }
    return {
      docOverflow: document.documentElement.scrollWidth - innerWidth,
      bodyOverflow: document.body.scrollWidth - innerWidth,
      outside,
    };
  });
  expect(result.docOverflow, `${width}px 页面横向溢出`).toBeLessThanOrEqual(1);
  expect(result.bodyOverflow, `${width}px 页面内容横向溢出`).toBeLessThanOrEqual(1);
  expect(result.outside, `${width}px 卡片内元素突出`).toEqual([]);
}

test('排轴模拟在常见宽度下卡片内元素不突出且页面不横向溢出', async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(value => {
    localStorage.setItem('symphoria.rotationTeam.v2', JSON.stringify(value));
    localStorage.setItem('symphoria.rotationGuide.v1', 'seen');
  }, team);
  await page.goto('/rotation');
  await expect(page.locator('.rotation-page')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.build-right > .team-row:not(.pet-cards-row) > .member-card')).toHaveCount(3);
  for (const width of widths) await checkWidth(page, width);
});

test('毕业搭配在常见宽度下卡片内元素不突出且页面不横向溢出', async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(value => {
    localStorage.setItem('symphoria.buildTeam.v1', JSON.stringify(value.team));
    localStorage.setItem('symphoria.axis.v1', JSON.stringify(value.share));
    localStorage.setItem('symphoria.buildGuide.v1', 'seen');
  }, { team, share: { ...corrected, segments: corrected.segments.slice(2, 4) } });
  await page.goto('/builds');
  await expect(page.locator('.build-right > .team-row:not(.pet-cards-row) > .member-card').first()).toBeVisible({ timeout: 20_000 });
  for (const width of [1280, 1024, 900, 768, 720, 480, 360]) await checkWidth(page, width);
});
