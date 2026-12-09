import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import QRCode from 'qrcode'
import { useVenue } from '../lib/useVenue'
import { appUrl, venueStyle } from '../lib/util'
import { SazonaMark } from '../components/SazonaLogo'

/**
 * Kit imprimible para instalar el local: un cartel de mesa (A6 doblado o acrílico) por mesa,
 * con logo, QR, número y las leyendas que evitan reclamos (alérgenos, imágenes ilustrativas).
 */
export default function Kit() {
  const { slug, bundle } = useVenue()
  const [qrs, setQrs] = useState<Record<string, string>>({})
  const tables = bundle?.tables.filter((t) => !t.archived_at && (t.kind ?? 'mesa') === 'mesa') ?? []
  const base = appUrl(`/${slug}/mesa/`)
  useEffect(() => {
    Promise.all(tables.map(async (t) => [t.id, await QRCode.toDataURL(base + t.number, { margin: 1, width: 480, errorCorrectionLevel: 'M' })] as const))
      .then((e) => setQrs(Object.fromEntries(e)))
  }, [bundle, base]) // eslint-disable-line react-hooks/exhaustive-deps
  if (bundle === undefined) return <div className="center-msg">Cargando…</div>
  if (!bundle) return <div className="center-msg">No encontramos este local.</div>
  const { venue } = bundle

  return (
    <main className="kit" style={venueStyle(venue)}>
      <div className="kit-bar no-print">
        <Link to={`/${slug}/admin`}>‹ Panel</Link>
        <b>Kit de mesa · {tables.length} carteles</b>
        <button className="btn primary" onClick={() => { try { print() } catch { /* el visor puede bloquear la impresión */ } }}>Imprimir</button>
        <span className="muted small">Imprimí en A4 (4 por hoja), recortá y poné cada uno en un portacarteles o acrílico. Probá cada QR con un celular antes de dejarlo en la mesa.</span>
      </div>
      <div className="kit-grid">
        {tables.map((t) => (
          <article key={t.id} className="tent">
            <header>
              {venue.logo_url ? <img src={venue.logo_url} alt="" className="tent-logo" /> : <span className="tent-name">{venue.name}</span>}
            </header>
            <p className="tent-call">Mirá la carta, pedí y llamá al mozo desde tu celular</p>
            {qrs[t.id] && <img className="tent-qr" src={qrs[t.id]} alt={`QR mesa ${t.number}`} />}
            <p className="tent-num">Mesa <b>{t.number}</b></p>
            <p className="tent-how">Abrí la cámara y apuntá al código. No hace falta bajar nada.</p>
            <footer>
              <span>¿Alergias o celiaquía? Consultá al personal antes de pedir.</span>
              {venue.photos_illustrative && <span>Las imágenes son ilustrativas.</span>}
              <span className="tent-by"><SazonaMark size={12} /> Sazona</span>
              <span className="tent-url">{(base + t.number).replace(/^https?:\/\//, '')}</span>
            </footer>
          </article>
        ))}
      </div>
    </main>
  )
}
