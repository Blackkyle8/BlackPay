import pg from 'pg'

// bigint and numeric sums come back as strings; every amount here fits a safe integer.
pg.types.setTypeParser(20, Number)
pg.types.setTypeParser(1700, Number)

export type Db = pg.Pool
export type Tx = pg.PoolClient | pg.Pool
export type Row = Record<string, any>

export interface Shared {
  /** Our own schema in a database that other services also use. */
  schema: string
  /** The database we expect to be in; anything else is refused. */
  database: string
  /** A session-mode port: a transaction pooler would forget the search path. */
  port?: number
}

export function connect(url: string, shared?: Shared): Db {
  if (shared && !/^[a-z][a-z0-9_]{0,62}$/.test(shared.schema)) throw new Error('bad schema name')
  if (shared) {
    const parsed = new URL(url)
    if (shared.port) parsed.port = String(shared.port)
    // The platform's database machines sign their own certificate and do not hand it
    // out, so sslmode=require means what it means to libpq: encrypted, not verified.
    // Before real money moves this needs a certificate we can check.
    if (parsed.searchParams.get('sslmode') === 'require') parsed.searchParams.set('uselibpqcompat', 'true')
    // Options in the address would replace ours.
    parsed.searchParams.delete('options')
    url = parsed.toString()
  }
  // Set when the connection is made, so no query can run before it. Only our schema:
  // nothing of another service can be read or written by an unqualified name.
  const pool = new pg.Pool({ connectionString: url, max: 5, ...(shared ? { options: `-c search_path=${shared.schema}` } : {}) })
  // The platform's database can drop that startup option, so say it again on every new
  // connection. It is queued ahead of whatever the connection is handed out for.
  if (shared) pool.on('connect', (client) => {
    client.query(`set search_path to "${shared.schema}"`).catch((error) => console.error('search path not set', error.message))
  })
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

/** Makes our schema and refuses to start anywhere but in it. */
export async function claimSchema(db: Db, shared: Shared) {
  const found = (await one(db, 'select current_database() as name'))!
  if (found.name !== shared.database) throw new Error(`connected to ${found.name}, not ${shared.database}`)
  await db.query(`create schema if not exists "${shared.schema}"`)
  const now = (await one(db, 'select current_schema() as name'))!
  if (now.name !== shared.schema) throw new Error(`search path is ${now.name}, not ${shared.schema}`)
}
