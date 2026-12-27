import { readFileSync } from "node:fs";
import { expect, test, type Locator } from "@playwright/test";
import type { LoadoutData } from "../src/logic/loadout";

test("五个页面能加载，排轴模拟可从导航进入并刷新，页脚版本与发布版本一致", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto("/");
  await expect(page.locator(".card").first()).toBeVisible();
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
  expect([lock.version, lock.packages[''].version]).toEqual([version, version]);
  await expect(page.locator('footer .ver-badge')).toHaveText(`v${version}`);
  await expect(page.locator('.nav a')).toHaveText(['毕业牛马', '礼物偏好', '毕业搭配', '排轴模拟', '精灵笔记']);
  await page.getByRole('link', { name: '礼物偏好' }).click();
  await expect(page).toHaveURL(/\/gifts$/);
  await expect(page.locator('.gift-card')).toHaveCount(10);
  await expect(page.locator('.gift-partners li')).toHaveCount(66);
  await expect(page.getByRole('article', { name: '苗鸡玩偶' })).toContainText('西芙莉雅');
  await expect(page.getByRole('article', { name: '水晶饰品套装' })).toContainText('+360');

  await page.goto("/progress");
  await expect(page.locator(".stats")).toBeVisible();

  await page.goto("/builds");
  await expect(page.locator(".member-card").first()).toBeVisible();

  await page.getByRole('link', { name: '排轴模拟' }).click();
  await expect(page).toHaveURL(/\/rotation$/);
  await expect(page.locator('.rotation-skill-card')).toHaveCount(3);
  await page.reload();
  await expect(page.locator('.rotation-page')).toBeVisible();
  await expect(page.locator('footer .ver-badge')).toHaveText(`v${version}`);

  expect(errors).toEqual([]);
});

test('礼物偏好在手机和桌面端导航等高，头像和礼物图标均加载成功', async ({ page }) => {
  await page.goto('/gifts');
  await expect(page.locator('.gift-card')).toHaveCount(10);
  for (const width of [1280, 360, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const nav = await page.locator('.nav a').evaluateAll(links => links.map(link => [link.offsetTop, link.offsetHeight]));
    expect(nav).toEqual(Array(nav.length).fill(nav[0]));
    const rows = await page.locator('.gift-card').evaluateAll(cards => {
      const byTop = new Map<number, number[]>();
      for (const card of cards) {
        const row = byTop.get(card.offsetTop) ?? [];
        row.push(card.offsetHeight);
        byTop.set(card.offsetTop, row);
      }
      return [...byTop.values()];
    });
    for (const row of rows) expect(new Set(row).size).toBe(1);
    // 首行最多两排伙伴，末行有三排；单列时只有一排伙伴的卡片还应更矮。
    expect(rows[0][0]).toBeLessThan(rows[rows.length - 1][0]);
    if (width <= 360) expect(rows[6][0]).toBeLessThan(rows[0][0]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(await page.locator('.gift-head, .gift-partners li, .gift-head .pet-sub').evaluateAll(nodes =>
      nodes.filter(node => node.scrollWidth > node.clientWidth).map(node => node.textContent))).toEqual([]);
  }
  await page.getByRole('button', { name: '切换主题' }).click();
  await page.locator('.gift-grid img').evaluateAll(images => Promise.all(images.map(image => {
    const img = image as HTMLImageElement;
    img.loading = 'eager';
    return img.decode();
  })));
});

test('直达礼物偏好即可悬停和固定角色吐司，头像不触发', async ({ page }) => {
  await page.goto('/gifts');
  const card = page.getByRole('article', { name: '苗鸡玩偶' });
  const name = card.getByText('西芙莉雅', { exact: true });
  const tip = page.locator('.auto-term-tip');
  await name.hover();
  await expect(tip).toBeVisible();
  await expect(tip.locator('.term-title')).toHaveText('西芙莉雅');
  await expect(tip).toContainText('角色 · 猛攻');
  await name.click();
  await card.locator('.gift-head img').hover();
  await expect(tip).toBeVisible();
  await expect(tip).toHaveClass(/is-pinned/);
  await page.keyboard.press('Escape');
  await name.locator('..').locator('img').hover();
  await expect(tip).toBeHidden();
});

test("输出轴：添加伤害段、彩色吐司与 Worker 求解", async ({ page }) => {
  // 完整配装求解可能超过默认的 60 秒，给页面加载和 Worker 初始化留出时间。
  test.setTimeout(150_000);
  await page.goto("/builds");
  await page.locator(".axis-add-tab .cbx-display").last().click();
  await page.locator(".cbx-input").fill("余音");
  await page.locator(".cbx-panel .cbx-option").first().click();
  await expect(page.locator(".axis-seg")).toHaveCount(1);

  await page.locator(".axis-seg-main b").first().hover({ position: { x: 12, y: 8 } });
  await expect(page.locator(".auto-term-tip .skill-text-wind").first()).toBeVisible();
  await expect(page.locator(".auto-term-tip .skill-text-wood").first()).toBeVisible();

  await page.getByRole("button", { name: "搜索最优解" }).click();
  await expect(page.locator(".build-axis .solve-summary")).toHaveCount(0);
  await expect(page.locator(".solution-row .solve-summary")).toContainText("输出轴总伤", { timeout: 120_000 });
});

test("印记有缺口时「印记供给」面板描红", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/builds");
  await expect(page.locator(".member-card").first()).toBeVisible();
  const supply = page.locator(".panel", { hasText: "印记供给" });
  await expect(supply).not.toHaveClass(/panel-danger/);

  const addTab = page.locator(".axis-dock .axis-add-tab .cbx-display");
  for (let i = 0; i < 2; i += 1) {
    await addTab.click();
    await page.locator(".cbx-panel .cbx-option").first().click();
  }
  // 两段各消耗 风5：合计 10 枚，超过开场库存上限（5），供不上就要描红。
  const segs = page.locator(".axis-seg");
  for (let i = 0; i < 2; i += 1) {
    const consume = segs.nth(i).locator(".axis-marks").first();
    await consume.locator(".axis-mark-combo .cbx-display").click();
    await page.locator(".cbx-panel .cbx-option").filter({ hasText: "风印记" }).first().click();
    await consume.locator('.axis-mark input[type="number"]').first().fill("5");
  }

  await expect(supply).toHaveClass(/panel-danger/);
  await expect(supply.locator('.axis-mark-line').filter({ hasText: '轴内实付' })).not.toContainText('×10');
  await expect(supply).toContainText('轴内到账');
  await expect(supply).toContainText("印记不足");
});

test("导出笔记使用压缩 JSON，与导出输出轴一致", async ({ page }) => {
  await page.goto("/progress");
  await page.getByRole("button", { name: "孵蛋记录" }).click();
  await page.getByRole("button", { name: "导出笔记" }).click();
  const text = await page.locator(".io-panel textarea").inputValue();
  expect(text).not.toContain("\n");
  expect(text.startsWith('{"version":1,"facilities":')).toBe(true);
  const parsed = JSON.parse(text) as { notes: unknown[]; facilities: unknown[] };
  expect(parsed.notes).toHaveLength(1);
  expect(parsed.facilities).toEqual([]);
});

test("新笔记插在最前，奇波卡六维独占一行且潜能因子展开", async ({ page }) => {
  await page.goto("/progress");
  await page.getByRole("button", { name: "孵蛋记录" }).click();
  await expect(page.locator(".tracker-cards .t-card").first()).toContainText("孵蛋记录");

  await page.getByRole("button", { name: "奇波培养目标" }).click();
  const card = page.locator(".tracker-cards .t-card").first();
  await expect(card).toContainText("奇波培养目标");

  await card.locator(".cbx-display").first().click();
  await page.locator(".cbx-panel .cbx-option").nth(1).click();
  await expect(card.locator(".note-six")).toBeVisible();
  await expect(card.locator(".note-grades")).toHaveCount(0);
  await expect(card.locator(".note-block")).toHaveCount(2);
});

test("设施插到最前，卡片可拖动排序", async ({ page }) => {
  await page.goto("/progress");
  const picker = page.locator(".picker");
  await picker.getByRole("button", { name: /熔炉/ }).click();
  await picker.getByRole("button", { name: /烹饪锅/ }).click();
  await expect(page.locator(".tracker-cards .t-card").first()).toContainText("烹饪锅");

  const cards = page.locator(".note-sortable");
  await cards.nth(1).locator(".t-grip").dragTo(cards.nth(0), { targetPosition: { x: 20, y: 6 } });
  await expect(page.locator(".tracker-cards .t-card").first()).toContainText("熔炉");
});

test("宽屏使用瀑布流：多列且卡片保持自然高度", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 900 });
  await page.goto("/progress");
  await page.getByRole("button", { name: "孵蛋记录" }).click();

  await page.getByRole("button", { name: "奇波培养目标" }).click();
  const petCard = page.locator(".tracker-cards .t-card").first();
  await petCard.locator(".cbx-display").first().click();
  await page.locator(".cbx-panel .cbx-option").nth(1).click();

  await page.locator(".picker").getByRole("button", { name: /熔炉/ }).click();

  // 单列时添加，再扩宽到多列，验证响应式分列与自然高度。
  await page.setViewportSize({ width: 1400, height: 900 });
  await expect.poll(() => page.locator(".tracker-column").count()).toBeGreaterThan(1);
  const columnCount = await page.locator(".tracker-column").count();
  const cards = await page.locator(".note-sortable").evaluateAll((elements) =>
    elements.map((element) => {
      const rect = element.getBoundingClientRect();
      return { x: Math.round(rect.x), height: Math.round(rect.height) };
    }),
  );
  expect(columnCount).toBeGreaterThan(1);
  expect(new Set(cards.map((card) => card.x)).size).toBeGreaterThan(1);
  expect(new Set(cards.map((card) => card.height)).size).toBeGreaterThan(1);

  // 把第一列第一张卡拖到第二列第一张卡上方：它应成为第二列的第一个。
  const columns = page.locator(".tracker-column");
  const source = columns.nth(0).locator(".note-sortable").first();
  const sourceKey = await source.getAttribute("data-key");
  await source.locator(".t-grip").dragTo(columns.nth(1).locator(".note-sortable").first(), {
    targetPosition: { x: 20, y: 6 },
  });
  await expect(columns.nth(1).locator(".note-sortable").first()).toHaveAttribute("data-key", sourceKey!);
});

