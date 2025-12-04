import React, { useEffect, useMemo, useState } from "react";
import {
  createProjectApi,
  fetchIndexerStatus,
  fetchProjects,
  runIndexer,
  type IndexerStatus,
  type ProjectSummary,
} from "./api";
import { CullingView } from "./components/CullingView";
import { Settings } from "./components/Settings";
import { Modal } from "./components/Modal";
import { SelectedView } from "./components/SelectedView";

export default function App() {
  const [status, setStatus] = useState<IndexerStatus | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rootDir, setRootDir] = useState("");
  const [rootInitialized, setRootInitialized] = useState(false);
  const [resetCatalog, setResetCatalog] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [busy, setBusy] = useState(false);
  const [activeProject, setActiveProject] = useState<number | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [selectedViewProjectId, setSelectedViewProjectId] = useState<number | null>(null);

  useEffect(() => {
    void refreshAll();
    const interval = setInterval(refreshStatus, 1500);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    // Seed root dir only once on mount if stored in DB
    const seed = async () => {
      if (rootInitialized) return;
      try {
        const data = await fetchIndexerStatus();
        if (!rootDir && data.indexerState?.rootPath) {
          setRootDir(data.indexerState.rootPath);
        }
      } finally {
        setRootInitialized(true);
      }
    };
    void seed();
  }, [rootDir, rootInitialized]);

  const refreshAll = async () => {
    try {
      setLoading(true);
      await Promise.all([refreshStatus(), refreshProjects()]);
    } finally {
      setLoading(false);
    }
  };

  const refreshStatus = async () => {
    try {
      const data = await fetchIndexerStatus();
      setStatus(data);
    } catch (err) {
      setError(toMessage(err));
    }
  };

  const refreshProjects = async () => {
    try {
      const list = await fetchProjects();
      setProjects(list);
    } catch (err) {
      setError(toMessage(err));
    }
  };

  const startIndex = async () => {
    if (!rootDir) {
      setError("Please provide a root directory");
      return;
    }
    try {
      setBusy(true);
      await runIndexer({
        rootDir,
        sortingKey: "created_at",
        forceFullReindex: true,
        resetCatalog,
      });
      setError(null);
      await refreshStatus();
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const createProject = async () => {
    if (!projectName) return;
    try {
      setBusy(true);
      await createProjectApi({ name: projectName });
      setProjectName("");
      await refreshProjects();
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const progressText = useMemo(() => {
    if (!status?.lastProgress) return "Indexer idle.";
    const p = status.lastProgress;
    return `Scanned ${p.scanned} • New ${p.newImages} • Updated ${p.updated} • Resequenced ${p.resequenced}`;
  }, [status]);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div>
          <div className="eyebrow">Fast Photo Edit</div>
        </div>
        <div className="badge">{status?.running ? "Indexing…" : "Ready"}</div>
      </header>

      {!activeProject && (
        <>
          <section className="card grid">
            <div>
              <h2>Indexer</h2>
            <label className="field">
              <span>Root directory</span>
              <input
                value={rootDir}
                onChange={(e) => {
                  setRootDir(e.target.value);
                  setRootInitialized(true);
                }}
                placeholder="/path/to/photos"
              />
            </label>
              <div className="actions">
                <button onClick={startIndex} disabled={busy || status?.running}>
                  {status?.running ? "Running…" : "Run / Resume Indexer"}
                </button>
                <div className="meta">
                  <div>{progressText}</div>
                  {status?.indexerState?.lastRunStartedAt && (
                    <div>Last start: {status.indexerState.lastRunStartedAt}</div>
                  )}
                  <div>Total images: {status?.imageCount ?? 0}</div>
                </div>
              </div>
            </div>

            <div>
              <h2>Projects</h2>
              <label className="field">
                <span>New project</span>
                <div className="row">
                  <input
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    placeholder="Name"
                  />
                  <button onClick={createProject} disabled={busy || !projectName}>
                    Create
                  </button>
                </div>
              </label>
              {loading ? (
                <div className="muted">Loading…</div>
              ) : (
                <ul className="project-list">
                  {projects.map((p) => (
                    <li key={p.id}>
                      <div className="project-name row-space">
                        <span>{p.name}</span>
                        <div className="row" style={{ gap: "6px" }}>
                          <button onClick={() => setSelectedViewProjectId(p.id)}>Chosen</button>
                          <button onClick={() => setActiveProject(p.id)}>
                            {activeProject === p.id ? "Active" : "Open"}
                          </button>
                        </div>
                      </div>
                      <div className="project-meta">
                        Seen {p.seenCount}/{p.totalImages} • In project {p.inProjectCount} • Slug{" "}
                        {p.slug}
                      </div>
                    </li>
                  ))}
                  {projects.length === 0 && (
                    <li className="muted">No projects yet. Create one to begin.</li>
                  )}
                </ul>
              )}
            </div>
          </section>

          <Settings projectId={activeProject} />
        </>
      )}

      {activeProject && !selectedViewProjectId && (
        <div className="culling-page">
          <div className="row-space">
            <button className="icon-button" onClick={() => setActiveProject(null)}>
              ← Projects
            </button>
            <div className="row" style={{ alignItems: "center" }}>
              <div className="muted">Project #{activeProject}</div>
              <button className="icon-button" onClick={() => setSettingsOpen(true)} title="Project settings">
                ⚙️
              </button>
            </div>
          </div>
          <CullingView projectId={activeProject} />
        </div>
      )}

      {error && <div className="error">{error}</div>}

      {settingsOpen && activeProject && (
        <Modal title="Project Settings" onClose={() => setSettingsOpen(false)}>
          <Settings projectId={activeProject} />
        </Modal>
      )}

      {selectedViewProjectId && (
        <div className="culling-page">
          <SelectedView
            projectId={selectedViewProjectId}
            onBack={() => setSelectedViewProjectId(null)}
            onOpenCulling={() => {
              setActiveProject(selectedViewProjectId);
              setSelectedViewProjectId(null);
            }}
          />
        </div>
      )}
    </div>
  );
}

function toMessage(err: unknown) {
  if (err instanceof Error) return err.message;
  return String(err);
}
