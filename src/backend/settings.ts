import type { Database } from "bun:sqlite";

type DB = Database;

export interface ProjectSettings {
  projectId: number;
  exportPath: string | null;
  indexId: number;
  rootPath: string | null;
}

export function getProjectSettings(db: DB, projectId: number): ProjectSettings {
  const row = db
    .query(
      `
      SELECT
        ps.export_path as exportPath,
        p.index_id as indexId,
        idx.root_path as rootPath
      FROM projects p
      LEFT JOIN project_settings ps ON ps.project_id = p.id
      LEFT JOIN indexes idx ON idx.id = p.index_id
      WHERE p.id = $id
      `,
    )
    .get({ id: projectId }) as { exportPath: string | null; indexId: number; rootPath: string | null } | undefined;
  return {
    projectId,
    exportPath: row?.exportPath ?? null,
    indexId: row?.indexId ?? 1,
    rootPath: row?.rootPath ?? null,
  };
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
