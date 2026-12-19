import React, { useEffect, useMemo, useRef } from "react";
import { ProjectSelect } from "./ProjectSelect.jsx";
import {
  Button,
  ActionIcon,
  Modal,
  Group,
  Stack,
  Text,
  Alert,
  SegmentedControl,
  FileButton,
  Switch,
  ScrollArea,
} from "@mantine/core";
import {
  DatePickerInput,
  DateTimePicker,
  YearPickerInput,
} from "@mantine/dates";
import { useElementSize } from "@mantine/hooks";
import { MatrixChart } from "@mantine/charts";
import { Schedule, MobileMonthView } from "@mantine/schedule";
import {
  Play,
  Square,
  CalendarDays,
  Plus,
  ChevronLeft,
  ChevronRight,
  Download,
  LogOut,
  Upload,
  Trash2,
} from "lucide-react";
import {
  activityMatrix,
  ZONE,
  localStamp,
  fromLocal,
  dayStart,
  formatHours,
  durationLabel,
} from "./domain.js";

const niceDate = (
  date,
  opts = { day: "numeric", month: "short", year: "numeric" },
) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, ...opts }).format(
    new Date(dayStart(date)),
  );

export function TimerScreen({
  slides,
  data,
  initial,
  digits,
  startTimer,
  stopTimer,
  selectProject,
  createProject,
}) {
  return (
    <section
      className="slide timer-slide"
      data-slide="0"
      id="timer"
      aria-label="Timer"
      ref={(el) => (slides.current[0] = el)}
    >
      <div className="timer-content">
        <ActionIcon
          className={`timer-toggle ${data.active ? "is-running" : ""}`}
          radius="50%"
          aria-label={data.active ? "Stop timer" : "Start timer"}
          disabled={!!initial.error}
          onClick={data.active ? stopTimer : startTimer}
        >
          {data.active ? (
            <Square size={28} fill="currentColor" strokeWidth={0} />
          ) : (
            <Play size={30} fill="currentColor" strokeWidth={0} />
          )}
        </ActionIcon>
        <div className="timer-clock">
          <div
            className="clock"
            role="timer"
            aria-label={`${digits[0]} hours ${digits[1]} minutes ${digits[2]} seconds`}
          >
            <span>{digits[0]}</span>
            <b>:</b>
            <span>{digits[1]}</span>
            <b>:</b>
            <span className="clock-seconds">{digits[2]}</span>
          </div>
          <div className="timer-project">
            <ProjectSelect
              projects={data.projects}
              value={data.selectedProject}
              onChange={selectProject}
              onCreate={createProject}
              disabled={!!initial.error}
            />
          </div>
        </div>
      </div>
    </section>
  );
}