test("刷新后首次输出轴操作不播放过期的 FLIP", async ({ page }) => {
  await page.goto("/builds");
  const addSegment = async () => {
    await page.locator(".axis-add-tab .cbx-display").last().click();
    await page.locator(".cbx-input").fill("星决技");
    await page.locator(".cbx-panel .cbx-option").first().click();
  };
  for (let i = 0; i < 3; i += 1) await addSegment();

  await page.reload();
  await page.waitForSelector(".axis-seg");
  await page.evaluate(() => window.scrollBy(0, 400));
  await page.waitForTimeout(120);

  await page.evaluate(() => {
    const records: string[] = [];
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        const element = mutation.target as HTMLElement;
        if (mutation.attributeName === "style" && element.style.transform) records.push(element.style.transform);
      }
    });
    document.querySelectorAll(".axis-seg").forEach((element) =>
      observer.observe(element, { attributes: true, attributeFilter: ["style"] }),
    );
    (window as unknown as { __flip: string[]; __flipObserver: MutationObserver }).__flip = records;
    (window as unknown as { __flip: string[]; __flipObserver: MutationObserver }).__flipObserver = observer;
  });

  await addSegment();
  await page.waitForTimeout(300);
  const transforms = await page.evaluate(
    () => (window as unknown as { __flip: string[] }).__flip,
  );
  expect(transforms).toEqual([]);
});

test("拖动卡片到边缘区域会自动滚动页面", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 600 });
  await page.goto("/progress");
  const addEgg = page.locator(".picker").getByRole("button", { name: /孵蛋记录/ });
  for (let i = 0; i < 10; i += 1) await addEgg.click();

  const grip = page.locator(".note-sortable").first().locator(".t-grip");
  const gripBox = await grip.boundingBox();
  if (!gripBox) throw new Error("找不到拖动手柄");
  await page.mouse.move(gripBox.x + 5, gripBox.y + 5);
  await page.mouse.down();
  await page.mouse.move(gripBox.x + 12, gripBox.y + 12, { steps: 3 });

  const zone = page.locator(".drag-scroll-zone.down");
  await expect(zone).toBeVisible();
  const zoneBox = await zone.boundingBox();
  if (!zoneBox) throw new Error("找不到滚动区域");
  const before = await page.evaluate(() => window.scrollY);
  await page.mouse.move(zoneBox.x + zoneBox.width / 2, zoneBox.y + zoneBox.height / 2, { steps: 8 });
  await page.waitForTimeout(700);
  const after = await page.evaluate(() => window.scrollY);
  await page.mouse.up();
  expect(after).toBeGreaterThan(before);
});

test("设施加入精灵笔记使用站内确认框与吐司", async ({ page }) => {
  await page.goto("/");
  await page.locator(".card-where-item").first().click();
  await expect(page.locator(".modal-card")).toBeVisible();
  await page.getByRole("button", { name: "新建" }).click();
  await expect(page.locator(".feedback-toast")).toContainText("加入精灵笔记");
});

/** 每列当前的卡片数。 */
const columnLoads = (page: import("@playwright/test").Page) =>
  page.locator(".tracker-column").evaluateAll((columns) =>
    columns.map((column) => column.querySelectorAll(".note-sortable").length),
  );

test("瀑布流卡片摊满各列，改宽度时不会空出整列", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 900 });
  await page.goto("/progress");
  const picker = page.locator(".picker");
  for (let i = 0; i < 3; i += 1) await picker.getByRole("button", { name: /孵蛋记录/ }).click();
  for (const name of [/熔炉/, /烹饪锅/, /纺车/, /磨坊/]) await picker.getByRole("button", { name }).click();
  await expect(page.locator(".note-sortable")).toHaveCount(7);

  for (const width of [800, 1400, 1918, 800]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(async () => {
        const loads = await columnLoads(page);
        return loads.length > 1 && loads.every((count) => count > 0) && loads.reduce((sum, count) => sum + count, 0) === 7;
      }, { timeout: 5_000 })
      .toBe(true);
  }

  await page.setViewportSize({ width: 360, height: 900 });
  await expect.poll(async () => (await columnLoads(page)).join()).toBe("7");
});

