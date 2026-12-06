import pg from 'pg'

// One shared connection pool is enough for this small server.
export class Database {
  static instance

  static getInstance() {
    if (!Database.instance) {
      const connectionString = process.env.DATABASE_URL
      if (!connectionString) throw new Error('Set DATABASE_URL before starting the API.')
      Database.instance = new Database(connectionString)
    }
    return Database.instance
  }

  constructor(connectionString) {
    this.pool = new pg.Pool({ connectionString, max: 5 })
  }

  query(text, values) {
    return this.pool.query(text, values)
  }

  close() {
    return this.pool.end()
  }
}
