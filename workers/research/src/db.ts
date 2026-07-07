import pg from 'pg';

export type Db = pg.Pool;

export function createPool(connectionString = process.env.DATABASE_URL): pg.Pool {
  if (!connectionString) throw new Error('DATABASE_URL が未設定です');
  return new pg.Pool({ connectionString, max: 5 });
}

export async function emitEvent(db: Db, investigationId: string, type: string, payload: unknown): Promise<void> {
  await db.query('insert into investigation_events (investigation_id, type, payload) values ($1, $2, $3)', [
    investigationId,
    type,
    JSON.stringify(payload),
  ]);
}