export function CalendarScreen({
  slides,
  openEditor,
  calendarDate,
  setCalendarDate,
  navCalendar,
  view,
  setView,
  today,
  mobile,
  events,
  data,
  updateSpan,
  timeViewProps,
  setError,
}) {
  const { ref, height } = useElementSize();
  const editEvent = (event) => {
    const id = event.payload?.spanId ?? event.id;
    const span = data.spans.find((s) => s.id === id);
    if (span) openEditor(span);
  };
  // The running timer and pieces of spans crossing midnight are edited in the form.
  const movable = (event) =>
    event.payload?.spanId !== -1 && !event.payload?.split;
  const weekHeaderHeight = 48;
  // Mantine sizes a full hour. Reserve the weekday header and borders,
  // then fit all 24 hours into the available calendar height.
  const timeGridHeight = Math.max(1, height - 2);
  const slotHeight = Math.max(
    1,
    Math.floor(
      (timeGridHeight - 2 - (view === "week" ? weekHeaderHeight : 0)) / 24,
    ),
  );
  const compactTimeProps = {
    ...timeViewProps,
    slotHeight,
    slotLabelInterval: slotHeight < 12 ? 240 : slotHeight < 24 ? 120 : 60,
    withSubHourGridLines: false,
    scrollAreaProps: { h: timeGridHeight },
  };
  const weekProps = {
    ...compactTimeProps,
    firstDayOfWeek: 1,
    styles: {
      weekView: {
        "--week-view-week-day-height": `${weekHeaderHeight}px`,
        // All seven days must fit a phone without sideways scrolling.
        ...(mobile
          ? {
              "--week-view-min-slot-width": "0px",
              "--week-view-slots-label-width": "36px",
            }
          : {}),
      },
    },
  };
  return (
    <section
      className="slide calendar-slide"
      data-slide="1"
      id="calendar"
      aria-label="Calendar"
      ref={(el) => (slides.current[1] = el)}
    >
      <div className="calendar-toolbar">
        <Group gap="xs" className="calendar-navigation">
          <ActionIcon
            variant="subtle"
            color="gray"
            aria-label="Previous calendar period"
            onClick={() => navCalendar(-1)}
          >
            <ChevronLeft size={19} />
          </ActionIcon>
          <ActionIcon
            variant="subtle"
            color="gray"
            aria-label="Next calendar period"
            onClick={() => navCalendar(1)}
          >
            <ChevronRight size={19} />
          </ActionIcon>
          <DatePickerInput
            aria-label="Calendar date"
            value={calendarDate}
            onChange={(v) => v && setCalendarDate(v)}
            valueFormat={view === "day" ? "DD MMM YYYY" : "MMM YYYY"}
            variant="unstyled"
            className="calendar-date"
            dropdownType={mobile ? "modal" : "popover"}
          />
          <Button
            variant="default"
            size="xs"
            onClick={() => setCalendarDate(today)}
          >
            Today
          </Button>
        </Group>
        <Group gap="xs" className="calendar-actions">
          <SegmentedControl
            aria-label="Calendar view"
            value={view}
            onChange={setView}
            data={[
              { label: "Day", value: "day" },
              { label: "Week", value: "week" },
              { label: "Month", value: "month" },
            ]}
          />
          <ActionIcon
            variant="light"
            size={36}
            aria-label="Add time"
            onClick={() => openEditor()}
          >
            <Plus size={20} />
          </ActionIcon>
        </Group>
      </div>
      <div className="calendar-body" ref={ref}>
        {mobile && view === "month" ? (
          <MobileMonthView
            date={calendarDate}
            selectedDate={calendarDate}
            events={events}
            firstDayOfWeek={1}
            highlightToday={false}
            renderHeader={() => null}
            onDayClick={(date) => {
              setCalendarDate(date);
              setView("day");
            }}
            onEventClick={editEvent}
          />
        ) : (
          <Schedule
            date={calendarDate}
            onDateChange={setCalendarDate}
            view={view}
            onViewChange={setView}
            events={events}
            withEventsDragAndDrop
            canDragEvent={movable}
            canResizeEvent={movable}
            withEventResize
            withDragSlotSelect
            preventEventOverlap
            onEventDrop={updateSpan}
            onEventResize={updateSpan}
            onEventPlacementRejected={() =>
              setError("That time overlaps an existing work span.")
            }
            onSlotDragEnd={(start, end) => openEditor(null, start, end)}
            onTimeSlotClick={({ slotStart, slotEnd }) =>
              openEditor(null, slotStart, slotEnd)
            }
            onDayClick={(date) => {
              setCalendarDate(date);
              setView("day");
            }}
            onEventClick={editEvent}
            dayViewProps={compactTimeProps}
            weekViewProps={weekProps}
            monthViewProps={{
              withHeader: false,
              firstDayOfWeek: 1,
              highlightToday: false,
              maxEventsPerDay: height < 600 ? 1 : 2,
              scrollAreaProps: { h: height },
              styles: {
                monthViewDay: { height: Math.max(64, (height - 38) / 6) },
              },
            }}
          />
        )}
      </div>
    </section>
  );
}

