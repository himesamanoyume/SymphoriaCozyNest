import { expect, test } from "@playwright/test";

test("三个页面能加载且没有页面错误", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto("/");
  await expect(page.locator(".card").first()).toBeVisible();

  await page.goto("/progress");
  await expect(page.locator(".stats")).toBeVisible();

  await page.goto("/builds");
  await expect(page.locator(".member-card").first()).toBeVisible();

  expect(errors).toEqual([]);
});

test("输出轴：添加伤害段、彩色吐司与 Worker 求解", async ({ page }) => {
  await page.goto("/builds");
  await page.locator(".axis-add-tab .cbx-display").last().click();
  await page.locator(".cbx-input").fill("余音");
  await page.locator(".cbx-panel .cbx-option").first().click();
  await expect(page.locator(".axis-seg")).toHaveCount(1);

  await page.locator(".axis-seg-main b").first().hover({ position: { x: 12, y: 8 } });
  await expect(page.locator(".auto-term-tip .skill-text-wind").first()).toBeVisible();
  await expect(page.locator(".auto-term-tip .skill-text-wood").first()).toBeVisible();

  await page.getByRole("button", { name: "搜索最优解" }).click();
  await expect(page.locator(".solve-summary")).toContainText("输出轴总伤", { timeout: 45_000 });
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

  for (const width of [800, 1400, 1918, 800, 360]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(async () => {
        const loads = await columnLoads(page);
        return loads.length > 1 && loads.every((count) => count > 0);
      }, { timeout: 5_000 })
      .toBe(true);
    const loads = await columnLoads(page);
    expect(loads.reduce((sum, count) => sum + count, 0)).toBe(7);
  }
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
