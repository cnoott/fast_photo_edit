import type { Database } from "bun:sqlite";

type DB = Database;

export interface ProjectState {
  projectId: number;
  lastImageId: number | null;
  lastOffset: number;
  indexId: number;
  rootPath: string | null;
}

export function getProjectState(db: DB, projectId: number): ProjectState {
  const row = db
    .query(
      `SELECT ps.last_image_id as lastImageId, ps.last_offset as lastOffset, p.index_id as indexId, idx.root_path as rootPath
       FROM project_state ps
       LEFT JOIN projects p ON p.id = ps.project_id
       LEFT JOIN indexes idx ON idx.id = p.index_id
       WHERE ps.project_id = $id`,
    )
    .get({ id: projectId }) as
    | { lastImageId: number | null; lastOffset: number | null; indexId: number; rootPath: string | null }
    | undefined;
  return {
    projectId,
    lastImageId: row?.lastImageId ?? null,
    lastOffset: row?.lastOffset ?? 0,
    indexId: row?.indexId ?? 1,
    rootPath: row?.rootPath ?? null,
  };
}

export function setProjectState(
  db: DB,
  projectId: number,
  state: { lastImageId?: number | null; lastOffset?: number },
) {
  const row = getProjectState(db, projectId);
  const nextLastImageId =
    state.lastImageId !== undefined ? state.lastImageId : row.lastImageId;
  const nextOffset = state.lastOffset !== undefined ? state.lastOffset : row.lastOffset;

  db.query(
    `INSERT INTO project_state (project_id, last_image_id, last_offset)
     VALUES ($id, $lastImageId, $lastOffset)
     ON CONFLICT(project_id) DO UPDATE SET
       last_image_id = $lastImageId,
       last_offset = $lastOffset`,
  ).run({
    id: projectId,
    lastImageId: nextLastImageId,
    lastOffset: nextOffset,
  });
}