test("左栏的输出轴再长，添加伤害段与搜索最优解也贴在视口底部", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/builds");
  await expect(page.locator(".member-card").first()).toBeVisible();
  const addTab = page.locator(".axis-dock .axis-add-tab .cbx-display");
  for (let i = 0; i < 4; i += 1) {
    await addTab.click();
    await page.locator(".cbx-panel .cbx-option").first().click();
  }
  await expect(page.locator(".axis-seg")).toHaveCount(4);

  const box = await page.locator(".axis-dock").boundingBox();
  expect(box).not.toBeNull();
  // 页面停在顶部时，按钮已经在视口内，不需要滚动到左栏末尾。
  expect(box!.y).toBeGreaterThan(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(801);
  await expect(page.locator(".axis-dock").getByRole("button", { name: "搜索最优解" })).toBeVisible();
});

test("导入导出面板紧跟工具栏，导出即复制", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/progress");
  await page.locator(".picker").getByRole("button", { name: /孵蛋记录/ }).click();
  await page.getByRole("button", { name: "导出笔记" }).click();

  const panel = page.locator(".io-panel");
  await expect(panel.getByRole("button", { name: "复制" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "确认导入" })).toBeVisible();
  await expect(panel.locator(".io-foot")).toContainText("已复制");

  const text = await page.locator(".io-panel textarea").inputValue();
  const clipboard = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboard).toBe(text);
});

test("长按打开的菜单在真正拖动后收起，长按立刻松开则保留", async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 900 });
  await page.goto("/builds");
  await expect(page.locator(".member-card").first()).toBeVisible();
  const addTab = page.locator(".axis-dock .axis-add-tab .cbx-display");
  for (let i = 0; i < 2; i += 1) {
    await addTab.click();
    await page.locator(".cbx-panel .cbx-option").first().click();
  }

  const seg = page.locator(".axis-seg").first();
  const box = (await seg.boundingBox())!;
  const press = { pointerType: "touch", clientX: box.x + 40, clientY: box.y + 12 };

  await seg.dispatchEvent("pointerdown", press);
  await expect(page.locator(".axis-context-menu")).toBeVisible({ timeout: 2_000 });
  await page.evaluate((start) => {
    window.dispatchEvent(new DragEvent("dragover", { clientX: start.x, clientY: start.y + 90 }));
  }, { x: press.clientX, y: press.clientY });
  await expect(page.locator(".axis-context-menu")).toHaveCount(0);
  await seg.dispatchEvent("pointerup", press);

  await page.waitForTimeout(200);
  await seg.dispatchEvent("pointerdown", press);
  await expect(page.locator(".axis-context-menu")).toBeVisible({ timeout: 2_000 });
  await seg.dispatchEvent("pointerup", press);
  await expect(page.locator(".axis-context-menu")).toHaveCount(1);
});

test("安卓长按（contextmenu）后真的换了顺序，菜单同样收起", async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 900 });
  await page.goto("/builds");
  await expect(page.locator(".member-card").first()).toBeVisible();
  const addTab = page.locator(".axis-dock .axis-add-tab .cbx-display");
  for (let i = 0; i < 2; i += 1) {
    await addTab.click();
    await page.locator(".cbx-panel .cbx-option").first().click();
  }
  await expect(page.locator(".axis-seg")).toHaveCount(2);

  const seg = page.locator(".axis-seg").nth(1);
  const box = (await seg.boundingBox())!;
  const press = { pointerType: "touch", clientX: box.x + 40, clientY: box.y + 12 };
  const order = () => page.locator(".axis-seg").evaluateAll((els) => els.map((el) => el.dataset.segId ?? ""));

  // 触屏长按：pointerdown → 浏览器补发的 contextmenu
  await seg.dispatchEvent("pointerdown", press);
  await seg.dispatchEvent("contextmenu", { bubbles: true, clientX: press.clientX, clientY: press.clientY, button: 0 });
  await expect(page.locator(".axis-context-menu")).toBeVisible();

  // 第二段拖到第一段上方：两个伤害段互换
  const before = await order();
  await page.evaluate(({ x, y }) => {
    const source = document.querySelectorAll<HTMLElement>(".axis-seg")[1];
    source.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: new DataTransfer(), clientX: x, clientY: y }));
  }, { x: press.clientX, y: press.clientY });
  await page.waitForTimeout(80);
  await page.evaluate(() => {
    const target = document.querySelectorAll<HTMLElement>(".axis-seg")[0];
    const rect = target.getBoundingClientRect();
    const at = { clientX: rect.left + 20, clientY: rect.top + 4 };
    target.dispatchEvent(new DragEvent("dragover", { bubbles: true, dataTransfer: new DataTransfer(), ...at }));
    target.dispatchEvent(new DragEvent("drop", { bubbles: true, dataTransfer: new DataTransfer(), ...at }));
  });
  await expect.poll(async () => (await order()).join()).not.toBe(before.join());
  await expect(page.locator(".axis-context-menu")).toHaveCount(0);
});

test("笔记卡片整条标题栏可拖动，标题文字仍能选中复制", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.goto("/progress");
  const picker = page.locator(".picker");
  await picker.getByRole("button", { name: /熔炉/ }).click();
  await picker.getByRole("button", { name: /纺织铺/ }).click();

  const header = page.locator(".note-sortable .t-head").first();
  const name = page.locator(".note-sortable .t-name").first();
  await name.dispatchEvent("pointerdown", { pointerType: "mouse" });
  expect(await header.evaluate((el) => (el as HTMLElement).draggable)).toBe(false);
  await header.dispatchEvent("pointerdown", { pointerType: "mouse" });
  expect(await header.evaluate((el) => (el as HTMLElement).draggable)).toBe(true);

  // 文字可以选中（不被拖动吃掉）
  const nameBox = (await name.boundingBox())!;
  await page.mouse.move(nameBox.x + 2, nameBox.y + nameBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(nameBox.x + nameBox.width - 2, nameBox.y + nameBox.height / 2, { steps: 6 });
  await page.mouse.up();
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? "")).not.toBe("");

  // 从标题栏空白处拖仍能换位
  const cards = page.locator(".note-sortable");
  const before = await cards.evaluateAll((els) => els.map((el) => el.getAttribute("data-key")));
  const headerBox = (await cards.nth(0).locator(".t-head").boundingBox())!;
  await cards.nth(1).locator(".t-head").dragTo(cards.nth(0), {
    sourcePosition: { x: headerBox.width / 2, y: headerBox.height - 4 },
    targetPosition: { x: 20, y: 6 },
  });
  await expect
    .poll(async () => (await cards.evaluateAll((els) => els.map((el) => el.getAttribute("data-key")))).join())
    .not.toBe(before.join());
});

