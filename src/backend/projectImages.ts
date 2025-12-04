import type { Database } from "bun:sqlite";

type DB = Database;

export interface UpdateStateInput {
  projectId: number;
  imageId: number;
  seen?: boolean;
  inProject?: boolean;
  rating?: number | null;
  notes?: string | null;
}

export interface ImageCursorRow {
  id: number;
  path: string;
  traversalOrder: number;
  seen: number;
  inProject: number;
  rating: number | null;
}

export function updateProjectImageState(db: DB, input: UpdateStateInput) {
  const now = new Date().toISOString();
  const existing = db
    .query(
      `SELECT seen, in_project, rating, notes, first_seen_at as firstSeenAt, last_updated_at as lastUpdatedAt
       FROM project_image_state
       WHERE project_id = $projectId AND image_id = $imageId`,
    )
    .get({
      projectId: input.projectId,
      imageId: input.imageId,
    }) as
    | {
        seen: number | null;
        in_project: number | null;
        rating: number | null;
        notes: string | null;
        firstSeenAt: string | null;
        lastUpdatedAt: string | null;
      }
    | undefined;

  const seenValue =
    input.seen === undefined
      ? existing?.seen ?? 0
      : input.seen
        ? 1
        : 0;
  const inProjectValue =
    input.inProject === undefined
      ? existing?.in_project ?? 0
      : input.inProject
        ? 1
        : 0;

  db.query(
    `INSERT INTO project_history
     (project_id, image_id, prev_seen, prev_in_project, prev_rating, prev_notes, prev_first_seen_at, prev_last_updated_at, had_row, created_at)
     VALUES ($projectId, $imageId, $prevSeen, $prevInProject, $prevRating, $prevNotes, $prevFirstSeenAt, $prevLastUpdatedAt, $hadRow, $now)`,
  ).run({
    projectId: input.projectId,
    imageId: input.imageId,
    prevSeen: existing?.seen ?? null,
    prevInProject: existing?.in_project ?? null,
    prevRating: existing?.rating ?? null,
    prevNotes: existing?.notes ?? null,
    prevFirstSeenAt: existing?.firstSeenAt ?? null,
    prevLastUpdatedAt: existing?.lastUpdatedAt ?? null,
    hadRow: existing ? 1 : 0,
    now,
  });

  db.query(
    `INSERT INTO project_image_state (project_id, image_id, seen, in_project, rating, notes, first_seen_at, last_updated_at)
     VALUES ($projectId, $imageId, $seen, $inProject, $rating, $notes, $firstSeen, $now)
     ON CONFLICT(project_id, image_id) DO UPDATE SET
       seen = excluded.seen,
       in_project = excluded.in_project,
       rating = COALESCE(excluded.rating, project_image_state.rating),
       notes = COALESCE(excluded.notes, project_image_state.notes),
       first_seen_at = COALESCE(project_image_state.first_seen_at, excluded.first_seen_at),
       last_updated_at = excluded.last_updated_at`,
  ).run({
    projectId: input.projectId,
    imageId: input.imageId,
    seen: seenValue,
    inProject: inProjectValue,
    rating: input.rating ?? null,
    notes: input.notes ?? null,
    firstSeen: existing?.firstSeenAt ?? now,
    now,
  });
}

export interface FetchCursorParams {
  projectId: number;
  projectIndexId: number;
  limit?: number;
  offset?: number;
  filter?: "all" | "seen" | "unseen" | "in_project" | "not_in_project";
}

export function fetchProjectImages(db: DB, params: FetchCursorParams): ImageCursorRow[] {
  const limit = params.limit ?? 30;
  const offset = params.offset ?? 0;
  let where = "";
  if (params.filter === "seen") {
    where = "AND pis.seen = 1";
  } else if (params.filter === "unseen") {
    where = "AND (pis.seen IS NULL OR pis.seen = 0)";
  } else if (params.filter === "in_project") {
    where = "AND pis.in_project = 1";
  } else if (params.filter === "not_in_project") {
    where = "AND (pis.in_project IS NULL OR pis.in_project = 0)";
  }

  const rows = db
    .query(
      `
      SELECT
        i.id,
        i.path,
        i.traversal_order as traversalOrder,
        COALESCE(pis.seen, 0) as seen,
        COALESCE(pis.in_project, 0) as inProject,
        pis.rating as rating
      FROM images i
      LEFT JOIN project_image_state pis
        ON pis.image_id = i.id AND pis.project_id = $projectId
      WHERE i.index_id = $indexId ${where}
      ORDER BY i.traversal_order ASC
      LIMIT $limit OFFSET $offset
      `,
    )
    .all({
      projectId: params.projectId,
      indexId: params.projectIndexId,
      limit,
      offset,
    }) as ImageCursorRow[];

  return rows;
}

export function undoLastAction(db: DB, projectId: number) {
  const history = db
    .query(
      `SELECT * FROM project_history
       WHERE project_id = $projectId
       ORDER BY id DESC
       LIMIT 1`,
    )
    .get({ projectId: projectId }) as
    | {
        id: number;
        image_id: number;
        prev_seen: number | null;
        prev_in_project: number | null;
        prev_rating: number | null;
        prev_notes: string | null;
        prev_first_seen_at: string | null;
        prev_last_updated_at: string | null;
        had_row: number;
      }
    | undefined;

  if (!history) return null;

  if (history.had_row === 0) {
    db.query(
      "DELETE FROM project_image_state WHERE project_id = $projectId AND image_id = $imageId",
    ).run({ projectId: projectId, imageId: history.image_id });
  } else {
    db.query(
      `INSERT INTO project_image_state (project_id, image_id, seen, in_project, rating, notes, first_seen_at, last_updated_at)
       VALUES ($projectId, $imageId, $seen, $inProject, $rating, $notes, $firstSeen, $lastUpdated)
       ON CONFLICT(project_id, image_id) DO UPDATE SET
         seen = $seen,
         in_project = $inProject,
         rating = $rating,
         notes = $notes,
         first_seen_at = $firstSeen,
         last_updated_at = $lastUpdated`,
    ).run({
      projectId: projectId,
      imageId: history.image_id,
      seen: history.prev_seen ?? 0,
      inProject: history.prev_in_project ?? 0,
      rating: history.prev_rating ?? null,
      notes: history.prev_notes ?? null,
      firstSeen: history.prev_first_seen_at,
      lastUpdated: history.prev_last_updated_at,
    });
  }

  db.query("DELETE FROM project_history WHERE id = $id").run({
    id: history.id,
  });

  return { imageId: history.image_id };
}
