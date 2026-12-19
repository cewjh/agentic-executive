export async function checkDatabaseHealth(db: D1Database): Promise<boolean> {
	const row = await db.prepare("SELECT 1 AS ok").first<{ ok: number }>();
	return row?.ok === 1;
}

export async function countUsers(db: D1Database): Promise<number> {
	const row = await db
		.prepare("SELECT COUNT(*) AS count FROM users WHERE status = 'active'")
		.first<{ count: number }>();
	return row?.count ?? 0;
}

export async function countAllUsers(db: D1Database): Promise<number> {
	const row = await db.prepare("SELECT COUNT(*) AS count FROM users").first<{ count: number }>();
	return row?.count ?? 0;
}