test("笔记卡片可多选，选中后整组一起拖动", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.goto("/progress");
  const picker = page.locator(".picker");
  for (const name of [/熔炉/, /烹饪锅/, /纺车/]) await picker.getByRole("button", { name }).click();
  const cards = page.locator(".note-sortable");
  await expect(cards).toHaveCount(3);
  const keys = () => cards.evaluateAll((els) => els.map((el) => el.getAttribute("data-key") ?? ""));

  await cards.nth(1).click();
  await expect(page.locator(".note-sortable.is-selected")).toHaveCount(1);
  await cards.nth(2).click({ modifiers: ["Control"] });
  await expect(page.locator(".note-sortable.is-selected")).toHaveCount(2);

  const selected = await page.locator(".note-sortable.is-selected").evaluateAll((els) => els.map((el) => el.getAttribute("data-key") ?? ""));
  const before = await keys();
  const title = (await cards.nth(1).locator(".t-head").boundingBox())!;
  await cards.nth(1).locator(".t-head").dragTo(cards.nth(0), {
    sourcePosition: { x: title.width / 2, y: title.height - 4 },
    targetPosition: { x: 20, y: 6 },
  });
  // 两张都是选中项，整块落到最前面（列内顺序按阅读顺序，可能和点击顺序相反）。
  await expect.poll(async () => (await keys()).slice(0, 2).sort().join()).toBe(selected.sort().join());
  expect(await keys()).not.toEqual(before);
  expect(new Set(await keys()).size).toBe(3);
});

test("输出轴拖动时贴住视口顶/底部的滚动带", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/builds");
  await expect(page.locator(".member-card").first()).toBeVisible();
  const addTab = page.locator(".axis-dock .axis-add-tab .cbx-display");
  for (let i = 0; i < 12; i += 1) {
    await addTab.click();
    await page.locator(".cbx-panel .cbx-option").nth(i % 3).click();
  }
  await expect(page.locator(".axis-seg")).toHaveCount(12);

  const grip = page.locator(".axis-seg").first();
  const box = (await grip.boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + 12);
  await page.mouse.down();
  await page.mouse.move(box.x + 45, box.y + 25, { steps: 4 });

  const up = page.locator(".drag-scroll-zone.up");
  const down = page.locator(".drag-scroll-zone.down");
  const scrollTop = () => page.locator(".axis-list").evaluate((el) => el.scrollTop);
  const scrollMax = () => page.locator(".axis-list").evaluate((el) => el.scrollHeight - el.clientHeight);

  // 已经在最顶上：向上的滚动带不该出现，挡住「拖到最顶端」。
  await expect(up).toHaveCount(0);
  await expect(down).toBeVisible();

  // 底部带停在浮动底栏上方。
  const downBox = (await down.boundingBox())!;
  const dock = (await page.locator(".axis-dock").boundingBox())!;
  expect(downBox.y + downBox.height).toBeLessThanOrEqual(dock.y + 1);

  // 悬停到底部带：列表自己滚起来，同时向上带出现，且从落点条下面开始。
  const start = await scrollTop();
  await page.mouse.move(downBox.x + downBox.width / 2, downBox.y + downBox.height / 2, { steps: 6 });
  await expect.poll(scrollTop, { timeout: 4_000 }).toBeGreaterThan(start + 40);
  await expect(up).toBeVisible();
  const upBox = (await up.boundingBox())!;
  const strip = (await page.locator(".axis-dropzone").first().boundingBox())!;
  expect(upBox.y).toBeGreaterThanOrEqual(strip.y + strip.height - 1);

  // 滚回顶部：向上带自动消失。
  await page.mouse.move(upBox.x + upBox.width / 2, upBox.y + upBox.height / 2, { steps: 6 });
  await expect.poll(scrollTop, { timeout: 4_000 }).toBeLessThan(2);
  await expect(up).toHaveCount(0);

  // 再滚到最底部：向下带也自动消失，不再挡落点。
  const max = await scrollMax();
  const downBox2 = (await down.boundingBox())!;
  await page.mouse.move(downBox2.x + downBox2.width / 2, downBox2.y + downBox2.height - 6, { steps: 6 });
  await expect.poll(async () => { const top = await scrollTop(); return max > 0 && top > max - 2; }, { timeout: 8_000 }).toBe(true);
  await expect(down).toHaveCount(0);
  await page.mouse.up();
});

test("两个伤害组挨着时，可以直接把段落在它们中间", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/builds");
  await expect(page.locator(".member-card").first()).toBeVisible();
  const addTab = page.locator(".axis-dock .axis-add-tab .cbx-display");
  for (let i = 0; i < 4; i += 1) {
    await addTab.click();
    await page.locator(".cbx-panel .cbx-option").nth(i % 2).click();
  }
  const segs = page.locator(".axis-seg");
  const group = async (indexes: number[]) => {
    // 行中间现在是命中输入框，点标题区选中这一段（点输入框会被当成操作控件）。
    for (const i of indexes) await segs.nth(i).locator(".axis-seg-main").click({ modifiers: ["Control"] });
    // 工具栏不再有「编组所选」，改用右键菜单里的「新建组」。
    await segs.nth(indexes[0]).locator(".axis-seg-main").click({ button: "right" });
    await page.getByRole("menuitem", { name: "新建组" }).click();
  };
  await group([0, 1]);
  await group([2, 3]);
  await expect(page.locator(".axis-group-block")).toHaveCount(2);

  await addTab.click();
  await page.locator(".cbx-panel .cbx-option").nth(2).click();
  await expect(segs).toHaveCount(5);
  const order = () => segs.evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.segId ?? ""));
  const before = await order();
  const moving = before[4];

  // 组边界只有拖动时才出现。
  await expect(page.locator(".axis-group-gap")).toHaveCount(0);
  await page.evaluate(({ x, y }) => {
    const source = document.querySelectorAll<HTMLElement>(".axis-seg")[4];
    source.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: new DataTransfer(), clientX: x, clientY: y }));
  }, { x: 80, y: 400 });
  await expect(page.locator(".axis-group-gap.top")).toHaveCount(2);

  const hoverGap = (selector: string, index: number, dy = 0) => page.evaluate(({ selector, index, dy }) => {
    const gaps = document.querySelectorAll<HTMLElement>(selector);
    const gap = gaps[index];
    const rect = gap.getBoundingClientRect();
    const at = { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 + dy };
    gap.dispatchEvent(new DragEvent("dragover", { bubbles: true, dataTransfer: new DataTransfer(), ...at }));
  }, { selector, index, dy });

  // 第一组的上边界上面没有组，只有细线，不出现「放到组间」。
  await hoverGap(".axis-group-gap.top", 0);
  await expect(page.locator(".axis-group-gap.is-hover")).toHaveCount(1);
  await expect(page.locator(".axis-group-gap.is-over")).toHaveCount(0);
  await expect(page.locator(".axis-group-gap.is-hover")).not.toContainText("放到组间");

  // 两个组之间：第二组的上边界、第一组的下边界都算组间。
  await hoverGap(".axis-group-gap.top", 1);
  await expect(page.locator(".axis-group-gap.is-over")).toHaveCount(1);
  await expect(page.locator(".axis-group-gap.is-over")).toContainText("放到组间");
  await hoverGap(".axis-group-gap.bottom", 0);
  await expect(page.locator(".axis-group-gap.is-over")).toHaveCount(1);

  // 最后一组下面是一个普通伤害段，同样只留细线。
  await hoverGap(".axis-group-gap.bottom", 1);
  await expect(page.locator(".axis-group-gap.is-hover")).toHaveCount(1);
  await expect(page.locator(".axis-group-gap.is-over")).toHaveCount(0);

  // 命中区由指针位置判定：连续几次 dragover 不会出现「亮了又灭」。
  for (let i = 0; i < 4; i += 1) await hoverGap(".axis-group-gap.top", 1);
  await expect(page.locator(".axis-group-gap.is-over")).toHaveCount(1);
  // 落在组标题中部则不算组间落点。
  await hoverGap(".axis-group-gap.top", 1, 24);
  await expect(page.locator(".axis-group-gap.is-over")).toHaveCount(0);
  await hoverGap(".axis-group-gap.top", 1);
  await page.evaluate(() => {
    const gap = document.querySelectorAll<HTMLElement>(".axis-group-gap.top")[1];
    const rect = gap.getBoundingClientRect();
    const at = { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
    gap.dispatchEvent(new DragEvent("drop", { bubbles: true, dataTransfer: new DataTransfer(), ...at }));
  });
  await expect.poll(async () => (await order()).join()).toBe([before[0], before[1], moving, before[2], before[3]].join());
  expect(await segs.nth(2).evaluate((el) => !!el.closest(".axis-group-block"))).toBe(false);
});

