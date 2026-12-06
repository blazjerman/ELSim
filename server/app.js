import express from 'express'
import { createHash, randomBytes } from 'node:crypto'
import { Database } from './database.js'
import { hashPassword, verifyPassword } from './password.js'

const SESSION_DAYS = 7
const COOKIE_NAME = 'elsim_session'
const MAX_PROJECT_BYTES = 2 * 1024 * 1024
const db = Database.getInstance()
const app = express()
const loginAttempts = new Map()

app.disable('x-powered-by')
app.use(express.json({ limit: '2mb' }))
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff')
  res.set('Referrer-Policy', 'same-origin')
  res.set('Cache-Control', 'no-store')
  next()
})

function sendError(res, status, message) {
  return res.status(status).json({ error: message })
}

function cookieToken(req) {
  const cookie = req.headers.cookie?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE_NAME}=`))
  return cookie ? decodeURIComponent(cookie.slice(COOKIE_NAME.length + 1)) : null
}

function tokenHash(token) {
  return createHash('sha256').update(token).digest('hex')
}

function setSessionCookie(res, token) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : ''
  res.set('Set-Cookie', `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`)
}

function clearSessionCookie(res) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : ''
  res.set('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`)
}

async function createSession(userId, res) {
  const token = randomBytes(32).toString('base64url')
  await db.query(
    'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval \'7 days\')',
    [tokenHash(token), userId],
  )
  setSessionCookie(res, token)
}

async function optionalUser(req, _res, next) {
  try {
    const token = cookieToken(req)
    if (token) {
      const { rows } = await db.query(
        `SELECT users.id, users.email, users.display_name AS "displayName", users.role
         FROM sessions JOIN users ON users.id = sessions.user_id
         WHERE sessions.token_hash = $1 AND sessions.expires_at > now() AND users.is_active = true`,
        [tokenHash(token)],
      )
      req.user = rows[0] ?? null
    }
    next()
  } catch (error) { next(error) }
}

function requireUser(req, res, next) {
  if (!req.user) return sendError(res, 401, 'Please log in to continue.')
  next()
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') return sendError(res, 403, 'Administrator access is required.')
  next()
}

function validProject(project) {
  if (!project || typeof project !== 'object' || Array.isArray(project)) return false
  try { return Buffer.byteLength(JSON.stringify(project), 'utf8') <= MAX_PROJECT_BYTES } catch { return false }
}

function limitedLoginAttempts(req, res, next) {
  const now = Date.now()
  const key = req.ip
  const recent = (loginAttempts.get(key) ?? []).filter((time) => now - time < 15 * 60_000)
  if (recent.length >= 10) return sendError(res, 429, 'Too many account requests. Please wait 15 minutes and try again.')
  recent.push(now)
  loginAttempts.set(key, recent)
  next()
}

app.use(optionalUser)

app.get('/api/health', (_req, res) => res.json({ ok: true }))

app.post('/api/auth/register', limitedLoginAttempts, async (req, res, next) => {
  try {
    const email = String(req.body?.email ?? '').trim().toLowerCase()
    const displayName = String(req.body?.displayName ?? '').trim()
    const password = req.body?.password
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return sendError(res, 400, 'Enter a valid email address.')
    if (displayName.length < 1 || displayName.length > 60) return sendError(res, 400, 'Name must be 1–60 characters.')
    if (typeof password !== 'string' || password.length < 10 || password.length > 128) return sendError(res, 400, 'Password must be 10–128 characters.')
    const credentials = await hashPassword(password)
    const configuredAdmin = process.env.ADMIN_EMAIL?.trim().toLowerCase()
    const role = configuredAdmin && email === configuredAdmin ? 'admin' : 'user'
    const { rows } = await db.query(
      `INSERT INTO users (email, display_name, password_hash, password_salt, role)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (email) DO NOTHING
       RETURNING id, email, display_name AS "displayName", role`,
      [email, displayName, credentials.hash, credentials.salt, role],
    )
    if (!rows[0]) return sendError(res, 409, 'An account with that email already exists.')
    await createSession(rows[0].id, res)
    res.status(201).json({ user: rows[0] })
  } catch (error) { next(error) }
})

app.post('/api/auth/login', limitedLoginAttempts, async (req, res, next) => {
  try {
    const email = String(req.body?.email ?? '').trim().toLowerCase()
    const password = req.body?.password
    const { rows } = await db.query(
      'SELECT id, email, display_name AS "displayName", role, password_hash, password_salt FROM users WHERE email = $1',
      [email],
    )
    const user = rows[0]
    const passwordIsValid = user && typeof password === 'string'
      ? await verifyPassword(password, user.password_salt, user.password_hash)
      : false
    if (!passwordIsValid) return sendError(res, 401, 'Email or password is incorrect.')
    await createSession(user.id, res)
    res.json({ user: { id: user.id, email: user.email, displayName: user.displayName, role: user.role } })
  } catch (error) { next(error) }
})

app.post('/api/auth/logout', async (req, res, next) => {
  try {
    const token = cookieToken(req)
    if (token) await db.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash(token)])
    clearSessionCookie(res)
    res.json({ ok: true })
  } catch (error) { next(error) }
})

