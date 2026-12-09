import type { OrderStatus } from '../../lib/types'

export const STATUS: Record<OrderStatus, { title: string; hint: string }> = {
  por_pagar: { title: 'Falta pagar', hint: 'Entra a cocina cuando se paga' },
  pendiente: { title: 'Pedido recibido', hint: 'La cocina ya lo tiene' },
  preparando: { title: 'En preparación', hint: 'Lo están cocinando' },
  listo: { title: 'Listo, ya sale', hint: 'El mozo lo lleva a tu mesa' },
  entregado: { title: 'Entregado', hint: '¡Que lo disfrutes!' },
  cancelado: { title: 'Cancelado', hint: 'Consultá con el mozo' },
}

export const STEPS: OrderStatus[] = ['pendiente', 'preparando', 'listo', 'entregado']
