export const SCHEMA3_OPERATIONAL_DDL = [
  `CREATE TABLE history_data (id INTEGER PRIMARY KEY AUTOINCREMENT, be_link TEXT, be_date TEXT, hs_code TEXT, item TEXT, importer TEXT, exporter TEXT, country TEXT, tot_fc REAL, qty REAL, unit TEXT, agent_name TEXT, file_name TEXT, source TEXT DEFAULT 'real', uploaded_at DATETIME DEFAULT CURRENT_TIMESTAMP, file_id TEXT)`,
  `CREATE TABLE contact_cache (id INTEGER PRIMARY KEY AUTOINCREMENT, company_name TEXT UNIQUE, address TEXT, phone TEXT, email TEXT, linkedin TEXT, industry TEXT, website TEXT, details_json TEXT, fetched_at DATETIME DEFAULT CURRENT_TIMESTAMP, source TEXT DEFAULT 'api')`,
  `CREATE TABLE search_query_cache (query TEXT PRIMARY KEY, response TEXT, cached_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE scraped_url_cache (url TEXT PRIMARY KEY, content TEXT, cached_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)`,
  `CREATE TABLE research_jobs (id TEXT PRIMARY KEY, status TEXT NOT NULL, importer_exporter_mode TEXT, total_companies INTEGER, completed_companies INTEGER, current_company TEXT, current_stage TEXT, company_ids TEXT, company_states TEXT, resource_usage TEXT, error_message TEXT, is_pilot INTEGER DEFAULT 0, pilot_authorized INTEGER DEFAULT 0, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE v1_contact_enrichment (company_id TEXT PRIMARY KEY, run_id TEXT NOT NULL, overlay_json TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE company_aliases (alias_id TEXT PRIMARY KEY, alias_key TEXT UNIQUE NOT NULL, canonical_id TEXT NOT NULL, canonical_key TEXT NOT NULL, country TEXT NOT NULL CHECK(length(country) BETWEEN 1 AND 100), proof_json TEXT NOT NULL CHECK(length(proof_json) BETWEEN 1 AND 8192), created_at TEXT NOT NULL, CHECK(alias_id <> canonical_id), CHECK(alias_key <> canonical_key), CHECK(substr(alias_key, -length(country)-2) = '__' || country), CHECK(substr(canonical_key, -length(country)-2) = '__' || country))`,
  `CREATE INDEX company_aliases_canonical ON company_aliases(canonical_id)`,
  `CREATE TABLE rate_limit_windows (bucket_key TEXT PRIMARY KEY, window_start INTEGER NOT NULL, count INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL)`,
  `CREATE INDEX idx_rate_limit_windows_window ON rate_limit_windows(window_start)`,
  `CREATE INDEX idx_history_file_id ON history_data(file_id)`,
];
