import { Database } from "bun:sqlite";

export function createTables(db: Database) {
  db.run("PRAGMA journal_mode = WAL;");
  db.run("PRAGMA foreign_keys = ON;");

  const columnExists = (table: string, column: string): boolean => {
    const rows = db.query("PRAGMA table_info(" + table + ")").all() as Array<{ name: string }>;
    return rows.some((r) => r.name === column);
  };

  db.run(`
    CREATE TABLE IF NOT EXISTS indexes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      root_path TEXT NOT NULL UNIQUE,
      sorting_key TEXT NOT NULL DEFAULT 'created_at',
      created_at TEXT NOT NULL
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS images (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      index_id INTEGER NOT NULL DEFAULT 1,
      path TEXT NOT NULL,
      folder_path TEXT NOT NULL,
      traversal_order INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      modified_at TEXT NOT NULL,
      FOREIGN KEY (index_id) REFERENCES indexes(id) ON DELETE CASCADE,
      UNIQUE (index_id, path)
    );
  `);
  db.run(
    "CREATE INDEX IF NOT EXISTS idx_images_traversal ON images(traversal_order);",
  );
  db.run("CREATE INDEX IF NOT EXISTS idx_images_folder ON images(folder_path);");

  db.run(`
    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      index_id INTEGER NOT NULL DEFAULT 1,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      last_opened_at TEXT,
      FOREIGN KEY (index_id) REFERENCES indexes(id) ON DELETE CASCADE
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS project_image_state (
      project_id INTEGER NOT NULL,
      image_id INTEGER NOT NULL,
      seen INTEGER NOT NULL DEFAULT 0,
      in_project INTEGER NOT NULL DEFAULT 0,
      rating INTEGER,
      notes TEXT,
      first_seen_at TEXT,
      last_updated_at TEXT,
      PRIMARY KEY (project_id, image_id),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (image_id) REFERENCES images(id) ON DELETE CASCADE
    );
  `);
  db.run(
    "CREATE INDEX IF NOT EXISTS idx_project_image_state_seen ON project_image_state(project_id, seen);",
  );
  db.run(
    "CREATE INDEX IF NOT EXISTS idx_project_image_state_in_project ON project_image_state(project_id, in_project);",
  );

  db.run(`
    CREATE TABLE IF NOT EXISTS app_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS thumbnails (
      image_id INTEGER PRIMARY KEY,
      thumb_path TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      format TEXT NOT NULL,
      width INTEGER NOT NULL,
      height INTEGER NOT NULL,
      last_accessed_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (image_id) REFERENCES images(id) ON DELETE CASCADE
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS project_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      image_id INTEGER NOT NULL,
      prev_seen INTEGER,
      prev_in_project INTEGER,
      prev_rating INTEGER,
      prev_notes TEXT,
      prev_first_seen_at TEXT,
      prev_last_updated_at TEXT,
      had_row INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (image_id) REFERENCES images(id) ON DELETE CASCADE
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS project_settings (
      project_id INTEGER PRIMARY KEY,
      export_path TEXT,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS project_state (
      project_id INTEGER PRIMARY KEY,
      last_image_id INTEGER,
      last_offset INTEGER DEFAULT 0,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (last_image_id) REFERENCES images(id) ON DELETE SET NULL
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS indexer_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      root_path TEXT NOT NULL,
      sorting_key TEXT NOT NULL DEFAULT 'created_at',
      current_index_id INTEGER DEFAULT 1,
      last_cursor TEXT,
      last_run_started_at TEXT,
      last_run_finished_at TEXT
    );
  `);

  // Lightweight migrations for existing installs (guarded).
  if (!columnExists("images", "index_id")) {
    db.run("ALTER TABLE images ADD COLUMN index_id INTEGER NOT NULL DEFAULT 1;");
  }
  if (!columnExists("projects", "index_id")) {
    db.run("ALTER TABLE projects ADD COLUMN index_id INTEGER NOT NULL DEFAULT 1;");
  }
  if (!columnExists("indexer_state", "current_index_id")) {
    db.run("ALTER TABLE indexer_state ADD COLUMN current_index_id INTEGER DEFAULT 1;");
  }
  db.run(
    "INSERT OR IGNORE INTO indexes (id, root_path, sorting_key, created_at) VALUES (1, '', 'created_at', datetime('now'));",
  );
  db.run(
    "INSERT OR IGNORE INTO indexer_state (id, root_path, sorting_key, current_index_id) VALUES (1, '', 'created_at', 1);",
  );
}
