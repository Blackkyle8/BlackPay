import { readdirSync, readFileSync } from 'node:fs'
import { connect, one, transaction, type Db } from './db.ts'

export async function migrate(db: Db): Promise<void> {
  await db.query('create table if not exists schema_migrations (name text primary key)')
  await db.query('alter table schema_migrations enable row level security')
  const dir = new URL('../db/', import.meta.url)
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    await transaction(db, async (tx) => {
      await tx.query('select pg_advisory_xact_lock(727274)')
      if (await one(tx, 'select 1 from schema_migrations where name = $1', [name])) return
      await tx.query(readFileSync(new URL(name, dir), 'utf8'))
      await tx.query('insert into schema_migrations values ($1)', [name])
    })
  }
}

if (import.meta.filename === process.argv[1]) {
  const db = connect(process.env.DATABASE_URL!)
  await migrate(db)
  await db.end()
}
