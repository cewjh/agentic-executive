-- 0001_initial_schema.sql
-- Expand-contract D1 SQLite schema for Agentic Executive.
-- All WHERE/JOIN/FK columns are indexed (Invariant #10).
-- FTS5 tables have NO SQLite triggers; Worker DB.batch([...]) syncs them explicitly.

CREATE TABLE IF NOT EXISTS users (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	email TEXT NOT NULL UNIQUE,
	role TEXT NOT NULL,
	department TEXT NOT NULL,
	weekly_capacity_hours REAL NOT NULL DEFAULT 40,
	avatar_initials TEXT NOT NULL,
	status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived', 'deleted')),
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);

CREATE TABLE IF NOT EXISTS tasks (
	id TEXT PRIMARY KEY,
	key TEXT NOT NULL UNIQUE,
	title TEXT NOT NULL,
	description TEXT NOT NULL DEFAULT '',
	status TEXT NOT NULL CHECK (status IN ('backlog', 'todo', 'in_progress', 'in_review', 'done', 'cancelled')),
	priority TEXT NOT NULL CHECK (priority IN ('p0', 'p1', 'p2', 'p3')),
	assignee_id TEXT REFERENCES users(id),
	estimated_hours REAL NOT NULL DEFAULT 4,
	due_date TEXT,
	record_state TEXT NOT NULL DEFAULT 'active' CHECK (record_state IN ('active', 'deleted')),
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_id);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_tasks_due_date ON tasks(due_date);
CREATE INDEX IF NOT EXISTS idx_tasks_record_state ON tasks(record_state);

CREATE TABLE IF NOT EXISTS installed_plugins (
	id TEXT PRIMARY KEY CHECK (id IN ('workspace-hub', 'knowledge-hub', 'web-research')),
	enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
	config_json TEXT NOT NULL DEFAULT '{}',
	updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kb_documents (
	id TEXT PRIMARY KEY,
	doc_family_id TEXT NOT NULL,
	version_ordinal INTEGER NOT NULL DEFAULT 1,
	title TEXT NOT NULL,
	filename TEXT NOT NULL,
	mime_type TEXT NOT NULL,
	size_bytes INTEGER NOT NULL,
	r2_key TEXT NOT NULL,
	content_hash TEXT NOT NULL,
	chunk_count INTEGER NOT NULL DEFAULT 0,
	workflow_id TEXT,
	status TEXT NOT NULL CHECK (status IN ('indexing', 'active', 'superseded', 'deleted', 'failed')),
	error_code TEXT,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kb_docs_status ON kb_documents(status);
CREATE INDEX IF NOT EXISTS idx_kb_docs_family ON kb_documents(doc_family_id);
CREATE INDEX IF NOT EXISTS idx_kb_docs_hash ON kb_documents(content_hash);
CREATE INDEX IF NOT EXISTS idx_kb_docs_workflow ON kb_documents(workflow_id);

CREATE TABLE IF NOT EXISTS kb_document_chunks (
	id TEXT PRIMARY KEY,
	document_id TEXT NOT NULL REFERENCES kb_documents(id),
	chunk_index INTEGER NOT NULL,
	content TEXT NOT NULL,
	heading TEXT,
	token_estimate INTEGER NOT NULL,
	status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'superseded', 'deleted')),
	created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kb_chunks_doc ON kb_document_chunks(document_id);
CREATE INDEX IF NOT EXISTS idx_kb_chunks_status ON kb_document_chunks(status);

CREATE VIRTUAL TABLE IF NOT EXISTS kb_document_chunks_fts USING fts5(
	chunk_id UNINDEXED,
	content,
	heading,
	tokenize = 'unicode61'
);

CREATE TABLE IF NOT EXISTS kb_memories (
	id TEXT PRIMARY KEY,
	kind TEXT NOT NULL CHECK (kind IN ('fact', 'preference', 'rule', 'episode')),
	content TEXT NOT NULL,
	content_hash TEXT NOT NULL,
	source TEXT NOT NULL,
	supersedes_id TEXT REFERENCES kb_memories(id),
	conflict_with_id TEXT REFERENCES kb_memories(id),
	status TEXT NOT NULL CHECK (status IN ('active', 'pending_conflict', 'superseded', 'deleted')),
	expires_at TEXT,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	last_used_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_kb_memories_status ON kb_memories(status);
CREATE INDEX IF NOT EXISTS idx_kb_memories_hash ON kb_memories(content_hash);
CREATE INDEX IF NOT EXISTS idx_kb_memories_kind ON kb_memories(kind);
CREATE INDEX IF NOT EXISTS idx_kb_memories_supersedes ON kb_memories(supersedes_id);
CREATE INDEX IF NOT EXISTS idx_kb_memories_conflict ON kb_memories(conflict_with_id);

CREATE VIRTUAL TABLE IF NOT EXISTS kb_memories_fts USING fts5(
	memory_id UNINDEXED,
	content,
	tokenize = 'unicode61'
);

CREATE TABLE IF NOT EXISTS audit_actions (
	id TEXT PRIMARY KEY,
	entity_type TEXT NOT NULL,
	entity_id TEXT NOT NULL,
	action TEXT NOT NULL,
	previous_state_json TEXT,
	new_state_json TEXT,
	undone_at TEXT,
	summary_code TEXT NOT NULL,
	summary_params_json TEXT NOT NULL DEFAULT '{}',
	created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_actions(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_actions(created_at);