test("调整角色定弦：预设套到角色卡，并能导入导出", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/builds");
  await expect(page.locator(".member-card").first()).toBeVisible();
  const panel = page.locator(".hero-grades-panel");

  // 星临者两种外观共用一行；按本批角色名单核对，避免漏人或重复也能通过。
  const { heroes }: LoadoutData = JSON.parse(readFileSync("public/data/loadout.json", "utf8"));
  const names = heroes.filter(h => h.id !== "199002").map(h => h.id === "199001" ? "星临者" : h.name);
  const rows = panel.locator(".hero-grade-row");
  await expect(rows.locator("b > span[aria-label]")).toHaveText(names);
  expect(await rows.evaluateAll(items => items.map(row => row.querySelectorAll(".grade-btn").length)))
    .toEqual(names.map(() => 6));

  const mainRow = panel.locator(".hero-grade-row", { hasText: "西芙莉雅" });
  await mainRow.locator(".grade-btn").nth(5).click();
  await expect(page.locator(".member-card.active .grade-btn.on")).toHaveCount(6);

  await panel.getByRole("button", { name: "导出定弦" }).click();
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  expect(JSON.parse(clip)).toEqual({ version: 1, grades: { "107001": 6 } });

  await panel.locator(".io-panel textarea").fill(JSON.stringify({ version: 1, grades: { "107001": 4 } }));
  await panel.getByRole("button", { name: "确认导入" }).click();
  await expect(page.locator(".member-card.active .grade-btn.on")).toHaveCount(4);
  await expect(panel.locator("h3")).toContainText("已设 1");
});

test("定弦提示里的「X属性伤害」也按元素上色", async ({ page }) => {
  await page.goto("/builds");
  await expect(page.locator(".member-card").first()).toBeVisible();
  const row = page.locator(".hero-grades-panel .hero-grade-row", { hasText: "寒悠悠" });
  await row.locator(".grade-btn").first().click();
  const tip = page.locator(".term-tip:not([hidden])");
  await expect(tip).toBeVisible();
  // 描述里的「受到的火属性伤害提高12%」：单独出现的属性伤害也要着色。
  await expect(tip.locator(".skill-text-fire")).toContainText("火属性伤害");
});

test("输出轴结算最多 20 行，超出的行滚动、边框不被裁、滚到底后页面继续滚", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/builds");
  await expect(page.locator(".member-card").first()).toBeVisible();
  await page.locator(".axis-dock .axis-add-tab .cbx-display").click();
  await page.locator(".cbx-panel .cbx-option").first().click();
  await page.getByRole("button", { name: "导出输出轴" }).click();
  const share = JSON.parse(await page.locator(".io-panel textarea").inputValue()) as { segments: Record<string, unknown>[] };

  const importSegments = async (count: number, consume: Record<string, number> = {}) => {
    const segments = Array.from({ length: count }, (_, i) => ({ ...share.segments[0], id: `seg-${i}`, consume }));
    await page.getByRole("button", { name: "导入输出轴" }).click();
    await page.locator(".io-panel textarea").fill(JSON.stringify({ ...share, segments }));
    await page.getByRole("button", { name: "确认导入" }).click();
    await page.waitForTimeout(250);
    return page.locator(".axis-result").evaluate((el) => {
      const rows = Array.from(el.querySelectorAll(".axis-result-row")) as HTMLElement[];
      const box = el.getBoundingClientRect();
      const bad = el.querySelector<HTMLElement>(".axis-result-row.bad");
      const r = bad?.getBoundingClientRect();
      return {
        rows: rows.length,
        client: el.clientHeight,
        scroll: el.scrollHeight,
        // 第 20 行完整可见，第 21 行在可视区外
        lastVisible: rows[19] ? Math.round(rows[19].getBoundingClientRect().bottom - box.top) <= el.clientHeight + 1 : null,
        hidden21: rows[20] ? Math.round(rows[20].getBoundingClientRect().top - box.top) >= el.clientHeight - 1 : null,
        // 失败行的高亮边框画在框外，左右都要有缝，不能被滚动区裁掉
        gapLeft: r ? Math.round((r.left - box.left) * 100) / 100 : null,
        gapRight: r ? Math.round((box.right - r.right) * 100) / 100 : null,
      };
    });
  };

  // 消耗 风5 让所有段都失败，行会有红色高亮边框
  const many = await importSegments(30, { 风: 5 });
  expect(many.rows).toBe(30);
  expect(many.scroll).toBeGreaterThan(many.client);
  expect(many.lastVisible).toBe(true);
  expect(many.hidden21).toBe(true);
  expect(many.gapLeft).toBeGreaterThanOrEqual(1);
  expect(many.gapRight).toBeGreaterThanOrEqual(1);

  // 内层滚到底后继续在同一位置往下滚，页面要跟着滚（不把滚动吞掉）
  const panel = page.locator(".panel", { hasText: "输出轴结算" });
  await panel.scrollIntoViewIfNeeded();
  const inner = (await page.locator(".axis-result").boundingBox())!;
  await page.mouse.move(inner.x + inner.width / 2, inner.y + inner.height / 2);
  await page.mouse.wheel(0, 4000);
  await page.waitForTimeout(300);
  const pageBefore = await page.evaluate(() => window.scrollY);
  await page.mouse.wheel(0, 400);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(pageBefore + 100);

  // 正好 20 行与更少时不出滚动条
  for (const count of [20, 5]) {
    const few = await importSegments(count);
    expect(few.rows).toBe(count);
    expect(few.scroll).toBe(few.client);
  }
});

