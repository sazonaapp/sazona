import { useCallback, useRef, useState, type ReactNode } from 'react'
import Icon from './Icon'

/**
 * Diálogos y avisos propios (no usamos confirm() del navegador: dentro de visores o iframes
 * puede no aparecer, y para "Cobrado" necesitamos estar seguros de que alguien confirmó).
 */
type ConfirmOpts = { title: string; message?: ReactNode; ok?: string; cancel?: string; danger?: boolean }

export function useConfirm() {
  const [state, setState] = useState<(ConfirmOpts & { resolve: (v: boolean) => void }) | null>(null)
  const confirm = useCallback((o: ConfirmOpts) => new Promise<boolean>((resolve) => setState({ ...o, resolve })), [])
  const close = (v: boolean) => { state?.resolve(v); setState(null) }
  const node = state && (
    <div className="alert-scrim" onClick={() => close(false)}>
      <div className="alert" role="alertdialog" aria-modal="true" aria-labelledby="alert-t" onClick={(e) => e.stopPropagation()}>
        <div className="alert-body">
          <h3 id="alert-t">{state.title}</h3>
          {state.message && <div className="alert-msg">{state.message}</div>}
        </div>
        <div className="alert-btns">
          <button onClick={() => close(false)}>{state.cancel ?? 'Cancelar'}</button>
          <button className={state.danger ? 'danger' : 'strong'} onClick={() => close(true)} autoFocus>{state.ok ?? 'Aceptar'}</button>
        </div>
      </div>
    </div>
  )
  return { confirm, node }
}

type Toast = { id: number; text: string; icon?: string; tone?: 'ok' | 'bad'; action?: { label: string; run: () => void } }

export function useToast() {
  const [toast, setToast] = useState<Toast | null>(null)
  const timer = useRef<number>()
  const show = useCallback((text: string, o: Omit<Toast, 'id' | 'text'> & { ms?: number } = {}) => {
    clearTimeout(timer.current)
    setToast({ id: Date.now(), text, ...o })
    timer.current = window.setTimeout(() => setToast(null), o.ms ?? (o.action ? 8000 : 3000))
  }, [])
  const node = toast && (
    <div className={`hud ${toast.tone === 'bad' ? 'bad' : ''}`} role="status" key={toast.id}>
      {toast.icon && <span className="hud-icon"><Icon name={toast.icon} size={18} stroke={2.2} /></span>}
      <span className="hud-txt">{toast.text}</span>
      {toast.action && (
        <button className="hud-action" onClick={() => { toast.action!.run(); setToast(null) }}>{toast.action.label}</button>
      )}
    </div>
  )
  return { toast: show, node }
}

/** Texto para el usuario a partir de un error de la API. */
export function errorText(code: string, detail = '') {
  switch (code) {
    case 'AGOTADO': return `Se agotó: ${detail}. Lo sacamos de tu pedido.`
    case 'SIN_CONSUMO': return 'Todavía no hay nada para cobrar en esta mesa.'
    case 'LIMITE': return 'Demasiados intentos seguidos. Esperá un minuto.'
    case 'FALTA_NOMBRE': return 'Necesitamos tu nombre para la comanda.'
    case 'TELEFONO_INVALIDO': return 'Ese WhatsApp no parece válido. Probá con código de área, ej. 223 555 1234.'
    case 'SESION_INVALIDA': return 'Tu sesión venció. Volvé a escanear el QR de la mesa.'
    case 'MESA_INVALIDA': return 'Esta mesa ya no está disponible. Pedile ayuda al mozo.'
    case 'DESACTIVADO': return 'Este local no toma pedidos desde la mesa. Llamá al mozo.'
    case 'SIN_PERMISO': return 'Tu usuario no tiene permiso para hacer esto.'
    case 'YA_COBRADO': return 'Ese pedido ya está cobrado.'
    case 'NO_EXISTE': return 'Ya no existe (quizás alguien lo cambió recién).'
    case 'MESA_CERRADA': return 'Esta mesa ya se cobró. Si querés algo más, llamá al mozo.'
    case 'A_CONFIRMAR': return 'El mozo tiene que confirmar tu mesa antes de seguir pidiendo. Ya le avisamos.'
    case 'PAUSADO': return 'La cocina está a full y pausó los pedidos por QR. Pedile al mozo.'
    case 'MONTO_CAMBIO': return `Entró algo nuevo en la mesa: el total ahora es ${detail ? '$ ' + Number(detail).toLocaleString('es-AR') : 'otro'}. Revisalo antes de cobrar.`
    case 'CODIGO_INVALIDO': return 'Ese código de promo no existe.'
    case 'CODIGO_USADO': return 'Ese código de promo ya se usó.'
    case 'CAJA_CERRADA': return 'Ese cobro ya está en una caja cerrada. Solo lo puede anular el dueño desde el cierre.'
    case 'MESA_REABIERTA': return 'No se puede deshacer: en esa mesa ya se sentó otro grupo.'
    case 'TIENE_CONSUMO': return 'La mesa tiene consumo sin cobrar: cobrala o marcala como incobrable.'
    case 'FALTA_MOTIVO': return 'Escribí el motivo (queda registrado).'
    case 'NO_INCLUIDO': return 'Tu plan no incluye esa función. Escribinos para sumarla.'
    case 'SIN_CONSENTIMIENTO': return 'Ese cliente no aceptó promos: no se le puede escribir.'
    case 'PEDIDO_INVALIDO': return 'Hay un dato inválido en el pedido.'
    case 'PRECIO_INVALIDO': return 'El precio tiene que ser mayor a cero.'
    case 'PEDIDO_VACIO': return 'El pedido está vacío.'
    case 'POR_PAGAR': return 'Tenés pedidos sin pagar: pagalos y después pedí lo que quieras.'
    case 'SIN_SELLOS': return 'Todavía no te alcanzan los sellos para el premio.'
    case 'PREMIO_INVALIDO': return 'El premio vale por una unidad de los productos del club.'
    case 'FALTA_TELEFONO': return 'Para sumarte al club necesitamos tu WhatsApp.'
    case 'YA_CONFIRMADO': return 'Ese pedido ya estaba confirmado.'
    default: return 'No hay conexión o algo falló. Probá de nuevo.'
  }
}
