import { serve } from "bun";
import path from "node:path";
import { openDatabase } from "./backend/db";
import { runIndexer, type IndexerProgress, type SortingKey } from "./backend/indexer";
import { createProject, listProjects } from "./backend/projects";
import { getOrCreateThumbnail } from "./backend/thumbnails";
import { exportProject } from "./backend/exporter";
import { fetchProjectImages, undoLastAction, updateProjectImageState } from "./backend/projectImages";
import { streamFullImage } from "./backend/images";
import { getProjectSettings, setProjectSettings } from "./backend/settings";
import { getProjectState, setProjectState } from "./backend/projectState";
import { resetImageData } from "./backend/reset";

const PORT = 4001;
const dbPromise = openDatabase();
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

let indexerRunning = false;
let lastProgress: IndexerProgress | null = null;
let lastError: string | null = null;

serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    const db = await dbPromise;

    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (url.pathname === "/api/indexer/status" && req.method === "GET") {
      const status = getIndexerStatus(db);
      return jsonResponse({
        running: indexerRunning,
        lastProgress,
        lastError,
        ...status,
      });
    }

    if (url.pathname === "/api/indexer/run" && req.method === "POST") {
      if (indexerRunning) {
        return jsonResponse({ error: "Indexer already running" }, 409);
      }
      const body = await safeJson(req);
      const rootDir = body?.rootDir;
      const sortingKey = (body?.sortingKey ?? "created_at") as SortingKey;
      const forceFullReindex = Boolean(body?.forceFullReindex);
      const resetCatalog = Boolean(body?.resetCatalog);

      if (!rootDir || typeof rootDir !== "string") {
        return jsonResponse({ error: "rootDir is required" }, 400);
      }

      // If root changes and reset requested, clear image-related tables.
      if (resetCatalog) {
        const currentState = db
          .query("SELECT root_path as rootPath FROM indexer_state WHERE id = 1")
          .get() as { rootPath: string | null } | undefined;
        const currentRoot = currentState?.rootPath ? path.resolve(currentState.rootPath) : null;
        const nextRoot = path.resolve(rootDir);
        if (!currentRoot || currentRoot !== nextRoot) {
          await resetImageData(db);
        }
      }

      indexerRunning = true;
      lastError = null;
      lastProgress = null;

      void runIndexer(db, {
        rootDir,
        sortingKey,
        forceFullReindex,
        onProgress: (p) => {
          lastProgress = p;
        },
      })
        .then((p) => {
          lastProgress = p;
        })
        .catch((err: unknown) => {
          console.error("Indexer failed", err);
          lastError =
            err instanceof Error ? err.message : "Indexer failed unexpectedly";
        })
        .finally(() => {
          indexerRunning = false;
        });

      return jsonResponse({ started: true });
    }

    if (url.pathname === "/api/projects" && req.method === "GET") {
      const projects = listProjects(db);
      return jsonResponse({ projects });
    }

    if (url.pathname === "/api/projects" && req.method === "POST") {
      const body = await safeJson(req);
      if (!body?.name || typeof body.name !== "string") {
        return jsonResponse({ error: "name is required" }, 400);
      }
      const idxRow = db
        .query("SELECT current_index_id as id FROM indexer_state WHERE id = 1")
        .get() as { id: number } | undefined;
      const project = createProject(db, {
        name: body.name,
        slug: typeof body.slug === "string" ? body.slug : undefined,
        indexId: idxRow?.id,
      });
      return jsonResponse({ project });
    }

    if (url.pathname.startsWith("/api/thumbnails/") && req.method === "GET") {
      const idStr = url.pathname.replace("/api/thumbnails/", "");
      const imageId = Number(idStr);
      if (Number.isNaN(imageId)) {
        return jsonResponse({ error: "invalid image id" }, 400);
      }
      const imageRow = db
        .query("SELECT path FROM images WHERE id = $id")
        .get({ id: imageId }) as { path: string } | undefined;
      if (!imageRow) {
        return jsonResponse({ error: "image not found" }, 404);
      }

      const thumb = await getOrCreateThumbnail(db, imageId, imageRow.path);
      if (!thumb) {
        return jsonResponse({ error: "thumbnail unavailable" }, 500);
      }

      return new Response(Bun.file(thumb.path), {
        headers: { "Content-Type": "image/jpeg", ...CORS_HEADERS },
      });
    }

    if (url.pathname.startsWith("/api/images/") && req.method === "GET") {
      const idStr = url.pathname.replace("/api/images/", "");
      const imageId = Number(idStr);
      if (Number.isNaN(imageId)) {
        return jsonResponse({ error: "invalid image id" }, 400);
      }
      const maxEdge = url.searchParams.get("maxEdge");
      try {
        const full = await streamFullImage(db, imageId, {
          maxLongEdge: maxEdge ? Number(maxEdge) : undefined,
        });
        if (!full) return jsonResponse({ error: "image not found" }, 404);
        return new Response(full.response.body, {
          status: 200,
          headers: { "Content-Type": full.contentType, ...CORS_HEADERS },
        });
      } catch (err) {
        console.error("Failed to stream image", { imageId, err });
        return jsonResponse({ error: toMessage(err) }, 500);
      }
    }

    if (url.pathname === "/api/project-images" && req.method === "POST") {
      const body = await safeJson(req);
      if (!body?.projectId || !body?.imageId) {
        return jsonResponse({ error: "projectId and imageId required" }, 400);
      }
      const projectRow = db
        .query("SELECT index_id as indexId FROM projects WHERE id = $id")
        .get({ id: Number(body.projectId) }) as { indexId: number } | undefined;
      if (!projectRow) return jsonResponse({ error: "project not found" }, 404);
      const imageRow = db
        .query("SELECT index_id as indexId FROM images WHERE id = $id")
        .get({ id: Number(body.imageId) }) as { indexId: number } | undefined;
      if (!imageRow || imageRow.indexId !== projectRow.indexId) {
        return jsonResponse({ error: "image does not belong to project index" }, 400);
      }
      updateProjectImageState(db, {
        projectId: Number(body.projectId),
        imageId: Number(body.imageId),
        seen: body.seen,
        inProject: body.inProject,
        rating: body.rating ?? null,
        notes: body.notes ?? null,
      });
      setProjectState(db, Number(body.projectId), {
        lastImageId: Number(body.imageId),
      });
      return jsonResponse({ ok: true });
    }

    if (url.pathname === "/api/project-images" && req.method === "GET") {
      const projectId = Number(url.searchParams.get("projectId"));
      if (Number.isNaN(projectId)) {
        return jsonResponse({ error: "projectId required" }, 400);
      }
      const projectRow = db
        .query("SELECT index_id as indexId FROM projects WHERE id = $id")
        .get({ id: projectId }) as { indexId: number } | undefined;
      if (!projectRow) return jsonResponse({ error: "project not found" }, 404);
      const limit = Number(url.searchParams.get("limit") ?? "30");
      let offset = Number(url.searchParams.get("offset") ?? "0");
      const filter = (url.searchParams.get("filter") ?? "all") as ReturnType<
        typeof parseFilter
      >;
      const focusImageId = url.searchParams.get("focusImageId");
      const focusIdNum = focusImageId ? Number(focusImageId) : undefined;

      if (focusIdNum && !Number.isNaN(focusIdNum)) {
        const computedOffset = computeOffsetForImage(
          db,
          projectId,
          projectRow.indexId,
          focusIdNum,
          filter,
        );
        if (computedOffset !== null) offset = computedOffset;
      }

      const parsedFilter = parseFilter(filter);
      const rows = fetchProjectImages(db, {
        projectId,
        projectIndexId: projectRow.indexId,
        limit,
        offset,
        filter: parsedFilter,
      });
      const meta = computeProgress(db, projectId, projectRow.indexId, parsedFilter);
      setProjectState(db, projectId, { lastOffset: offset });
      return jsonResponse({
        images: rows,
        totalCount: meta.total,
        seenCount: meta.seen,
        offset,
      });
    }

    if (url.pathname === "/api/export" && req.method === "POST") {
      const body = await safeJson(req);
      const projectId = Number(body?.projectId);
      const destination = body?.destination;
      if (Number.isNaN(projectId) || !destination) {
        return jsonResponse({ error: "projectId and destination required" }, 400);
      }
      const result = await exportProject(db, projectId, destination);
      return jsonResponse(result);
    }

    if (url.pathname === "/api/undo" && req.method === "POST") {
      const body = await safeJson(req);
      const projectId = Number(body?.projectId);
      if (Number.isNaN(projectId)) {
        return jsonResponse({ error: "projectId required" }, 400);
      }
      const res = undoLastAction(db, projectId);
      if (!res) return jsonResponse({ error: "nothing to undo" }, 404);
      return jsonResponse(res);
    }

    if (url.pathname === "/api/project-settings" && req.method === "GET") {
      const projectId = Number(url.searchParams.get("projectId"));
      if (Number.isNaN(projectId)) {
        return jsonResponse({ error: "projectId required" }, 400);
      }
      return jsonResponse(getProjectSettings(db, projectId));
    }

    if (url.pathname === "/api/project-settings" && req.method === "POST") {
      const body = await safeJson(req);
      const projectId = Number(body?.projectId);
      if (Number.isNaN(projectId)) {
        return jsonResponse({ error: "projectId required" }, 400);
      }
      setProjectSettings(db, projectId, { exportPath: body.exportPath });
      return jsonResponse({ ok: true });
    }

    if (url.pathname === "/api/project-state" && req.method === "GET") {
      const projectId = Number(url.searchParams.get("projectId"));
      if (Number.isNaN(projectId)) {
        return jsonResponse({ error: "projectId required" }, 400);
      }
      return jsonResponse(getProjectState(db, projectId));
    }

    return new Response("Not Found", { status: 404 });
  },
});

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS },
  });
}

