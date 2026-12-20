-- 0002_kb_document_summary.sql
-- Expand-contract migration: add nullable AI-generated summary to kb_documents
-- and composite indexes for low-read Knowledge Hub manifest queries (Invariant #10).

ALTER TABLE kb_documents ADD COLUMN summary TEXT;

CREATE INDEX IF NOT EXISTS idx_kb_docs_status_updated
	ON kb_documents(status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_kb_memories_status_kind_updated
	ON kb_memories(status, kind, updated_at DESC);
