import { readdir, stat } from "node:fs/promises";
import type { Stats } from "node:fs";
import path from "node:path";
import { setAppState } from "./db";
import type { DB } from "./db";

export type SortingKey = "created_at" | "modified_at";

export interface IndexerOptions {
  rootDir: string;
  sortingKey?: SortingKey;
  forceFullReindex?: boolean;
  onProgress?: (progress: IndexerProgress) => void;
}

export interface IndexerProgress {
  rootDir: string;
  scanned: number;
  newImages: number;
  updated: number;
  resequenced: number;
}

type TraversalFile = {
  path: string;
  folderPath: string;
  createdAt: string;
  modifiedAt: string;
  sortValue: number;
};

const IMAGE_EXTENSIONS = new Set(
  [
    ".jpg",
    ".jpeg",
    ".png",
    ".heic",
    ".heif",
    ".tif",
    ".tiff",
    ".bmp",
    ".gif",
    ".webp",
    ".dng",
    ".raw",
    ".nef",
    ".cr2",
    ".cr3",
    ".raf",
    ".orf",
    ".rw2",
    ".arw",
  ].map((ext) => ext.toLowerCase()),
);

export async function runIndexer(db: DB, options: IndexerOptions): Promise<IndexerProgress> {
  const sortingKey: SortingKey = options.sortingKey ?? "created_at";
  const resolvedRoot = path.resolve(options.rootDir);
  const startedAt = new Date().toISOString();

  setAppState(db, "root_dir", resolvedRoot);
  setAppState(db, "sorting_key", sortingKey);

  const indexerState = db
    .query("SELECT sorting_key, current_index_id FROM indexer_state WHERE id = 1")
    .get() as { sorting_key: string; current_index_id: number | null } | undefined;

  const existingIndex = db
    .query("SELECT id FROM indexes WHERE root_path = $root")
    .get({ root: resolvedRoot }) as { id: number } | undefined;

  const indexId =
    existingIndex?.id ??
    (db
      .query(
        "INSERT INTO indexes (root_path, sorting_key, created_at) VALUES ($root, $sortingKey, $now) RETURNING id",
      )
      .get({ root: resolvedRoot, sortingKey, now: startedAt }) as { id: number }).id;
  const shouldResequence =
    options.forceFullReindex === true ||
    (indexerState && indexerState.sorting_key !== sortingKey);

  db.query(
    `UPDATE indexer_state
     SET root_path = $root, sorting_key = $sortingKey, current_index_id = $indexId, last_cursor = NULL, last_run_started_at = $started, last_run_finished_at = NULL
     WHERE id = 1`,
  ).run({ root: resolvedRoot, sortingKey, indexId, started: startedAt });

  const maxTraversalRow = db
    .query("SELECT MAX(traversal_order) as max_order FROM images WHERE index_id = $indexId")
    .get({ indexId }) as { max_order: number | null } | undefined;
  let nextTraversalOrder =
    shouldResequence || maxTraversalRow?.max_order == null
      ? 0
      : maxTraversalRow.max_order + 1;

  const selectImageStmt = db.query(
    "SELECT id, traversal_order FROM images WHERE path = $path AND index_id = $indexId",
  );
  const insertImageStmt = db.query(
    `INSERT INTO images (index_id, path, folder_path, traversal_order, created_at, modified_at)
     VALUES ($indexId, $path, $folder, $order, $createdAt, $modifiedAt)`,
  );
  const updateImageStmt = db.query(
    `UPDATE images
     SET folder_path = $folder, created_at = $createdAt, modified_at = $modifiedAt
     WHERE id = $id`,
  );
  const resequenceStmt = db.query(
    `UPDATE images SET traversal_order = $order WHERE id = $id`,
  );
  const heartbeatStmt = db.query(
    `UPDATE indexer_state
     SET last_cursor = $cursor
     WHERE id = 1`,
  );
  const finishStmt = db.query(
    `UPDATE indexer_state
     SET last_cursor = NULL, last_run_finished_at = $finished
     WHERE id = 1`,
  );

  const progress: IndexerProgress = {
    rootDir: resolvedRoot,
    scanned: 0,
    newImages: 0,
    updated: 0,
    resequenced: 0,
  };

  for await (const file of walkImages(resolvedRoot, sortingKey)) {
    const existing = selectImageStmt.get({
      indexId,
      path: file.path,
    }) as { id: number; traversal_order: number } | undefined;

    if (existing) {
      updateImageStmt.run({
        id: existing.id,
        folder: file.folderPath,
        createdAt: file.createdAt,
        modifiedAt: file.modifiedAt,
      });
      if (shouldResequence) {
        resequenceStmt.run({
          id: existing.id,
          order: nextTraversalOrder++,
        });
        progress.resequenced += 1;
      }
      progress.updated += 1;
    } else {
      insertImageStmt.run({
        path: file.path,
        folder: file.folderPath,
        order: nextTraversalOrder++,
        createdAt: file.createdAt,
        modifiedAt: file.modifiedAt,
      });
      progress.newImages += 1;
    }

    progress.scanned += 1;
    if (progress.scanned % 200 === 0) {
      heartbeatStmt.run({ cursor: file.path });
      options.onProgress?.({ ...progress });
    }
  }

  finishStmt.run({ finished: new Date().toISOString() });
  options.onProgress?.({ ...progress });
  return progress;
}

