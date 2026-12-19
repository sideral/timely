import test from "node:test";
import assert from "node:assert/strict";
import {
  dateKey,
  fromLocal,
  dailyTotals,
  groupedTotals,
  validateSpans,
  validateState,
  parseBackup,
  exportBackup,
  planRestore,
  activityMatrix,
  projectColor,
  projectColorShade,
  daySegments,
} from "./domain.js";
const span = (id, start, end) => ({
  id,
  start: fromLocal(start),
  end: fromLocal(end),
});
test("Bogotá date is independent of host timezone", () =>
  assert.equal(dateKey("2026-10-24T02:00:00Z"), "2026-10-23"));
test("midnight splits one span into two daily totals", () => {
  const rows = dailyTotals(
    [span("a", "2026-10-23 23:00", "2026-10-24 01:00")],
    "2026-10-23",
    "2026-10-24",
  );
  assert.deepEqual(
    rows.map((r) => r.hours),
    [1, 1],
  );
});
test("rounds summed duration per day, not each session", () => {
  const spans = [
    span("a", "2026-10-23 09:00", "2026-10-23 09:07"),
    span("b", "2026-10-23 10:00", "2026-10-23 10:07"),
  ];
  assert.equal(dailyTotals(spans, "2026-10-23", "2026-10-23")[0].hours, 0.25);
});
test("weekly/monthly totals sum rounded days and identify partial periods", () => {
  const rows = dailyTotals(
    [span("a", "2026-10-23 09:00", "2026-10-23 13:30")],
    "2026-10-23",
    "2026-10-24",
  );
  const week = groupedTotals(rows, "week", "2026-10-23", "2026-10-24")[0];
  assert.equal(week.date, "2026-10-19");
  assert.equal(week.hours, 4.5);
  assert.equal(week.partial, true);
  const december = groupedTotals(
    [{ date: "2026-12-31", hours: 1 }],
    "month",
    "2026-12-01",
    "2026-12-31",
  )[0];
  assert.equal(december.end, "2026-12-31");
  assert.equal(december.partial, false);
});
test("overlap rejected; adjacent spans allowed", () => {
  const a = span("a", "2026-10-23 09:00", "2026-10-23 10:00");
  assert.throws(
    () => validateSpans([a, span("b", "2026-10-23 09:30", "2026-10-23 11:00")]),
    /overlap/,
  );
  assert.equal(
    validateSpans([a, span("b", "2026-10-23 10:00", "2026-10-23 11:00")])
      .length,
    2,
  );
});
test("CSV round trip preserves exact instants", () => {
  const spans = [span("a", "2026-10-23 09:00:03", "2026-10-23 10:11:09")];
  assert.deepEqual(parseBackup(exportBackup(spans)), spans);
  assert.deepEqual(parseBackup(exportBackup([])), []);
  assert.throws(() => parseBackup("start,end\nx,y"), /columns/);
  assert.throws(() => parseBackup("id,start,end\na,nope,nope"), /timestamps/);
  assert.throws(
    () => parseBackup(exportBackup([...spans, ...spans])),
    /unique/,
  );
});
test("projects survive CSV round trips and restore alongside older unassigned spans", () => {
  const legacy = span("old", "2026-10-23 08:00", "2026-10-23 09:00");
  const assigned = {
    ...span("new", "2026-10-23 10:00", "2026-10-23 11:00"),
    project: 'Client, "Design"',
  };
  const csv = exportBackup([legacy, assigned]);
  assert.match(csv, /^id,start,end,project/);
  assert.deepEqual(parseBackup(csv), [legacy, assigned]);
  const oldCsv = `id,start,end\n${legacy.id},${legacy.start},${legacy.end}`;
  assert.deepEqual(parseBackup(oldCsv), [legacy]);
  const restored = validateState({
    version: 1,
    active: null,
    spans: planRestore([legacy], [assigned], ["2026-10-23", "2026-10-23"])
      .spans,
  });
  assert.deepEqual(restored.spans, [assigned]);
  const imported = validateState({
    version: 1,
    active: null,
    spans: [assigned],
  });
  assert.deepEqual(imported.projects, [
    { value: assigned.project, color: projectColor(assigned.project) },
  ]);
});
test("older browser data remains usable and project colors and selections persist", () => {
  const legacy = {
    version: 1,
    active: null,
    spans: [span("a", "2026-10-23 09:00", "2026-10-23 10:00")],
  };
  const migrated = validateState(legacy);
  assert.deepEqual(migrated.spans, legacy.spans);
  assert.deepEqual(migrated.projects, []);
  assert.equal(migrated.selectedProject, null);
  const saved = validateState({
    ...legacy,
    projects: [{ value: "Design", color: "grape" }],
    selectedProject: "design",
  });
  assert.equal(saved.selectedProject, "Design");
  assert.deepEqual(validateState(JSON.parse(JSON.stringify(saved))), saved);
  assert.equal(projectColor("Design"), projectColor("design"));
  assert.throws(
    () => validateSpans([{ ...legacy.spans[0], project: {} }]),
    /Projects/,
  );
  assert.throws(
    () =>
      validateState({
        ...legacy,
        projects: [{ value: "x", color: "invalid" }],
      }),
    /projects/,
  );
});
test("colliding project colors are reassigned without changing reserved colors", () => {
  const state = {
    version: 1,
    active: null,
    spans: [
      {
        ...span("a", "2026-10-23 09:00", "2026-10-23 10:00"),
        project: "housingweaver",
      },
    ],
    projects: [
      { value: "softsite", color: "teal" },
      { value: "housingweaver", color: "teal" },
      { value: "Design", color: "blue" },
    ],
  };
  const saved = validateState(state);
  assert.equal(saved.projects[0].color, "teal");
  assert.equal(saved.projects[2].color, "blue");
  assert.equal(new Set(saved.projects.map((project) => project.color)).size, 3);
  assert.deepEqual(validateState(saved), saved);

  const imported = validateState({
    ...state,
    projects: state.projects.filter(
      (project) => project.value !== "housingweaver",
    ),
  });
  assert.equal(imported.projects[2].color, saved.projects[1].color);
});
test("projects receive distinct calendar shades after the base colors are used", () => {
  const projects = Array.from({ length: 13 }, (_, i) => ({
    value: `Project ${i}`,
    color: "teal",
  }));
  const saved = validateState({ version: 1, active: null, spans: [], projects });
  const shades = saved.projects.map((project) =>
    projectColorShade(project.color),
  );
  assert.equal(new Set(shades).size, projects.length);
  assert.deepEqual(validateState(saved), saved);
});
test("partial restore replaces whole crossing spans and keeps outside data", () => {
  const before = span("before", "2026-10-21 10:00", "2026-10-21 11:00");
  const crossing = span("cross", "2026-10-22 23:00", "2026-10-23 01:00");
  const imported = span("new", "2026-10-23 09:00", "2026-10-23 11:00");
  const plan = planRestore(
    [before, crossing],
    [imported],
    ["2026-10-23", "2026-10-23"],
  );
  assert.equal(plan.removed, 1);
  assert.equal(plan.added, 1);
  assert.deepEqual(plan.spans, [before, imported]);
});
test("partial restore validates merged result before replacement", () => {
  const outside = span("x", "2026-10-22 20:00", "2026-10-22 23:00");
  const imported = span("a", "2026-10-22 22:00", "2026-10-23 01:00");
  assert.throws(
    () => planRestore([outside], [imported], ["2026-10-23", "2026-10-23"]),
    /overlap/,
  );
});
test("active timer is validated and cannot overlap saved work", () => {
  const s = span("a", "2026-10-23 09:00", "2026-10-23 10:00");
  assert.throws(
    () =>
      validateState({
        version: 1,
        spans: [s],
        active: fromLocal("2026-10-23 09:30"),
      }),
    /overlap/,
  );
  assert.throws(
    () => validateState({ version: 2, spans: [], active: null }),
    /unsupported/,
  );
});
test("date input rejects impossible dates and reversed ranges", () => {
  assert.throws(() => fromLocal("2026-02-30 12:00"), /valid/);
  assert.throws(() => dailyTotals([], "2026-10-24", "2026-10-23"), /range/);
});

