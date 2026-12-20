-- 0003_task_key_counter.sql
-- Expand-contract migration: atomic key counter for race-free concurrent task creation (Invariant #10).

CREATE TABLE IF NOT EXISTS counters (
	name TEXT PRIMARY KEY,
	value INTEGER NOT NULL
);

INSERT OR IGNORE INTO counters (name, value)
VALUES (
	'task_key',
	MAX(
		100 + (SELECT COUNT(*) FROM tasks),
		COALESCE(
			(
				SELECT MAX(CAST(SUBSTR(key, 5) AS INTEGER))
				FROM tasks
				WHERE key LIKE 'TSK-%'
					AND LENGTH(SUBSTR(key, 5)) > 0
					AND SUBSTR(key, 5) NOT GLOB '*[^0-9]*'
			),
			100
		)
	)
);
