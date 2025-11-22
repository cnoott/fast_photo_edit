import { mkdir, stat, writeFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { Database } from "bun:sqlite";

type DB = Database;

export interface ThumbnailOptions {
  maxSize?: number;
  quality?: number;
  cacheDir?: string;
  cacheLimitBytes?: number;
}

export interface ThumbnailResult {
  path: string;
  width: number;
  height: number;
  format: string;
  sizeBytes: number;
}

const DEFAULT_CACHE_DIR = "thumbnails";
const DEFAULT_CACHE_LIMIT = 1_000_000_000; // ~1GB
const TARGET_SIZE = 512; // px on long edge
const DEFAULT_QUALITY = 70;

export async function getOrCreateThumbnail(
  db: DB,
  imageId: number,
  imagePath: string,
  options: ThumbnailOptions = {},
): Promise<ThumbnailResult | null> {
  const cacheDir = options.cacheDir ?? DEFAULT_CACHE_DIR;
  const quality = options.quality ?? DEFAULT_QUALITY;
  const cacheLimit = options.cacheLimitBytes ?? DEFAULT_CACHE_LIMIT;

  const existing = db
    .query(
      `SELECT thumb_path as path, width, height, format, size_bytes as sizeBytes
       FROM thumbnails WHERE image_id = $id`,
    )
    .get({ id: imageId }) as ThumbnailResult | undefined;

  if (existing && existsSync(existing.path)) {
    touchThumbnail(db, imageId);
    return existing;
  }

  const thumbPath = await generateThumbnail(imagePath, {
    quality,
    cacheDir,
  });
  if (!thumbPath) {
    return null;
  }

  const { width, height, sizeBytes, format } = await inspectFile(thumbPath);
  const now = new Date().toISOString();
  db.query(
    `INSERT INTO thumbnails (image_id, thumb_path, size_bytes, format, width, height, last_accessed_at, created_at)
     VALUES ($imageId, $path, $size, $format, $width, $height, $ts, $ts)
     ON CONFLICT(image_id) DO UPDATE SET
       thumb_path = excluded.thumb_path,
       size_bytes = excluded.size_bytes,
       format = excluded.format,
       width = excluded.width,
       height = excluded.height,
       last_accessed_at = excluded.last_accessed_at`,
  ).run({
    imageId,
    path: thumbPath,
    size: sizeBytes,
    format,
    width,
    height,
    ts: now,
  });

  await enforceCacheLimit(db, cacheLimit);

  return { path: thumbPath, width, height, sizeBytes, format };
}

function touchThumbnail(db: DB, imageId: number) {
  const now = new Date().toISOString();
  db.query(
    "UPDATE thumbnails SET last_accessed_at = $ts WHERE image_id = $id",
  ).run({ ts: now, id: imageId });
}

async function generateThumbnail(
  imagePath: string,
  opts: { quality: number; cacheDir: string },
): Promise<string | null> {
  await mkdir(opts.cacheDir, { recursive: true });
  const hash = crypto.createHash("sha1").update(imagePath).digest("hex");
  const filename = `${hash}.jpg`;
  const destPath = path.join(opts.cacheDir, filename);

  // Try to use sharp if available; otherwise fall back to copying the original.
  try {
    const sharp = await import("sharp");
    const pipeline = sharp.default(imagePath)
      .rotate()
      .resize(TARGET_SIZE, TARGET_SIZE, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: opts.quality, mozjpeg: true, chromaSubsampling: "4:2:0" });
    await pipeline.toFile(destPath);
    return destPath;
  } catch (err) {
    console.warn("Thumbnail generation using sharp failed; falling back to copy", err);
    try {
      const data = await Bun.file(imagePath).arrayBuffer();
      await writeFile(destPath, Buffer.from(data));
      return destPath;
    } catch (copyErr) {
      console.error("Fallback thumbnail copy failed", copyErr);
      return null;
    }
  }
}

async function inspectFile(filePath: string) {
  const info = await stat(filePath);
  // Width/height detection would normally use sharp/metadata; when unavailable, leave as 0.
  let width = 0;
  let height = 0;
  try {
    const sharp = await import("sharp");
    const metadata = await sharp.default(filePath).metadata();
    width = metadata.width ?? 0;
    height = metadata.height ?? 0;
  } catch (_err) {
    width = 0;
    height = 0;
  }
  return {
    width,
    height,
    sizeBytes: info.size,
    format: "jpg",
  };
}

async function enforceCacheLimit(db: DB, limitBytes: number) {
  const row = db
    .query("SELECT SUM(size_bytes) as total FROM thumbnails")
    .get() as { total: number | null } | undefined;
  let total = row?.total ?? 0;
  if (total <= limitBytes) return;

  const victims = db
    .query(
      `SELECT image_id, thumb_path, size_bytes
       FROM thumbnails
       ORDER BY last_accessed_at ASC`,
    )
    .all() as Array<{ image_id: number; thumb_path: string; size_bytes: number }>;

  for (const victim of victims) {
    try {
      await rm(victim.thumb_path, { force: true });
    } catch (err) {
      console.warn("Failed to delete thumbnail", victim.thumb_path, err);
    }
    db.query("DELETE FROM thumbnails WHERE image_id = $id").run({
      id: victim.image_id,
    });
    total -= victim.size_bytes;
    if (total <= limitBytes) break;
  }
}
