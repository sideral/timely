import { test, expect } from "@playwright/test";
import { fromLocal, dateKey } from "../src/domain.js";
import { readFile } from "node:fs/promises";
import Papa from "papaparse";
const date = dateKey();
const state = {
  version: 1,
  active: null,
  spans: [
    {
      id: "work",
      start: fromLocal(`${date} 08:00`),
      end: fromLocal(`${date} 12:30`),
    },
  ],
};
const emptyServerState = {
  version: 1,
  active: null,
  spans: [],
  projects: [],
  selectedProject: null,
};
const serverState = async (page) =>
  (await (await page.request.get("/api/state")).json()).state;
// Saves are asynchronous, so wait until the UI has nothing left to send.
async function savedState(page) {
  await expect(page.locator(".sync-status")).toHaveCount(0);
  return serverState(page);
}
async function writeServer(page, value) {
  const { revision } = await (await page.request.get("/api/state")).json();
  const response = await page.request.put("/api/state", {
    data: { revision, state: { ...emptyServerState, ...value } },
  });
  expect(response.ok()).toBe(true);
}
test.beforeEach(async ({ page }) => {
  const login = await page.request.post("/login", {
    form: { password: "e2e-password" },
    maxRedirects: 0,
  });
  expect(login.status()).toBe(303);
  await writeServer(page, emptyServerState);
});
async function seed(page, value = state) {
  await writeServer(page, value);
  await page.goto("/");
}
const eventBackground = (event) =>
  event.locator(".mantine-ScheduleEvent-eventInner").evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
