import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, toApiError } from '../lib/api'
import { ago, money } from '../lib/util'
import { errorText } from '../components/Feedback'
import type { ModelRequest, PlatformVenue } from '../lib/types'

/** Panel interno de la plataforma: qué locales usan el sistema, cuáles están en riesgo y cuánto aporta. */
export default function Santi() {
  const [list, setList] = useState<PlatformVenue[] | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => { api.platformOverview().then(setList).catch((e) => setErr(errorText(toApiError(e).code))) }, [])
  const [reqs, setReqs] = useState<ModelRequest[]>([])
  const [msg, setMsg] = useState('')
  const [why, setWhy] = useState<Record<string, string>>({})
  const loadReqs = () => api.platformModelRequests().then(setReqs).catch(() => {})
  useEffect(() => { loadReqs() }, [])
  if (err) return <div className="center-msg">{err}</div>
  if (!list) return <div className="center-msg">Cargando…</div>
  const risk = (v: PlatformVenue) => v.status === 'moroso' || v.status === 'suspendido' || !v.last_order || Date.now() - Date.parse(v.last_order) > 5 * 86400_000
  return (
    <main className="panel">
      <div className="row gap"><Link to="/">‹ Inicio</Link><h2>Locales</h2></div>
      <p className="muted small">"En riesgo" = sin pedidos hace más de 5 días o con pago pendiente: pasá a verlos antes de que se den de baja.</p>
      <div className="card table-wrap">
        <table className="clients">
          <thead><tr><th>Local</th><th>Plan</th><th>Último pedido</th><th>Pedidos 7 d</th><th>Cobrado 7 d</th><th>Contactos</th><th>Promos 30 d</th><th>Cocina</th><th>3D al instante</th></tr></thead>
          <tbody>
            {list.map((v) => (
              <tr key={v.id} className={risk(v) ? 'risk-row' : ''}>
                <td data-l="Local"><b>{v.name}</b><div className="muted small">/{v.slug}{v.active ? '' : ' · inactivo'}{risk(v) ? ' · en riesgo' : ''}</div></td>
                <td data-l="Plan">{v.plan} · {v.status}{v.trial_ends_at && v.status === 'prueba' ? <div className="muted small">prueba hasta {new Date(v.trial_ends_at).toLocaleDateString('es-AR')}</div> : null}</td>
                <td data-l="Último pedido">{v.last_order ? ago(v.last_order) : '—'}</td>
                <td data-l="Pedidos 7 d">{v.orders_7d}</td>
                <td data-l="Cobrado 7 d">{money(v.cobrado_7d, 'ARS')}</td>
                <td data-l="Contactos">{v.contactos}</td>
                <td data-l="Promos 30 d">{v.promos_canjeadas_30d}</td>
                <td data-l="Cocina">{v.cocina_visto ? ago(v.cocina_visto) : '—'}</td>
                <td data-l="3D al instante"><input type="checkbox" role="switch" className="ios-switch" aria-label={`3D al instante para ${v.name}`}
                  defaultChecked={!!v.addons?.modelos_3d} onChange={(e) => api.setAddon(v.id, 'modelos_3d', e.target.checked).catch(() => {})} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h2>Pedidos de 3D <span className="count">{reqs.length}</span></h2>
      <p className="muted small">Bajá las vistas, armá el modelo (Higgsfield → photo-to-3D, o Meshy con las 4 fotos) y subí el .glb: queda solo en el plato.</p>
      {msg && <p className="pill ok">{msg}</p>}
      {!reqs.length && <p className="empty">Sin pedidos pendientes.</p>}
      <div className="cards">
        {reqs.map((r) => (
          <div key={r.id} className="card req3d">
            <div className="row"><b>{r.venue} · {r.item}</b><small className="muted">{ago(r.created_at)}</small></div>
            {r.note && <p className="small">“{r.note}”</p>}
            <div className="req3d-frames">{r.frame_urls.map((u, i) => <a key={i} href={u} target="_blank" rel="noreferrer" download={`${r.item}-${i + 1}.jpg`}><img src={u} alt={`Vista ${i + 1}`} /></a>)}</div>
            <div className="row gap wrap">
              <label className="btn small primary">Subir .glb y publicar<input type="file" accept=".glb,model/gltf-binary" hidden onChange={async (e) => {
                const f = e.target.files?.[0]; if (!f) return
                try { await api.completeModelRequest(r, f, 'Listo'); setMsg(`3D de ${r.item} publicado en ${r.venue}`); loadReqs() } catch (x) { setMsg(errorText(toApiError(x).code)) }
              }} /></label>
              <input className="grow" value={why[r.id] ?? 'El video salió movido: grabalo de nuevo con más luz'} aria-label="Motivo para pedir otro video"
                onChange={(e) => setWhy({ ...why, [r.id]: e.target.value })} />
              <button className="btn small" onClick={async () => {
                try { await api.completeModelRequest(r, null, why[r.id] ?? 'El video salió movido: grabalo de nuevo con más luz'); loadReqs() } catch (x) { setMsg(errorText(toApiError(x).code)) }
              }}>Pedir otro video</button>
            </div>
          </div>
        ))}
      </div>
    </main>
  )
}