test("输出轴顶部按组 / 技能 / 类型 / 元素 / 每一段看伤害占比", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/builds");
  await expect(page.locator(".member-card").first()).toBeVisible();

  const share = {
    version: 1,
    heroId: "107001",
    heroName: "西芙莉雅",
    segments: [
      { id: "s1", componentKey: "10700101:seg:0", consume: {}, produce: {}, groupId: "g1" },
      { id: "s2", componentKey: "10700112:seg:0", consume: {}, produce: {}, groupId: "g2" },
      { id: "s3", componentKey: "10700113:mark:风", consume: { 风: 2 }, produce: {}, groupId: "g2" },
      { id: "s4", componentKey: "10700101:seg:4", consume: {}, produce: {}, groupId: "g2" },
    ],
    groups: [
      { id: "g1", name: "进场", description: "", color: "#4fb8c9" },
      { id: "g2", name: "循环", description: "", color: "#a06bd9" },
    ],
  };
  await page.getByRole("button", { name: "导入输出轴" }).click();
  await page.locator(".io-panel textarea").fill(JSON.stringify(share));
  await page.getByRole("button", { name: "确认导入" }).click();

  const panel = page.locator(".panel", { hasText: "输出轴结算" });
  const legend = panel.locator(".axis-share-legend");
  const bar = panel.locator(".axis-share-bar .axis-share-seg");
  const percentages = async () => {
    const texts = await legend.locator("li > b").allInnerTexts();
    return texts.map((text) => Number(text.replace("%", "").replace("<", "")));
  };

  // 有分组时默认按组，宽条与图例一一对应
  await expect(panel.locator(".axis-share")).toBeVisible();
  await expect(panel.getByRole("tab", { name: "伤害组" })).toHaveAttribute("aria-selected", "true");
  await expect(legend).toContainText("循环");
  await expect(legend).toContainText("进场");
  expect(await bar.count()).toBe(2);
  expect((await percentages()).reduce((sum, value) => sum + value, 0)).toBeCloseTo(100, 0);

  const dimensions: [string, string[]][] = [
    ["技能", ["疾风之箭", "穿流之舞", "烈风回旋曲"]],
    ["类型", ["常规伤害", "超限伤害"]],
    ["元素", ["风", "木"]],
    ["每一段", ["1. 疾风之箭 · 普攻", "2. 穿流之舞 · 星鸣技", "3. 穿流之舞 · 露米", "4. 烈风回旋曲 · 风印记超限", "5. 疾风之箭 · 重击", "6. 疾风之箭 · 露米"]],
  ];
  for (const [tab, labels] of dimensions) {
    await panel.getByRole("tab", { name: tab }).click();
    await expect(panel.getByRole("tab", { name: tab })).toHaveAttribute("aria-selected", "true");
    for (const label of labels) await expect(legend).toContainText(label);
    // 堆叠条段数与图例项数一致，占比合计仍是 100%
    expect(await bar.count()).toBe(labels.length);
    expect(await legend.locator("li").count()).toBe(labels.length);
    expect((await percentages()).reduce((sum, value) => sum + value, 0)).toBeCloseTo(100, 0);
  }
});

test("手机宽度下清空配装与导入精灵笔记并排显示", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/builds");
  await expect(page.locator(".member-card").first()).toBeVisible();
  const layout = await page.evaluate(() => {
    const bar = document.querySelector<HTMLElement>(".build-toolbar")!.getBoundingClientRect();
    const buttons = Array.from(document.querySelectorAll<HTMLElement>(".build-toolbar > button"));
    return {
      tops: buttons.map((b) => Math.round(b.getBoundingClientRect().top)),
      heights: buttons.map(b => b.offsetHeight),
      inside: buttons.every((b) => b.getBoundingClientRect().right <= bar.right + 1),
      labels: buttons.map((b) => b.textContent?.trim()),
    };
  });
  expect(layout.labels).toEqual(["清空配装", "导入排轴模拟", "导入精灵笔记", "重看教学"]);
  expect(new Set(layout.heights).size).toBe(1);
  expect(new Set(layout.tops).size).toBe(1);
  expect(layout.inside).toBe(true);
});

test("专有名词吐司只在文字上触发，旁边空白不弹", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/builds");
  await expect(page.locator(".member-card").first()).toBeVisible();
  await page.waitForTimeout(300);
  const visibleTip = () => page.locator(".term-tip:not([hidden])").count();

  const card = page.locator(".team-row .member-card").first();
  const name = (await card.locator(".member-head b").boundingBox())!;
  const head = (await card.locator(".member-head").boundingBox())!;
  await page.mouse.move(name.x + name.width / 2, name.y + name.height / 2);
  await expect.poll(visibleTip, { timeout: 2_000 }).toBe(1);
  // 文字右侧的空白处：同一块区域，但不在字形上，不该弹
  await page.mouse.move(name.x + name.width + 60, name.y + name.height / 2);
  await expect.poll(visibleTip, { timeout: 2_000 }).toBe(0);
  await page.mouse.move(head.x + head.width - 8, name.y + name.height / 2);
  await expect.poll(visibleTip, { timeout: 2_000 }).toBe(0);

  // 「调整角色定弦」的角色名同理
  const row = page.locator(".hero-grade-row").first();
  const b = (await row.locator("b").boundingBox())!;
  await page.mouse.move(b.x + 6, b.y + b.height / 2);
  await expect.poll(visibleTip, { timeout: 2_000 }).toBe(1);
  await page.mouse.move(b.x + b.width - 10, b.y + b.height / 2);
  await expect.poll(visibleTip, { timeout: 2_000 }).toBe(0);

  // 下拉也不再挂原生 title：说明统一走吐司。
  expect(await page.locator(".cbx-display").first().getAttribute("title")).toBeNull();
  expect(await page.locator(".cbx-label-text").first().getAttribute("title")).toBeNull();
});

