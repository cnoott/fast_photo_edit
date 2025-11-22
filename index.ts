import { openDatabase } from "./src/backend/db";
import { runIndexer } from "./src/backend/indexer";

async function main() {
  const rootDir = process.argv[2];
  if (!rootDir) {
    console.error("Usage: bun run index.ts <root-directory>");
    process.exit(1);
  }

  const db = await openDatabase();
  const progress = await runIndexer(db, {
    rootDir,
    onProgress: (p) => {
      console.log(
        `Indexed ${p.scanned} files (${p.newImages} new, ${p.updated} updated, ${p.resequenced} resequenced)...`,
      );
    },
  });

  console.log(
    `Done. Scanned ${progress.scanned}. New: ${progress.newImages}, updated: ${progress.updated}, resequenced: ${progress.resequenced}`,
  );
}

void main();
