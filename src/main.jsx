import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createRoot } from "react-dom/client";
import { MantineProvider, createTheme, Button, Alert } from "@mantine/core";
import { DatesProvider } from "@mantine/dates";
import { useMediaQuery } from "@mantine/hooks";
import {
  BarChart3,
  CalendarDays,
  Check,
  CloudOff,
  LoaderCircle,
  Timer,
} from "lucide-react";
import dayjs from "dayjs";
import "@mantine/core/styles.css";
import "@mantine/dates/styles.css";
import "@mantine/schedule/styles.css";
import "@mantine/charts/styles.css";
import "./style.css";
import {
  dateKey,
  daySegments,
  durationLabel,
  localStamp,
  fromLocal,
  validateState,
  projectColor,
  projectColorShade,
} from "./domain";

const theme = createTheme({
  primaryColor: "forest",
  colors: {
    forest: [
      "#eef5f0",
      "#dbe9de",
      "#b6d1bf",
      "#8eb9a0",
      "#6ba485",
      "#528f70",
      "#3e795c",
      "#32634d",
      "#28533f",
      "#1c4331",
    ],
  },
  fontFamily: "ui-sans-serif, system-ui, sans-serif",
  defaultRadius: "md",
  headings: { fontFamily: "inherit", fontWeight: "500" },
  components: { Button: Button.extend({ defaultProps: { fw: 500 } }) },
});
const monthRange = () => {
  const today = dateKey();
  const start = today.slice(0, 7) + "-01";
  return [start, dayjs(start).endOf("month").format("YYYY-MM-DD")];
};
import {
  TimerScreen,
  CalendarScreen,
  ReportsScreen,
  WorkEditor,
  RestoreDialog,
} from "./screens.jsx";
import { createStore } from "./store.js";

const store = createStore();
const started = store.start();
const TABS = [
  { value: "timer", label: "Timer", Icon: Timer },
  { value: "calendar", label: "Calendar", Icon: CalendarDays },
  { value: "reports", label: "Reports", Icon: BarChart3 },
];

function Boot() {
  const [phase, setPhase] = useState("loading");
  useEffect(() => {
    started.then(
      () => setPhase("ready"),
      () => setPhase("failed"),
    );
  }, []);
  if (phase === "ready") return <App />;
  return (
    <div className="boot-screen" role="status">
      {phase === "loading" ? (
        "Loading…"
      ) : (
        <>
          <span>Timely could not reach the server.</span>
          <Button variant="default" onClick={() => location.reload()}>
            Try again
          </Button>
        </>
      )}
    </div>
  );
}

function SyncStatus({ status }) {
  if (status !== "saving" && status !== "offline") return null;
  const offline = status === "offline";
  return (
    <div className={`sync-status ${offline ? "is-offline" : ""}`} role="status">
      {offline ? (
        <CloudOff size={14} />
      ) : (
        <LoaderCircle size={14} className="sync-spin" />
      )}
      {offline ? "Offline, will retry" : "Saving"}
    </div>
  );
}

