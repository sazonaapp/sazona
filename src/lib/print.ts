/**
 * Impresión en comandera térmica (80 mm o 58 mm) desde el navegador.
 * Arma el ticket en un iframe oculto y llama a imprimir. Para que salga SOLO, sin el cuadro de diálogo,
 * se abre Chrome en modo kiosco: chrome --kiosk-printing (ver docs/impresora-termica.md).
 */
import type { Order } from './types'

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
const money = (n: number) => '$ ' + Math.round(n).toLocaleString('es-AR')

function getWidth(): '80' | '58' { try { return (localStorage.getItem('sazona-paper') as '58') === '58' ? '58' : '80' } catch { return '80' } }
export function setPaperWidth(w: '80' | '58') { try { localStorage.setItem('sazona-paper', w) } catch { /* */ } }
export const paperWidth = getWidth

function printHtml(body: string) {
  const w = getWidth()
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    @page { size: ${w}mm auto; margin: 0 }
    body { width: ${w === '80' ? 72 : 50}mm; margin: 0 auto; padding: 3mm 0 6mm; font: 13px/1.35 ui-monospace, Menlo, Consolas, monospace; color: #000 }
    h1 { font-size: 22px; margin: 0 0 2px; text-align: center } h2 { font-size: 15px; margin: 0; text-align: center; font-weight: 600 }
    .c { text-align: center } .row { display: flex; justify-content: space-between; gap: 6px } .big { font-size: 16px; font-weight: 700 }
    .it { font-size: 15px; font-weight: 700; margin-top: 6px } .op { padding-left: 14px } .nt { padding-left: 14px; font-style: italic }
    hr { border: 0; border-top: 1px dashed #000; margin: 6px 0 } .muted { font-size: 11px }
  </style></head><body>${body}</body></html>`
  const f = document.createElement('iframe')
  Object.assign(f.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' })
  document.body.appendChild(f)
  const d = f.contentDocument!
  d.open(); d.write(html); d.close()
  const go = () => { try { f.contentWindow!.focus(); f.contentWindow!.print() } catch { /* el visor puede bloquear la impresión */ } setTimeout(() => f.remove(), 1500) }
  setTimeout(go, 150)
}

const time = (iso: string) => new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })

/** Comanda para cocina o barra. */
export function printOrder(o: Order, label: string) {
  const items = o.items.map((i) => `<div class="it">${i.qty} × ${esc(i.name)}</div>`
    + (i.options ?? []).map((x) => `<div class="op">· ${esc(x.name)}</div>`).join('')
    + (i.note ? `<div class="nt">→ ${esc(i.note)}</div>` : '')).join('')
  printHtml(`<h1>${esc(label)}</h1><h2>${o.station === 'barra' ? 'BARRA' : 'COCINA'} · ${time(o.created_at)}</h2>
    <div class="c muted">${esc(o.customer_name ?? '')}${o.source === 'mozo' ? ' (mozo)' : ''}</div><hr>${items}
    ${o.note ? `<hr><div class="nt">${esc(o.note)}</div>` : ''}<hr><div class="c muted">#${o.id.slice(0, 6)}</div>`)
}

/** Pre-cuenta para llevar a la mesa (no es factura). */
export function printBill(venueName: string, label: string, orders: Order[], subtotal: number, discount: number, discountReason?: string | null) {
  const lines = orders.filter((o) => o.status !== 'cancelado').flatMap((o) => o.items).map((i) =>
    `<div class="row"><span>${i.qty} ${esc(i.name)}${i.comp ? ' (inv.)' : ''}</span><span>${i.comp ? '0' : money(i.price * i.qty)}</span></div>`
    + (i.options ?? []).filter((x) => x.price).map((x) => `<div class="op muted">+ ${esc(x.name)}</div>`).join('')).join('')
  printHtml(`<h1>${esc(venueName)}</h1><h2>${esc(label)} · ${time(new Date().toISOString())}</h2><hr>${lines}<hr>
    <div class="row"><span>Subtotal</span><span>${money(subtotal)}</span></div>
    ${discount ? `<div class="row"><span>Descuento${discountReason ? ' (' + esc(discountReason) + ')' : ''}</span><span>-${money(discount)}</span></div>` : ''}
    <div class="row big"><span>TOTAL</span><span>${money(subtotal - discount)}</span></div><hr>
    <div class="c muted">Propina sugerida 10%: ${money((subtotal - discount) * 0.1)}</div>
    <div class="c muted">Documento no válido como factura</div>`)
}