function parseFilter(
  filter: string,
): "all" | "seen" | "unseen" | "in_project" | "not_in_project" {
  if (filter === "seen" || filter === "unseen" || filter === "in_project" || filter === "not_in_project") {
    return filter;
  }
  return "all";
}

function buildFilterClause(filter: ReturnType<typeof parseFilter>) {
  if (filter === "seen") return "AND pis.seen = 1";
  if (filter === "unseen") return "AND (pis.seen IS NULL OR pis.seen = 0)";
  if (filter === "in_project") return "AND pis.in_project = 1";
  if (filter === "not_in_project") return "AND (pis.in_project IS NULL OR pis.in_project = 0)";
  return "";
}

function computeOffsetForImage(
  db: Awaited<ReturnType<typeof openDatabase>>,
  projectId: number,
  indexId: number,
  imageId: number,
  filter: ReturnType<typeof parseFilter>,
): number | null {
  const target = db
    .query("SELECT traversal_order FROM images WHERE id = $id")
    .get({ id: imageId }) as { traversal_order: number } | undefined;
  if (!target) return null;

  const where = buildFilterClause(filter);
  const row = db
    .query(
      `
      SELECT COUNT(*) as cnt
      FROM images i
      LEFT JOIN project_image_state pis ON pis.image_id = i.id AND pis.project_id = $projectId
      WHERE i.index_id = $indexId AND i.traversal_order < $order ${where}
      `,
    )
    .get({ projectId, indexId, order: target.traversal_order }) as { cnt: number } | undefined;
  return row?.cnt ?? 0;
}

