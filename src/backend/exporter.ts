import { mkdir, copyFile, stat } from "node:fs/promises";
import path from "node:path";
import { Database } from "bun:sqlite";

type DB = Database;

export interface ExportResult {
  totalCopied: number;
  totalBytes: number;
  destination: string;
  collisions: number;
}

export async function exportProject(
  db: DB,
  projectId: number,
  destination: string,
): Promise<ExportResult> {
  const destRoot = path.resolve(destination);
  await mkdir(destRoot, { recursive: true });

  const rows = db
    .query(
      `SELECT i.path
       FROM project_image_state pis
       JOIN projects p ON p.id = pis.project_id
       JOIN images i ON pis.image_id = i.id AND i.index_id = p.index_id
       WHERE pis.project_id = $projectId AND pis.in_project = 1
       ORDER BY i.traversal_order ASC`,
    )
    .all({ projectId: projectId }) as Array<{ path: string }>;

  let totalCopied = 0;
  let totalBytes = 0;
  let collisions = 0;

  for (const row of rows) {
    const source = row.path;
    const fileName = path.basename(source);
    const destPath = await resolveCollision(destRoot, fileName);
    if (destPath !== path.join(destRoot, fileName)) collisions += 1;
    await mkdir(path.dirname(destPath), { recursive: true });
    await copyFile(source, destPath);
    const info = await stat(destPath);
    totalCopied += 1;
    totalBytes += info.size;
  }

  return { totalCopied, totalBytes, destination: destRoot, collisions };
}

async function resolveCollision(destRoot: string, filename: string): Promise<string> {
  let target = path.join(destRoot, filename);
  if (!(await exists(target))) {
    return target;
  }

  const ext = path.extname(filename);
  const base = path.basename(filename, ext);

  let attempt = 1;
  while (true) {
    const candidate = path.join(destRoot, `${base} (copy${attempt > 1 ? ` ${attempt}` : ""})${ext}`);
    if (!(await exists(candidate))) {
      return candidate;
    }
    attempt += 1;
  }
}

async function exists(p: string) {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}
