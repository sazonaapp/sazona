import { Link } from 'react-router-dom'
import { BRAND, PLANS, contactUrl } from '../lib/brand'
import SazonaLogo from '../components/SazonaLogo'
import { smallVariant } from '../lib/util'
import { seedItems, seedVenue } from '../lib/seed'

/** Folleto de una página para dejar en el local después de la visita (imprimible en A4). */
export default function Folleto() {
  const feat = seedItems.filter((i) => i.featured).slice(0, 3)
  return (
    <main className="folleto">
      <div className="no-print kit-bar">
        <Link to="/">‹ Inicio</Link>
        <button className="btn primary" onClick={() => { try { print() } catch { /* */ } }}>Imprimir o guardar PDF</button>
      </div>
      <article className="sheet-a4">
        <header>
          <SazonaLogo size={30} slogan />
          <h1>Tu carta, el mozo y la cuenta, en el celular de cada mesa.</h1>
          <p>Para bares y restaurantes de {BRAND.city}. Sin instalación, sin comisión por venta.</p>
        </header>
        <div className="f-photos">
          <img src={smallVariant(seedVenue.cover_image_url) ?? undefined} alt="" />
          {feat.map((i) => <img key={i.id} src={smallVariant(i.image_url) ?? undefined} alt="" />)}
        </div>
        <section className="f-cols">
          {PLANS.map((p) => (
            <div key={p.id}>
              <h2>{p.name}</h2>
              <ul>{p.points.map((x) => <li key={x}>{x}</li>)}</ul>
            </div>
          ))}
        </section>
        <section className="f-why">
          <div><b>Precios al día</b><span>Aumentás toda la carta un % en un toque. Agotados al instante.</span></div>
          <div><b>Menos vueltas del mozo</b><span>Llega sabiendo si la mesa quiere pedir o pagar, cómo y en cuántas partes.</span></div>
          <div><b>Caja ordenada</b><span>Cobro con confirmación, cierre de turno y ventas por jornada.</span></div>
          <div><b>Clientes que vuelven</b><span>Promos por WhatsApp solo a quien aceptó, con código para medir cuántas vuelven.</span></div>
        </section>
        <section className="f-price">
          <b>{BRAND.priceFrom}</b>
          <span>{BRAND.trial}.</span>
          <small>{BRAND.priceNote}</small>
        </section>
        <footer>
          <span>{BRAND.owner} · {BRAND.city}</span>
          <a href={contactUrl()}>Instagram {BRAND.instagram}</a>
        </footer>
      </article>
    </main>
  )
}
