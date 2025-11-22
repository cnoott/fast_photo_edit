# fast_photo_edit

Desktop-first, local-only photo culling tool. Built with Bun + TypeScript, Vite + React on the front-end, and SQLite (via `bun:sqlite`) for persistence.

## Stack & decisions
- Single user-chosen root dir stored in `app_state`; all projects traverse the global image order.
- SQLite schema includes `images`, `projects`, `project_image_state`, `app_state`, and `indexer_state` (tracks last run and sorting key).
- Indexer walks the filesystem recursively in approximate folder creation order, filters common image/RAW extensions, and assigns a global `traversal_order`. Sorting key defaults to `created_at`; changing it forces a resequence. No destructive ops—only reads + inserts/updates.
- Thumbnails will live under `thumbnails/` (gitignored) with a ~1GB cap (implementation pending).
- Thumbnail pipeline scaffolding uses `sharp` if available (dynamic import); falls back to copying source files. RAW/DNG conversion will plug into the same hook (e.g., wasm libraw) in a follow-up.
- Per-project undo history stored in SQLite; last action can be undone via API/UI. Ratings/notes supported per image.

## Setup
```bash
# If Bun needs writable temp/install dirs, use:
# BUN_INSTALL=.bun_install BUN_TMPDIR=.bun_tmp bun install
bun install
# Optional: bun add sharp   # enables real thumbnail generation; otherwise falls back to copying files
```

## Scripts
- `bun run index.ts <root>` – run/resume indexer against a root directory.
- `bun run api` – start Bun API server on port 4001.
- `bun run dev` – start Vite dev server.
- `bun run build` / `bun run preview` – production build/preview.
- `bun run typecheck` – TypeScript only.

## Indexer notes
- Supports 40k+ photos by streaming directories; only current directory entries are in memory.
- Resequencing: if sorting key changes or `forceFullReindex` is passed, traversal orders are reassigned without touching IDs (project links stay valid).
- Keeps `root_dir` and `sorting_key` in `app_state`; `indexer_state` tracks cursor + run timestamps to avoid progress loss.

## Progress log
- Added schema + DB helpers (SQLite, app_state, indexer_state).
- Implemented indexer skeleton with resumable traversal, resequencing, and image metadata capture.
- React + Vite front-end scaffolded; placeholder shell visible.
- Bun API server scaffolded: `/api/indexer/status`, `/api/indexer/run`, `/api/projects` (GET/POST), `/api/thumbnails/:imageId`.
- Thumbnail cache table added; server will serve thumbnails from `thumbnails/` with eviction when over 1GB.
- Project image state + history APIs added (`/api/project-images`, `/api/undo`) plus export (`/api/export`).

## Next steps
- Wire a Bun local API for projects/indexing status and thumbnail serving.
- Implement thumbnail pipeline (JPEG ~70% quality, convert RAW/DNG via wasm/libraw), with cache sizing to 1GB.
- Build culling UI (project list/create, resume last image, keyboard shortcuts, filters, undo, per-project counts).
- Implement export flow (copy by default, collision-safe naming like “(copy)” suffix; symlink option later).