app.get('/api/auth/me', (req, res) => res.json({ user: req.user ?? null }))

app.get('/api/circuits', requireUser, async (req, res, next) => {
  try {
    const { rows } = await db.query(
      'SELECT id, title, project, visibility, created_at AS "createdAt", updated_at AS "updatedAt" FROM circuits WHERE owner_id = $1 ORDER BY updated_at DESC',
      [req.user.id],
    )
    res.json({ circuits: rows })
  } catch (error) { next(error) }
})

app.post('/api/circuits', requireUser, async (req, res, next) => {
  try {
    const title = String(req.body?.title ?? '').trim()
    const project = req.body?.project
    if (title.length < 1 || title.length > 120) return sendError(res, 400, 'Circuit title must be 1–120 characters.')
    if (!validProject(project)) return sendError(res, 400, 'Circuit project is missing or larger than 2 MB.')
    const { rows } = await db.query(
      `INSERT INTO circuits (owner_id, title, project)
       VALUES ($1, $2, $3::jsonb)
       RETURNING id, title, project, visibility, created_at AS "createdAt", updated_at AS "updatedAt"`,
      [req.user.id, title, JSON.stringify(project)],
    )
    res.status(201).json({ circuit: rows[0] })
  } catch (error) { next(error) }
})

app.put('/api/circuits/:id', requireUser, async (req, res, next) => {
  try {
    const title = String(req.body?.title ?? '').trim()
    const project = req.body?.project
    const visibility = req.body?.visibility
    if (title.length < 1 || title.length > 120) return sendError(res, 400, 'Circuit title must be 1–120 characters.')
    if (!validProject(project)) return sendError(res, 400, 'Circuit project is missing or larger than 2 MB.')
    if (visibility !== 'private' && visibility !== 'public') return sendError(res, 400, 'Visibility must be private or public.')
    const { rows } = await db.query(
      `UPDATE circuits SET title = $3, project = $4::jsonb, visibility = $5, updated_at = now()
       WHERE id = $1 AND owner_id = $2
       RETURNING id, title, project, visibility, updated_at AS "updatedAt"`,
      [req.params.id, req.user.id, title, JSON.stringify(project), visibility],
    )
    if (!rows[0]) return sendError(res, 404, 'Circuit was not found in your account.')
    res.json({ circuit: rows[0] })
  } catch (error) { next(error) }
})

app.delete('/api/circuits/:id', requireUser, async (req, res, next) => {
  try {
    const result = await db.query('DELETE FROM circuits WHERE id = $1 AND owner_id = $2', [req.params.id, req.user.id])
    if (!result.rowCount) return sendError(res, 404, 'Circuit was not found in your account.')
    res.json({ ok: true })
  } catch (error) { next(error) }
})

app.get('/api/public/circuits', async (req, res, next) => {
  try {
    const search = String(req.query.search ?? '').trim().slice(0, 100)
    const { rows } = await db.query(
      `SELECT circuits.id, circuits.title, circuits.project, circuits.updated_at AS "updatedAt",
              users.display_name AS "authorName"
       FROM circuits JOIN users ON users.id = circuits.owner_id
       WHERE circuits.visibility = 'public' AND circuits.title ILIKE $1
       ORDER BY circuits.updated_at DESC LIMIT 50`,
      [`%${search}%`],
    )
    res.json({ circuits: rows })
  } catch (error) { next(error) }
})

app.get('/api/public/circuits/:id/comments', async (req, res, next) => {
  try {
    const { rows } = await db.query(
      `SELECT comments.id, comments.body, comments.created_at AS "createdAt", users.display_name AS "authorName"
       FROM comments JOIN users ON users.id = comments.author_id JOIN circuits ON circuits.id = comments.circuit_id
       WHERE comments.circuit_id = $1 AND circuits.visibility = 'public' AND comments.visibility = 'visible'
       ORDER BY comments.created_at LIMIT 100`,
      [req.params.id],
    )
    res.json({ comments: rows })
  } catch (error) { next(error) }
})

app.post('/api/public/circuits/:id/comments', requireUser, async (req, res, next) => {
  try {
    const body = String(req.body?.body ?? '').trim()
    if (body.length < 1 || body.length > 2000) return sendError(res, 400, 'Comment must be 1–2,000 characters.')
    const { rows } = await db.query(
      `INSERT INTO comments (circuit_id, author_id, body)
       SELECT circuits.id, $2, $3 FROM circuits WHERE circuits.id = $1 AND circuits.visibility = 'public'
       RETURNING id, body, created_at AS "createdAt"`,
      [req.params.id, req.user.id, body],
    )
    if (!rows[0]) return sendError(res, 404, 'Public circuit was not found.')
    res.status(201).json({ comment: rows[0] })
  } catch (error) { next(error) }
})

