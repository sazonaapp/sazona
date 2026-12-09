import { useEffect, useMemo, useRef, useState } from 'react'
import { smallVariant } from '../lib/util'

/**
 * Foto o video con respaldo. Orden: video (si existe y carga) → foto → foto de la categoría → fondo generado.
 * `small`: miniatura (lista, tarjetas). Usa la versión liviana de la foto cuando existe (≈20 KB en vez de ≈80 KB),
 * clave con el wifi o el 4G de un salón lleno.
 */
export default function Media({ image: primary, fallback, video, label, className = '', autoPlay = true, small = false, eager = false }: {
  image?: string | null; fallback?: string | null; video?: string | null; label: string; className?: string
  autoPlay?: boolean; small?: boolean; eager?: boolean
}) {
  // Cadena de intentos: miniatura → foto completa → foto de la categoría. Cada una se reintenta una vez
  // (en wifi de salón o en el visor, un pedido que falla una vez suele andar al segundo).
  const candidates = useMemo(() => {
    const list: string[] = []
    const add = (u?: string | null) => { if (u && !list.includes(u)) list.push(u) }
    const sm = smallVariant(primary)
    if (small && sm) add(sm)
    add(primary)
    if (small) add(smallVariant(fallback))
    add(fallback)
    return list
  }, [primary, fallback, small])
  const [idx, setIdx] = useState(0)
  const [retry, setRetry] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const [videoOk, setVideoOk] = useState(!!video)
  const imgRef = useRef<HTMLImageElement>(null)
  const key = candidates.join('|')
  useEffect(() => { setIdx(0); setRetry(0); setLoaded(false) }, [key])
  useEffect(() => { setVideoOk(!!video) }, [video])

  const base = candidates[idx]
  const src = base ? (retry ? `${base}${base.includes('?') ? '&' : '?'}r=${retry}` : base) : undefined
  // srcset solo en la foto grande y en el primer intento (si falla, se va directo a la URL simple)
  const sm = smallVariant(primary)
  const srcSet = !small && sm && base === primary && !retry ? `${sm} 480w, ${primary} 1200w` : undefined

  // Si la foto ya estaba en caché, el evento load pudo pasar antes de que React escuche: lo chequeamos a mano.
  useEffect(() => {
    const el = imgRef.current
    if (el?.complete && el.naturalWidth > 0) setLoaded(true)
    // red de seguridad: si en 6 s no avisó nada pero la imagen está, mostrarla igual
    const t = setTimeout(() => { const e = imgRef.current; if (e?.complete && e.naturalWidth > 0) setLoaded(true) }, 6000)
    return () => clearTimeout(t)
  }, [src])

  const onError = () => {
    setLoaded(false)
    if (retry < 1) { setTimeout(() => setRetry(1), 700); return }
    setRetry(0); setIdx((i) => i + 1)
  }
  const imageOk = !!src

  return (
    <div className={`media ${className} ${loaded ? 'loaded' : ''}`} style={placeholder(label)}>
      {!loaded && !videoOk && <span className="media-mono">{imageOk ? '' : monogram(label)}</span>}
      {imageOk && (
        <img ref={imgRef} key={src} src={src} srcSet={srcSet} sizes={srcSet ? '(max-width: 600px) 100vw, 600px' : undefined} alt=""
          loading={eager ? 'eager' : 'lazy'} decoding="async" onLoad={() => setLoaded(true)} onError={onError} />
      )}
      {video && videoOk && (
        <video src={video} poster={src} muted loop playsInline autoPlay={autoPlay}
          preload="none" onError={() => setVideoOk(false)} />
      )}
    </div>
  )
}

/** Mientras no hay foto: un degradé neutro y cálido, apenas distinto para cada plato. */
function placeholder(label: string) {
  let n = 0
  for (const ch of label) n = (n * 31 + ch.charCodeAt(0)) % 997
  const h = 22 + (n % 22)          // tonos tierra / crema, sin arcoíris
  const t = (n % 7) * 1.2          // leve variación de luz
  return {
    ['--ph-a' as string]: `hsl(${h} 22% ${90 - t}%)`,
    ['--ph-b' as string]: `hsl(${h + 8} 16% ${80 - t}%)`,
    ['--ph-da' as string]: `hsl(${h} 8% ${20 - t / 2}%)`,
    ['--ph-db' as string]: `hsl(${h + 8} 6% ${13 - t / 2}%)`,
  }
}

function monogram(label: string) {
  return label.replace(/[^\p{L}\s]/gu, '').split(/\s+/).filter((w) => w.length > 2).slice(0, 2).map((w) => w[0]).join('').toUpperCase()
}
