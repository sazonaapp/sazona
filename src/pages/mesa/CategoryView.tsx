import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import Media from '../../components/Media'
import Icon from '../../components/Icon'
import Stepper from '../../components/Stepper'
import { hhPct, money, tr, unitPrice } from '../../lib/util'
import type { Category, VenueBundle } from '../../lib/types'
import type { CartApi } from './Mesa'
import { useScrolled } from './useScrolled'
import { trSection, trTag, useT } from './i18n'

/** Panel de una categoría (Bebidas, Principales…) con sus secciones. */
export default function CategoryView({ bundle, category, base, cart }: {
  bundle: VenueBundle; category: Category; base: string; cart: CartApi
}) {
  const { t, lang } = useT()
  const { venue, categories, items } = bundle
  const hh = hhPct(venue, category.id)
  const scrolled = useScrolled(150)

  const sections = useMemo(() => {
    const list = items.filter((i) => i.category_id === category.id && i.available)
    const order: string[] = []
    list.forEach((i) => { const s = i.section ?? ''; if (!order.includes(s)) order.push(s) })
    return order.map((s) => ({ name: s, items: list.filter((i) => (i.section ?? '') === s) }))
  }, [items, category.id])
  const named = sections.filter((s) => s.name)
  const [active, setActive] = useState(named[0]?.name ?? '')

  // marca en el selector la sección que está en pantalla (la última cuyo título ya pasó la barra)
  useEffect(() => {
    if (named.length < 2) return
    const onScroll = () => {
      let cur = named[0].name
      document.querySelectorAll<HTMLElement>('[data-section]').forEach((el) => {
        if (el.dataset.section && el.getBoundingClientRect().top <= 150) cur = el.dataset.section
      })
      setActive(cur)
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [named.length, category.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const jump = (name: string) => {
    const el = document.querySelector(`[data-section="${CSS.escape(name)}"]`)
    if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 118, behavior: 'smooth' })
    setActive(name)
  }

  const idx = categories.findIndex((c) => c.id === category.id)
  const next = categories.slice(idx + 1).find((c) => items.some((i) => i.category_id === c.id && i.available))

  return (
    <div className="push" key={category.id}>
      <header className={`navbar ${scrolled ? 'solid' : 'over'}`}>
        <Link to={base} className="back" aria-label={t('volverCarta')}><Icon name="back" size={22} stroke={2.2} /><span>{t('carta')}</span></Link>
        <span className="nav-title">{tr(category, 'name', lang)}</span>
        <span />
      </header>

      <div className="cat-hero">
        <Media className="cat-hero-media" image={category.image_url} video={category.video_url} label={category.name} eager />
        <div className="cat-hero-text">
          <h1>{tr(category, 'name', lang)}</h1>
          {category.description && <p>{tr(category, 'description', lang)}</p>}
          {hh > 0 && <span className="hh-badge big">{t('happyHour')} −{hh}% · {venue.happy_hour?.from}–{venue.happy_hour?.to}</span>}
        </div>
      </div>

      {named.length > 1 && (
        <nav className="segmented-wrap">
          <div className="segmented">
            {named.map((s) => (
              <button key={s.name} className={active === s.name ? 'on' : ''} onClick={() => jump(s.name)}>{trSection(s.name, lang)}</button>
            ))}
          </div>
        </nav>
      )}

      {sections.map((s) => (
        <section key={s.name || 'all'} className="group-wrap" data-section={s.name}>
          {s.name && <h3 className="group-h">{trSection(s.name, lang)}</h3>}
          <ul className="group">
            {s.items.map((i) => (
              <li key={i.id} className="row-item" onClick={() => cart.openItem(i)}>
                <div className="thumb-wrap">
                  <Media className="thumb" image={i.image_url} fallback={i.fallback_image_url} label={i.name} small />
                  {i.model_url && <span className="badge-3d" aria-label="3D">3D</span>}
                </div>
                <div className="row-txt">
                  <b>{tr(i, 'name', lang)}</b>
                  {i.description && <p>{tr(i, 'description', lang)}</p>}
                  <span className="row-meta">
                    {hh > 0 && <s className="was">{money(i.price, venue.currency)}</s>}
                    <span className="row-price">{money(unitPrice(i, venue), venue.currency)}</span>
                    {i.tags?.slice(0, 2).map((x) => <span key={x} className="chip">{trTag(x, lang)}</span>)}
                  </span>
                </div>
                {cart.enabled && <Stepper qty={cart.qtyOf(i.id)} onAdd={() => cart.add(i)} onRemove={() => cart.add(i, -1)} label={tr(i, 'name', lang)} />}
              </li>
            ))}
          </ul>
        </section>
      ))}

      {next && (
        <div className="pad">
          <Link to={`${base}/${next.slug ?? next.id}`} className="next-cat">
            <span><small>{t('siguiente')}</small><b>{tr(next, 'name', lang)}</b></span>
            <Icon name="chevron" size={18} />
          </Link>
        </div>
      )}
    </div>
  )
}
