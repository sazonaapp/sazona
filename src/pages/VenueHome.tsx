import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import type { VenueBundle } from '../lib/types'
import { SINGLE_VENUE, loadThemeFonts, venueStyle } from '../lib/util'
import { SazonaMark } from '../components/SazonaLogo'

/** Portada de una instalación propia del local (VITE_VENUE_SLUG): la marca del local, no la de Sazona. */
export default function VenueHome() {
  const [bundle, setBundle] = useState<VenueBundle | null | undefined>(undefined)
  useEffect(() => { api.getVenue(SINGLE_VENUE).then(setBundle).catch(() => setBundle(null)) }, [])
  useEffect(() => {
    if (!bundle) return
    loadThemeFonts(bundle.venue)
    document.title = bundle.venue.name
  }, [bundle])
  if (bundle === undefined) return <div className="center-msg">Cargando…</div>
  if (!bundle) return <div className="center-msg">No encontramos este local.</div>
  const v = bundle.venue
  const t = v.theme ?? {}
  const s = `/${v.slug}`
  const [first, ...more] = v.name.split(' ')
  const rest = more.join(' ')
  return (
    <main className={`vhome ${t.style === 'che' ? 'theme-che' : ''}`} style={venueStyle(v)}>
      <section className="vhome-hero" style={v.cover_image_url ? { backgroundImage: `url(${v.cover_image_url})` } : undefined}>
        <div className="vhome-shade" />
        <div className="vhome-hero-in">
          <h1>
            <em>{first.charAt(0) + first.slice(1).toLowerCase()}</em>
            {rest && <small>{rest}</small>}
          </h1>
          {v.tagline && <p>{v.tagline}</p>}
        </div>
      </section>
      <section className="vhome-body">
        {v.takeaway_enabled
          ? <Link className="vhome-cta" to={`${s}/retirar`}>Ver la carta y pedir para llevar</Link>
          : null}
        <p className="vhome-note">¿Estás en el local? Escaneá el QR de tu mesa para pedir y llamar al mozo desde el celular.</p>
        <ul className="vhome-info">
          {t.place_title && <li><b>{t.place_title}</b>{v.address ? ` · ${v.address}` : ''}</li>}
          {!t.place_title && v.address && <li>{v.address}</li>}
          {t.hours && <li>{t.hours}</li>}
          {t.instagram && <li><a href={`https://instagram.com/${t.instagram}`} target="_blank" rel="noreferrer">@{t.instagram}</a></li>}
        </ul>
      </section>
      <footer className="vhome-ft">
        <nav aria-label="Equipo">
          <span>Equipo:</span>
          <Link to={`${s}/mozo`}>Salón</Link>
          <Link to={`${s}/cocina`}>Cocina</Link>
          <Link to={`${s}/barra`}>Barra</Link>
          <Link to={`${s}/admin`}>Panel</Link>
        </nav>
        <span className="sz-powered">Hecho con <SazonaMark size={12} /> Sazona</span>
      </footer>
    </main>
  )
}
