import type { Database } from "bun:sqlite";

type DB = Database;

export interface ProjectState {
  projectId: number;
  lastImageId: number | null;
  lastOffset: number;
}

export function getProjectState(db: DB, projectId: number): ProjectState {
  const row = db
    .query(
      `SELECT last_image_id as lastImageId, last_offset as lastOffset
       FROM project_state WHERE project_id = $id`,
    )
    .get({ id: projectId }) as { lastImageId: number | null; lastOffset: number | null } | undefined;
  return {
    projectId,
    lastImageId: row?.lastImageId ?? null,
    lastOffset: row?.lastOffset ?? 0,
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
