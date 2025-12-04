import path from "node:path";
import { Database } from "bun:sqlite";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import crypto from "node:crypto";

type DB = Database;

export async function streamFullImage(
  db: DB,
  imageId: number,
  options: { maxLongEdge?: number; cacheDir?: string } = {},
): Promise<{ response: Response; contentType: string } | null> {
  const row = db
    .query("SELECT path FROM images WHERE id = $id")
    .get({ id: imageId }) as { path: string } | undefined;
  if (!row) return null;

  const maxEdge = Number.isFinite(options.maxLongEdge) ? options.maxLongEdge : undefined;
  const needsConversion = maxEdge !== undefined || isDng(row.path);

  if (!needsConversion) {
    return { response: new Response(Bun.file(row.path)), contentType: mimeType(row.path) };
  }

  const cacheDir = options.cacheDir ?? "thumbnails";
  const targetPath = await convertToJpegCached(row.path, {
    maxEdge,
    cacheDir,
    subdir: "views",
    hashSalt: "view",
    // Use maximum quality for viewer conversions; caller controls resize via maxEdge.
    quality: 100,
    allowFallbackSources: false,
    strict: true,
  });

  if (targetPath) {
    return { response: new Response(Bun.file(targetPath)), contentType: "image/jpeg" };
  }

  // Fallback to original if conversion failed
  return { response: new Response(Bun.file(row.path)), contentType: mimeType(row.path) };
}

function mimeType(filePath: string) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  return "image/jpeg";
}

export async function convertToJpegCached(
  imagePath: string,
  opts: {
    maxEdge?: number;
    quality?: number;
    cacheDir?: string;
    subdir?: string;
    hashSalt?: string;
    // When true, conversion errors will throw and no sibling fallbacks will be used.
    strict?: boolean;
    allowFallbackSources?: boolean;
  } = {},
): Promise<string | null> {
  const cacheDir = opts.cacheDir ?? "thumbnails";
  const dir = opts.subdir ? path.join(cacheDir, opts.subdir) : cacheDir;
  await mkdir(dir, { recursive: true });

  const allowFallbackSources = opts.allowFallbackSources ?? true;
  const candidates = allowFallbackSources ? buildConversionSources(imagePath) : [imagePath];
  let lastError: unknown = null;

  for (const sourcePath of candidates) {
    const subifd = isDng(sourcePath) ? await pickLargestSubifd(sourcePath) : undefined;
    const hash = crypto
      .createHash("sha1")
      .update(
        `${imagePath}:${sourcePath}:${opts.maxEdge ?? "full"}:${opts.hashSalt ?? ""}:${
          subifd ?? "main"
        }`,
      )
      .digest("hex");
    const targetPath = path.join(dir, `${hash}.jpg`);

    if (existsSync(targetPath)) {
      // If a previous attempt cached a corrupt/unsupported file (e.g., copied DNG bytes),
      // drop it so we can retry conversion.
      if (isLikelyJpeg(targetPath)) return targetPath;
      try {
        rmSync(targetPath);
      } catch (_err) {
        // best-effort
      }
    }

    try {
      const sharp = await import("sharp");
      const pipeline = sharp.default(sourcePath, {
        failOn: "none",
        tiff: subifd !== undefined ? { subifd } : undefined,
      }).rotate();
      if (opts.maxEdge) {
        pipeline.resize({
          width: opts.maxEdge,
          height: opts.maxEdge,
          fit: "inside",
          withoutEnlargement: true,
        });
      }
      await pipeline
        .jpeg({ quality: opts.quality ?? 100, mozjpeg: true, chromaSubsampling: "4:4:4" })
        .toFile(targetPath);
      if (sourcePath !== imagePath) {
        console.warn("convertToJpegCached fell back to sibling JPEG", {
          original: imagePath,
          used: sourcePath,
        });
        if (opts.strict) {
          try {
            rmSync(targetPath);
          } catch (_err) {
            // best-effort cleanup
          }
          throw new Error(
            `convertToJpegCached used fallback source ${sourcePath} instead of ${imagePath}`,
          );
        }
      }
      return targetPath;
    } catch (err) {
      lastError = err;
      continue;
    }
  }

  if (lastError) {
    if (opts.strict) {
      throw new Error(
        `convertToJpegCached failed for ${imagePath}: ${
          lastError instanceof Error ? lastError.message : String(lastError)
        }`,
      );
    }
    console.warn("convertToJpegCached failed; no usable source", {
      imagePath,
      tried: candidates,
      error: lastError,
    });
  }
  return null;
}

function isDng(filePath: string) {
  return path.extname(filePath).toLowerCase() === ".dng";
}

function buildConversionSources(imagePath: string) {
  const sources = [imagePath];
  if (isDng(imagePath)) {
    const base = path.basename(imagePath, path.extname(imagePath));
    const dir = path.dirname(imagePath);
    for (const ext of [".jpg", ".jpeg", ".JPG", ".JPEG"]) {
      const candidate = path.join(dir, `${base}${ext}`);
      if (existsSync(candidate)) sources.push(candidate);
    }
  }
  return Array.from(new Set(sources));
}

function isLikelyJpeg(filePath: string) {
  try {
    const buf = readFileSync(filePath, { encoding: "binary" });
    return buf.length > 2 && buf.charCodeAt(0) === 0xff && buf.charCodeAt(1) === 0xd8;
  } catch (_err) {
    return false;
  }
}

const subifdCache = new Map<string, number | undefined>();

async function pickLargestSubifd(imagePath: string) {
  if (subifdCache.has(imagePath)) return subifdCache.get(imagePath);
  try {
    const sharp = await import("sharp");
    const baseMeta = await sharp.default(imagePath, { failOn: "none" }).metadata();
    const subifdCount = baseMeta.subifds ?? 0;
    let best = {
      idx: undefined as number | undefined,
      pixels: (baseMeta.width ?? 0) * (baseMeta.height ?? 0),
    };
    for (let i = 0; i < subifdCount; i++) {
      const meta = await sharp.default(imagePath, { failOn: "none", tiff: { subifd: i } }).metadata();
      const pixels = (meta.width ?? 0) * (meta.height ?? 0);
      if (pixels > best.pixels) {
        best = { idx: i, pixels };
      }
    }
    subifdCache.set(imagePath, best.idx);
    return best.idx;
  } catch (err) {
    console.warn("Failed to inspect subifds; using main image", { imagePath, err });
    subifdCache.set(imagePath, undefined);
    return undefined;
  }
}
