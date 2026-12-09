/**
 * Marca Sazona: S de vapor/llama en dos trazos (verde oliva + borgoña, remate arena) y la palabra en Playfair Display.
 * Recreación vectorial de la referencia de marca (docs/marca/referencia-marca-sazona.png).
 */
import { BRAND } from '../lib/brand'

const G = 'M66 18 C44 12 24 24 28 44 C32 62 58 66 64 80 C70 96 54 110 32 106 C50 100 58 92 52 82 C44 68 18 64 16 44 C14 20 42 6 66 18 Z'
const B = 'M40 40 C52 30 72 26 70 4 C86 20 82 42 58 50 C50 48 44 44 40 40 Z'
const A = 'M4 112 C22 102 42 103 60 109 C44 106 24 107 4 112 Z'

/** Solo el símbolo. tone: 'color' (sobre crema), 'light' (sobre verde o borgoña). */
export function SazonaMark({ size = 40, tone = 'color', title }: { size?: number; tone?: 'color' | 'light'; title?: string }) {
  const c = BRAND.colors
  return (
    <svg viewBox="0 0 100 120" width={size * 100 / 120} height={size} role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      <path fill={tone === 'light' ? c.crema : c.oliva} d={G} />
      <path fill={tone === 'light' ? '#B8323F' : c.borgona} d={B} />
      <path fill={c.arena} d={A} />
    </svg>
  )
}

/** Símbolo + palabra (y slogan opcional). */
export default function SazonaLogo({ size = 40, tone = 'color', slogan = false, stacked = false }: { size?: number; tone?: 'color' | 'light'; slogan?: boolean; stacked?: boolean }) {
  const c = BRAND.colors
  const ink = tone === 'light' ? c.crema : c.oliva
  return (
    <span className={`sz-logo ${stacked ? 'stacked' : ''}`} style={{ color: ink }} aria-label={BRAND.name}>
      <SazonaMark size={stacked ? size * 1.6 : size} tone={tone} />
      <span className="sz-word">
        <b style={{ fontSize: size * 0.78 }}>SAZONA</b>
        {slogan && <small style={{ fontSize: Math.max(10, size * 0.22) }}>{BRAND.slogan.toUpperCase()}</small>}
      </span>
    </span>
  )
}
