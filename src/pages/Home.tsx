import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import { resetDemo } from '../lib/demoApi'
import { smallVariant } from '../lib/util'
import { seedItems, seedVenue } from '../lib/seed'
import { BRAND, PLANS, contactUrl } from '../lib/brand'
import SazonaLogo from '../components/SazonaLogo'

/** Vidriera de la demo: le habla al DUEÑO del local y lleva directo a verla funcionando. */
export default function Home() {
  const [venues, setVenues] = useState<{ slug: string; name: string }[]>([])
  useEffect(() => { api.listVenues().then(setVenues).catch(() => {}) }, [])
  const slug = venues[0]?.slug ?? 'demo'
  const feat = seedItems.filter((i) => i.featured).slice(0, 2)

  return (
    <main className="home">
      <section className="home-hero">
        <div className="home-copy">
          <SazonaLogo size={34} slogan />
          <h1>Tu carta, el mozo y la cuenta, en el celular de cada mesa.</h1>
          <p className="home-lead">Cambiás precios y marcás agotados en segundos. El mozo llega sabiendo qué quiere la mesa y cómo paga.
            Y te quedás con el contacto de quien quiera volver a enterarse de tus promos.</p>
          <div className="home-cta">
            <Link className="btn primary big" to={`/${slug}/presentacion`}>Ver la demo en vivo</Link>
            <Link className="btn big" to={`/${slug}/mesa/4`}>Abrir la carta como cliente</Link>
          </div>
          <p className="home-price"><b>{BRAND.priceFrom}</b> · {BRAND.trial}.</p>
          <p className="muted small">Sin comisión por venta, sin costo de instalación y sin permanencia. <a href={contactUrl()} target="_blank" rel="noreferrer">Escribime por Instagram ({BRAND.instagram})</a> · <Link to="/folleto">Folleto para imprimir</Link></p>
        </div>
        <div className="home-phone" aria-hidden="true">
          <div className="hp-screen">
            <img src={smallVariant(seedVenue.cover_image_url) ?? undefined} alt="" />
            <div className="hp-title"><small>Mesa 4</small><b>{seedVenue.name}</b></div>
            <div className="hp-feat">
              {feat.map((i) => (
                <div key={i.id}><img src={smallVariant(i.image_url) ?? undefined} alt="" /><span>{i.name}</span></div>
              ))}
            </div>
            <div className="hp-dock"><span>Mozo</span><span>Cuenta</span><span className="hp-cart">Ver pedido</span></div>
          </div>
        </div>
      </section>

      <section className="home-points">
        <div><b>Carta que se actualiza sola</b><p>Precio nuevo o plato agotado: lo cambiás desde el celular y ya lo ve cada mesa. Nada de reimprimir.</p></div>
        <div><b>Pedidos claros a cocina y barra</b><p>Cada comanda llega con aclaraciones, mesa y hora. Las bebidas van a la barra, la comida a la cocina.</p></div>
        <div><b>El mozo, donde hace falta</b><p>Llamados y pedidos de cuenta con forma de pago, división y propina. Cobro con confirmación y deshacer.</p></div>
        <div><b>Clientes que vuelven</b><p>Quien quiere deja su WhatsApp y acepta promos. El resto pide solo con su nombre.</p></div>
      </section>

      <section className="home-plans">
        {PLANS.map((p) => (
          <div key={p.id} className="card"><h3>{p.name}</h3><ul>{p.points.map((x) => <li key={x}>{x}</li>)}</ul></div>
        ))}
        <p className="muted small">{BRAND.priceNote}</p>
      </section>

      <section className="home-team">
        <h2>Pantallas del equipo</h2>
        <div className="team-links">
          <Link to={`/${slug}/mozo`}>Salón (mozo)</Link>
          <Link to={`/${slug}/cocina`}>Cocina</Link>
          <Link to={`/${slug}/barra`}>Barra</Link>
          <Link to={`/${slug}/admin`}>Panel del dueño</Link>
          <Link to={`/${slug}/kit`}>Kit de mesa</Link>
        </div>
      </section>

      {api.mode === 'demo' && (
        <p className="muted small home-foot">
          Demo: los datos viven en este navegador. En notebook o tablet usá "Ver la demo en vivo" (cliente, cocina y salón en una pantalla).{' '}
          <button className="link" onClick={() => { resetDemo(true); location.reload() }}>Reiniciar con movimiento</button>{' · '}
          <button className="link" onClick={() => { resetDemo('visita'); location.reload() }}>Preparar para visita</button>{' · '}
          <button className="link" onClick={() => { resetDemo('vacia'); location.reload() }}>Reiniciar vacía</button>
        </p>
      )}
    </main>
  )
}
