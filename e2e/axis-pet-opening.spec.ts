import { expect, test, type Locator } from '@playwright/test';

async function checkEffect(card: Locator, name: string, expected: string | RegExp) {
  const item = card.locator('.combat-item').filter({ hasText: name });
  const tip = card.page().locator('.term-tip.is-pinned');
  await expect(item.locator('p')).toHaveCount(0);
  await item.getByText(name, { exact: true }).click();
  await expect(tip).toContainText(expected);
  await card.page().keyboard.press('Escape');
  await expect(tip).toHaveCount(0);
}
import { corrected } from '../test/combat/fixtures/symphoria';

test('奇波轴首条件随旧版轴导入、持久化和再导出；换回无条件轴清空状态', async ({ page }) => {
  const share = { ...corrected, segments: [{ ...corrected.segments[2], delayMs: 100 }] };
  const petFacts = { '500753': { elapsed: 20, hpPercent: 45, bondLevel: 5 } };
  await page.goto('/builds');
  await page.getByRole('button', { name: '导入输出轴' }).click();
  await page.locator('.io-panel textarea').fill(JSON.stringify({ ...share, petFacts }));
  await page.getByRole('button', { name: '确认导入' }).click();
  await expect(page.locator('.axis-result-row')).toHaveCount(1);
  await page.reload();
  const card = page.locator('.pet-build-card').first();
  await card.locator('.cbx-display').first().click();
  await page.getByRole('option', { name: /流光烬灭星喵/ }).click();
  await checkEffect(card, '流光烬灭', '已过秒数：20');
  await expect(card).toContainText('牵绊 Lv5 · 继承 13%');
  await page.getByRole('button', { name: '导出输出轴' }).click();
  const box = page.locator('.io-panel textarea');
  expect(JSON.parse(await box.inputValue())).toMatchObject({ petFacts, segments: share.segments });
  await box.fill(JSON.stringify(share));
  await page.getByRole('button', { name: '确认导入' }).click();
  await card.getByText('流光烬灭', { exact: true }).click();
  await expect(page.locator('.term-tip.is-pinned')).not.toContainText('导入的特技条件');
  await page.keyboard.press('Escape');
  await expect(card).toContainText('牵绊 Lv10 · 继承 18%');
});

test('晶晶萤的独立治疗与特技护盾分开列示，不产生轴首伤害行', async ({ page }) => {
  await page.goto('/builds');
  await page.locator('.axis-add-tab .cbx-display').click();
  await page.getByRole('option').first().click();
  const pet = page.locator('.pet-build-card').first();
  await pet.locator('.cbx-display').first().click();
  await page.getByRole('option', { name: /晶晶萤/ }).click();
  await checkEffect(pet, '治愈微光', /理论治疗：.+ \d+/);
  await checkEffect(pet, '晶萤之舞', /每人护盾 \d+/);
  await expect(page.locator('.axis-result-row')).toHaveCount(1);
});

test('影蝠自疗与吸血分开，未录入主控轴不预付吸血，汐灵偶五跳不发给全队', async ({ page }) => {
  await page.goto('/builds');
  const card = page.locator('.pet-build-card').first();
  await card.locator('.cbx-display').first().click();
  await page.getByRole('option', { name: /影蝠/ }).click();
  await checkEffect(card, '暗影袭', /奇波自疗 \d+/);
  await card.getByText('野性撕咬', { exact: true }).click();
  await expect(page.locator('.term-tip.is-pinned')).not.toContainText('理论吸血');
  await page.keyboard.press('Escape');
  await page.locator('.axis-add-tab .cbx-display').click();
  await page.getByRole('option').first().click();
  const trait = card.locator('.combat-item').filter({ hasText: '野性撕咬' });
  await checkEffect(card, '野性撕咬', /本奇波理论吸血 \d+/);
  await expect(trait).not.toContainText('对主控生效');
  await card.locator('.cbx-display').first().click();
  await page.getByRole('option', { name: /汐灵偶/ }).click();
  await checkEffect(card, '潮汐涟漪', /每人治疗 \d+；奇波自疗 \d+，每2秒一次，共5次/);
  await expect(card).not.toContainText('理论吸血');
  await expect(page.locator('.axis-result-row')).toHaveCount(1);
});

