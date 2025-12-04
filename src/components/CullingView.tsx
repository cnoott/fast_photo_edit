import React, { useEffect, useMemo, useState } from "react";
import { fetchProjectImagesApi, undoApi, updateImageStateApi } from "../frontendApi";
import { fetchProjectState } from "../stateApi";
import { fetchProjects } from "../api";

type Filter = "all" | "seen" | "unseen" | "in_project" | "not_in_project";

interface Props {
  projectId: number;
}

export function CullingView({ projectId }: Props) {
  const [offset, setOffset] = useState(0);
  const [limit, setLimit] = useState(15);
  const [filter, setFilter] = useState<Filter>("all");
  const [images, setImages] = useState<
    Array<{
      id: number;
      path: string;
      traversalOrder: number;
      seen: number;
      inProject: number;
      rating: number | null;
    }>
  >([]);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [rating, setRating] = useState<number | null>(null);
  const [progress, setProgress] = useState<{ seen: number; total: number }>({
    seen: 0,
    total: 0,
  });
  const [currentFolder, setCurrentFolder] = useState<string | null>(null);
  const [focusOnLoad, setFocusOnLoad] = useState<number | null>(null);
  const [viewMode, setViewMode] = useState<"single" | "grid">("single");
  const currentPage = Math.floor(offset / limit);
  const totalPages = Math.max(1, Math.ceil(progress.total / limit));
  const [projectIndexId, setProjectIndexId] = useState<number | null>(null);
  const [otherProjects, setOtherProjects] = useState<
    Array<{ id: number; name: string; indexId?: number }>
  >([]);
  const [targetProjectId, setTargetProjectId] = useState<number | null>(null);

  const selected = images[0];

  useEffect(() => {
    void init();
  }, [projectId]);

  useEffect(() => {
    console.log("[culling] load", { offset, focusOnLoad, limit, filter });
    void load({ focusImageId: focusOnLoad });
    if (focusOnLoad !== null) setFocusOnLoad(null);
  }, [offset, limit, filter, projectId, focusOnLoad]);

  useEffect(() => {
    setOffset((prev) => Math.floor(prev / limit) * limit);
  }, [limit]);

  useEffect(() => {
    if (selected && !selected.seen) {
      void markSeen(selected.id);
    }
  }, [selected?.id, selected?.seen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") {
        e.preventDefault();
        if (viewMode === "grid") {
          nextPage();
        } else {
          next();
        }
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        if (viewMode === "grid") {
          prevPage();
        } else {
          prev();
        }
      } else if (e.key === "p") {
        e.preventDefault();
        togglePick(true);
      } else if (e.key === "r") {
        e.preventDefault();
        toggleSeen(true);
      } else if (e.key === "u") {
        e.preventDefault();
        togglePick(false);
        toggleSeen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const init = async () => {
    try {
      const state = await fetchProjectState(projectId);
      setOffset(state.lastOffset ?? 0);
      setProjectIndexId(state.indexId);
      void loadOtherProjects(state.indexId);
      if (state.lastImageId) {
        console.log("[culling] init with lastImageId", state.lastImageId);
        setFocusOnLoad(state.lastImageId);
      }
    } catch (err) {
      setError(toMessage(err));
    }
  };

  const loadOtherProjects = async (indexId: number) => {
    try {
      const projects = await fetchProjects();
      const filtered = projects.filter((p) => p.id !== projectId && (p.indexId ?? indexId) === indexId);
      setOtherProjects(filtered);
      const first = filtered[0];
      if (first) setTargetProjectId(first.id);
    } catch (err) {
      setError(toMessage(err));
    }
  };

  const load = async (opts?: { focusImageId?: number | null }) => {
    try {
      const effectiveOffset = offset;
      console.log("[culling] fetchProjectImagesApi", {
        effectiveOffset,
        focusImageId: opts?.focusImageId,
      });
      const data = await fetchProjectImagesApi({
        projectId,
        limit,
        offset: effectiveOffset,
        filter,
        focusImageId: opts?.focusImageId ?? null,
      });
      setImages(data.images);
      if (opts?.focusImageId !== undefined && data.offset !== undefined && data.offset !== offset) {
        console.log("[culling] server offset returned", data.offset);
        setOffset(data.offset);
      }
      if (data.images[0]) {
        console.log("[culling] current first image", data.images[0].id);
        setRating(data.images[0].rating ?? null);
        setNotes("");
        setCurrentFolder(getFolder(data.images[0].path));
      }
      setProgress({ seen: data.seenCount, total: data.totalCount });
    } catch (err) {
      setError(toMessage(err));
    }
  };

  const next = () => setOffset((o) => o + 1);
  const prev = () => setOffset((o) => Math.max(0, o - 1));
  const maxPageOffset = Math.max(0, Math.floor(Math.max(progress.total - 1, 0) / limit) * limit);
  const nextPage = () => setOffset((o) => Math.min(o + limit, maxPageOffset));
  const prevPage = () => setOffset((o) => Math.max(0, o - limit));

  const markSeen = async (imageId: number) => {
    try {
      await updateImageStateApi({
        projectId,
        imageId,
        seen: true,
      });
      setImages((prev) =>
        prev.map((img) => (img.id === imageId ? { ...img, seen: 1 } : img)),
      );
    } catch (err) {
      setError(toMessage(err));
    }
  };

  const togglePick = async (value: boolean) => {
    if (!selected) return;
    await updateImageStateApi({
      projectId,
      imageId: selected.id,
      inProject: value,
      seen: true,
      rating,
      notes,
    });
    void load();
  };

  const toggleSeen = async (value: boolean) => {
    if (!selected) return;
    await updateImageStateApi({
      projectId,
      imageId: selected.id,
      seen: value,
      rating,
      notes,
    });
    void load();
  };

  const saveRatingNotes = async () => {
    if (!selected) return;
    await updateImageStateApi({
      projectId,
      imageId: selected.id,
      rating,
      notes,
    });
    void load();
  };

  const undo = async () => {
    try {
      await undoApi(projectId);
      await load();
    } catch (err) {
      setError(toMessage(err));
    }
  };

  const addToOtherProject = async () => {
    if (!selected || !targetProjectId) return;
    try {
      await updateImageStateApi({
        projectId: targetProjectId,
        imageId: selected.id,
        inProject: true,
        seen: true,
      });
      setInfo("Added to project");
    } catch (err) {
      setError(toMessage(err));
    }
  };

  const thumbUrl = useMemo(() => {
    if (!selected) return null;
    return `${import.meta.env.VITE_API_BASE ?? "http://localhost:4001"}/api/thumbnails/${selected.id}`;
  }, [selected]);

  const fullUrl = useMemo(() => {
    if (!selected) return null;
    // Request full resolution; server will only convert format (e.g., DNG -> JPEG) without downscaling.
    return `${import.meta.env.VITE_API_BASE ?? "http://localhost:4001"}/api/images/${selected.id}`;
  }, [selected]);

  return (
    <div className="culling">
      <div className="controls row">
        <select value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
          <option value="all">All</option>
          <option value="seen">Seen</option>
          <option value="unseen">Unseen</option>
          <option value="in_project">In Project</option>
          <option value="not_in_project">Not in Project</option>
        </select>
        <label>
          Page size
          <select value={limit} onChange={(e) => setLimit(Number(e.target.value))}>
            {[1, 4, 9, 15, 30].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <div className="muted">
          Shortcuts: ←/→ navigation, P pick, R seen, U undo seen/pick
        </div>
        <div className="meta">
          Progress: Seen {progress.seen}/{progress.total}
          {currentFolder ? ` • Folder: ${currentFolder}` : ""}
        </div>
        <div className="row" style={{ alignItems: "center" }}>
          <button
            className="icon-button"
            onClick={() => setViewMode("single")}
            disabled={viewMode === "single"}
          >
            Single
          </button>
          <button
            className="icon-button"
            onClick={() => setViewMode("grid")}
            disabled={viewMode === "grid"}
          >
            Grid
          </button>
        </div>
      </div>

      {error && <div className="error">{error}</div>}
      {info && <div className="meta">{info}</div>}

      {selected && viewMode === "single" && (
        <div className="viewer">
          <div className="status-row">
            <div>Seen: {selected.seen ? "Yes" : "No"}</div>
            <div>In project: {selected.inProject ? "Yes" : "No"}</div>
            <div>Rating: {selected.rating ?? "–"}</div>
            <div>{selected.path ? selected.path.split(/[\\/]/).pop() : ""}</div>
          </div>
          {otherProjects.length > 0 && (
            <div className="row" style={{ alignItems: "center", marginBottom: 8 }}>
              <select
                value={targetProjectId ?? ""}
                onChange={(e) => setTargetProjectId(Number(e.target.value))}
              >
                {otherProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <button onClick={addToOtherProject} disabled={!targetProjectId}>
                Add to project
              </button>
            </div>
          )}
          {fullUrl && <img src={fullUrl} alt="full" className="hero" />}
          <div className="notes-row">
            <label>
              Rating
              <select
                value={rating ?? ""}
                onChange={(e) => setRating(e.target.value ? Number(e.target.value) : null)}
              >
                <option value="">None</option>
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label className="grow">
              Notes
              <input value={notes} onChange={(e) => setNotes(e.target.value)} />
            </label>
            <button onClick={saveRatingNotes}>Save</button>
            <button onClick={undo}>Undo last</button>
          </div>
        </div>
      )}

      {viewMode === "single" && (
        <div className="strip">
          {images.map((img) => (
            <div
              key={img.id}
              className={`thumb ${img.id === selected?.id ? "active" : ""}`}
              onClick={() => {
                const idx = images.findIndex((i) => i.id === img.id);
                if (idx >= 0) {
                  setOffset(offset + idx);
                }
              }}
            >
              <img
                src={`${import.meta.env.VITE_API_BASE ?? "http://localhost:4001"}/api/thumbnails/${img.id}`}
                alt=""
              />
              <div className="thumb-meta">
                {img.inProject ? "✅" : img.seen ? "👁️" : "•"}
              </div>
            </div>
          ))}
        </div>
      )}

      {viewMode === "grid" && (
        <>
          <div className="row" style={{ alignItems: "center", marginTop: 8 }}>
            <button className="icon-button" onClick={prevPage} disabled={offset === 0}>
              ← Page
            </button>
            <button
              className="icon-button"
              onClick={nextPage}
              disabled={offset >= maxPageOffset}
            >
              Page →
            </button>
            <div className="muted">
              Page {currentPage + 1} / {totalPages}
            </div>
          </div>
          <div className="grid-gallery">
            {images.map((img) => (
              <div
                key={img.id}
                className={`grid-card ${img.inProject ? "picked" : ""}`}
                onClick={() => {
                  setOffset(offset + images.findIndex((i) => i.id === img.id));
                  setViewMode("single");
                }}
              >
                <img
                  src={`${import.meta.env.VITE_API_BASE ?? "http://localhost:4001"}/api/thumbnails/${img.id}`}
                  alt=""
                />
                <div className="grid-meta">
                  #{img.traversalOrder} • {img.inProject ? "Picked" : img.seen ? "Seen" : "New"}
                </div>
              </div>
            ))}
            {images.length === 0 && <div className="muted">No images in this page.</div>}
          </div>
        </>
      )}
    </div>
  );
}

function toMessage(err: unknown) {
  if (err instanceof Error) return err.message;
  return String(err);
}

function getFolder(p: string) {
  const parts = p.split(/[\\/]/);
  parts.pop();
  return parts.join("/");
}
