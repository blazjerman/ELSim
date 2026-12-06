import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { Database } from './database.js'
import { app } from './app.js'

const directory = path.dirname(fileURLToPath(import.meta.url))
const schema = await readFile(path.join(directory, 'schema.sql'), 'utf8')
await Database.getInstance().query(schema)
const port = Number(process.env.API_PORT ?? 3001)
const server = app.listen(port, () => console.log(`ELSim API listening on http://localhost:${port}`))

async function stop() {
  server.close()
  await Database.getInstance().close()
}
process.on('SIGINT', () => void stop())
process.on('SIGTERM', () => void stop())