test('蓝晶刺的降攻说明随攻击潜能变化，不标成对主控生效', async ({ page }) => {
  // 固定好胜·卓越和斗士·卓越，避免把自动推荐的变化误判为降攻公式变化。
  await page.addInitScript(() => localStorage.setItem('symphoria.buildTeam.v1',JSON.stringify(
    ['107001','',''].map((heroId,i)=>({heroId,level:100,grade:0,equipment:Array(5).fill(null),pet:i?null:'500715',
      petBuild:i?undefined:{level:100,potentials:{},innate:null,shiny:false,shinyFactor:null,learned:['533012','533036']}})),
  )));
  await page.goto('/builds');
  const pet = page.locator('.pet-build-card').first();
  const skill = pet.locator('.combat-item').filter({ hasText: '蓝晶旋转' });
  const checkSpike=async (potential:number)=>{
    const attack=(482.515*potential+450)*1.143+300+Math.floor((740.0844+6)*0.18);
    const reduction=Math.min(1500,150+attack*5192/10000)/100;
    await expect(pet.locator('.pet-hexagon g').filter({hasText:'攻击'}).locator('text').nth(1)).toHaveText(Math.round(attack).toLocaleString('zh-CN'));
    await checkEffect(pet,'蓝晶旋转',`常驻攻击力 ${attack.toFixed(2)} 估算：敌方攻击力降低 ${reduction.toFixed(2)}%，持续 16 秒`);
  };
  await checkSpike(1.65);
  await pet.getByRole('button', { name: '攻击潜能等级：SSS', exact: true }).click();
  await expect(page.getByRole('option')).toHaveText(['F', 'E', 'D', 'C', 'B', 'A', 'S', 'SS', 'SSS']);
  await page.getByRole('option', { name: 'D', exact: true }).click();
  await checkSpike(1);
  await expect(skill).not.toContainText('对主控生效');
});

test('六维图随当前潜能改变，含满源脉和因子的实算值与导入精灵笔记一致', async ({ page }) => {
  await page.goto('/builds');
  const pet = page.locator('.pet-build-card').first();
  await pet.locator('.cbx-display').first().click();
  await page.getByRole('option', { name: /炎灼角羊/ }).click();
  const axes = pet.locator('.pet-hexagon g');
  await expect(axes).toHaveCount(6);
  const attack = axes.filter({ hasText: '攻击' });
  const critical = axes.filter({ hasText: '暴击' });
  const value = (axis: typeof axes) => axis.locator('text').nth(1).textContent();
  const before = await value(attack);
  await pet.getByLabel('攻击潜能等级').click();
  await page.getByRole('option', { name: 'D', exact: true }).click();
  await pet.getByLabel('暴击率潜能等级').click();
  await page.getByRole('option', { name: 'F', exact: true }).click();
  await expect(attack.locator('text').last()).toHaveText('D');
  await expect(critical.locator('text').last()).toHaveText('F');
  expect(await value(attack)).not.toBe(before);
  const values = await axes.evaluateAll(groups => groups.map(g => g.querySelectorAll('text')[1].textContent!.replace(/[,％%]/g, '')));
  expect(Number(values[4])).toBeGreaterThanOrEqual(74.47);
  await page.getByRole('button', { name: '导入精灵笔记' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '导入', exact: true }).click();
  await expect.poll(() => page.evaluate(() => {
    const notes = JSON.parse(localStorage.getItem('symphoria.notes.v1') ?? 'null')?.value ?? [];
    const goal = notes.find((n: { petId?: string }) => n.petId === '500039')?.target;
    return goal && ['5', '1', '3', '230', '7', '229'].map(k => goal.stats[k]);
  })).toEqual(values);
  await page.goto('/progress');
  const note = page.locator('.notebook-card').filter({ hasText: '炎灼角羊' }).first();
  await expect(note.getByLabel('目标攻击潜能')).toContainText('D');
  await expect(note.getByLabel('目标暴击率潜能')).toContainText('F');
  await expect(note.getByLabel('目标防御潜能')).toContainText('SSS');
  await note.getByLabel('当前攻击潜能').click();
  await page.getByRole('option', { name: 'A', exact: true }).click();
  await note.getByLabel('目标攻击潜能').click();
  await page.getByRole('option', { name: 'S', exact: true }).click();
  await expect(note.locator('.t-gap')).toContainText('攻击潜能 A → S');
  await page.reload();
  await expect(note.locator('.t-gap')).toContainText('攻击潜能 A → S');
  await note.getByLabel('目标攻击潜能').click();
  await page.getByRole('option', { name: '未选择' }).click();
  await expect(note.locator('.t-gap')).not.toContainText('攻击潜能');
});

