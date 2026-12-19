import Papa from "papaparse";

export const ZONE = "America/Bogota";
const PROJECT_COLORS = [
  "blue",
  "teal",
  "grape",
  "orange",
  "cyan",
  "pink",
  "indigo",
  "green",
  "violet",
  "lime",
  "yellow",
  "red",
];
const PROJECT_COLOR_OPTIONS = [
  ...PROJECT_COLORS,
  ...[7, 5, 9, 1, 6, 8, 2, 4, 0].flatMap((shade) =>
    PROJECT_COLORS.map((color) => `${color}.${shade}`),
  ),
];
export function projectColor(value) {
  // Use the project name to choose a preferred color.
  let hash = 0;
  for (const char of value.toLowerCase())
    hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return PROJECT_COLORS[hash % PROJECT_COLORS.length];
}
export const projectColorShade = (color) =>
  PROJECT_COLORS.includes(color) ? `${color}.3` : color;
function normalizeProject(value) {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || value.trim().length > 80)
    throw new Error("Projects must be text of at most 80 characters.");
  return value.trim() || null;
}
const DAY = 86400000;
const dateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const timeFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: ZONE,
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
const hoursFormatter = new Intl.NumberFormat("en", {
  maximumFractionDigits: 2,
});
export const dateKey = (instant = Date.now()) =>
  dateFormatter.format(new Date(instant));
export const localStamp = (instant) =>
  `${dateKey(instant)} ${timeFormatter.format(new Date(instant))}`;
export function fromLocal(value) {
  const clean = value.replace("T", " ");
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(clean))
    throw new Error("Enter a valid date and time.");
  const full = clean.length === 16 ? `${clean}:00` : clean;
  const ms = Date.parse(`${full.replace(" ", "T")}-05:00`);
  if (!Number.isFinite(ms) || localStamp(ms) !== full)
    throw new Error("Enter a valid date and time.");
  return new Date(ms).toISOString();
}
export const dayStart = (date) => Date.parse(`${date}T00:00:00-05:00`);
export const addDays = (date, count) => dateKey(dayStart(date) + count * DAY);
// Split an instant range at Bogotá midnights so each piece stays within one day.
export function daySegments(start, end) {
  const segments = [];
  let from = Date.parse(start);
  const to = Date.parse(end);
  while (from < to) {
    const date = dateKey(from);
    const until = Math.min(to, dayStart(addDays(date, 1)));
    segments.push({ date, start: from, end: until });
    from = until;
  }
  return segments;
}
export const intersects = (span, start, end) =>
  Date.parse(span.start) < end && Date.parse(span.end) > start;