test("输出轴结算：行高统一，印记变化用图标写在左下角", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/builds");
  await expect(page.locator(".member-card").first()).toBeVisible();
  await page.locator(".axis-dock .axis-add-tab .cbx-display").click();
  await page.locator(".cbx-panel .cbx-option").first().click();
  await page.getByRole("button", { name: "导出输出轴" }).click();
  const share = JSON.parse(await page.locator(".io-panel textarea").inputValue()) as { segments: Record<string, unknown>[] };
  const base = share.segments[0];
  const segments = [
    { ...base, id: "a" },
    { ...base, id: "b" },
    { ...base, id: "c" },
    { ...base, id: "d", consume: { 风: 3 } },
    { ...base, id: "e", produce: { 风: 2 } },
    { ...base, id: "f", consume: { 木: 5 } },
    { ...base, id: "g", consume: { 木: 2 }, produce: { 火: 1 } },
  ];
  await page.locator(".io-panel textarea").fill(JSON.stringify({ ...share, segments }));
  await page.getByRole("button", { name: "确认导入" }).click();
  await page.waitForTimeout(250);

  const rows = page.locator(".axis-result-row");
  await expect(rows).toHaveCount(7);
  // 有没有印记变化，行高都一样（第二行始终保留）
  const heights = await rows.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)));
  expect(new Set(heights).size).toBe(1);

  // 没有变化的段：第二行为空
  for (const i of [0, 1, 2]) {
    await expect(rows.nth(i).locator(".axis-result-marks")).toHaveCount(1);
    await expect(rows.nth(i).locator(".axis-mark-chip")).toHaveCount(0);
  }
  // 有变化的段：左下角的图标 + 增减，不是纯文本箭头
  await expect(rows.nth(3).locator(".axis-mark-chip.lack")).toContainText("缺 0/3");
  await expect(rows.nth(3).locator(".axis-mark-chip .mark-icon")).toHaveCount(1);
  await expect(rows.nth(4).locator(".axis-mark-chip.gain")).toContainText("+2");
  await expect(rows.nth(5).locator(".axis-mark-chip.lack")).toContainText("缺 0/5");
  await expect(rows.nth(6).locator(".axis-mark-chip")).toHaveCount(2);

  // 结算后的持有量也写在左下角：没有就显示「—」，有就带图标与数量
  for (const i of [0, 1, 2, 3]) {
    await expect(rows.nth(i).locator(".axis-result-held")).toHaveText(/持有\s*—/);
  }
  await expect(rows.nth(4).locator(".axis-result-held")).toContainText("持有");
  await expect(rows.nth(4).locator(".axis-held-chip")).toContainText("风2");
  await expect(rows.nth(4).locator(".axis-held-chip .mark-icon")).toHaveCount(1);
  // 持有量是逐段结转的：第 5 段没花也没有风印记，所以仍持有 风2
  await expect(rows.nth(5).locator(".axis-held-chip")).toContainText("风2");
  await expect(rows.nth(6).locator(".axis-held-chip")).toHaveCount(2);
  await expect(rows.nth(6).locator(".axis-result-held")).toContainText("火1");

  // 贴在行的左侧，不是右对齐
  const offsets = await rows.nth(6).evaluate((el) => {
    const box = el.getBoundingClientRect();
    const marks = el.querySelector<HTMLElement>(".axis-result-marks")!;
    const chip = marks.querySelector<HTMLElement>(".axis-mark-chip")!;
    return { left: Math.round(chip.getBoundingClientRect().left - box.left), right: Math.round(box.right - chip.getBoundingClientRect().right) };
  });
  expect(offsets.left).toBeLessThan(12);
  expect(offsets.right).toBeGreaterThan(100);
});

test("职业按维基：璐璐卡是赋予，异职业灵子标注仅数值", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/builds");
  await expect(page.locator(".member-card").first()).toBeVisible();
  const pickHero = async (name: string) => {
    await page.locator(".build-left .member-card .cbx-display").first().click();
    await page.locator(".build-left .member-card .cbx-input").fill(name);
    await page.locator(".cbx-panel .cbx-option").first().click();
    await page.waitForTimeout(200);
  };

  await pickHero("璐璐卡");
  await expect(page.locator(".build-left .member-card .cbx-display .cbx-hint")).toHaveText("赋予");

  // 灵子：所有灵子都能选，但不同职业的只给数值，选项上标注出来
  const soul = page.locator(".team-row .member-card").first().locator(".eq-combo").first();
  await soul.click();
  const options = await page.locator(".cbx-panel .cbx-option").evaluateAll((els) =>
    els.map((el) => ({
      label: el.querySelector(".cbx-label")?.textContent ?? "",
      hint: el.querySelector(".cbx-hint")?.textContent ?? "",
    })),
  );
  expect(options.find((o) => o.label === "唤灵")?.hint ?? "").not.toContain("仅数值"); // 赋予
  expect(options.find((o) => o.label === "修行中")?.hint ?? "").toContain("仅数值"); // 爆发
  expect(options.find((o) => o.label === "厨房的秘密")?.hint ?? "").toContain("仅数值"); // 猛攻
  await page.keyboard.press("Escape");

  await pickHero("佩佩");
  await expect(page.locator(".build-left .member-card .cbx-display .cbx-hint")).toHaveText("爆发");
});

test("查看计算过程：展开算式，最终值与结算一致", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/builds");
  await expect(page.locator(".member-card").first()).toBeVisible();
  await page.locator(".axis-dock .axis-add-tab .cbx-display").click();
  await page.locator(".cbx-panel .cbx-option").first().click();
  await expect(page.locator(".axis-result-row")).toHaveCount(1);

  const damage = (await page.locator(".axis-result-damage").first().innerText()).trim();
  await page.locator(".axis-result-calc").first().click();
  const tip = page.locator(".term-tip:not([hidden])");
  await expect(tip).toBeVisible();
  for (const label of ["基础值", "防御", "属性增伤", "通用增伤", "强度", "单段", "暴击期望", "期望伤害"]) {
    await expect(tip).toContainText(label);
  }
  // 每个乘区下面能看到“谁提供了多少”：基础值/强度分别列出角色等级、好感度等来源
  await expect(tip.locator(".dmg-parts").first()).toBeVisible();
  await expect(tip).toContainText("角色等级");
  await expect(tip).toContainText("好感度");
  // 常规伤害写明用的是暴击率/暴击伤害，并给出期望倍率
  await expect(tip).toContainText("暴击率");
  await expect(tip).toContainText("暴击伤害");
  await expect(tip).toContainText("期望 ×");
  const debugText = /:seg:|:native:|客户端公式|子动作|来源行|动作标签|回能配置|基础倍率合计待核|第\d+击后 ·|\[\d+\]/;
  await expect(tip).not.toContainText(debugText);
  // 「查看计算过程」的最终值与行内结算值一致
  await expect(tip).toContainText(damage);
  await page.keyboard.press("Escape");
  await expect(tip).toBeHidden();

  await page.locator('.build-skills .dmg-table tbody .term').first().click();
  await expect(tip).toBeVisible();
  await expect(tip).not.toContainText(debugText);
  await page.keyboard.press('Escape');

  // 超限伤害段必须写明用超限会心、固定 2 倍，而不是暴击率/暴击伤害
  await page.locator(".axis-dock .axis-add-tab .cbx-display").click();
  await page.locator(".axis-dock .axis-add-tab .cbx-input").fill("超限");
  await page.locator(".cbx-panel .cbx-option").first().click();
  await expect(page.locator(".axis-result-row")).toHaveCount(2);
  await page.locator(".axis-result-row").nth(1).locator(".axis-result-calc").click();
  const overloadTip = page.locator(".term-tip:not([hidden])");
  await expect(page.locator('.axis-result-row').nth(1).locator('.axis-result-damage')).toHaveText('0');
  await expect(overloadTip).toContainText('本次绽放尚未触发');
  await expect(overloadTip).toContainText('期望伤害 0');
  await expect(overloadTip).toContainText("超限会心");
  await expect(overloadTip).toContainText("固定 2");
  await expect(overloadTip).toContainText("不吃暴击率/暴击伤害");
});