test('森境鹿的两档好胜可分别选取、叠加并导入笔记，同档不能重复占槽', async ({ page }) => {
  await page.goto('/builds');
  const pet = page.locator('.pet-build-card').first();
  await pet.locator('.cbx-display').first().click();
  await page.getByRole('option', { name: /森境鹿/ }).click();
  const openSlot = async (button: Locator) => {
    await button.click();
    await page.locator('.fx-search').fill('好胜');
    return page.locator('.fx-option:not(.is-clear) b');
  };
  const slots = pet.locator('.pet-factor-slots .fx-tile');
  await expect(slots).toHaveCount(8);
  const occupied = slots.filter({ hasText: '好胜' });
  for (let i = await occupied.count(); i > 0; i--) {
    await occupied.first().click();
    await page.locator('.fx-option.is-clear').click();
  }
  const attack = pet.locator('.pet-hexagon g').filter({ hasText: '攻击' }).locator('text').nth(1);
  const value = async () => Number((await attack.textContent())!.replaceAll(',', ''));
  const first = pet.getByRole('button', { name: '后天因子 1' });
  const second = pet.getByRole('button', { name: '后天因子 2' });
  for (const button of [first, second]) {
    await button.click();
    await page.locator('.fx-option.is-clear').click();
  }
  const base = await value();
  await (await openSlot(first)).filter({ hasText: '好胜·优良' }).click();
  const choices = await openSlot(second);
  await expect(choices).toHaveText(['好胜·卓越', '好胜·普通']);
  await choices.first().click();
  expect(await value()).toBe(base + 500);
  await page.getByRole('button', { name: '导入精灵笔记' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '导入', exact: true }).click();
  await page.goto('/progress');
  const note = page.locator('.notebook-card').filter({ hasText: '森境鹿' }).first();
  await expect(note.locator('.fx-name').filter({ hasText: '好胜' })).toHaveText(['好胜·优良', '好胜·卓越']);
  await (await openSlot(note.getByLabel('当前因子 2'))).first().click();
  const current = await openSlot(note.getByLabel('当前因子 3'));
  await expect(current).toHaveText(['好胜·优良', '好胜·普通']);
  await current.first().click();
  await expect(note.locator('.t-gap')).not.toContainText('缺因子 好胜');
});

test('专属好感冒险奇波关闭闪光，普通物种仍可选择闪光个体', async ({ page }) => {
  await page.goto('/builds');
  const pet = page.locator('.pet-build-card').first();
  const pick = async (name: string) => {
    await pet.locator('.cbx-display').first().click();
    await page.getByRole('option', { name: new RegExp(name) }).first().click();
  };
  await pick('莱朵斯');
  const toggle = pet.getByRole('button', { name: '闪光个体' });
  await expect(toggle).toBeDisabled();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(pet).toContainText('无闪光个体（专属或固定获取）');
  await expect(pet.locator('.pet-factor-slots .fx-tile')).toHaveCount(8);
  await expect(pet.locator('.pet-factor-slots .fx-icon.r6')).toHaveCount(0);
  await expect(pet).not.toContainText('灵巧聪慧');
  await pick('森境鹿');
  await expect(pet.getByRole('button', { name: '闪光个体' })).toBeEnabled();
  await expect(pet.getByRole('button', { name: '闪光个体' })).toHaveAttribute('aria-pressed', 'true');
  await expect(pet.locator('.pet-factor-slots .fx-tile')).toHaveCount(8);
  await expect(pet.locator('.pet-factor-slots .fx-icon.r6')).toHaveCount(1);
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