test("projects persist, color calendar entries, edit older work and export to CSV", async ({
  page,
}) => {
  await page.clock.install({ time: new Date(fromLocal(`${date} 14:00`)) });
  await seed(page);
  const project = page.getByRole("combobox", { name: "Project (optional)" });
  await project.fill('Client, "Design"');
  await project.press("ArrowDown");
  await project.press("Enter");
  await expect(project).toHaveValue('Client, "Design"');
  await page.getByRole("button", { name: "Start timer" }).click();
  await page.clock.fastForward(60000);
  await page.locator("#calendar").scrollIntoViewIfNeeded();
  const running = page.locator('[data-event-id="-1"]');
  await expect(running).toHaveAttribute(
    "title",
    '0h 01m · Running · Client, "Design"',
  );
  const color = await eventBackground(running);
  await page.reload();
  await page.locator("#timer").scrollIntoViewIfNeeded();
  await expect(project).toHaveValue('Client, "Design"');
  await page.clock.fastForward(60000);
  await page.getByRole("button", { name: "Stop timer" }).click();
  await page.locator("#calendar").scrollIntoViewIfNeeded();
  const saved = page.getByRole("button", {
    name: '0h 02m · Client, "Design"',
    exact: true,
  });
  await expect(saved).toHaveCount(1);
  expect(await eventBackground(saved)).toBe(color);
  await page.getByRole("button", { name: "4h 30m", exact: true }).click();
  const editorProject = page
    .getByRole("dialog")
    .getByRole("combobox", { name: "Project (optional)" });
  await editorProject.fill("Personal");
  await page
    .getByRole("option", { name: "+ Create “Personal”", exact: true })
    .click();
  await page.getByRole("button", { name: "Save time", exact: true }).click();
  const personal = page.getByRole("button", {
    name: "4h 30m · Personal",
    exact: true,
  });
  await expect(personal).toHaveCount(1);
  expect(await eventBackground(personal)).not.toBe(color);
  const stored = await savedState(page);
  expect(stored.projects).toHaveLength(2);
  expect(stored.spans.find((span) => span.id === "work").project).toBe(
    "Personal",
  );
  await page.locator("#reports").scrollIntoViewIfNeeded();
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const csv = await readFile(await (await downloaded).path(), "utf8");
  const rows = Papa.parse(csv, { header: true }).data;
  expect(rows.map((row) => row.project)).toEqual([
    "Personal",
    'Client, "Design"',
  ]);
  await page.locator("#timer").scrollIntoViewIfNeeded();
  await page
    .getByRole("button", { name: "Clear project", exact: true })
    .click();
  await expect(project).toHaveValue("");
  await project.fill(" personal ");
  await expect(page.getByRole("option", { name: /Create/ })).toHaveCount(0);
  await page.getByRole("option", { name: "Personal", exact: true }).click();
  expect(
    (await savedState(page)).projects.length,
  ).toBe(2);
});
test("timer survives reload and saves on stop", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.getByRole("button", { name: "Start timer" }).click();
  await page.reload();
  await expect(page.getByRole("button", { name: "Stop timer" })).toBeEnabled();
  await expect(page).toHaveTitle(/^\d{2,}:\d{2}:\d{2} · Timely$/);
  await expect.poll(() => page.title()).not.toBe("00:00:00 · Timely");
  await page.getByRole("button", { name: "Stop timer" }).click();
  const saved = await savedState(page);
  await expect(page).toHaveTitle("00:00:00 · Timely");
  expect(saved.active).toBeNull();
  expect(saved.spans).toHaveLength(1);
  expect(errors).toEqual([]);
});
test("calendar edit modal can save and delete a span", async ({ page }) => {
  await seed(page);
  await page.locator("#calendar").scrollIntoViewIfNeeded();
  await page
    .getByRole("button", { name: /4h 30m/ })
    .first()
    .click();
  await expect(page.getByRole("dialog")).toContainText("Edit worked time");
  await page.getByRole("button", { name: "Save time", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page
    .getByRole("button", { name: /4h 30m/ })
    .first()
    .click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByRole("button", { name: "Delete span", exact: true }).click();
  expect(
    (await savedState(page)).spans.length,
  ).toBe(0);
});
test("reports and CSV export, invalid restore leaves existing data", async ({
  page,
}) => {
  await seed(page);
  await page.locator("#reports").scrollIntoViewIfNeeded();
  const day = page.locator(`.mantine-MatrixChart-cell[data-start="${date}"]`);
  await expect(day).toHaveAttribute("data-hours", "4.5");
  await day.hover();
  await expect(page.locator(".mantine-TooltipFloating-tooltip")).toContainText(
    "4.5 h",
  );
  const zeroDay = page
    .locator('.mantine-MatrixChart-cell[data-hours="0"]')
    .first();
  await zeroDay.hover();
  await expect(page.locator(".mantine-TooltipFloating-tooltip")).toContainText(
    "0 h",
  );
  await page
    .locator(".mantine-MatrixChart-cell:not([data-hours])")
    .first()
    .hover();
  await expect(page.locator(".mantine-TooltipFloating-tooltip")).toBeHidden();

  await page
    .getByRole("radiogroup", { name: "Report period" })
    .getByText("Weekly", { exact: true })
    .click();
  await expect(page.locator(".mantine-MatrixChart-root")).toHaveAttribute(
    "aria-label",
    `Weekly worked hours, ${date.slice(0, 4)}`,
  );
  await expect(
    page.locator('.mantine-MatrixChart-cell[data-hours="4.5"]'),
  ).toHaveCount(1);
  await page
    .getByRole("radiogroup", { name: "Report period" })
    .getByText("Monthly", { exact: true })
    .click();
  await expect(page.locator(".mantine-MatrixChart-cell")).toHaveCount(12);
  await expect(
    page.locator('.mantine-MatrixChart-cell[data-hours="4.5"]'),
  ).toHaveCount(1);
  await expect(page.locator(".mantine-MatrixChart-xLabel")).toHaveCount(0);
  const downloadEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  expect((await downloadEvent).suggestedFilename()).toContain("timely-backup");
  await page.locator("input[type=file]").setInputFiles({
    name: "bad.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("id,start,end\nx,no,no"),
  });
  await expect(page.getByRole("alert")).toContainText("valid timestamps");
  expect(
    (await savedState(page)).spans,
  ).toEqual(state.spans);
});
test("restore validates and confirms replacement and discards timer", async ({
  page,
}) => {
  await seed(page, { ...state, active: fromLocal(`${date} 13:00`) });
  await page.locator("#reports").scrollIntoViewIfNeeded();
  await page.locator("input[type=file]").setInputFiles({
    name: "backup.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      `id,start,end\nreplacement,${fromLocal(`${date} 06:00`)},${fromLocal(`${date} 07:00`)}`,
    ),
  });
  await expect(page.getByRole("dialog")).toContainText("1 existing spans");
  await page.getByRole("button", { name: "Confirm replacement" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const restored = await savedState(page);
  expect(restored.active).toBeNull();
  expect(restored.spans[0].id).toBe("replacement");
});
test("mobile screens fit viewport and month switches to day", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await page.getByRole("navigation").getByText("Calendar").click();
  await page.getByText("Month", { exact: true }).click();
  await expect(
    page.locator(
      ".mantine-Schedule-mobileMonthView,.mantine-MobileMonthView-mobileMonthView",
    ),
  ).toBeVisible();
  await page.waitForTimeout(900);
  await page.getByRole("navigation").getByText("Reports").click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await page.waitForTimeout(900);
});
test("native schedule drag creates, moves and resizes work", async ({
  page,
}) => {
  await seed(page, { version: 1, active: null, spans: [] });
  await page.locator("#calendar").scrollIntoViewIfNeeded();
  await page.waitForTimeout(900);
  await page.getByText("Day", { exact: true }).click();
  const start = page.getByRole("button", {
    name: "Time slot 09:00:00 - 09:15:00",
    exact: true,
  });
  const finish = page.getByRole("button", {
    name: "Time slot 09:45:00 - 10:00:00",
    exact: true,
  });
  await start.scrollIntoViewIfNeeded();
  const a = await start.boundingBox(),
    b = await finish.boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Save time", exact: true }).click();
  const read = () =>
    savedState(page).then((saved) => saved.spans[0]);
  const created = await read();
  expect(created.start).toBe(fromLocal(`${date} 09:00`));
  expect(created.end).toBe(fromLocal(`${date} 10:00`));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const event = page.locator("[data-event-id]").first();
  await event.dragTo(
    page.getByRole("button", {
      name: "Time slot 11:00:00 - 11:15:00",
      exact: true,
    }),
  );
  await expect.poll(async () => (await read()).start).not.toBe(created.start);
  const moved = await read();
  const handle = page.locator('[data-edge="bottom"]').first();
  await handle.scrollIntoViewIfNeeded();
  const h = await handle.boundingBox();
  const slot = await start.boundingBox();
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    h.x + h.width / 2,
    h.y + h.height / 2 + slot.height * 2,
    { steps: 8 },
  );
  await page.mouse.up();
  await expect.poll(async () => (await read()).end).not.toBe(moved.end);
  expect(
    (Date.parse((await read()).end) - Date.parse(moved.end)) % 900000,
  ).toBe(0);
});
test("calendar defaults to week and fits the full day with aligned labels", async ({
  page,
}) => {
  await page.goto("/");
  await page.locator("#calendar").scrollIntoViewIfNeeded();
  await expect(
    page.getByRole("radio", { name: "Week", exact: true }),
  ).toBeChecked();
  for (const view of ["Week", "Day"]) {
    await page
      .getByRole("radiogroup", { name: "Calendar view" })
      .getByText(view, { exact: true })
      .click();
    const labelClass =
      view === "Week"
        ? ".mantine-WeekView-weekViewSlotLabel"
        : ".mantine-DayView-dayViewSlotLabel";
    const spacing = await page.evaluate(
      ({ labelClass }) => {
        const labels = [...document.querySelectorAll(labelClass)];
        const visibleLabels = labels.filter((el) => el.textContent.trim());
        const [first, second] = visibleLabels;
        const slot = (time) =>
          document
            .querySelector(
              `[data-drag-slot-index="${Number(time.slice(0, 2)) * 4}"]`,
            )
            .getBoundingClientRect().top;
        const viewport = document.querySelector(
          "#calendar [data-scrollarea-viewport]",
        );
        return {
          labels:
            second.getBoundingClientRect().top -
            first.getBoundingClientRect().top,
          grid:
            slot(second.textContent.trim()) - slot(first.textContent.trim()),
          overflow: viewport.scrollHeight - viewport.clientHeight,
        };
      },
      { labelClass },
    );
    expect(
      Math.abs(spacing.labels - spacing.grid),
      JSON.stringify({ view, ...spacing }),
    ).toBeLessThan(1);
    expect(spacing.overflow).toBeLessThanOrEqual(1);
  }
});
test("running session grows each minute, survives reload, and finalizes once", async ({
  page,
}) => {
  await page.clock.install({ time: new Date(fromLocal(`${date} 09:00`)) });
  await page.goto("/");
  const button = await page
    .getByRole("button", { name: "Start timer" })
    .boundingBox();
  const clock = await page.getByRole("timer").boundingBox();
  expect(button.x + button.width).toBeLessThan(clock.x);
  await page.getByRole("button", { name: "Start timer" }).click();
  await page.clock.fastForward(60000);
  await page.locator("#calendar").scrollIntoViewIfNeeded();
  await expect(
    page.getByRole("radio", { name: "Week", exact: true }),
  ).toBeChecked();
  const running = page.locator('[data-event-id="-1"]');
  await expect(running).toHaveAttribute("title", "0h 01m · Running");
  await expect(running).not.toHaveAttribute("draggable", "true");
  const calendar = await page.locator(".calendar-body").boundingBox();
  expect(calendar.x).toBeGreaterThanOrEqual(24);
  expect(calendar.y).toBeGreaterThan(24);
  expect(calendar.y + calendar.height).toBeLessThanOrEqual(
    page.viewportSize().height - 24,
  );
  await page.clock.fastForward(60000);
  await expect(running).toHaveAttribute("title", "0h 02m · Running");
  await expect(running).toHaveCount(1);
  await page.reload();
  await page.locator("#calendar").scrollIntoViewIfNeeded();
  await expect(running).toHaveAttribute("title", "0h 02m · Running");
  expect(
    (await savedState(page)).spans,
  ).toHaveLength(0);
  await page.locator("#timer").scrollIntoViewIfNeeded();
  await page.getByRole("button", { name: "Stop timer" }).click();
  await expect(running).toHaveCount(0);
  const saved = await savedState(page);
  expect(saved.active).toBeNull();
  expect(saved.spans).toHaveLength(1);
  expect(
    Date.parse(saved.spans[0].end) - Date.parse(saved.spans[0].start),
  ).toBeGreaterThanOrEqual(120000);
});

for (const [name, viewport] of [
  ["iPhone XR Safari", { width: 414, height: 719 }],
  ["iPhone XR home screen", { width: 414, height: 896 }],
  ["iPhone XR landscape", { width: 896, height: 414 }],
]) {
  test(`${name}: every screen fits and controls are reachable`, async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport,
      baseURL: "http://localhost:5174",
      hasTouch: true,
      isMobile: viewport.width < 700,
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    await page.request.post("/login", {
      form: { password: "e2e-password" },
      maxRedirects: 0,
    });
    await seed(page);
    const fits = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      );
    await expect(page.getByRole("button", { name: "Start timer" })).toBeVisible();
    expect(await fits()).toBe(true);
    if (viewport.width < 700) {
      const toggle = await page
        .getByRole("button", { name: "Start timer" })
        .boundingBox();
      expect(toggle.width).toBeGreaterThanOrEqual(44);
      const nav = page.getByRole("navigation", { name: "Screens" });
      await nav.getByText("Calendar").tap();
      await expect(page.locator("#calendar")).toBeVisible();
      await expect(page.locator("#timer")).toBeHidden();
      expect(await fits()).toBe(true);
      const body = await page.locator(".calendar-body").boundingBox();
      const bar = await nav.boundingBox();
      expect(body.y + body.height).toBeLessThanOrEqual(bar.y);
      await page.getByRole("button", { name: "Add time" }).tap();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      const box = await dialog.boundingBox();
      expect(box.width).toBe(viewport.width);
      const size = await dialog
        .locator("input")
        .first()
        .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      expect(size).toBeGreaterThanOrEqual(16);
      await dialog.getByRole("button", { name: "Cancel" }).tap();
      await nav.getByText("Reports").tap();
      await expect(page.getByRole("button", { name: "Export CSV" })).toBeVisible();
      expect(await fits()).toBe(true);
    }
    await context.close();
  });
}
test("signed-out visitors only see the password page", async ({ browser }) => {
  const context = await browser.newContext({
    baseURL: "http://localhost:5174",
  });
  const page = await context.newPage();
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("Password").fill("wrong");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toContainText("not correct");
  await page.getByLabel("Password").fill("e2e-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "Start timer" })).toBeVisible();
  await context.close();
});
