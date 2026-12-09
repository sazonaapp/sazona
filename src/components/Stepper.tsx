import Icon from './Icon'

/** Botón "+" que se convierte en − 1 + cuando ya agregaste el plato. */
export default function Stepper({ qty, onAdd, onRemove, size = 'md', label }: {
  qty: number; onAdd: () => void; onRemove: () => void; size?: 'md' | 'lg'; label?: string
}) {
  return (
    <div className={`stepper ${qty ? 'open' : ''} ${size}`} onClick={(e) => e.stopPropagation()}>
      {qty > 0 && (
        <>
          <button aria-label={label ? `Quitar un ${label}` : 'Quitar uno'} onClick={onRemove}><Icon name="minus" size={16} stroke={2.2} /></button>
          <span className="qty" aria-live="polite">{qty}</span>
        </>
      )}
      <button aria-label={label ? `Agregar ${label}` : 'Agregar'} className="add" onClick={onAdd}><Icon name="plus" size={16} stroke={2.2} /></button>
    </div>
  )
}
