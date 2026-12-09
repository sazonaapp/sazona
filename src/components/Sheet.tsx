import { useEffect, type ReactNode } from 'react'
import Icon from './Icon'

/** Hoja modal estilo iOS: sube desde abajo, con manija y botón de cerrar. */
export default function Sheet({ title, label, onClose, children, flush = false }: {
  title?: string; label?: string; onClose: () => void; children: ReactNode; flush?: boolean
}) {
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey) }
  }, [onClose])

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className={`sheet ${flush ? 'flush' : ''}`} role="dialog" aria-modal="true" aria-label={title ?? label}>
        <div className="grabber" />
        {title && (
          <div className="sheet-head">
            <h2>{title}</h2>
            <button className="icon-btn" onClick={onClose} aria-label="Cerrar"><Icon name="close" size={16} stroke={2.2} /></button>
          </div>
        )}
        {!title && <button className="icon-btn floating" onClick={onClose} aria-label="Cerrar"><Icon name="close" size={16} stroke={2.2} /></button>}
        <div className="sheet-body">{children}</div>
      </div>
    </>
  )
}
