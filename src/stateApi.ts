const API_BASE = import.meta.env.VITE_API_BASE ?? "http://localhost:4001";

export async function fetchProjectState(projectId: number) {
  const res = await fetch(`${API_BASE}/api/project-state?projectId=${projectId}`);
  if (!res.ok) throw new Error("Failed to fetch project state");
  return res.json() as Promise<{
    projectId: number;
    lastImageId: number | null;
    lastOffset: number;
    indexId: number;
    rootPath: string | null;
  }>;
}
