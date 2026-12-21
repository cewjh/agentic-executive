-- 0004_workspace_isolation.sql
-- Expand-contract migration: ephemeral anonymous workspace isolation,
-- per-workspace plugin state, atomic daily usage quotas, and workspace-scoped FTS5 v2 (Invariant #10).
-- Note: installed_plugins and legacy FTS5 tables are preserved for safe rollout compatibility.

PRAGMA defer_foreign_keys = ON;

CREATE TABLE IF NOT EXISTS workspaces (
	id TEXT PRIMARY KEY,
	created_at TEXT NOT NULL,
	last_active_at TEXT NOT NULL,
	expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_workspaces_expires_at ON workspaces(expires_at);
CREATE INDEX IF NOT EXISTS idx_workspaces_last_active ON workspaces(last_active_at);

CREATE TABLE IF NOT EXISTS workspace_plugins (
	workspace_id TEXT NOT NULL,
	id TEXT NOT NULL CHECK (id IN ('workspace-hub', 'knowledge-hub', 'web-research')),
	enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
	config_json TEXT NOT NULL DEFAULT '{}',
	updated_at TEXT NOT NULL,
	PRIMARY KEY (workspace_id, id)
);
CREATE INDEX IF NOT EXISTS idx_workspace_plugins_ws ON workspace_plugins(workspace_id);

CREATE TABLE IF NOT EXISTS workspace_usage (
	workspace_id TEXT NOT NULL,
	day TEXT NOT NULL,
	chat_turns INTEGER NOT NULL DEFAULT 0,
	kb_uploads INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (workspace_id, day)
);
CREATE INDEX IF NOT EXISTS idx_workspace_usage_day ON workspace_usage(day);

-- Recreate users with composite UNIQUE(workspace_id, email) and tasks with composite UNIQUE(workspace_id, key).
-- Drop tasks before users so foreign_keys=ON succeeds cleanly even outside an explicit transaction.
CREATE TABLE IF NOT EXISTS users_v2 (
	id TEXT PRIMARY KEY,
	workspace_id TEXT NOT NULL DEFAULT 'legacy',
	name TEXT NOT NULL,
	email TEXT NOT NULL,
	role TEXT NOT NULL,
	department TEXT NOT NULL,
	weekly_capacity_hours REAL NOT NULL DEFAULT 40,
	avatar_initials TEXT NOT NULL,
	status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived', 'deleted')),
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	UNIQUE (workspace_id, email)
);
INSERT OR IGNORE INTO users_v2 (id, workspace_id, name, email, role, department, weekly_capacity_hours, avatar_initials, status, created_at, updated_at)
SELECT id, 'legacy', name, email, role, department, weekly_capacity_hours, avatar_initials, status, created_at, updated_at FROM users;

CREATE TABLE IF NOT EXISTS tasks_v2 (
	id TEXT PRIMARY KEY,
	workspace_id TEXT NOT NULL DEFAULT 'legacy',
	key TEXT NOT NULL,
	title TEXT NOT NULL,
	description TEXT NOT NULL DEFAULT '',
	status TEXT NOT NULL CHECK (status IN ('backlog', 'todo', 'in_progress', 'in_review', 'done', 'cancelled')),
	priority TEXT NOT NULL CHECK (priority IN ('p0', 'p1', 'p2', 'p3')),
	assignee_id TEXT REFERENCES users_v2(id),
	estimated_hours REAL NOT NULL DEFAULT 4,
	due_date TEXT,
	record_state TEXT NOT NULL DEFAULT 'active' CHECK (record_state IN ('active', 'deleted')),
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	UNIQUE (workspace_id, key)
);
INSERT OR IGNORE INTO tasks_v2 (id, workspace_id, key, title, description, status, priority, assignee_id, estimated_hours, due_date, record_state, created_at, updated_at)
SELECT id, 'legacy', key, title, description, status, priority, assignee_id, estimated_hours, due_date, record_state, created_at, updated_at FROM tasks;

DROP TABLE tasks;
DROP TABLE users;
ALTER TABLE users_v2 RENAME TO users;
ALTER TABLE tasks_v2 RENAME TO tasks;

CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);
CREATE INDEX IF NOT EXISTS idx_users_ws_status ON users(workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_id);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_tasks_due_date ON tasks(due_date);
CREATE INDEX IF NOT EXISTS idx_tasks_record_state ON tasks(record_state);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_state ON tasks(workspace_id, record_state);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_assignee ON tasks(workspace_id, assignee_id);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_status ON tasks(workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_due_date ON tasks(workspace_id, due_date);

-- Expand KB & audit tables with workspace_id
ALTER TABLE kb_documents ADD COLUMN workspace_id TEXT NOT NULL DEFAULT 'legacy';
CREATE INDEX IF NOT EXISTS idx_kb_docs_ws_status_updated ON kb_documents(workspace_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_kb_docs_ws_family ON kb_documents(workspace_id, doc_family_id);
CREATE INDEX IF NOT EXISTS idx_kb_docs_ws_hash ON kb_documents(workspace_id, content_hash);
CREATE INDEX IF NOT EXISTS idx_kb_docs_ws_workflow ON kb_documents(workspace_id, workflow_id);

ALTER TABLE kb_document_chunks ADD COLUMN workspace_id TEXT NOT NULL DEFAULT 'legacy';
CREATE INDEX IF NOT EXISTS idx_kb_chunks_ws_doc ON kb_document_chunks(workspace_id, document_id);
CREATE INDEX IF NOT EXISTS idx_kb_chunks_ws_status ON kb_document_chunks(workspace_id, status);

ALTER TABLE kb_memories ADD COLUMN workspace_id TEXT NOT NULL DEFAULT 'legacy';
CREATE INDEX IF NOT EXISTS idx_kb_memories_ws_status_kind_updated ON kb_memories(workspace_id, status, kind, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_kb_memories_ws_hash ON kb_memories(workspace_id, content_hash);
CREATE INDEX IF NOT EXISTS idx_kb_memories_ws_status ON kb_memories(workspace_id, status);

ALTER TABLE audit_actions ADD COLUMN workspace_id TEXT NOT NULL DEFAULT 'legacy';
CREATE INDEX IF NOT EXISTS idx_audit_ws_entity ON audit_actions(workspace_id, entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_ws_created ON audit_actions(workspace_id, created_at);

-- Workspace-scoped FTS5 v2 tables (workspace_id is hyphen-free atomic token under unicode61)
CREATE VIRTUAL TABLE IF NOT EXISTS kb_document_chunks_fts_v2 USING fts5(
	chunk_id UNINDEXED,
	workspace_id,
	content,
	heading,
	tokenize = 'unicode61'
);

CREATE VIRTUAL TABLE IF NOT EXISTS kb_memories_fts_v2 USING fts5(
	memory_id UNINDEXED,
	workspace_id,
	content,
	tokenize = 'unicode61'
);