test("activity cells represent individual Bogotá days, weeks, and months", () => {
  const spans = [span("a", "2026-10-23 08:00", "2026-10-23 12:30")];
  const daily = activityMatrix(spans, 2026, "day");
  const cell = daily.cells.find((c) => c.start === "2026-10-23");
  assert.equal(cell.y, "Fri");
  assert.equal(cell.value, 4.5);
  assert.equal(daily.cells.find((c) => c.start === "2026-10-22").value, 0);
  assert.equal(daily.cells.filter((c) => c.value !== null).length, 365);
  assert.equal(
    new Set(daily.cells.map((c) => c.start)).size,
    daily.cells.length,
  );
  assert.equal(daily.cells.find((c) => c.start === "2025-12-29").value, null);
  const weekly = activityMatrix(spans, 2026, "week");
  const week = weekly.cells.find((c) => c.start === "2026-10-19");
  assert.equal(week.end, "2026-10-25");
  assert.equal(week.value, 4.5);
  assert.equal(
    new Set(weekly.cells.map((c) => c.x + "|" + c.y)).size,
    weekly.cells.length,
  );
  const monthly = activityMatrix(spans, 2026, "month");
  assert.equal(monthly.cells.length, 12);
  assert.equal(monthly.cells[9].value, 4.5);
  assert.equal(monthly.cells[9].start, "2026-10-01");
  assert.equal(monthly.cells[9].end, "2026-10-31");
});
test("activity year boundaries split overnight time and preserve leap days", () => {
  const spans = [span("a", "2025-12-31 23:00", "2026-01-01 01:00")];
  const weekly = activityMatrix(spans, 2026, "week");
  assert.equal(weekly.cells[0].start, "2026-01-01");
  assert.equal(weekly.cells[0].value, 1);
  assert.equal(activityMatrix(spans, 2026, "month").cells[0].value, 1);
  assert.equal(
    activityMatrix([], 2024, "day").cells.filter((c) => c.value !== null)
      .length,
    366,
  );
});
test("daySegments splits a long span at each Bogotá midnight", () => {
  const segments = daySegments(
    "2026-12-15T15:22:46.517Z",
    "2026-12-17T19:05:33.338Z",
  ).map((s) => ({
    date: s.date,
    start: new Date(s.start).toISOString(),
    end: new Date(s.end).toISOString(),
  }));
  assert.deepEqual(segments, [
    {
      date: "2026-12-15",
      start: "2026-12-15T15:22:46.517Z",
      end: "2026-12-16T05:00:00.000Z",
    },
    {
      date: "2026-12-16",
      start: "2026-12-16T05:00:00.000Z",
      end: "2026-12-17T05:00:00.000Z",
    },
    {
      date: "2026-12-17",
      start: "2026-12-17T05:00:00.000Z",
      end: "2026-12-17T19:05:33.338Z",
    },
  ]);
  assert.equal(
    daySegments("2026-12-14T20:57:27.000Z", "2026-12-15T00:00:00.000Z").length,
    1,
  );
});
