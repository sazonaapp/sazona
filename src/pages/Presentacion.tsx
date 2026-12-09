import { Link, useParams } from 'react-router-dom'
import { api } from '../lib/api'
import { useEffect } from 'react'
import { resetDemo, setDemoRole, simulateCall, simulateOrder, simulateTakeaway } from '../lib/demoApi'
import { useVenue } from '../lib/useVenue'
import { appUrl, venueStyle } from '../lib/util'

/**
 * Modo presentación (para una notebook o tablet en la visita al local):
 * a la izquierda el teléfono del cliente, a la derecha cocina, barra y salón, todo en vivo.
 * El dueño pide desde el "teléfono" y ve cómo le llega a la cocina al instante.
 */
export default function Presentacion() {
  const { slug = '' } = useParams()
  const { bundle } = useVenue()
  // En la presentación se ve todo como dueño (salón y cocina completos).
  useEffect(() => { if (api.mode === 'demo') setDemoRole('owner') }, [])
  if (bundle === undefined) return <div className="center-msg">Cargando…</div>
  if (!bundle) return <div className="center-msg">No encontramos este local.</div>
  const id = bundle.venue.id
  return (
    <main className={`present ${bundle.venue.theme?.style === 'che' ? 'skin-che' : ''}`} style={venueStyle(bundle.venue)}>
      {bundle.venue.theme?.style === 'che' && (
        <header className="present-hd">
          <h1><em>{bundle.venue.name.split(' ')[0].charAt(0) + bundle.venue.name.split(' ')[0].slice(1).toLowerCase()}</em> tu carta, tu club y tus pedidos en una sola app</h1>
          <p>Demo de Sazona hecha para {bundle.venue.name}{bundle.venue.address ? ` · ${bundle.venue.address}` : ''}</p>
        </header>
      )}
      <div className="phone"><iframe title="Cliente" src={appUrl(`/${slug}/mesa/4?embed`)} /></div>
      <div className="right">
        <div className="bar">
          <strong>{bundle.venue.name} · en vivo</strong>
          {api.mode === 'demo' && <>
            <button className="demo-btn" onClick={() => simulateOrder(id)}>+ Pedido de otra mesa</button>
            <button className="demo-btn" onClick={() => simulateCall(id)}>+ Llamado o cuenta</button>
            <button className="demo-btn" onClick={() => simulateTakeaway(id)}>+ Retiro</button>
            <button className="demo-btn" onClick={() => { resetDemo('visita'); location.reload() }} title="Deja el salón tranquilo (2 mesas ocupadas) para que lo nuevo se note">Reiniciar para visita</button>
          </>}
          <Link to={`/${slug}/admin`}>Panel del dueño →</Link>
          <Link to="/">Inicio</Link>
        </div>
        <div className="screens2">
          <div className="screen"><iframe title="Cocina" src={appUrl(`/${slug}/cocina?embed`)} /></div>
          <div className="screen"><iframe title="Barra" src={appUrl(`/${slug}/barra?embed`)} /></div>
        </div>
        <div className="screen"><iframe title="Salón" src={appUrl(`/${slug}/mozo?embed`)} /></div>
      </div>
    </main>
  )
}
