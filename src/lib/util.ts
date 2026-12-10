import { useEffect, useRef, useState } from 'react'
import type { CartLine, CustomerSession, HappyHour, I18n, Lang, MenuItem, OptionGroup, Venue } from './types'

export const money = (n: number, currency = 'ARS') =>
  new Intl.NumberFormat('es-AR', { style: 'currency', currency, maximumFractionDigits: 0 }).format(n)

export const ago = (iso: string) => {
  const m = Math.floor((Date.now() - Date.parse(iso)) / 60000)
  if (m < 1) return 'recién'
  if (m < 60) return `hace ${m} min`
  return `hace ${Math.floor(m / 60)} h ${m % 60} min`
}

export const uid = () => (crypto.randomUUID ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  }))

/** Fuerza un re-render cada X ms (para que los "hace 3 min" se actualicen). */
export function useTick(ms = 30000) {
  const [, set] = useState(0)
  useEffect(() => { const t = setInterval(() => set((x) => x + 1), ms); return () => clearInterval(t) }, [ms])
}

// ───────── Sesión del cliente: una por teléfono, local y mesa ─────────
const sessKey = (venueId: string, tableId: string) => `sazona-sesion-${venueId}-${tableId}`
export function loadSession(venueId: string, tableId: string): CustomerSession | null {
  try { const r = localStorage.getItem(sessKey(venueId, tableId)); return r ? JSON.parse(r) : null } catch { return null }
}
export function saveSession(venueId: string, s: CustomerSession) {
  try { localStorage.setItem(sessKey(venueId, s.tableId), JSON.stringify(s)) } catch { /* ignorar */ }
}
export function dropSession(venueId: string, tableId: string) {
  try { localStorage.removeItem(sessKey(venueId, tableId)) } catch { /* ignorar */ }
}

/**
 * Teléfono argentino → formato internacional de WhatsApp (549 + área + número, sin 0 ni 15).
 * Igual a normalize_ar_phone() de la base. Devuelve null si no parece un número válido.
 */
export function normalizeArPhone(p?: string | null): string | null {
  let d = (p ?? '').replace(/\D/g, '')
  if (!d) return null
  if (d.startsWith('00')) d = d.slice(2)
  if (d.startsWith('549')) d = d.slice(3)
  else if (d.startsWith('54')) d = d.slice(2)
  if (d.startsWith('0')) d = d.slice(1)
  if (d.length === 12) {
    if (d.slice(2, 4) === '15') d = d.slice(0, 2) + d.slice(4)
    else if (d.slice(3, 5) === '15') d = d.slice(0, 3) + d.slice(5)
    else if (d.slice(4, 6) === '15') d = d.slice(0, 4) + d.slice(6)
  }
  return d.length === 10 ? '549' + d : null
}

/** "5492235551234" → "+54 9 223 555-1234" (aproximado, para mostrar). */
export const prettyPhone = (p?: string | null) => {
  if (!p) return ''
  const m = p.match(/^549(\d{3})(\d{3})(\d{4})$/)
  return m ? `+54 9 ${m[1]} ${m[2]}-${m[3]}` : `+${p}`
}

export const venueStyle = (v: Venue) => ({
  ['--brand' as string]: v.color,
  ...(v.theme?.accent ? { ['--accent' as string]: v.theme.accent } : {}),
  ...(v.theme?.background ? { ['--theme-bg' as string]: v.theme.background } : {}),
  ...(v.theme?.display_font ? { ['--font-display' as string]: `'${v.theme.display_font}', cursive` } : {}),
  ...(v.theme?.body_font ? { ['--font-body' as string]: `'${v.theme.body_font}', system-ui, sans-serif` } : {}),
})
/** Carga (una vez) las tipografías de Google Fonts que pide la estética del local. */
export function loadThemeFonts(v: Venue) {
  // Allura y Poppins ya vienen en el build (main.tsx): solo se descargan las demás
  const bundled = ['Allura', 'Poppins']
  const d = bundled.includes(v.theme?.display_font ?? '') ? undefined : v.theme?.display_font
  const b = bundled.includes(v.theme?.body_font ?? '') ? undefined : v.theme?.body_font
  if ((!d && !b) || typeof document === 'undefined') return
  const id = `theme-fonts-${d ?? ''}-${b ?? ''}`.replace(/\W+/g, '')
  if (document.getElementById(id)) return
  const fam = [d && `family=${encodeURIComponent(d)}`, b && `family=${encodeURIComponent(b)}:wght@400;500;600;700`].filter(Boolean).join('&')
  const l = document.createElement('link'); l.id = id; l.rel = 'stylesheet'
  l.href = `https://fonts.googleapis.com/css2?${fam}&display=swap`
  document.head.appendChild(l)
}

