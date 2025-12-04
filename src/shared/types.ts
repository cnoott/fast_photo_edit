export interface ImageRow {
  id: number;
  path: string;
  folderPath: string;
  traversalOrder: number;
  createdAt: string;
  modifiedAt: string;
}

export interface ProjectRow {
  id: number;
  name: string;
  slug: string;
  indexId?: number;
  createdAt: string;
  lastOpenedAt: string | null;
}

export interface ProjectImageStateRow {
  projectId: number;
  imageId: number;
  seen: number;
  inProject: number;
  rating: number | null;
  notes: string | null;
  firstSeenAt: string | null;
  lastUpdatedAt: string | null;
}

export type AppStateKey =
  | "root_dir"
  | "sorting_key"
  | "last_active_project_id"
  | "last_indexed_cursor";
