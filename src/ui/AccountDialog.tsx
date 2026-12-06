import { useEffect, useState } from 'react'
import { LockKeyhole, LogIn, LogOut, Save, UserPlus, X } from 'lucide-react'
import type { FormEvent } from 'react'
import type { Project } from '../domain/project'
import './account.css'

type AccountUser = { id: string; email: string; displayName: string; role: 'user' | 'admin' }
type SavedCircuit = { id: number; title: string; project: Project; visibility: 'private' | 'public'; updatedAt: string }
type PublicCircuit = { id: number; title: string; project: Project; updatedAt: string; authorName: string }
type CommunityComment = { id: number; body: string; createdAt: string; authorName: string }
type AdminUser = { id: number; email: string; displayName: string; role: 'user' | 'admin'; isActive: boolean }
type AdminReport = { id: number; reason: string; circuitId: number; title: string; visibility: string; reporterEmail: string }
type AdminComment = { id: number; body: string; title: string; authorName: string; visibility: 'visible' | 'hidden' }
type Props = { project: Project; onLoadProject: (project: Project) => void; onClose: () => void }

async function api<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers)
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  const response = await fetch(url, { ...options, credentials: 'same-origin', headers })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status}).`)
  return body as T
}

export function AccountDialog({ project, onLoadProject, onClose }: Props) {
  const [user, setUser] = useState<AccountUser | null>(null)
  const [circuits, setCircuits] = useState<SavedCircuit[]>([])
  const [registering, setRegistering] = useState(false)
  const [section, setSection] = useState<'account' | 'community' | 'admin'>('account')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [publicCircuits, setPublicCircuits] = useState<PublicCircuit[]>([])
  const [search, setSearch] = useState('')
  const [comments, setComments] = useState<Record<number, CommunityComment[]>>({})
  const [commentDrafts, setCommentDrafts] = useState<Record<number, string>>({})
  const [adminUsers, setAdminUsers] = useState<AdminUser[]>([])
  const [reports, setReports] = useState<AdminReport[]>([])
  const [adminComments, setAdminComments] = useState<AdminComment[]>([])

  const refresh = async () => {
    setLoading(true)
    try {
      const { user: currentUser } = await api<{ user: AccountUser | null }>('/api/auth/me')
      setUser(currentUser)
      if (currentUser) setCircuits((await api<{ circuits: SavedCircuit[] }>('/api/circuits')).circuits)
      else setCircuits([])
      setMessage('')
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not connect to the account server.') }
    finally { setLoading(false) }
  }

  useEffect(() => { void refresh() }, [])

  const loadCommunity = async (term = search) => {
    setBusy(true)
    try { setPublicCircuits((await api<{ circuits: PublicCircuit[] }>(`/api/public/circuits?search=${encodeURIComponent(term)}`)).circuits); setMessage('') }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Could not load public circuits.') }
    finally { setBusy(false) }
  }

  const loadAdmin = async () => {
    setBusy(true)
    try {
      const [usersResult, reportsResult, commentsResult] = await Promise.all([
        api<{ users: AdminUser[] }>('/api/admin/users'),
        api<{ reports: AdminReport[] }>('/api/admin/reports'),
        api<{ comments: AdminComment[] }>('/api/admin/comments'),
      ])
      setAdminUsers(usersResult.users)
      setReports(reportsResult.reports)
      setAdminComments(commentsResult.comments)
      setMessage('')
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not load administration tools.') }
    finally { setBusy(false) }
  }

  useEffect(() => {
    if (section === 'community') void loadCommunity('')
    if (section === 'admin' && user?.role === 'admin') void loadAdmin()
  }, [section, user?.id])

  const submitAccount = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const body = Object.fromEntries(form.entries())
    setBusy(true)
    try {
      const route = registering ? '/api/auth/register' : '/api/auth/login'
      const response = await api<{ user: AccountUser }>(route, { method: 'POST', body: JSON.stringify(body) })
      setUser(response.user)
      await refresh()
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not sign in.') }
    finally { setBusy(false) }
  }

  const saveCircuit = async () => {
    setBusy(true)
    try {
      await api('/api/circuits', { method: 'POST', body: JSON.stringify({ title: project.name, project }) })
      await refresh()
      setMessage('Circuit saved to your account.')
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not save this circuit.') }
    finally { setBusy(false) }
  }

  const replaceCircuit = async (circuit: SavedCircuit) => {
    if (!window.confirm(`Replace the saved project “${circuit.title}” with the circuit currently open?`)) return
    setBusy(true)
    try {
      await api(`/api/circuits/${circuit.id}`, { method: 'PUT', body: JSON.stringify({ title: project.name, project, visibility: circuit.visibility }) })
      await refresh()
      setMessage('Saved circuit updated from the open project.')
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not update saved circuit.') }
    finally { setBusy(false) }
  }

  const setVisibility = async (circuit: SavedCircuit, visibility: 'private' | 'public') => {
    setBusy(true)
    try {
      await api(`/api/circuits/${circuit.id}`, { method: 'PUT', body: JSON.stringify({ title: circuit.title, project: circuit.project, visibility }) })
      await refresh()
      setMessage(visibility === 'public' ? 'Circuit published.' : 'Circuit made private.')
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not update circuit.') }
    finally { setBusy(false) }
  }

  const deleteCircuit = async (circuit: SavedCircuit) => {
    if (!window.confirm(`Delete “${circuit.title}” from your account?`)) return
    setBusy(true)
    try {
      await api(`/api/circuits/${circuit.id}`, { method: 'DELETE' })
      await refresh()
      setMessage('Circuit deleted.')
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not delete circuit.') }
    finally { setBusy(false) }
  }

  const logout = async () => {
    setBusy(true)
    try { await api('/api/auth/logout', { method: 'POST' }); setUser(null); setCircuits([]); setMessage('You are signed out.') }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Could not sign out.') }
    finally { setBusy(false) }
  }

  const loadComments = async (circuitId: number) => {
    try {
      const result = await api<{ comments: CommunityComment[] }>(`/api/public/circuits/${circuitId}/comments`)
      setComments((current) => ({ ...current, [circuitId]: result.comments }))
    }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Could not load comments.') }
  }

  const addComment = async (circuitId: number) => {
    const body = commentDrafts[circuitId]?.trim() ?? ''
    if (!body) return
    setBusy(true)
    try {
      await api(`/api/public/circuits/${circuitId}/comments`, { method: 'POST', body: JSON.stringify({ body }) })
      setCommentDrafts((current) => ({ ...current, [circuitId]: '' }))
      await loadComments(circuitId)
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not post comment.') }
    finally { setBusy(false) }
  }

  const reportCircuit = async (circuitId: number) => {
    const reason = window.prompt('Why should an administrator review this circuit?')?.trim()
    if (!reason) return
    setBusy(true)
    try { await api(`/api/public/circuits/${circuitId}/report`, { method: 'POST', body: JSON.stringify({ reason }) }); setMessage('Report sent to the administrators.') }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Could not send report.') }
    finally { setBusy(false) }
  }

  const moderateCircuit = async (circuitId: number, visibility: 'private' | 'public') => {
    setBusy(true)
    try { await api(`/api/admin/circuits/${circuitId}`, { method: 'PATCH', body: JSON.stringify({ visibility }) }); await loadAdmin() }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Could not update circuit.') }
    finally { setBusy(false) }
  }

  const moderateComment = async (commentId: number, visibility: 'visible' | 'hidden') => {
    setBusy(true)
    try { await api(`/api/admin/comments/${commentId}`, { method: 'PATCH', body: JSON.stringify({ visibility }) }); await loadAdmin() }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Could not update comment.') }
    finally { setBusy(false) }
  }

  const reviewReport = async (reportId: number, status: 'reviewed' | 'dismissed') => {
    setBusy(true)
    try { await api(`/api/admin/reports/${reportId}`, { method: 'PATCH', body: JSON.stringify({ status }) }); await loadAdmin() }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Could not update report.') }
    finally { setBusy(false) }
  }

  const updateUser = async (account: AdminUser) => {
    const role = account.role === 'admin' ? 'user' : 'admin'
    setBusy(true)
    try {
      await api(`/api/admin/users/${account.id}`, { method: 'PATCH', body: JSON.stringify({ role, isActive: account.isActive }) })
      await loadAdmin()
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not update user.') }
    finally { setBusy(false) }
  }

  return <div className="account-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section className="account-dialog" role="dialog" aria-modal="true" aria-labelledby="account-title">
      <header><div><span className="account-eyebrow"><LockKeyhole size={13}/> ELSim account</span><h2 id="account-title">{user ? `Hello, ${user.displayName}` : registering ? 'Create your account' : 'Log in'}</h2></div><button className="quiet-button" onClick={onClose} aria-label="Close account window"><X size={17}/></button></header>
      {!loading && <nav className="account-tabs" aria-label="Account pages"><button aria-current={section === 'account' ? 'page' : undefined} onClick={() => setSection('account')}>Account</button><button aria-current={section === 'community' ? 'page' : undefined} onClick={() => setSection('community')}>Community</button>{user?.role === 'admin' && <button aria-current={section === 'admin' ? 'page' : undefined} onClick={() => setSection('admin')}>Admin</button>}</nav>}
      {loading ? <p className="account-message">Connecting to the account server…</p> : section === 'community' ? <div className="account-community">
        <form className="community-search" onSubmit={(event) => { event.preventDefault(); void loadCommunity(search) }}><input aria-label="Search public circuits" placeholder="Search public circuits" value={search} onChange={(event) => setSearch(event.target.value)}/><button className="account-secondary" disabled={busy}>Search</button></form>
        {publicCircuits.length === 0 ? <p className="account-empty">No public circuits found yet.</p> : publicCircuits.map((circuit) => <article className="community-card" key={circuit.id}><header><button className="account-circuit-open" onClick={() => { onLoadProject(circuit.project); onClose() }}><strong>{circuit.title}</strong><small>by {circuit.authorName} · {new Date(circuit.updatedAt).toLocaleDateString()}</small></button>{user && <button className="account-link" disabled={busy} onClick={() => void reportCircuit(circuit.id)}>Report</button>}</header><div className="community-comments"><button className="account-link" onClick={() => void loadComments(circuit.id)}>Show comments</button>{(comments[circuit.id] ?? []).map((comment) => <p key={comment.id}><strong>{comment.authorName}</strong> {comment.body}</p>)}{user ? <form onSubmit={(event) => { event.preventDefault(); void addComment(circuit.id) }}><input aria-label={`Comment on ${circuit.title}`} maxLength={2000} value={commentDrafts[circuit.id] ?? ''} onChange={(event) => setCommentDrafts((current) => ({ ...current, [circuit.id]: event.target.value }))} placeholder="Add a comment or suggestion"/><button className="account-secondary" disabled={busy}>Post</button></form> : <small>Log in to comment or suggest an improvement.</small>}</div></article>)}
      </div> : section === 'admin' ? <div className="account-admin">
        {user?.role !== 'admin' ? <p className="account-empty">Administrator access is required.</p> : <>
          <h3>Open reports</h3>{reports.length ? reports.map((report) => <article className="admin-row" key={report.id}><strong>{report.title}</strong><p>{report.reason}</p><small>Reported by {report.reporterEmail}</small><div><button className="account-secondary" disabled={busy} onClick={() => void moderateCircuit(report.circuitId, 'private')}>Make private</button><button className="account-secondary" disabled={busy} onClick={() => void reviewReport(report.id, 'reviewed')}>Reviewed</button><button className="account-link" disabled={busy} onClick={() => void reviewReport(report.id, 'dismissed')}>Dismiss</button></div></article>) : <p className="account-empty">No open reports.</p>}
          <h3>Users</h3>{adminUsers.map((account) => <article className="admin-row" key={account.id}><strong>{account.displayName}</strong><small>{account.email} · {account.role} · {account.isActive ? 'active' : 'disabled'}</small><div><button className="account-secondary" disabled={busy || String(account.id) === user.id} onClick={() => void updateUser(account)}>{account.role === 'admin' ? 'Make user' : 'Make admin'}</button><button className="account-link" disabled={busy || String(account.id) === user.id || (!account.isActive && String(account.id) === user.id)} onClick={async () => { setBusy(true); try { await api(`/api/admin/users/${account.id}`, { method: 'PATCH', body: JSON.stringify({ role: account.role, isActive: !account.isActive }) }); await loadAdmin() } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not update account status.') } finally { setBusy(false) } }}>{account.isActive ? 'Disable account' : 'Enable account'}</button></div></article>)}
          <h3>Public comments</h3>{adminComments.map((comment) => <article className="admin-row" key={comment.id}><strong>{comment.title} · {comment.authorName}</strong><p>{comment.body}</p><small>{comment.visibility}</small><button className="account-secondary" disabled={busy} onClick={() => void moderateComment(comment.id, comment.visibility === 'visible' ? 'hidden' : 'visible')}>{comment.visibility === 'visible' ? 'Hide comment' : 'Show comment'}</button></article>)}
        </>}
      </div> : user ? <>
        <p className="account-identity">{user.email}{user.role === 'admin' && <span>Administrator</span>}</p>
        <div className="account-actions"><button className="account-primary" onClick={() => void saveCircuit()} disabled={busy}><Save size={15}/> Save current circuit</button><button className="account-secondary" onClick={() => void logout()} disabled={busy}><LogOut size={15}/> Log out</button></div>
        <h3>Your saved circuits</h3>
        {circuits.length === 0 ? <p className="account-empty">Your account is ready. Save this circuit to store it privately online.</p> : <ul className="account-circuit-list">{circuits.map((circuit) => <li key={circuit.id}><button className="account-circuit-open" onClick={() => { onLoadProject(circuit.project); onClose() }}><strong>{circuit.title}</strong><small>{circuit.visibility} · {new Date(circuit.updatedAt).toLocaleDateString()}</small></button><button className="account-visibility" disabled={busy} onClick={() => void replaceCircuit(circuit)}>Update</button><button className="account-visibility" disabled={busy} onClick={() => void setVisibility(circuit, circuit.visibility === 'public' ? 'private' : 'public')}>{circuit.visibility === 'public' ? 'Make private' : 'Publish'}</button><button className="account-delete" disabled={busy} onClick={() => void deleteCircuit(circuit)} aria-label={`Delete ${circuit.title}`}>Delete</button></li>)}</ul>}
      </> : <form className="account-form" onSubmit={submitAccount}>
        {registering && <label>Name<input name="displayName" autoComplete="name" maxLength={60} required/></label>}
        <label>Email<input name="email" type="email" autoComplete="email" maxLength={254} required/></label>
        <label>Password<input name="password" type="password" autoComplete={registering ? 'new-password' : 'current-password'} minLength={registering ? 10 : 1} maxLength={128} required/>{registering && <small>Use at least 10 characters. Your password is never stored as plain text.</small>}</label>
        <button className="account-primary" disabled={busy}>{registering ? <><UserPlus size={15}/> Create account</> : <><LogIn size={15}/> Log in</>}</button>
        <button type="button" className="account-link" onClick={() => { setRegistering(!registering); setMessage('') }}>{registering ? 'I already have an account' : 'Create a new account'}</button>
      </form>}
      {message && <p className="account-message" role="status">{message}</p>}
      <footer>Private circuits are only visible to your account. Published circuits can be found by other users.</footer>
    </section>
  </div>
}