/** Bip corto para avisar al mozo/cocina de algo nuevo (sin archivos de audio). */
let audioCtx: AudioContext | null = null
export function beep(times = 1) {
  try {
    audioCtx ??= new AudioContext()
    const ctx = audioCtx
    if (ctx.state === 'suspended') ctx.resume()
    for (let k = 0; k < times; k++) {
      const t0 = ctx.currentTime + k * 0.28
      const o = ctx.createOscillator(); const g = ctx.createGain()
      o.frequency.value = 880; o.connect(g); g.connect(ctx.destination)
      g.gain.setValueAtTime(0.25, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.22)
      o.start(t0); o.stop(t0 + 0.24)
    }
  } catch { /* sin audio */ }
}

/** Avisa (con bip) cuando aparece un id que no habíamos visto: así suena también si la MISMA mesa vuelve a llamar. */
export function useNewIdsBeep(ids: string[], times = 1) {
  const seen = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (seen.current === null) { seen.current = new Set(ids); return }
    const fresh = ids.filter((id) => !seen.current!.has(id))
    if (fresh.length) beep(times)
    seen.current = new Set(ids)
  }, [ids.join('|')]) // eslint-disable-line react-hooks/exhaustive-deps
}

/** Mantiene la pantalla encendida (tablet de cocina). Si el navegador no lo permite, no pasa nada. */
export function useWakeLock() {
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null
    const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }
    const get = () => nav.wakeLock?.request('screen').then((l) => { lock = l }).catch(() => {})
    get()
    const onVis = () => { if (document.visibilityState === 'visible') get() }
    document.addEventListener('visibilitychange', onVis)
    return () => { document.removeEventListener('visibilitychange', onVis); lock?.release().catch(() => {}) }
  }, [])
}

/** Descarga un CSV. Devuelve false si el navegador no deja descargar (por ejemplo, dentro de un visor). */
export function downloadCsv(name: string, rows: (string | number | boolean | null | undefined)[][]) {
  try {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob(['﻿' + toCsv(rows)], { type: 'text/csv;charset=utf-8' }))
    a.download = name; document.body.appendChild(a); a.click(); a.remove()
    return true
  } catch { return false }
}
export const toCsv = (rows: (string | number | boolean | null | undefined)[][]) =>
  rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n')

/** Build estático (VITE_HASH=1): rutas con # para que ande en cualquier hosting sin configurar redirecciones. */
export const HASH_ROUTER = import.meta.env.VITE_HASH === '1'

/** URL absoluta de una ruta de la app (para QR, links y el modo presentación). */
export const appUrl = (path: string) =>
  HASH_ROUTER ? `${location.origin}${location.pathname}#${path}` : `${location.origin}${path}`

/** true si la página se abrió embebida (modo presentación). Se calcula al cargar, así no se pierde al navegar. */
export const EMBEDDED = /[?&]embed\b/.test(location.search + location.hash)

/** Versión chica de una foto de la demo (…/plato.webp → …/plato-sm.webp). Para URLs externas no hay. */
export const smallVariant = (url?: string | null) =>
  url && /\/media\/.+\.webp$/.test(url) && !/-sm\.webp$/.test(url) ? url.replace(/\.webp$/, '-sm.webp') : null


/** Achica una foto en el navegador a WebP (1200 px y 480 px). Así el dueño sube desde el celular sin pensar en tamaños. */
export async function resizeToWebp(file: Blob): Promise<{ full: Blob; small: Blob }> {
  const bmp = await createImageBitmap(file)
  const make = async (w: number, q: number) => {
    const scale = Math.min(1, w / bmp.width)
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale)
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
    return new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('No se pudo convertir la foto'))), 'image/webp', q))
  }
  return { full: await make(1200, 0.78), small: await make(480, 0.72) }
}

/** Huella del carrito: si cambia, el reintento es un pedido nuevo (no se pierden platos agregados). */
export const cartHash = (lines: { item: { id: string }; qty: number; note?: string; options?: string[]; reward?: boolean }[]) =>
  lines.map((l) => `${l.item.id}:${l.qty}:${l.note ?? ''}:${(l.options ?? []).slice().sort().join(',')}${l.reward ? ':R' : ''}`).sort().join('|')

