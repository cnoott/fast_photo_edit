const API_BASE = import.meta.env.VITE_API_BASE ?? "http://localhost:4001";

export type Filter = "all" | "seen" | "unseen" | "in_project" | "not_in_project";

export async function fetchProjectImagesApi(params: {
  projectId: number;
  limit?: number;
  offset?: number;
  filter?: Filter;
  focusImageId?: number | null;
}) {
  const qs = new URLSearchParams({
    projectId: String(params.projectId),
    limit: String(params.limit ?? 15),
    offset: String(params.offset ?? 0),
    filter: params.filter ?? "all",
  });
  if (params.focusImageId) qs.set("focusImageId", String(params.focusImageId));
  const res = await fetch(`${API_BASE}/api/project-images?${qs.toString()}`);
  if (!res.ok) throw new Error("Failed to fetch project images");
  const data = await res.json();
  return {
    images: data.images as Array<{
      id: number;
      path: string;
      traversalOrder: number;
      seen: number;
      inProject: number;
      rating: number | null;
    }>,
    totalCount: data.totalCount as number,
    seenCount: data.seenCount as number,
    offset: data.offset as number,
  };
}

export async function updateImageStateApi(input: {
  projectId: number;
  imageId: number;
  seen?: boolean;
  inProject?: boolean;
  rating?: number | null;
  notes?: string | null;
}) {
  const res = await fetch(`${API_BASE}/api/project-images`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error("Failed to update image state");
  return res.json();
}

export async function exportProjectApi(input: {
  projectId: number;
  destination: string;
}) {
  const res = await fetch(`${API_BASE}/api/export`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const msg = await res.text();
    throw new Error(`Export failed: ${msg}`);
  }
  return res.json() as Promise<{
    totalCopied: number;
    totalBytes: number;
    destination: string;
    collisions: number;
  }>;
}

export async function undoApi(projectId: number) {
  const res = await fetch(`${API_BASE}/api/undo`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ projectId }),
  });
  if (!res.ok) {
    const msg = await res.text();
    throw new Error(`Undo failed: ${msg}`);
  }
  return res.json() as Promise<{ imageId: number }>;
}
