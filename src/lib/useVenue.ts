import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { api } from './api'
import type { VenueBundle } from './types'

/** Carga el local. Con live=true se refresca solo (carta, agotados) cada 45 s y ante cambios en la demo. */
export function useVenue({ live = false } = {}) {
  const { slug = '' } = useParams()
  const [bundle, setBundle] = useState<VenueBundle | null | undefined>(undefined)
  const reload = useCallback(() => {
    api.getVenue(slug).then((b) => {
      if (b) b = { ...b, items: b.items.map((i) => ({ ...i, fallback_image_url: b!.categories.find((c) => c.id === i.category_id)?.image_url ?? null })) }
      setBundle(b)
    }).catch(() => setBundle((prev) => prev ?? null))
  }, [slug])
  useEffect(reload, [reload])
  useEffect(() => {
    if (!live || !bundle?.venue.id) return
    const t = setInterval(reload, 45_000)
    const off = api.mode === 'demo' ? api.subscribe(bundle.venue.id, reload) : () => {}
    return () => { clearInterval(t); off() }
  }, [live, bundle?.venue.id, reload])
  return { slug, bundle, reload }
}

/** Carga algo del local y lo recarga solo cuando hay cambios (pedidos, llamados, cobros). */
export function useLive<T>(venueId: string | undefined, fetcher: (venueId: string) => Promise<T>, initial: T) {
  const [data, setData] = useState<T>(initial)
  useEffect(() => {
    if (!venueId) return
    let alive = true
    const run = () => fetcher(venueId).then((d) => alive && setData(d)).catch(() => {})
    run()
    const off = api.subscribe(venueId, run)
    return () => { alive = false; off() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [venueId])
  return data
}
