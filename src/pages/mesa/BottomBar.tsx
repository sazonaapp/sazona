import Icon from '../../components/Icon'
import { lineTotal, money } from '../../lib/util'
import type { CartLine, Venue } from '../../lib/types'
import { useT } from './i18n'

/** Barra flotante translúcida: mozo, cuenta y pedido. En retiro, solo el pedido. */
export default function BottomBar({ cart, venue, ordersEnabled, hasOrders, takeaway, onWaiter, onBill, onCart }: {
  cart: CartLine[]; venue: Venue; ordersEnabled: boolean; hasOrders: boolean; takeaway: boolean
  onWaiter: () => void; onBill: () => void; onCart: () => void
}) {
  const { t } = useT()
  const count = cart.reduce((s, l) => s + l.qty, 0)
  const total = cart.reduce((s, l) => s + lineTotal(l, venue), 0)
  return (
    <div className="dock-wrap">
      <nav className={`dock ${ordersEnabled ? '' : 'no-cart'} ${takeaway ? 'only-cart' : ''}`} aria-label="Acciones">
        {!takeaway && <button className="dock-btn" onClick={onWaiter}><Icon name="bell" /><span>{t('mozo')}</span></button>}
        {!takeaway && <button className="dock-btn" onClick={onBill}><Icon name="receipt" /><span>{t('cuenta')}</span></button>}
        {ordersEnabled && (
          <button className={`dock-cart ${count ? 'full' : ''}`} onClick={onCart} disabled={!count && !hasOrders}
            aria-label={count ? `${t('verPedido')}, ${count}, ${money(total, venue.currency)}` : hasOrders ? t('misPedidos') : t('pedido')}>
            {count > 0 ? (
              <>
                <span className="badge">{count}</span>
                <span className="dock-cart-txt">{t('verPedido')}</span>
                <span className="dock-cart-total">{money(total, venue.currency)}</span>
              </>
            ) : (
              <><Icon name="bag" size={20} /><span className="dock-cart-txt">{hasOrders ? t('misPedidos') : t('pedido')}</span></>
            )}
          </button>
        )}
      </nav>
    </div>
  )
}
