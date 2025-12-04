const API_BASE = import.meta.env.VITE_API_BASE ?? "http://localhost:4001";

export async function fetchProjectSettings(projectId: number) {
  const res = await fetch(
    `${API_BASE}/api/project-settings?projectId=${encodeURIComponent(projectId)}`,
  );
  if (!res.ok) throw new Error("Failed to fetch project settings");
  return res.json() as Promise<{ projectId: number; exportPath: string | null; rootPath: string | null; indexId: number }>;
}

export async function saveProjectSettings(projectId: number, settings: { exportPath?: string }) {
  const res = await fetch(`${API_BASE}/api/project-settings`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ projectId, ...settings }),
  });
  if (!res.ok) throw new Error("Failed to save project settings");
  return res.json();
}