async function* walkImages(
  rootDir: string,
  sortingKey: SortingKey,
): AsyncGenerator<TraversalFile> {
  const initialStats = await safeStat(rootDir);
  const queue: Array<{ dir: string; createdMs: number }> = [
    {
      dir: rootDir,
      createdMs: initialStats ? getCreatedMs(initialStats) : Date.now(),
    },
  ];

  while (queue.length > 0) {
    queue.sort(
      (a, b) => a.createdMs - b.createdMs || a.dir.localeCompare(b.dir),
    );
    const { dir } = queue.shift()!;
    const entries = await safeReadDir(dir);
    const files: TraversalFile[] = [];

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;

      const stats = await safeStat(fullPath);
      if (!stats) continue;

      if (entry.isDirectory()) {
        queue.push({ dir: fullPath, createdMs: getCreatedMs(stats) });
        continue;
      }

      if (!entry.isFile()) continue;
      if (!isImage(fullPath)) continue;

      const createdMs = sortingKey === "created_at" ? getCreatedMs(stats) : stats.mtimeMs;
      files.push({
        path: fullPath,
        folderPath: dir,
        createdAt: toIso(getCreatedMs(stats)),
        modifiedAt: toIso(stats.mtimeMs),
        sortValue: createdMs,
      });
    }

    files.sort(
      (a, b) => a.sortValue - b.sortValue || a.path.localeCompare(b.path),
    );

    for (const file of files) {
      yield file;
    }
  }
}

function isImage(filePath: string) {
  const ext = path.extname(filePath).toLowerCase();
  return IMAGE_EXTENSIONS.has(ext);
}

async function safeReadDir(dir: string) {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch (err) {
    console.warn(`Skipping unreadable directory: ${dir}`, err);
    return [];
  }
}

async function safeStat(target: string): Promise<Stats | null> {
  try {
    return await stat(target);
  } catch (err) {
    console.warn(`stat failed for ${target}`, err);
    return null;
  }
}

function getCreatedMs(stats: Stats) {
  if (Number.isFinite(stats.birthtimeMs) && stats.birthtimeMs > 0) {
    return stats.birthtimeMs;
  }
  if (Number.isFinite(stats.ctimeMs) && stats.ctimeMs > 0) {
    return stats.ctimeMs;
  }
  return stats.mtimeMs;
}

function toIso(ms: number) {
  return new Date(ms).toISOString();
}
