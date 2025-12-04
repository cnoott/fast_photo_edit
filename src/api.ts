const API_BASE = import.meta.env.VITE_API_BASE ?? "http://localhost:4001";

export interface IndexerStatus {
  running: boolean;
  lastProgress: {
    rootDir: string;
    scanned: number;
    newImages: number;
    updated: number;
    resequenced: number;
  } | null;
  lastError: string | null;
  indexerState: {
    rootPath: string;
    sortingKey: string;
    lastCursor: string | null;
    lastRunStartedAt: string | null;
    lastRunFinishedAt: string | null;
  } | null;
  imageCount: number;
}

export interface ProjectSummary {
  id: number;
  name: string;
  slug: string;
  indexId?: number;
  createdAt: string;
  lastOpenedAt: string | null;
  totalImages: number;
  seenCount: number;
  inProjectCount: number;
}

export async function fetchIndexerStatus(): Promise<IndexerStatus> {
  const res = await fetch(`${API_BASE}/api/indexer/status`);
  if (!res.ok) throw new Error("Failed to fetch indexer status");
  return res.json();
}

export async function runIndexer(body: {
  rootDir: string;
  sortingKey?: "created_at" | "modified_at";
  forceFullReindex?: boolean;
  resetCatalog?: boolean;
}) {
  const res = await fetch(`${API_BASE}/api/indexer/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const msg = await res.text();
    throw new Error(`Indexer start failed: ${msg}`);
  }
  return res.json();
}

export async function fetchProjects(): Promise<ProjectSummary[]> {
  const res = await fetch(`${API_BASE}/api/projects`);
  if (!res.ok) throw new Error("Failed to fetch projects");
  const data = await res.json();
  return data.projects as ProjectSummary[];
}

export async function createProjectApi(input: { name: string; slug?: string }) {
  const res = await fetch(`${API_BASE}/api/projects`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const msg = await res.text();
    throw new Error(`Create project failed: ${msg}`);
  }
  const data = await res.json();
  return data.project as ProjectSummary;
}
