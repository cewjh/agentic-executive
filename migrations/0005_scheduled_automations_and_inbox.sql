-- 0005_scheduled_automations_and_inbox.sql
-- Expand-contract migration: unified scheduled automations, run history,
-- executive inbox, idempotency keys, and daily scheduled run quota (Invariant #10).

ALTER TABLE workspace_usage ADD COLUMN scheduled_runs INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS scheduled_jobs (
	id TEXT PRIMARY KEY,
	workspace_id TEXT NOT NULL,
	title TEXT NOT NULL,
	prompt TEXT NOT NULL,
	access_mode TEXT NOT NULL CHECK (access_mode IN ('read_only', 'read_write')),
	schedule_spec_json TEXT NOT NULL,
	timezone TEXT NOT NULL,
	locale TEXT NOT NULL CHECK (locale IN ('en', 'tr')),
	status TEXT NOT NULL CHECK (status IN ('active', 'paused', 'completed', 'auto_paused')),
	next_run_at TEXT,
	last_run_at TEXT,
	run_count INTEGER NOT NULL DEFAULT 0,
	consecutive_failures INTEGER NOT NULL DEFAULT 0,
	last_error_code TEXT,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_scheduled_jobs_ws_status_next ON scheduled_jobs(workspace_id, status, next_run_at);
CREATE INDEX IF NOT EXISTS idx_scheduled_jobs_ws_updated ON scheduled_jobs(workspace_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS job_runs (
	id TEXT PRIMARY KEY,
	workspace_id TEXT NOT NULL,
	job_id TEXT NOT NULL REFERENCES scheduled_jobs(id) ON DELETE CASCADE,
	trigger_type TEXT NOT NULL CHECK (trigger_type IN ('scheduled', 'manual', 'dry_run')),
	scheduled_for TEXT,
	status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'skipped', 'failed')),
	summary_markdown TEXT NOT NULL DEFAULT '',
	actions_json TEXT NOT NULL DEFAULT '[]',
	skip_reason TEXT,
	error_code TEXT,
	error_message TEXT,
	started_at TEXT NOT NULL,
	finished_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_job_runs_ws_job_started ON job_runs(workspace_id, job_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_job_runs_ws_started ON job_runs(workspace_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_job_runs_job_id ON job_runs(job_id);

CREATE TABLE IF NOT EXISTS inbox_items (
	id TEXT PRIMARY KEY,
	workspace_id TEXT NOT NULL,
	job_id TEXT,
	run_id TEXT,
	kind TEXT NOT NULL CHECK (kind IN ('briefing', 'action_receipt', 'alert')),
	severity TEXT NOT NULL CHECK (severity IN ('info', 'warn', 'danger')),
	title TEXT NOT NULL,
	body_markdown TEXT NOT NULL,
	meta_code TEXT,
	meta_params_json TEXT NOT NULL DEFAULT '{}',
	actions_json TEXT NOT NULL DEFAULT '[]',
	status TEXT NOT NULL DEFAULT 'unread' CHECK (status IN ('unread', 'read', 'archived')),
	created_at TEXT NOT NULL,
	read_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_inbox_ws_status_created ON inbox_items(workspace_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inbox_ws_job ON inbox_items(workspace_id, job_id);

CREATE TABLE IF NOT EXISTS job_idempotency_keys (
	key TEXT PRIMARY KEY,
	workspace_id TEXT NOT NULL,
	job_id TEXT NOT NULL,
	run_id TEXT NOT NULL,
	created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_job_idem_ws_created ON job_idempotency_keys(workspace_id, created_at);
