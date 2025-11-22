import React, { useEffect, useState } from "react";
import { fetchProjectSettings, saveProjectSettings } from "../settingsApi";
import { exportProjectApi } from "../frontendApi";

interface Props {
  projectId: number | null;
}

export function Settings({ projectId }: Props) {
  const [exportPath, setExportPath] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!projectId) return;
    void load();
  }, [projectId]);

  const load = async () => {
    if (!projectId) return;
    const res = await fetchProjectSettings(projectId);
    setExportPath(res.exportPath ?? "");
  };

  const save = async () => {
    if (!projectId) return;
    await saveProjectSettings(projectId, { exportPath });
    setMessage("Saved");
    setTimeout(() => setMessage(null), 2000);
  };

  const exportProject = async () => {
    if (!projectId || !exportPath) {
      setMessage("Set an export path first");
      return;
    }
    try {
      setBusy(true);
      const res = await exportProjectApi({ projectId, destination: exportPath });
      setMessage(
        `Copied ${res.totalCopied} files (${(res.totalBytes / 1_000_000).toFixed(1)} MB)${
          res.collisions ? `, collisions: ${res.collisions}` : ""
        }`,
      );
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      {projectId ? (
        <>
          <label className="field">
            <span>Export destination</span>
            <input
              value={exportPath}
              onChange={(e) => setExportPath(e.target.value)}
              placeholder="/path/to/export"
            />
          </label>
          <div className="row">
            <button onClick={save} disabled={busy}>
              Save
            </button>
            <button onClick={exportProject} disabled={busy}>
              Export now
            </button>
          </div>
          {message && <div className="meta">{message}</div>}
        </>
      ) : (
        <div className="muted">Select a project to edit settings.</div>
      )}
    </div>
  );
}
