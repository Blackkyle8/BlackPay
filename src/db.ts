import pg from 'pg'

// bigint and numeric sums come back as strings; every amount here fits a safe integer.
pg.types.setTypeParser(20, Number)
pg.types.setTypeParser(1700, Number)

export type Db = pg.Pool
export type Tx = pg.PoolClient | pg.Pool
export type Row = Record<string, any>

export function connect(url: string): Db {
  const pool = new pg.Pool({ connectionString: url, max: 5 })
  // An idle connection the database closed must not take the server down; the next query reconnects.
  pool.on('error', (error) => console.error('database connection lost', error.message))
  return pool
}

export async function rows<T = Row>(db: Tx, sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query(sql, params)).rows as T[]
}

export async function one<T = Row>(db: Tx, sql: string, params: unknown[] = []): Promise<T | undefined> {
  return (await rows<T>(db, sql, params))[0]
}

export async function transaction<T>(db: Db, run: (tx: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect()
  try {
    await client.query('begin')
    const result = await run(client)
    await client.query('commit')
    return result
  } catch (error) {
    await client.query('rollback')
    throw error
  } finally {
    client.release()
  }
}