export function ReportsScreen({
  slides,
  spans,
  reportYear,
  setReportYear,
  reportView,
  setReportView,
  download,
  readFile,
  today,
}) {
  const { ref, width } = useElementSize();
  const chartViewport = useRef(null);
  const matrix = useMemo(
    () => activityMatrix(spans, reportYear, reportView),
    [spans, reportYear, reportView],
  );
  // The daily grid is wider than a phone, so open it at the current week.
  useEffect(() => {
    const viewport = chartViewport.current;
    if (!viewport || !width) return;
    const cell = viewport.querySelector(
      `.mantine-MatrixChart-cell[data-start="${today}"]`,
    );
    if (!cell) return;
    const offset =
      cell.getBoundingClientRect().left -
      viewport.getBoundingClientRect().left +
      viewport.scrollLeft;
    viewport.scrollLeft = offset - viewport.clientWidth / 2;
  }, [reportView, reportYear, today, width]);
  const gap = 3,
    yWidth = reportView === "day" ? 38 : reportView === "week" ? 18 : 0;
  const cellSize = Math.max(
    reportView === "day" ? 12 : 20,
    Math.min(
      reportView === "day" ? 18 : 44,
      Math.floor((width - yWidth) / matrix.xLabels.length - gap),
    ),
  );
  const describe = (cell) =>
    cell.start && cell.value !== null
      ? `${niceDate(cell.start)}${cell.start !== cell.end ? ` – ${niceDate(cell.end)}` : ""} · ${formatHours(cell.value)} h`
      : null;
  return (
    <section
      className="slide reports-slide"
      data-slide="2"
      id="reports"
      aria-label="Reports"
      ref={(el) => (slides.current[2] = el)}
    >
      <div className="activity-card">
        <div className="reports-toolbar">
          <SegmentedControl
            aria-label="Report period"
            value={reportView}
            onChange={setReportView}
            data={[
              { label: "Daily", value: "day" },
              { label: "Weekly", value: "week" },
              { label: "Monthly", value: "month" },
            ]}
          />
          <YearPickerInput
            aria-label="Activity year"
            value={`${reportYear}-01-01`}
            onChange={(value) =>
              value && setReportYear(Number(value.slice(0, 4)))
            }
            valueFormat="YYYY"
            minDate="1000-01-01"
            maxDate="9998-12-31"
            className="activity-year"
            variant="unstyled"
          />
        </div>
        <div className="activity-chart-container" ref={ref}>
          <ScrollArea
            type="auto"
            offsetScrollbars="x"
            scrollbarSize={4}
            viewportRef={chartViewport}
          >
            <div
              className="activity-matrix"
              style={{
                width: yWidth + matrix.xLabels.length * (cellSize + gap) - gap,
              }}
            >
              <MatrixChart
                aria-label={`${reportView === "day" ? "Daily" : reportView === "week" ? "Weekly" : "Monthly"} worked hours, ${reportYear}`}
                data={matrix.cells}
                xLabels={matrix.xLabels}
                yLabels={matrix.yLabels}
                withYLabels={reportView !== "month"}
                withXLabels={false}
                xLabelsPosition="top"
                xLabelsRotation={0}
                xLabelsHeight={26}
                yLabelsWidth={yWidth}
                cellSize={cellSize}
                gap={gap}
                cellRadius={3}
                fontSize={11}
                domain={[
                  0,
                  reportView === "day" ? 8 : reportView === "week" ? 40 : 160,
                ]}
                colors={["#254e36", "#337247", "#4b9b60", "#8bc79b"]}
                emptyColor="#252b27"
                withTooltip
                getTooltipLabel={describe}
                getCellProps={(cell) => ({
                  "aria-label": describe(cell) || undefined,
                  "data-start": cell.start,
                  "data-end": cell.end,
                  "data-hours": cell.value,
                  ...(cell.value === 0
                    ? { fill: "#252b27" }
                    : cell.value === null
                      ? { fill: "transparent" }
                      : {}),
                  tabIndex: cell.value !== null ? 0 : undefined,
                  children:
                    cell.value !== null ? (
                      <title>{describe(cell)}</title>
                    ) : undefined,
                })}
              />
            </div>
          </ScrollArea>
        </div>
      </div>
      <Group className="backup-actions" gap="xs" justify="flex-end">
        <Button
          variant="default"
          leftSection={<Download size={16} />}
          onClick={download}
        >
          Export CSV
        </Button>
        <FileButton onChange={readFile} accept=".csv,text/csv">
          {(props) => (
            <Button
              {...props}
              variant="light"
              leftSection={<Upload size={16} />}
            >
              Restore backup
            </Button>
          )}
        </FileButton>
        <form method="post" action="/logout" className="sign-out">
          <Button
            type="submit"
            variant="subtle"
            color="gray"
            leftSection={<LogOut size={16} />}
          >
            Sign out
          </Button>
        </form>
      </Group>
    </section>
  );
}
export function WorkEditor({
  mobile,
  editor,
  setEditor,
  saveEditor,
  formError,
  deletePending,
  setDeletePending,
  commit,
  notify,
  projects,
  createProject,
}) {
  return (
    <Modal
      opened={!!editor}
      onClose={() => setEditor(null)}
      title={editor?.id ? "Edit worked time" : "Add time"}
      centered
      size="md"
      fullScreen={mobile}
      transitionProps={mobile ? { duration: 0 } : undefined}
    >
      <form onSubmit={saveEditor}>
        <Stack gap="md">
          <ProjectSelect
            projects={projects}
            value={editor?.project || null}
            onChange={(project) => setEditor((s) => ({ ...s, project }))}
            onCreate={createProject}
            withLabel
          />
          <DateTimePicker
            label="Start (Bogotá)"
            required
            value={editor?.start || null}
            onChange={(value) => setEditor((s) => ({ ...s, start: value }))}
            dropdownType={mobile ? "modal" : "popover"}
            valueFormat="DD/MM/YYYY HH:mm"
            timePickerProps={{ format: "24h" }}
          />
          <DateTimePicker
            label="End (Bogotá)"
            required
            value={editor?.end || null}
            onChange={(value) => setEditor((s) => ({ ...s, end: value }))}
            dropdownType={mobile ? "modal" : "popover"}
            valueFormat="DD/MM/YYYY HH:mm"
            timePickerProps={{ format: "24h" }}
          />
          {editor?.start && editor?.end && (
            <Text size="sm" c="dimmed">
              Duration:{" "}
              {(() => {
                try {
                  return durationLabel(
                    Math.max(
                      0,
                      Date.parse(fromLocal(editor.end)) -
                        Date.parse(fromLocal(editor.start)),
                    ),
                  );
                } catch {
                  return "—";
                }
              })()}
            </Text>
          )}
          {formError && <Alert color="red">{formError}</Alert>}
          {deletePending ? (
            <Alert color="red" title="Delete this work span?">
              <Text size="sm" mb="sm">
                This also removes its time from your reports.
              </Text>
              <Group>
                <Button
                  color="red"
                  size="xs"
                  onClick={() => {
                    if (
                      commit((s) => ({
                        ...s,
                        spans: s.spans.filter((span) => span.id !== editor.id),
                      }))
                    ) {
                      setEditor(null);
                      notify("Work span deleted.");
                    }
                  }}
                >
                  Delete span
                </Button>
                <Button
                  variant="default"
                  size="xs"
                  onClick={() => setDeletePending(false)}
                >
                  Keep it
                </Button>
              </Group>
            </Alert>
          ) : (
            <Group justify="space-between">
              {editor?.id ? (
                <Button
                  variant="subtle"
                  color="red"
                  leftSection={<Trash2 size={16} />}
                  onClick={() => setDeletePending(true)}
                >
                  Delete
                </Button>
              ) : (
                <span />
              )}
              <Group>
                <Button variant="default" onClick={() => setEditor(null)}>
                  Cancel
                </Button>
                <Button type="submit">Save time</Button>
              </Group>
            </Group>
          )}
        </Stack>
      </form>
    </Modal>
  );
}

