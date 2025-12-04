import { mkdir, stat, writeFile, rm, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { Database } from "bun:sqlite";
import { convertToJpegCached } from "./images";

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
const DEFAULT_QUALITY = 85;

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

  await enforceCacheLimit(db, cacheLimit, cacheDir);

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

  const converted = await convertToJpegCached(imagePath, {
    maxEdge: TARGET_SIZE,
    quality: opts.quality,
    cacheDir: opts.cacheDir,
    hashSalt: "thumb",
  });
  if (converted) return converted;

  console.warn("Thumbnail generation using sharp failed; falling back to copy");
  try {
    // Only copy files that are already JPEG-like; copying RAW bytes into a .jpg results in blank previews.
    const data = await Bun.file(imagePath).arrayBuffer();
    const buf = Buffer.from(data);
    const isJpeg = buf.length > 2 && buf[0] === 0xff && buf[1] === 0xd8;
    if (!isJpeg) return null;
    await writeFile(destPath, buf);
    return destPath;
  } catch (copyErr) {
    console.error("Fallback thumbnail copy failed", copyErr);
    return null;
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

async function enforceCacheLimit(db: DB, limitBytes: number, cacheDir: string) {
  await enforceDiskCacheLimit(db, limitBytes, cacheDir);
}

async function enforceDiskCacheLimit(db: DB, limitBytes: number, cacheDir: string) {
  const files = await collectCacheFiles(cacheDir);
  let total = files.reduce((sum, f) => sum + f.sizeBytes, 0);
  if (total <= limitBytes) return;

  // Remove oldest first (based on mtime) until under budget.
  files.sort((a, b) => a.mtimeMs - b.mtimeMs);
  for (const victim of files) {
    try {
      await rm(victim.path, { force: true });
    } catch (err) {
      console.warn("Failed to delete thumbnail", victim.path, err);
    }
    db.query("DELETE FROM thumbnails WHERE thumb_path = $path").run({ path: victim.path });
    total -= victim.sizeBytes;
    if (total <= limitBytes) break;
  }
}

async function collectCacheFiles(baseDir: string) {
  const out: Array<{ path: string; sizeBytes: number; mtimeMs: number }> = [];
  const stack = [baseDir];
  while (stack.length) {
    const dir = stack.pop()!;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (_err) {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
        continue;
      }
      if (!entry.isFile()) continue;
      try {
        const info = await stat(full);
        out.push({ path: full, sizeBytes: info.size, mtimeMs: info.mtimeMs });
      } catch (_err) {
        continue;
      }
    }
  }
  return out;
}
