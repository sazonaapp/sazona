import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { SazonaMark } from './SazonaLogo'
import { NavLink } from 'react-router-dom'
import { api } from '../lib/api'
import { demoRole, resetDemo, setDemoRole, simulateCall, simulateOrder, simulateTakeaway } from '../lib/demoApi'
import { useVenue } from '../lib/useVenue'
import { EMBEDDED, venueStyle } from '../lib/util'
import type { StaffRole, VenueBundle } from '../lib/types'

const Ctx = createContext<{ bundle: VenueBundle; reload: () => void; role: StaffRole } | null>(null)
export const useStaffVenue = () => useContext(Ctx)!

export const ROLE_LABEL: Record<StaffRole, string> = { owner: 'Dueño', staff: 'Mozo', kitchen: 'Cocina / barra' }

/** Qué pantallas ve cada rol. */
const TABS: { to: string; label: string; roles: StaffRole[] }[] = [
  { to: 'mozo', label: 'Salón', roles: ['owner', 'staff'] },
  { to: 'cocina', label: 'Cocina', roles: ['owner', 'kitchen'] },
  { to: 'barra', label: 'Barra', roles: ['owner', 'staff', 'kitchen'] },
  { to: 'admin', label: 'Dueño', roles: ['owner'] },
]

export default function StaffGate({ children, allow }: { children: ReactNode; allow: StaffRole[] }) {
  const { slug, bundle, reload } = useVenue()
  const [role, setRole] = useState<StaffRole | null | undefined>(undefined)
  const [email, setEmail] = useState('')
  const [pass, setPass] = useState('')
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!bundle) return
    const check = () => api.staffRole(bundle.venue.id).then(setRole).catch(() => setRole(null))
    check()
    // en la demo, al cambiar "Ver como" se actualiza al instante
    return api.mode === 'demo' ? api.subscribe(bundle.venue.id, check) : undefined
  }, [bundle])

  if (bundle === undefined || (bundle && role === undefined)) return <div className="center-msg">Cargando…</div>
  if (!bundle) return <div className="center-msg">No encontramos este local.</div>

  if (!role) {
    const submit = async (e: React.FormEvent) => {
      e.preventDefault(); setErr('')
      try { await api.staffSignIn(slug, email, pass); setRole(await api.staffRole(bundle.venue.id)) }
      catch { setErr('Email o contraseña incorrectos.') }
    }
    return (
      <div className="staff-login" style={venueStyle(bundle.venue)}>
        <form onSubmit={submit} className="card">
          <h1>{bundle.venue.name}</h1>
          <p className="muted">Acceso del equipo</p>
          <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" /></label>
          <label>Contraseña<input type="password" value={pass} onChange={(e) => setPass(e.target.value)} required autoComplete="current-password" /></label>
          {err && <p className="error">{err}</p>}
          <button className="btn primary block">Entrar</button>
          <p className="muted small sz-powered"><SazonaMark size={14} /> Sazona</p>
        </form>
      </div>
    )
  }

  const tabs = TABS.filter((t) => t.roles.includes(role))
  return (
    <Ctx.Provider value={{ bundle, reload, role }}>
      <div className={`staff ${bundle.venue.theme?.style === 'che' ? 'skin-che' : ''}`} style={venueStyle(bundle.venue)}>
        {!EMBEDDED && (
          <nav className="staff-nav">
            <strong>{bundle.venue.name}</strong>
            <div className="tabs">
              {tabs.map((t) => <NavLink key={t.to} to={`/${slug}/${t.to}`}>{t.label}</NavLink>)}
            </div>
            {api.mode === 'demo' ? <DemoTools venueId={bundle.venue.id} role={role} /> : (
              <button className="nav-link" onClick={async () => { await api.staffSignOut(); setRole(null) }}>Salir</button>
            )}
          </nav>
        )}
        {allow.includes(role)
          ? children
          : <div className="center-msg">Esta pantalla es para {allow.map((r) => ROLE_LABEL[r]).join(' o ')}. Tu usuario es de {ROLE_LABEL[role]}.</div>}
      </div>
    </Ctx.Provider>
  )
}

/** Herramientas solo de la demo, juntas en un menú para no ensuciar la barra. */
function DemoTools({ venueId, role }: { venueId: string; role: StaffRole }) {
  return (
    <details className="demo-menu">
      <summary>Demo · {ROLE_LABEL[role]}</summary>
      <div className="demo-pop" onClick={(e) => { if ((e.target as HTMLElement).tagName === 'BUTTON') (e.currentTarget.parentElement as HTMLDetailsElement).open = false }}>
        <p className="demo-h">Simular</p>
        <button onClick={() => simulateOrder(venueId)}>Pedido de otra mesa</button>
        <button onClick={() => simulateCall(venueId)}>Llamado o pedido de cuenta</button>
        <button onClick={() => simulateTakeaway(venueId)}>Pedido para retirar</button>
        <p className="demo-h">Ver como</p>
        {(['owner', 'staff', 'kitchen'] as StaffRole[]).map((r) => (
          <button key={r} className={demoRole() === r ? 'on' : ''} onClick={() => setDemoRole(r)}>{ROLE_LABEL[r]}</button>
        ))}
        <p className="demo-h">Demo</p>
        <button onClick={() => { resetDemo(true); location.reload() }}>Reiniciar con movimiento</button>
        <NavLink to="/">Volver al inicio</NavLink>
      </div>
    </details>
  )
}