export function RestoreDialog({
  mobile,
  backup,
  setBackup,
  partial,
  setPartial,
  restoreRange,
  setRestoreRange,
  restorePlan,
  restoreError,
  restore,
}) {
  return (
    <Modal
      opened={!!backup}
      onClose={() => setBackup(null)}
      title="Restore backup"
      centered
      size="md"
      fullScreen={mobile}
      transitionProps={mobile ? { duration: 0 } : undefined}
    >
      <Stack>
        <Text size="sm" c="dimmed">
          {backup?.name} · {backup?.count} validated spans
        </Text>
        <Switch
          label="Restore only a chosen date range"
          checked={partial}
          onChange={(e) => setPartial(e.currentTarget.checked)}
        />
        {partial && (
          <DatePickerInput
            type="range"
            allowSingleDateInRange
            label="Dates to replace (Bogotá)"
            value={restoreRange}
            onChange={setRestoreRange}
            dropdownType={mobile ? "modal" : "popover"}
            valueFormat="DD MMM YYYY"
          />
        )}
        <Alert
          color={restorePlan?.error ? "red" : "orange"}
          title={
            restorePlan?.error
              ? "Cannot restore this range"
              : "Review replacement"
          }
        >
          {restorePlan?.error ||
            `${restorePlan?.removed || 0} existing spans will be removed and ${restorePlan?.added || 0} spans imported. ${partial ? "Whole spans intersecting these dates are included; all other spans are kept." : "All saved spans will be replaced."} Any running timer will be discarded.`}
        </Alert>
        {restoreError && <Alert color="red">{restoreError}</Alert>}
        <Text size="xs" c="dimmed">
          Export a CSV first if you want to keep a copy of the current data.
        </Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={() => setBackup(null)}>
            Cancel
          </Button>
          <Button
            color="forest"
            disabled={!restorePlan || !!restorePlan.error}
            onClick={restore}
          >
            Confirm replacement
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
