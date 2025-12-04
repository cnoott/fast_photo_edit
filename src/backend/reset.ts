import { rm } from "node:fs/promises";
import type { Database } from "bun:sqlite";

type DB = Database;

// Clears image-related tables so a new root can be indexed cleanly.
export async function resetImageData(db: DB, thumbDir = "thumbnails") {
  db.run("DELETE FROM thumbnails");
  db.run("DELETE FROM project_image_state");
  db.run("DELETE FROM project_state");
  db.run("DELETE FROM images");
  await rm(thumbDir, { recursive: true, force: true });
}
