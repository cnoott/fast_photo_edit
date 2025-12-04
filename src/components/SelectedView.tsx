import React, { useEffect, useState } from "react";
import { fetchProjectImagesApi } from "../frontendApi";

interface Props {
  projectId: number;
  onBack: () => void;
  onOpenCulling: () => void;
}

export function SelectedView({ projectId, onBack, onOpenCulling }: Props) {
  const [items, setItems] = useState<
    Array<{ id: number; path: string; traversalOrder: number; seen: number; inProject: number; rating: number | null }>
  >([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void load(true);
  }, [projectId]);

  const load = async (reset = false) => {
    try {
      setLoading(true);
      const res = await fetchProjectImagesApi({
        projectId,
        filter: "in_project",
        offset: reset ? 0 : offset,
        limit: 60,
      });
      const newItems = reset ? res.images : [...items, ...res.images];
      setItems(newItems);
      setHasMore(newItems.length < res.totalCount);
      setOffset((reset ? 0 : offset) + res.images.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="card">
      <div className="row-space" style={{ alignItems: "center" }}>
        <button className="icon-button" onClick={onBack}>
          ← Projects
        </button>
        <div className="row" style={{ gap: "8px" }}>
          <div className="muted">Chosen view</div>
          <button className="icon-button" onClick={onOpenCulling}>
            Open culling
          </button>
        </div>
      </div>

      {error && <div className="error">{error}</div>}
      {loading && items.length === 0 && <div className="muted">Loading…</div>}

      <div className="selected-grid">
        {items.map((img) => (
          <div key={img.id} className="thumb">
            <img
              src={`${import.meta.env.VITE_API_BASE ?? "http://localhost:4001"}/api/thumbnails/${img.id}`}
              alt=""
            />
            <div className="thumb-meta">#{img.traversalOrder}</div>
          </div>
        ))}
        {items.length === 0 && !loading && <div className="muted">No images selected yet.</div>}
      </div>

      {hasMore && (
        <div className="actions">
          <button onClick={() => load(false)} disabled={loading}>
            Load more
          </button>
        </div>
      )}
    </div>
  );
}
