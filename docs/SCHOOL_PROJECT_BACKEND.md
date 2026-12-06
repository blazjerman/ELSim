# School project backend and accounts

This branch adds a small Express API and PostgreSQL database to the existing browser editor. The schematic editor and ngspice WebAssembly worker still run in the browser. The API handles accounts, saved projects, public circuits, comments, reports, and administrator moderation.

## Run it locally

Requirements: Node.js 18+, npm, and Docker with Compose. Install the project packages, then start PostgreSQL:

```sh
npm install
docker compose up -d database
export DATABASE_URL='postgresql://elsim_dev:elsim_dev_password@127.0.0.1:5432/elsim'
export ADMIN_EMAIL='teacher@example.edu'
npm run api
```

Starting the API creates/updates the tables from `server/schema.sql`. Open a second terminal and run:

```sh
npm run dev
```

Open the Vite URL and click **Account**. The frontend proxies `/api` requests to the local Express server. Register the email configured in `ADMIN_EMAIL` to get the administrator role; all other registrations get the normal user role. To stop the database, run `docker compose down`; add `-v` only if you intend to delete its saved data.

## Password hashing and login

`server/password.js` uses Node's built-in PBKDF2 function with SHA-256. For every new account:

1. Generate a fresh 16-byte random salt.
2. Run PBKDF2-HMAC-SHA-256 for 600,000 iterations and derive a 32-byte hash from the password and salt. This matches the current OWASP PBKDF2 recommendation; the value may need adjusting after measuring the deployment hardware. ([OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html))
3. Store the hash and salt in separate database columns. The original password is never saved.

On login, PBKDF2 is run again with the stored salt. The new hash is compared to the stored one with Node's constant-time comparison function. The salt is not a secret; using a different random salt for each account stops equal passwords from having equal stored hashes. PBKDF2 also makes each password guess take more work.

After login, the server creates a random session token. The browser receives it in an `HttpOnly`, `SameSite=Lax` cookie; the database stores only the SHA-256 hash of the token and its expiry. Every API request looks up that hash. Logging out deletes the database session and expires the cookie. Passwords and session tokens are never put in local storage or returned by the API.

## Design and responsibility boundaries

The app follows a simple three-part separation:

- **React UI:** draws the account dialog and sends JSON requests. It never connects to PostgreSQL.
- **Express API:** validates input, checks the logged-in user/role, and chooses what data can be read or changed.
- **PostgreSQL:** stores accounts, sessions, circuits, comments, and reports with foreign-key relationships.

`Database.getInstance()` applies the Singleton pattern to the PostgreSQL connection pool. A server process should reuse a small pool rather than opening a new pool for each request. Most other code is ordinary functions and route handlers; adding design patterns where they do not help would make this teaching version harder to follow.

```mermaid
classDiagram
  class Database {
    -static instance
    -pool
    +getInstance() Database
    +query(sql, values)
    +close()
  }
  class ExpressAPI {
    +register()
    +login()
    +saveCircuit()
    +browsePublicCircuits()
    +comment()
    +moderate()
  }
  class PasswordModule {
    +hashPassword(password)
    +verifyPassword(password, salt, hash)
  }
  ExpressAPI --> Database : uses shared pool
  ExpressAPI --> PasswordModule : hashes/verifies
```

### Login sequence

```mermaid
sequenceDiagram
  actor Student
  participant UI as React account dialog
  participant API as Express API
  participant DB as PostgreSQL
  Student->>UI: Enter email and password
  UI->>API: POST /api/auth/login (JSON)
  API->>DB: Find user by normalized email
  DB-->>API: Stored salt and password hash
  API->>API: PBKDF2(password, salt); constant-time compare
  alt Password is correct
    API->>DB: Store SHA-256(session token), user, expiry
    API-->>UI: Set HttpOnly cookie and return public user fields
    UI-->>Student: Show private circuits
  else Password is incorrect
    API-->>UI: Generic 401 error
    UI-->>Student: Show “Email or password is incorrect”
  end
```

### Database relationships

```mermaid
erDiagram
  USERS ||--o{ SESSIONS : has
  USERS ||--o{ CIRCUITS : owns
  USERS ||--o{ COMMENTS : writes
  CIRCUITS ||--o{ COMMENTS : receives
  USERS ||--o{ REPORTS : submits
  CIRCUITS ||--o{ REPORTS : receives
  USERS {
    bigint id PK
    text email UK
    text display_name
    text password_hash
    text password_salt
    text role
    boolean is_active
  }
  SESSIONS {
    text token_hash PK
    bigint user_id FK
    timestamptz expires_at
  }
  CIRCUITS {
    bigint id PK
    bigint owner_id FK
    text title
    jsonb project
    text visibility
  }
  COMMENTS {
    bigint id PK
    bigint circuit_id FK
    bigint author_id FK
    text body
    text visibility
  }
  REPORTS {
    bigint id PK
    bigint circuit_id FK
    bigint reporter_id FK
    text reason
    text status
  }
```

## Permission rules

- A normal user can list, create, update, and delete only circuits they own.
- Public browsing and comments expose only circuits explicitly marked `public`; private circuits stay owner-only.
- A logged-in user can submit a report about a public circuit.
- Administrator routes check the database role on each request. Administrators can list users/reports, deactivate accounts (which deletes their sessions), change roles, hide comments, and make circuits private/public.
- The first administrator is provisioned by setting `ADMIN_EMAIL` before that email registers. Do not expose this environment variable to the browser.

## Deployment notes and scope

GitHub Pages hosts static files only, so it cannot run this Express API or PostgreSQL. For a live school demonstration, host the frontend on a static host and deploy the API plus PostgreSQL on a Node.js host; route `/api` to the API on the same site origin or configure a deliberate HTTPS origin and cookie/CORS policy. Use HTTPS, a strong database password, secret environment variables, database backups, and a managed PostgreSQL service for a real deployment. The Compose credentials are for a local machine only.

This is a clear school-project starting point, not a hardened public service: login throttling is in-memory and resets when the API restarts; it is not shared across multiple server instances. Add persistent rate limiting, email verification, password reset, moderation audit history, database migrations, automated backup/restore, and deployment secrets before operating a public community. The current login dialog implements registration/login/logout and private circuit save/list/open/delete/publish. The API also supplies public search, comments, reports, and administrator moderation routes.
