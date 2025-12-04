import type { Database } from "bun:sqlite";
import type { ProjectRow } from "../shared/types";

type DB = Database;

export interface CreateProjectInput {
  name: string;
  slug?: string;
  indexId?: number;
}

export interface ProjectWithCounts extends ProjectRow {
  totalImages: number;
  seenCount: number;
  inProjectCount: number;
}

export function listProjects(db: DB): ProjectWithCounts[] {
  const rows = db
    .query(
      `
      SELECT
        p.id,
        p.name,
        p.slug,
        p.index_id as indexId,
        p.created_at as createdAt,
        p.last_opened_at as lastOpenedAt,
        (SELECT COUNT(*) FROM images i WHERE i.index_id = p.index_id) as totalImages,
        COUNT(pis.image_id) as touched,
        SUM(CASE WHEN pis.seen = 1 THEN 1 ELSE 0 END) as seenCount,
        SUM(CASE WHEN pis.in_project = 1 THEN 1 ELSE 0 END) as inProjectCount
      FROM projects p
      LEFT JOIN project_image_state pis ON p.id = pis.project_id
      GROUP BY p.id
      ORDER BY p.last_opened_at DESC NULLS LAST, p.created_at DESC
      `,
    )
    .all() as Array<{
    id: number;
    name: string;
    slug: string;
    indexId: number;
    createdAt: string;
    lastOpenedAt: string | null;
    seenCount: number | null;
    inProjectCount: number | null;
    totalImages: number | null;
  }>;

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    slug: row.slug,
    indexId: row.indexId,
    createdAt: row.createdAt,
    lastOpenedAt: row.lastOpenedAt,
    totalImages: row.totalImages ?? 0,
    seenCount: row.seenCount ?? 0,
    inProjectCount: row.inProjectCount ?? 0,
  }));
}

export function createProject(db: DB, input: CreateProjectInput): ProjectRow {
  const now = new Date().toISOString();
  const slug = ensureUniqueSlug(db, input.slug ?? slugify(input.name));
  const indexId =
    input.indexId ??
    ((db
      .query("SELECT current_index_id as id FROM indexer_state WHERE id = 1")
      .get() as { id: number } | undefined)?.id ?? 1);

  db.query(
    `INSERT INTO projects (name, slug, index_id, created_at, last_opened_at)
     VALUES ($name, $slug, $indexId, $createdAt, $lastOpenedAt)`,
  ).run({
    name: input.name,
    slug: slug,
    indexId,
    createdAt: now,
    lastOpenedAt: now,
  });

  const project = db
    .query(
      `SELECT id, name, slug, index_id as indexId, created_at as createdAt, last_opened_at as lastOpenedAt
       FROM projects WHERE slug = $slug`,
    )
    .get({ slug }) as ProjectRow;

  return project;
}

export function touchProjectOpened(db: DB, projectId: number) {
  const now = new Date().toISOString();
  db.query(
    "UPDATE projects SET last_opened_at = $now WHERE id = $id",
  ).run({ now, id: projectId });
}

function ensureUniqueSlug(db: DB, base: string): string {
  let slug = base || "project";
  let suffix = 1;
  while (slugExists(db, slug)) {
    slug = `${base}-${suffix++}`;
  }
  return slug;
}

function slugExists(db: DB, slug: string): boolean {
  const row = db
    .query("SELECT 1 FROM projects WHERE slug = $slug LIMIT 1")
    .get({ slug }) as { 1: number } | undefined;
  return Boolean(row);
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
}