export const hours = (milliseconds) => Math.round(milliseconds / 900000) / 4;
export const formatHours = (value) => hoursFormatter.format(value);
export const durationLabel = (ms) => {
  const m = Math.floor(ms / 60000);
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
};
function validCalendarDate(value) {
  const instant = Date.parse(`${value}T12:00:00Z`);
  return (
    Number.isFinite(instant) &&
    new Date(instant).toISOString().slice(0, 10) === value
  );
}
export function validateSpans(spans) {
  if (!Array.isArray(spans)) throw new Error("Invalid work spans.");
  const ids = new Set();
  const normalized = spans
    .map((s) => {
      const timestamp =
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/;
      if (!s || typeof s.id !== "string" || !s.id.trim() || ids.has(s.id))
        throw new Error("Every span must have a unique ID.");
      ids.add(s.id);
      if (
        typeof s.start !== "string" ||
        typeof s.end !== "string" ||
        !timestamp.test(s.start) ||
        !timestamp.test(s.end) ||
        !Number.isFinite(Date.parse(s.start)) ||
        !Number.isFinite(Date.parse(s.end)) ||
        !validCalendarDate(s.start.slice(0, 10)) ||
        !validCalendarDate(s.end.slice(0, 10)) ||
        Date.parse(s.end) <= Date.parse(s.start)
      )
        throw new Error(
          "Every span needs valid timestamps with an end after its start.",
        );
      return {
        id: s.id,
        start: new Date(s.start).toISOString(),
        end: new Date(s.end).toISOString(),
        ...(normalizeProject(s.project)
          ? { project: normalizeProject(s.project) }
          : {}),
      };
    })
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  for (let i = 1; i < normalized.length; i++)
    if (Date.parse(normalized[i].start) < Date.parse(normalized[i - 1].end))
      throw new Error(
        "Work spans cannot overlap. Adjust the conflicting times first.",
      );
  return normalized;
}
export function validateState(value) {
  if (value?.version !== 1)
    throw new Error("This browser contains data in an unsupported format.");
  let spans = validateSpans(value.spans);
  if (value.projects !== undefined && !Array.isArray(value.projects))
    throw new Error("Invalid saved projects.");
  const projects = [];
  for (const item of value.projects || []) {
    const name = normalizeProject(item?.value);
    if (
      !name ||
      !PROJECT_COLOR_OPTIONS.includes(item?.color) ||
      projects.some(
        (project) => project.value.toLowerCase() === name.toLowerCase(),
      )
    )
      throw new Error("Invalid saved projects.");
    projects.push({ value: name, color: item.color });
  }
  // Reserve all saved colors before resolving duplicates so other projects keep theirs.
  const usedColors = new Set(projects.map((project) => project.color));
  const assignColor = (preferred) => {
    const color = usedColors.has(preferred)
      ? PROJECT_COLOR_OPTIONS.find((option) => !usedColors.has(option)) ||
        preferred
      : preferred;
    usedColors.add(color);
    return color;
  };
  const seenColors = new Set();
  for (const project of projects) {
    if (seenColors.has(project.color))
      project.color = assignColor(project.color);
    seenColors.add(project.color);
  }
  const ensureProject = (value) => {
    const name = normalizeProject(value);
    if (!name) return null;
    const existing = projects.find(
      (project) => project.value.toLowerCase() === name.toLowerCase(),
    );
    if (existing) return existing.value;
    projects.push({ value: name, color: assignColor(projectColor(name)) });
    return name;
  };
  // Older browser data and CSVs have no project fields. Imported projects become reusable options.
  spans = spans.map((span) =>
    span.project ? { ...span, project: ensureProject(span.project) } : span,
  );
  const selectedProject = ensureProject(value.selectedProject);
  if (
    value.active !== null &&
    (typeof value.active !== "string" ||
      !Number.isFinite(Date.parse(value.active)) ||
      typeof value.active !== "string")
  )
    throw new Error("The saved timer is invalid.");
  if (
    value.active &&
    spans.some((s) => Date.parse(s.end) > Date.parse(value.active))
  )
    throw new Error("Saved work overlaps the active timer.");
  return { version: 1, spans, active: value.active, projects, selectedProject };
}
export const emptyState = () => ({
  version: 1,
  spans: [],
  active: null,
  projects: [],
  selectedProject: null,
});
export function dailyTotals(spans, from, to) {
  if (!from || !to || from > to) throw new Error("Choose a valid date range.");
  if ((dayStart(to) - dayStart(from)) / DAY > 3660)
    throw new Error("Choose a range of at most 10 years.");
  const rows = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const start = dayStart(date),
      end = start + DAY;
    const ms = spans.reduce(
      (sum, s) =>
        sum +
        Math.max(
          0,
          Math.min(end, Date.parse(s.end)) -
            Math.max(start, Date.parse(s.start)),
        ),
      0,
    );
    rows.push({ date, hours: hours(ms), milliseconds: ms });
  }
  return rows;
}
export function groupedTotals(rows, mode, from, to) {
  const groups = new Map();
  for (const row of rows) {
    const weekday = new Date(dayStart(row.date)).getUTCDay();
    const key =
      mode === "week"
        ? addDays(row.date, -((weekday + 6) % 7))
        : `${row.date.slice(0, 7)}-01`;
    const naturalEnd =
      mode === "week"
        ? addDays(key, 6)
        : addDays(
            `${Number(key.slice(0, 4)) + (key.slice(5, 7) === "12" ? 1 : 0)}-${String((Number(key.slice(5, 7)) % 12) + 1).padStart(2, "0")}-01`,
            -1,
          );
    const item = groups.get(key) || {
      date: key,
      end: naturalEnd,
      hours: 0,
      partial: key < from || naturalEnd > to,
    };
    item.hours += row.hours;
    groups.set(key, item);
  }
  return [...groups.values()];
}
export function parseBackup(csv) {
  const result = Papa.parse(csv.replace(/^\uFEFF/, ""), {
    header: true,
    skipEmptyLines: "greedy",
  });
  if (
    result.errors.length ||
    !["id", "start", "end"].every((k) => result.meta.fields?.includes(k))
  )
    throw new Error("Expected a CSV with id,start,end columns.");
  return validateSpans(result.data);
}
export const exportBackup = (spans) =>
  Papa.unparse({
    fields: ["id", "start", "end", "project"],
    data: spans.map((s) => [s.id, s.start, s.end, s.project || ""]),
  });
