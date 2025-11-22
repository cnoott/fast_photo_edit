import type { Database } from "bun:sqlite";

type DB = Database;

export interface ProjectSettings {
  projectId: number;
  exportPath: string | null;
}

export function getProjectSettings(db: DB, projectId: number): ProjectSettings {
  const row = db
    .query("SELECT export_path as exportPath FROM project_settings WHERE project_id = $id")
    .get({ id: projectId }) as { exportPath: string | null } | undefined;
  return { projectId, exportPath: row?.exportPath ?? null };
}

export function setProjectSettings(db: DB, projectId: number, settings: { exportPath?: string | null }) {
  db.query(
    `INSERT INTO project_settings (project_id, export_path)
     VALUES ($id, $exportPath)
     ON CONFLICT(project_id) DO UPDATE SET export_path = $exportPath`,
  ).run({
    id: projectId,
    exportPath: settings.exportPath ?? null,
  });
}