/** Datos que el cliente pidió recordar en este teléfono (opcional, para no volver a escribirlos). */
const rememberKey = (venueId: string) => `sazona-recordar-${venueId}`
export type Remembered = { name: string; phone?: string; email?: string }
export function loadRemembered(venueId: string): Remembered | null {
  try { const r = localStorage.getItem(rememberKey(venueId)); return r ? JSON.parse(r) : null } catch { return null }
}
export function saveRemembered(venueId: string, d: Remembered | null) {
  try { if (d) localStorage.setItem(rememberKey(venueId), JSON.stringify(d)); else localStorage.removeItem(rememberKey(venueId)) } catch { /* ignorar */ }
}

/** Jornada comercial (la noche del sábado termina el domingo a las 6). Devuelve "AAAA-MM-DD". */
export function businessDayOf(d: Date, cutoff = 6) {
  const x = new Date(d.getTime() - cutoff * 3600_000)
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
}
export const addDays = (day: string, n: number) => {
  const [y, m, d] = day.split('-').map(Number); const x = new Date(y, m - 1, d + n)
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
}

/** ¿Hay conexión? (navegador + último pedido al servidor que anduvo). */
export function useOnline() {
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const up = () => setOnline(true); const down = () => setOnline(false)
    window.addEventListener('online', up); window.addEventListener('offline', down)
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down) }
  }, [])
  return online
}

/* ───────── v5: precios con opciones y happy hour, nombres traducidos ───────── */

/** % de happy hour que corre ahora para esa categoría (misma regla que el servidor). */
export function hhPct(venue: Pick<Venue, 'happy_hour'> | undefined, categoryId: string, at = new Date()): number {
  const h: HappyHour | null | undefined = venue?.happy_hour
  if (!h?.enabled || !h.from || !h.to) return 0
  if (h.days?.length && !h.days.includes(at.getDay())) return 0
  if (h.category_ids?.length && !h.category_ids.includes(categoryId)) return 0
  const m = at.getHours() * 60 + at.getMinutes()
  const [fh, fm] = h.from.split(':').map(Number); const [th, tm] = h.to.split(':').map(Number)
  const f = fh * 60 + fm, t = th * 60 + tm
  const inside = f <= t ? m >= f && m < t : m >= f || m < t
  return inside ? Math.min(Math.max(h.percent ?? 0, 0), 90) : 0
}
/** Precio unitario de un plato con happy hour y las opciones elegidas. */
export function unitPrice(item: MenuItem, venue: Venue | undefined, choiceIds: string[] = []): number {
  const base = Math.round(item.price * (1 - hhPct(venue, item.category_id) / 100))
  const extra = (item.options ?? []).flatMap((g) => g.choices).filter((c) => choiceIds.includes(c.id)).reduce((s, c) => s + (c.price || 0), 0)
  return base + extra
}
export const lineTotal = (l: CartLine, venue?: Venue) => (l.reward ? 0 : unitPrice(l.item, venue, l.options) * l.qty)
/** ¿Las opciones elegidas cumplen los mínimos y máximos de cada grupo? */
export function optionsValid(groups: OptionGroup[] | undefined, ids: string[]) {
  return (groups ?? []).every((g) => { const n = g.choices.filter((c) => ids.includes(c.id)).length; return n >= (g.min ?? 0) && n <= (g.max ?? 99) })
}
export function choiceNames(item: MenuItem, ids: string[] = [], lang: Lang = 'es') {
  return (item.options ?? []).flatMap((g) => g.choices).filter((c) => ids.includes(c.id)).map((c) => tr(c, 'name', lang))
}
/** Texto traducido (cae al español si falta). */
export function tr<T extends { i18n?: I18n; name?: string; description?: string | null }>(x: T, field: 'name' | 'description', lang: Lang): string {
  if (lang !== 'es') { const v = x.i18n?.[lang]?.[field]; if (v) return v }
  return (x[field] as string | null | undefined) ?? ''
}

/**
 * Instalación de un solo local (cada cliente con su propio servidor): VITE_VENUE_SLUG=che.
 * La portada es la del local y se ocultan las páginas de venta de Sazona.
 */
export const SINGLE_VENUE = (import.meta.env.VITE_VENUE_SLUG as string | undefined)?.trim() || ''