test("灵子职业不符：只有数值，特效标注不生效", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/builds");
  await expect(page.locator(".member-card").first()).toBeVisible();
  const card = page.locator(".team-row .member-card").first();
  const combo = card.locator(".eq-combo").first();
  await combo.click();
  await card.locator(".cbx-input").fill("唤灵"); // 赋予
  await page.locator(".cbx-panel .cbx-option").first().click();
  await expect(card.locator(".soul-chip.skill")).toContainText("仅数值");
  await expect(card.locator(".eq-combo .cbx-hint")).toContainText("仅数值（赋予）");

  // 同职业（猛攻）时正常生效
  await combo.click();
  await card.locator(".cbx-input").fill("花之舞"); // 猛攻
  await page.locator(".cbx-panel .cbx-option").first().click();
  await expect(card.locator(".soul-chip.skill")).not.toContainText("仅数值");
});

test("灵子条件触发：莉莉打不出暗伤害，一梦千约标注无法触发", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/builds");
  await expect(page.locator(".member-card").first()).toBeVisible();
  const pickHero = async (name: string) => {
    await page.locator(".build-left .member-card .cbx-display").first().click();
    await page.locator(".build-left .member-card .cbx-input").fill(name);
    await page.locator(".cbx-panel .cbx-option").first().click();
    await page.waitForTimeout(200);
  };
  const pickSoul = async (name: string) => {
    const card = page.locator(".team-row .member-card").first();
    await card.locator(".eq-combo").first().click();
    await card.locator(".cbx-input").fill(name);
    await page.locator(".cbx-panel .cbx-option").first().click();
    await page.waitForTimeout(200);
    return card.locator(".soul-chip.skill");
  };

  // 莉莉只有风属性伤害；一梦千约要求携带者造成暗属性伤害 → 特殊效果不生效
  await pickHero("莉莉");
  const lilyChip = await pickSoul("一梦千约");
  await expect(lilyChip).toContainText("无法触发");
  await expect(lilyChip).toHaveClass(/is-mismatch/);

  // 兰香子（冰、暗）能触发
  await pickHero("兰香子");
  const shannonChip = await pickSoul("一梦千约");
  await expect(shannonChip).not.toContainText("无法触发");
});

test("闪光因子的 4 颗星不会撑出因子图标", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const fits = (icon: Locator) =>
    icon.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return [...el.querySelectorAll("svg")].every((svg) => {
        const r = svg.getBoundingClientRect();
        return r.left >= box.left && r.right <= box.right && r.top >= box.top && r.bottom <= box.bottom;
      });
    });

  await page.goto("/builds");
  const petCard = page.locator(".pet-cards-row .pet-build-card").first();
  await petCard.locator(".cbx-display").first().click();
  await petCard.locator(".cbx-input").fill("小芽狐");
  await page.locator(".cbx-panel .cbx-option").first().click();
  const cardIcon = page.locator(".pet-factor-slots .fx-tile").nth(1).locator(".fx-icon.r6");
  await expect(cardIcon.locator("svg")).toHaveCount(4);
  expect(await fits(cardIcon)).toBe(true);

  // 精灵笔记的奇波培养目标卡片用的是同一个因子图标
  await page.goto("/progress");
  await page.getByRole("button", { name: "奇波培养目标" }).click();
  const note = page.locator(".tracker-cards .t-card").first();
  await note.locator(".cbx-display").first().click();
  await page.locator(".cbx-panel .cbx-option").nth(1).click();
  await note.getByRole("button", { name: "当前闪光状态" }).click();
  await page.locator(".cbx-panel .cbx-option").nth(1).click();
  const slot2 = note.locator(".note-compare-row").filter({ hasText: "槽 2" });
  await slot2.locator(".fx-tile").first().click();
  await page.locator(".fx-pop .fx-option:not(.is-clear)").first().click();
  const noteIcon = slot2.locator(".fx-icon.r6").first();
  await expect(noteIcon.locator("svg")).toHaveCount(4);
  expect(await fits(noteIcon)).toBe(true);
});

test("本地段：西芙莉雅 233% 拆成三段，条件变体不混入", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/builds");
  await expect(page.locator(".member-card").first()).toBeVisible();

  // 疾风之箭：正文 233% 作参考父行，紧跟本地三段；重击拆成 50.4%×2。
  const sif = page.locator(".skill-block").filter({ hasText: "疾风之箭" });
  await expect(sif).toContainText("233%");
  await expect(sif).toContainText("普攻 第一段");
  await expect(sif).toContainText("普攻 第三段");
  await expect(sif).toContainText("重击 第一击~第二击");

  // 穿流之舞：取基础段 4×42%，不混入 60 层变体。
  const star = page.locator(".skill-block").filter({ hasText: "穿流之舞" });
  await expect(star).toContainText("星鸣技 第一击");
  await expect(star).toContainText("星鸣技 第四击");
  await expect(star).not.toContainText("68.25%");

  // 烈风回旋斩：420% 拆成 6 击，4200% / 1680% 这类条件变体不出现。
  const ultimate = page.locator(".skill-block").filter({ hasText: "烈风回旋" });
  await expect(ultimate).toContainText("星决技 第六击");
  await expect(ultimate).not.toContainText("4200%");

  // 余音之痕：极限反击 16.8% 不再丢失。
  const echo = page.locator(".skill-block").filter({ hasText: "余音之痕" });
  await expect(echo).toContainText("极限反击");
  await expect(echo).toContainText("16.8%");

  // 本地段同样可以加进输出轴。
  await page.locator(".axis-dock .axis-add-tab .cbx-display").click();
  await page.locator(".axis-dock .axis-add-tab .cbx-input").fill("普攻 第一段");
  const option = page.locator(".cbx-panel .cbx-option").filter({ hasText: "普攻 第一段" }).first();
  await expect(option).toBeVisible();
  await option.click();
  await expect(page.locator(".axis-result-row")).toHaveCount(1);
  await expect(page.locator(".axis-result-row").first()).toContainText("普攻 第一段");
});

test("旧版存下的「首列 + 末列」布局读回后自动摊平", async ({ page }) => {
  await page.setViewportSize({ width: 1918, height: 1000 });
  await page.goto("/progress");
  const picker = page.locator(".picker");
  for (let i = 0; i < 3; i += 1) await picker.getByRole("button", { name: /孵蛋记录/ }).click();
  for (const name of [/熔炉/, /烹饪锅/, /纺车/, /磨坊/]) await picker.getByRole("button", { name }).click();

  // 还原用户现场：v2 时代把笔记写进首列、设施写进末列，中间三列空着。
  await page.evaluate(() => {
    const read = (key: string) => JSON.parse(localStorage.getItem(key) ?? "null");
    const envelope = read("symphoria.noteLayout.v1");
    const notes = (read("symphoria.notes.v1")?.value as { id: string }[]).map((note) => `note:${note.id}`);
    const facilities = (read("symphoria.progress.v1")?.value as { uid: string }[]).map((item) => `fac:${item.uid}`);
    envelope.__symphoria = 2;
    envelope.value = { "5": [notes, [], [], [], facilities] };
    localStorage.setItem("symphoria.noteLayout.v1", JSON.stringify(envelope));
  });
  await page.reload();

  await expect
    .poll(async () => {
      const loads = await columnLoads(page);
      return loads.length === 5 && loads.every((count) => count > 0);
    }, { timeout: 5_000 })
    .toBe(true);
});