app.post('/api/public/circuits/:id/report', requireUser, async (req, res, next) => {
  try {
    const reason = String(req.body?.reason ?? '').trim()
    if (reason.length < 5 || reason.length > 500) return sendError(res, 400, 'Report reason must be 5–500 characters.')
    const { rows } = await db.query(
      `INSERT INTO reports (circuit_id, reporter_id, reason)
       SELECT circuits.id, $2, $3 FROM circuits WHERE circuits.id = $1 AND circuits.visibility = 'public'
       RETURNING id`,
      [req.params.id, req.user.id, reason],
    )
    if (!rows[0]) return sendError(res, 404, 'Public circuit was not found.')
    res.status(201).json({ ok: true })
  } catch (error) { next(error) }
})

app.get('/api/admin/reports', requireAdmin, async (_req, res, next) => {
  try {
    const { rows } = await db.query(
      `SELECT reports.id, reports.reason, reports.created_at AS "createdAt", circuits.id AS "circuitId",
              circuits.title, circuits.visibility, users.email AS "reporterEmail"
       FROM reports JOIN circuits ON circuits.id = reports.circuit_id JOIN users ON users.id = reports.reporter_id
       WHERE reports.status = 'open' ORDER BY reports.created_at LIMIT 100`,
    )
    res.json({ reports: rows })
  } catch (error) { next(error) }
})

app.get('/api/admin/users', requireAdmin, async (_req, res, next) => {
  try {
    const { rows } = await db.query('SELECT id, email, display_name AS "displayName", role, is_active AS "isActive", created_at AS "createdAt" FROM users ORDER BY created_at DESC LIMIT 500')
    res.json({ users: rows })
  } catch (error) { next(error) }
})

app.get('/api/admin/comments', requireAdmin, async (_req, res, next) => {
  try {
    const { rows } = await db.query(
      `SELECT comments.id, comments.body, comments.visibility, circuits.title, users.display_name AS "authorName"
       FROM comments JOIN circuits ON circuits.id = comments.circuit_id JOIN users ON users.id = comments.author_id
       ORDER BY comments.created_at DESC LIMIT 200`,
    )
    res.json({ comments: rows })
  } catch (error) { next(error) }
})

app.patch('/api/admin/users/:id', requireAdmin, async (req, res, next) => {
  try {
    const role = req.body?.role
    const isActive = req.body?.isActive
    if (role !== 'user' && role !== 'admin') return sendError(res, 400, 'Role must be user or admin.')
    if (typeof isActive !== 'boolean') return sendError(res, 400, 'isActive must be true or false.')
    if (String(req.user.id) === req.params.id && (role !== 'admin' || !isActive)) return sendError(res, 400, 'You cannot remove your own administrator access.')
    const { rowCount } = await db.query('UPDATE users SET role = $2, is_active = $3 WHERE id = $1', [req.params.id, role, isActive])
    if (!rowCount) return sendError(res, 404, 'User was not found.')
    if (!isActive) await db.query('DELETE FROM sessions WHERE user_id = $1', [req.params.id])
    res.json({ ok: true })
  } catch (error) { next(error) }
})

app.patch('/api/admin/circuits/:id', requireAdmin, async (req, res, next) => {
  try {
    const visibility = req.body?.visibility
    if (visibility !== 'private' && visibility !== 'public') return sendError(res, 400, 'Visibility must be private or public.')
    const { rowCount } = await db.query('UPDATE circuits SET visibility = $2, updated_at = now() WHERE id = $1', [req.params.id, visibility])
    if (!rowCount) return sendError(res, 404, 'Circuit was not found.')
    res.json({ ok: true })
  } catch (error) { next(error) }
})

app.patch('/api/admin/comments/:id', requireAdmin, async (req, res, next) => {
  try {
    const visibility = req.body?.visibility
    if (visibility !== 'visible' && visibility !== 'hidden') return sendError(res, 400, 'Visibility must be visible or hidden.')
    const { rowCount } = await db.query('UPDATE comments SET visibility = $2 WHERE id = $1', [req.params.id, visibility])
    if (!rowCount) return sendError(res, 404, 'Comment was not found.')
    res.json({ ok: true })
  } catch (error) { next(error) }
})

app.patch('/api/admin/reports/:id', requireAdmin, async (req, res, next) => {
  try {
    if (req.body?.status !== 'reviewed' && req.body?.status !== 'dismissed') return sendError(res, 400, 'Choose reviewed or dismissed.')
    const { rowCount } = await db.query('UPDATE reports SET status = $2, reviewed_at = now() WHERE id = $1 AND status = \'open\'', [req.params.id, req.body.status])
    if (!rowCount) return sendError(res, 404, 'Open report was not found.')
    res.json({ ok: true })
  } catch (error) { next(error) }
})

app.use((error, _req, res, _next) => {
  if (error?.type === 'entity.too.large') return sendError(res, 413, 'Request is larger than the 2 MB limit.')
  if (error instanceof SyntaxError && 'body' in error) return sendError(res, 400, 'Request body must be valid JSON.')
  if (error?.code === '23503') return sendError(res, 400, 'The requested item no longer exists.')
  console.error(error)
  return sendError(res, 500, 'The server could not complete that request.')
})

export { app }