function App() {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const data = snapshot.state;
  const [localError, setError] = useState(null);
  const error = localError || snapshot.error;
  const [now, setNow] = useState(Date.now());
  const slides = useRef([]);
  const mobile = useMediaQuery("(max-width: 700px)");
  const [tab, setTab] = useState("timer");
  const [view, setView] = useState("week");
  const [calendarDate, setCalendarDate] = useState(dateKey);
  const [editor, setEditor] = useState(null);
  const [formError, setFormError] = useState(null);
  const [deletePending, setDeletePending] = useState(false);
  const [reportYear, setReportYear] = useState(() =>
    Number(dateKey().slice(0, 4)),
  );
  const [reportView, setReportView] = useState("day");
  const [backup, setBackup] = useState(null);
  const [partial, setPartial] = useState(false);
  const [restoreRange, setRestoreRange] = useState(monthRange);
  const [restoreError, setRestoreError] = useState(null);
  const [toast, setToast] = useState(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const refresh = () => {
      tick();
      if (document.visibilityState === "visible") store.refresh();
    };
    const id = setInterval(tick, 1000);
    const poll = setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(id);
      clearInterval(poll);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(id);
  }, [toast]);
  const notify = (message) => setToast(message);
  function commit(change) {
    try {
      store.commit(validateState(change(store.getSnapshot().state)));
      setError(null);
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    }
  }
  const elapsed = data.active ? Math.max(0, now - Date.parse(data.active)) : 0;
  const seconds = Math.floor(elapsed / 1000);
  const digits = [
    Math.floor(seconds / 3600),
    Math.floor(seconds / 60) % 60,
    seconds % 60,
  ].map((n) => String(n).padStart(2, "0"));
  const clockTitle = `${digits.join(":")} · Timely`;
  useEffect(() => {
    document.title = clockTitle;
  }, [clockTitle]);
  const today = dateKey(now);
  function selectProject(selectedProject) {
    commit((s) => ({ ...s, selectedProject }));
  }
  function createProject(value) {
    let name = null;
    const saved = commit((s) => {
      name =
        s.projects.find(
          (project) => project.value.toLowerCase() === value.toLowerCase(),
        )?.value || value;
      return {
        ...s,
        projects: s.projects.some((project) => project.value === name)
          ? s.projects
          : [...s.projects, { value: name, color: projectColor(name) }],
      };
    });
    return saved ? name : null;
  }
  function startTimer() {
    commit((s) => {
      if (s.active) return s;
      const active = new Date().toISOString();
      if (s.spans.some((e) => Date.parse(e.end) > Date.parse(active)))
        throw new Error(
          "Remove or adjust future work spans before starting the timer.",
        );
      return { ...s, active };
    });
  }
  function stopTimer() {
    commit((s) => {
      if (!s.active) return s;
      const end = new Date().toISOString();
      if (end <= s.active)
        throw new Error(
          "The clock is earlier than the timer start. Check your device time.",
        );
      return {
        ...s,
        active: null,
        spans: [
          ...s.spans,
          {
            id: crypto.randomUUID(),
            start: s.active,
            end,
            ...(s.selectedProject ? { project: s.selectedProject } : {}),
          },
        ],
      };
    });
  }
  function openEditor(span = null, start = null, end = null) {
    setFormError(null);
    setDeletePending(false);
    setEditor(
      span
        ? {
            id: span.id,
            start: localStamp(span.start),
            end: localStamp(span.end),
            project: span.project || null,
          }
        : {
            id: null,
            start: start || `${calendarDate} 09:00:00`,
            end: end || `${calendarDate} 10:00:00`,
            project: data.selectedProject,
          },
    );
  }
  function saveEditor(e) {
    e.preventDefault();
    try {
      const span = {
        id: editor.id || crypto.randomUUID(),
        start: fromLocal(editor.start || ""),
        end: fromLocal(editor.end || ""),
        ...(editor.project ? { project: editor.project } : {}),
      };
      if (
        commit((s) => ({
          ...s,
          spans: [...s.spans.filter((item) => item.id !== span.id), span],
        }))
      ) {
        setEditor(null);
        notify("Saved.");
      } else
        setFormError(
          "Could not save. Check the message at the top of the screen.",
        );
    } catch (e) {
      setFormError(e.message);
    }
  }
  function updateSpan({ eventId, newStart, newEnd }) {
    try {
      const start = fromLocal(newStart),
        end = fromLocal(newEnd);
      commit((s) => ({
        ...s,
        spans: s.spans.map((e) =>
          e.id === eventId ? { ...e, start, end } : e,
        ),
      }));
    } catch (e) {
      setError(e.message);
    }
  }
  // Keep one preview of the running session, advancing in full elapsed minutes.
  // Its persisted start is the source of truth, including after sleep/reload.
  const activeMinuteEnd =
    data.active && elapsed >= 60000
      ? new Date(
          Date.parse(data.active) + Math.floor(elapsed / 60000) * 60000,
        ).toISOString()
      : null;
  const events = useMemo(() => {
    const colors = new Map(
      data.projects.map((project) => [project.value, project.color]),
    );
    const colorFor = (project) =>
      projectColorShade(colors.get(project) || projectColor(project));
    // Phone week columns are narrow, so show durations as 4:00.
    const compact = mobile && view === "week";
    const label = (ms) =>
      compact
        ? durationLabel(ms).replace("h ", ":").replace("m", "")
        : durationLabel(ms);
    const separator = compact ? " " : " · ";
    // Mantine only draws same-day events on the time grid and moves anything
    // crossing midnight to the hidden all-day row. Show one piece per Bogotá
    // day instead, each labelled with that day's share of the span.
    const toEvents = (id, start, end, suffix, rest) => {
      const parts = daySegments(start, end);
      return parts.map((part) => ({
        id: parts.length > 1 ? `${id}/${part.date}` : id,
        start: localStamp(part.start),
        // A full 00:00–24:00 piece counts as all-day in Mantine, so end it
        // just before midnight to keep it on the grid.
        end:
          part.end - part.start >= 86400000
            ? `${part.date} 23:59:59.999`
            : localStamp(part.end),
        title: `${label(part.end - part.start)}${suffix}`,
        payload: { spanId: id, split: parts.length > 1 },
        ...rest,
      }));
    };
    const saved = data.spans.flatMap((s) =>
      toEvents(
        s.id,
        s.start,
        s.end,
        s.project ? `${separator}${s.project}` : "",
        {
          color: s.project ? colorFor(s.project) : "forest.3",
          variant: "filled",
        },
      ),
    );
    if (activeMinuteEnd)
      saved.push(
        ...toEvents(
          -1,
          data.active,
          activeMinuteEnd,
          `${separator}Running${data.selectedProject ? `${separator}${data.selectedProject}` : ""}`,
          {
            color: data.selectedProject
              ? colorFor(data.selectedProject)
              : "teal",
            variant: data.selectedProject ? "filled" : "light",
          },
        ),
      );
    return saved;
  }, [
    data.spans,
    data.active,
    data.projects,
    data.selectedProject,
    activeMinuteEnd,
    mobile,
    view,
  ]);
  const [restorePlan, setRestorePlan] = useState(null);
  useEffect(() => {
    setRestorePlan(null);
    if (!backup) return;
    let current = true;
    store.previewRestore(backup.csv, partial ? restoreRange : null).then(
      (plan) => current && setRestorePlan(plan),
      (e) => current && setRestorePlan({ error: e.message }),
    );
    return () => {
      current = false;
    };
  }, [backup, partial, restoreRange]);
  async function download() {
    try {
      await store.settle();
      const a = document.createElement("a");
      a.href = "/api/backup.csv";
      a.download = `timely-backup-${today}.csv`;
      a.click();
      notify("CSV exported.");
    } catch (e) {
      setError(e.message);
    }
  }
  async function readFile(file) {
    if (!file) return;
    try {
      if (file.size > 10 * 1024 * 1024)
        throw new Error("Choose a CSV smaller than 10 MB.");
      const csv = await file.text();
      const { count } = await store.previewRestore(csv, null);
      setBackup({ name: file.name, csv, count });
      setRestoreError(null);
      setPartial(false);
    } catch (e) {
      setError(e.message);
    }
  }
  async function restore() {
    if (!backup || !restorePlan || restorePlan.error) return;
    try {
      await store.restore(backup.csv, partial ? restoreRange : null);
      setBackup(null);
      notify("Restored.");
    } catch (e) {
      setRestoreError(`${e.message} Your saved data was preserved.`);
    }
  }
  const timeViewProps = {
    withHeader: false,
    intervalMinutes: 15,
    eventDragInterval: 15,
    eventResizeInterval: 15,
    withAllDaySlot: false,
    withAllDaySlots: false,
    getCurrentTime: () => localStamp(Date.now()),
  };
  const navCalendar = (direction) =>
    setCalendarDate(
      dayjs(calendarDate)
        .add(
          direction,
          view === "month" ? "month" : view === "week" ? "week" : "day",
        )
        .format("YYYY-MM-DD"),
    );
  return (
    <>
      {error && (
        <Alert
          className="global-alert"
          color="red"
          title="Could not complete that action"
          withCloseButton
          onClose={() => {
            setError(null);
            store.dismissError();
          }}
        >
          {error}
        </Alert>
      )}
      {snapshot.conflict && (
        <Alert
          className="global-alert"
          color="orange"
          title="Changed on another device"
        >
          This device has unsaved changes, and the server has newer ones.
          Choose which copy to keep. The other copy will be replaced.
          <div className="conflict-actions">
            <Button
              size="xs"
              variant="default"
              onClick={() => store.resolveConflict("server")}
            >
              Use server copy
            </Button>
            <Button size="xs" onClick={() => store.resolveConflict("local")}>
              Keep this device
            </Button>
          </div>
        </Alert>
      )}
      <SyncStatus status={snapshot.status} />
      {toast && (
        <div className="toast" role="status">
          <Check size={16} />
          {toast}
        </div>
      )}
      <main data-tab={tab}>
        <TimerScreen
          slides={slides}
          data={data}
          initial={{ error: snapshot.conflict }}
          digits={digits}
          startTimer={startTimer}
          stopTimer={stopTimer}
          selectProject={selectProject}
          createProject={createProject}
        />
        <CalendarScreen
          slides={slides}
          openEditor={openEditor}
          calendarDate={calendarDate}
          setCalendarDate={setCalendarDate}
          navCalendar={navCalendar}
          view={view}
          setView={setView}
          today={today}
          mobile={mobile}
          events={events}
          data={data}
          updateSpan={updateSpan}
          timeViewProps={timeViewProps}
          setError={setError}
        />
        <ReportsScreen
          slides={slides}
          spans={data.spans}
          reportYear={reportYear}
          setReportYear={setReportYear}
          reportView={reportView}
          setReportView={setReportView}
          download={download}
          readFile={readFile}
          today={today}
        />
      </main>
      <nav className="tab-bar" aria-label="Screens">
        {TABS.map(({ value, label, Icon }) => (
          <button
            key={value}
            type="button"
            aria-current={tab === value ? "page" : undefined}
            onClick={() => setTab(value)}
          >
            <Icon size={22} />
            <span>{label}</span>
            {value === "timer" && data.active && (
              <i className="tab-running" aria-label="Timer running" />
            )}
          </button>
        ))}
      </nav>
      <WorkEditor
        mobile={mobile}
        editor={editor}
        setEditor={setEditor}
        saveEditor={saveEditor}
        formError={formError}
        deletePending={deletePending}
        setDeletePending={setDeletePending}
        commit={commit}
        notify={notify}
        projects={data.projects}
        createProject={createProject}
      />
      <RestoreDialog
        mobile={mobile}
        backup={backup}
        setBackup={setBackup}
        partial={partial}
        setPartial={setPartial}
        restoreRange={restoreRange}
        setRestoreRange={setRestoreRange}
        restorePlan={restorePlan}
        restoreError={restoreError}
        restore={restore}
      />
    </>
  );
}
createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <MantineProvider theme={theme} forceColorScheme="dark">
      <DatesProvider settings={{ firstDayOfWeek: 1, locale: "en" }}>
        <Boot />
      </DatesProvider>
    </MantineProvider>
  </React.StrictMode>,
);
