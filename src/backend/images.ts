import path from "node:path";
import { Database } from "bun:sqlite";
import { mkdir } from "node:fs/promises";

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

  const maxEdge = options.maxLongEdge;
  if (!maxEdge) {
    return { response: new Response(Bun.file(row.path)), contentType: mimeType(row.path) };
  }

  const cacheDir = options.cacheDir ?? "thumbnails";
  await mkdir(cacheDir, { recursive: true });
  const targetName = `${path.basename(row.path)}.${maxEdge}.jpg`;
  const targetPath = path.join(cacheDir, targetName);

  try {
    const sharp = await import("sharp");
    await sharp.default(row.path)
      .rotate()
      .resize({ width: maxEdge, height: maxEdge, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 90, mozjpeg: true, chromaSubsampling: "4:2:0" })
      .toFile(targetPath);
    return { response: new Response(Bun.file(targetPath)), contentType: "image/jpeg" };
  } catch (_err) {
    // Fallback to original
    return { response: new Response(Bun.file(row.path)), contentType: mimeType(row.path) };
  }
}

function mimeType(filePath: string) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  return "image/jpeg";
}