export function planRestore(existing, imported, range = null) {
  validateSpans(imported);
  if (!range)
    return {
      spans: imported,
      removed: existing.length,
      added: imported.length,
    };
  const [from, to] = range;
  if (
    !from ||
    !to ||
    from > to ||
    !Number.isFinite(dayStart(from)) ||
    !Number.isFinite(dayStart(to))
  )
    throw new Error("Choose a valid restore range.");
  const start = dayStart(from),
    end = dayStart(addDays(to, 1));
  const kept = existing.filter((s) => !intersects(s, start, end));
  const added = imported.filter((s) => intersects(s, start, end));
  return {
    spans: validateSpans([...kept, ...added]),
    removed: existing.length - kept.length,
    added: added.length,
  };
}

// One value per Bogotá day/week/month; larger periods sum rounded daily hours.
export function activityMatrix(spans, year, mode = "day") {
  if (!Number.isInteger(year) || year < 1000 || year > 9998)
    throw new Error("Invalid activity year.");
  const from = `${year}-01-01`,
    to = `${year}-12-31`;
  const rows = dailyTotals(spans, from, to);
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  if (mode === "month") {
    const groups = groupedTotals(rows, "month", from, to);
    return {
      xLabels: months,
      yLabels: [""],
      monthLabels: [],
      cells: groups.map((r, i) => ({
        x: months[i],
        y: "",
        value: r.hours,
        start: r.date,
        end: r.end,
      })),
    };
  }
  if (mode === "week") {
    const groups = groupedTotals(rows, "week", from, to);
    const counts = Array(12).fill(0);
    const cells = groups.map((r) => {
      const start = r.date < from ? from : r.date;
      const month = Number(start.slice(5, 7)) - 1;
      return {
        x: months[month],
        y: `${++counts[month]}`,
        value: r.hours,
        start,
        end: r.end > to ? to : r.end,
      };
    });
    return {
      xLabels: months,
      yLabels: Array.from({ length: Math.max(...counts) }, (_, i) =>
        String(i + 1),
      ),
      monthLabels: [],
      cells,
    };
  }
  const weekday = new Date(dayStart(from)).getUTCDay();
  const firstMonday = addDays(from, -((weekday + 6) % 7));
  const lastWeekday = new Date(dayStart(to)).getUTCDay();
  const lastSunday = addDays(to, 6 - ((lastWeekday + 6) % 7));
  const byDate = new Map(rows.map((r) => [r.date, r.hours]));
  const xLabels = [],
    cells = [],
    monthLabels = [];
  let previousMonth = "";
  for (
    let monday = firstMonday;
    monday <= lastSunday;
    monday = addDays(monday, 7)
  ) {
    const column = xLabels.length;
    xLabels.push(monday);
    const visibleStart = monday < from ? from : monday;
    const month = visibleStart.slice(5, 7);
    if (month !== previousMonth) {
      monthLabels.push({ column, label: months[Number(month) - 1] });
      previousMonth = month;
    }
    for (let i = 0; i < 7; i++) {
      const date = addDays(monday, i);
      cells.push({
        x: monday,
        y: weekdays[i],
        value: byDate.get(date) ?? null,
        start: date,
        end: date,
      });
    }
  }
  return { xLabels, yLabels: weekdays, monthLabels, cells };
}