function computeProgress(
  db: Awaited<ReturnType<typeof openDatabase>>,
  projectId: number,
  indexId: number,
  filter?: ReturnType<typeof parseFilter>,
) {
  const where = buildFilterClause(filter ?? "all");
  const counts = db
    .query(
      `
      SELECT
        COUNT(*) as total,
        SUM(CASE WHEN COALESCE(pis.seen,0) = 1 THEN 1 ELSE 0 END) as seen
      FROM images i
      LEFT JOIN project_image_state pis ON pis.image_id = i.id AND pis.project_id = $projectId
      WHERE i.index_id = $indexId ${where}
      `,
    )
    .get({ projectId, indexId }) as { total: number | null; seen: number | null } | undefined;

  return {
    total: counts?.total ?? 0,
    seen: counts?.seen ?? 0,
  };
}

async function safeJson(req: Request): Promise<any | null> {
  try {
    return await req.json();
  } catch (_err) {
    return null;
  }
}

function getIndexerStatus(db: Awaited<ReturnType<typeof openDatabase>>) {
  const state = db
    .query(
      `SELECT root_path as rootPath, sorting_key as sortingKey, last_cursor as lastCursor,
              last_run_started_at as lastRunStartedAt, last_run_finished_at as lastRunFinishedAt
       FROM indexer_state WHERE id = 1`,
    )
    .get() as {
    rootPath: string;
    sortingKey: string;
    lastCursor: string | null;
    lastRunStartedAt: string | null;
    lastRunFinishedAt: string | null;
  } | undefined;

  const imageCountRow = db
    .query("SELECT COUNT(*) as count FROM images")
    .get() as { count: number } | undefined;

  return {
    indexerState: state ?? null,
    imageCount: imageCountRow?.count ?? 0,
  };
}

function toMessage(err: unknown) {
  if (err instanceof Error) return err.message;
  return String(err);
}

console.log(`API server listening on http://localhost:${PORT}`);
