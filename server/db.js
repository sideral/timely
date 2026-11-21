import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { emptyState } from "../src/domain.js";

export class RevisionConflict extends Error {}

export function openDatabase(path) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS app_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      revision INTEGER NOT NULL,
      active TEXT,
      selected_project TEXT
    );
    INSERT OR IGNORE INTO app_state (id, revision) VALUES (1, 0);
    CREATE TABLE IF NOT EXISTS projects (
      value TEXT PRIMARY KEY,
      color TEXT NOT NULL,
      position INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS spans (
      id TEXT PRIMARY KEY,
      start_at TEXT NOT NULL,
      end_at TEXT NOT NULL,
      project TEXT REFERENCES projects(value),
      CHECK (end_at > start_at)
    );
    CREATE INDEX IF NOT EXISTS spans_start_at ON spans(start_at);
  `);

  const meta = db.prepare(
    "SELECT revision, active, selected_project FROM app_state WHERE id = 1",
  );
  const allProjects = db.prepare(
    "SELECT value, color FROM projects ORDER BY position",
  );
  const allSpans = db.prepare(
    "SELECT id, start_at, end_at, project FROM spans ORDER BY start_at",
  );
  const insertProject = db.prepare(
    "INSERT INTO projects (value, color, position) VALUES (?, ?, ?)",
  );
  const insertSpan = db.prepare(
    "INSERT INTO spans (id, start_at, end_at, project) VALUES (?, ?, ?, ?)",
  );
  const updateMeta = db.prepare(
    "UPDATE app_state SET revision = ?, active = ?, selected_project = ? WHERE id = 1",
  );

  function read() {
    const row = meta.get();
    return {
      revision: row.revision,
      state: {
        ...emptyState(),
        active: row.active,
        selectedProject: row.selected_project,
        projects: allProjects.all().map((p) => ({
          value: p.value,
          color: p.color,
        })),
        spans: allSpans.all().map((s) => ({
          id: s.id,
          start: s.start_at,
          end: s.end_at,
          ...(s.project ? { project: s.project } : {}),
        })),
      },
    };
  }

  // Replaces the saved state only if the caller saw the latest revision.
  function write(expectedRevision, state) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const { revision } = meta.get();
      if (revision !== expectedRevision) throw new RevisionConflict();
      db.exec("DELETE FROM spans; DELETE FROM projects;");
      state.projects.forEach((p, i) => insertProject.run(p.value, p.color, i));
      for (const s of state.spans)
        insertSpan.run(s.id, s.start, s.end, s.project ?? null);
      updateMeta.run(revision + 1, state.active, state.selectedProject);
      db.exec("COMMIT");
      return revision + 1;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  return { read, write, close: () => db.close() };
}
