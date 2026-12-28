// Admins are made from the server's shell, never from a web page.
import { connect, one } from './db.ts'

const db = connect(process.env.DATABASE_URL!)
const user = await one(db, 'update users set is_admin = true where email = $1 returning email', [process.argv[2]])
console.log(user ? `admin: ${user.email}` : 'no such user; sign up first')
await db.end()
