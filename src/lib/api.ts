import type {
  Billing, CashClosing, Feedback, ModelRequest, PaymentPart, Category, ContactData, Customer, Heartbeat, MenuItem, MyStatus, Occupancy, Order, OrderStatus, Payment,
  PaymentMethod, PlatformVenue, RequestType, SalesReport, ServiceRequest, StaffRole, Table, Venue, VenueBundle,
} from './types'
import { demoApi } from './demoApi'
import { createSupabaseApi } from './supabaseApi'

/** Línea que manda el teléfono. El precio NO viaja: lo pone el servidor desde la carta. */
export type OrderLineInput = { menu_item_id: string; qty: number; note?: string | null; options?: string[]
  /** canje del premio del club: una unidad sin cargo (el servidor valida que alcancen los sellos) */
  reward?: boolean }

/**
 * Errores con código, iguales en demo y en Supabase:
 *  AGOTADO (detail = platos), SIN_CONSUMO, PENDIENTES (detail = cantidad), LIMITE, FALTA_NOMBRE,
 *  TELEFONO_INVALIDO, SESION_INVALIDA, MESA_INVALIDA, MESA_CERRADA, A_CONFIRMAR, PAUSADO, DESACTIVADO,
 *  SIN_PERMISO, YA_COBRADO, NO_EXISTE, MONTO_CAMBIO (detail = total nuevo), CODIGO_INVALIDO, CODIGO_USADO,
 *  CAJA_CERRADA, MESA_REABIERTA, TIENE_CONSUMO, FALTA_MOTIVO, NO_INCLUIDO, PEDIDO_INVALIDO, RED.
 */
export class ApiError extends Error {
  constructor(public code: string, public detail = '') { super(detail ? `${code}:${detail}` : code) }
}
export function toApiError(e: unknown): ApiError {
  if (e instanceof ApiError) return e
  const msg = (e as { message?: string })?.message ?? String(e)
  const m = msg.match(/^([A-Z_]+)(?::(.*))?$/s)
  if (m) return new ApiError(m[1], m[2] ?? '')
  return new ApiError('RED', msg)
}

/**
 * Una sola interfaz para toda la app. Hay dos implementaciones:
 *  - demo: todo en el navegador (localStorage), ideal para mostrar puerta a puerta sin internet.
 *  - supabase: base real multi-local, con permisos por rol y funciones del servidor.
 */
export interface Api {
  mode: 'demo' | 'supabase'
  listVenues(): Promise<{ slug: string; name: string }[]>
  getVenue(slug: string): Promise<VenueBundle | null>

  // Cliente: sesión propia por teléfono; solo el nombre es obligatorio.
  openSession(venueId: string, tableId: string): Promise<{ id: string; token: string }>
  saveContact(token: string, data: ContactData): Promise<{ hasContact: boolean; optIn: boolean }>
  optOut(token: string): Promise<void>
  createOrder(token: string, items: OrderLineInput[], note: string, clientRequestId: string): Promise<Order[]>
  createRequest(token: string, type: RequestType, opts?: { payment?: PaymentMethod; split?: number; tip?: number }): Promise<void>
  /** null si la sesión venció (12 h) o no existe */
  myStatus(token: string): Promise<MyStatus | null>
  /** Pedido para retirar: abre una "mesa" propia con nombre y WhatsApp; devuelve el código de retiro. */
  openTakeaway(venueId: string, name: string, phone: string): Promise<{ id: string; token: string; pickupCode: string }>
  /** Reseña después de pagar: si es 4 o 5, devuelve el link de Google. */
  leaveFeedback(token: string, rating: number, comment: string): Promise<{ google: string | null }>
  /** Pago online: congela el monto y devuelve a dónde ir a pagar (Mercado Pago). En la demo, simula el pago. */
  payOnline(token: string, tipPercent: number): Promise<{ total: number; redirect: string | null }>
  /**
   * Cobro anticipado: pagar MIS pedidos "por pagar" para que entren a cocina.
   * mercadopago → paga online (en la demo se aprueba al instante). efectivo / tarjeta → avisa al mozo, que cobra y confirma.
   */
  payMyOrders(token: string, method: PaymentMethod): Promise<{ total: number; redirect: string | null; waiting: boolean }>
  /** Club de sellos: hacerse socio (necesita WhatsApp cargado). Suma los sellos de lo que ya pagó en esta visita. */
  joinClub(token: string): Promise<{ stamps: number; earned: number }>

  // Staff
  staffSignIn(slug: string, email: string, password: string): Promise<void>
  staffSignOut(): Promise<void>
  /** rol del usuario en este local, o null si no tiene acceso */
  staffRole(venueId: string): Promise<StaffRole | null>
  listOrders(venueId: string): Promise<Order[]>
  listOccupancies(venueId: string): Promise<Occupancy[]>
  /** El mozo carga un pedido a una mesa (abre la mesa si estaba libre). */
  staffPlaceOrder(tableId: string, items: OrderLineInput[], note: string, clientRequestId: string): Promise<Order[]>
  confirmTable(tableId: string): Promise<void>
  /**
   * Cobro anticipado: el mozo confirma un pedido "por pagar" (y su parte de barra/cocina).
   * Con método: lo cobró (efectivo, tarjeta…) y entra a cocina pago. Sin método: entra a cocina y se cobra al final.
   */
  confirmPrepay(orderId: string, method: PaymentMethod | null): Promise<void>
  setOrderStatus(orderId: string, status: OrderStatus): Promise<void>
  cancelOrder(orderId: string, reason: string): Promise<void>
  setItemAvailable(itemId: string, available: boolean): Promise<void>
  listRequests(venueId: string): Promise<ServiceRequest[]>
  resolveRequest(id: string): Promise<void>
  /**
   * Cobra la mesa (una sola vez aunque dos mozos toquen a la vez). expectedTotal = lo que vio el mozo:
   * si entró algo en el medio tira MONTO_CAMBIO. Con comandas sin entregar tira PENDIENTES salvo force.
   */
  closeTable(tableId: string, method: PaymentMethod | null, force: boolean, expectedTotal: number | null, promoCode?: string, parts?: PaymentPart[]): Promise<string>
  closeTakeaway(occId: string, method: PaymentMethod | null, force: boolean, expectedTotal: number | null, parts?: PaymentPart[]): Promise<string>
  acceptTakeaway(occId: string, minutes: number): Promise<void>
  releaseTakeaway(occId: string, reason: string): Promise<void>
  /** descuento a la mesa (% o $) con motivo; kind null lo quita */
  setDiscount(occId: string, kind: 'percent' | 'amount' | null, value: number, reason: string): Promise<void>
  /** cortesía: un plato de una comanda pasa a $0 */
  compItem(orderId: string, index: number, reason: string): Promise<void>
  moveTable(fromTableId: string, toTableId: string): Promise<void>
  mergeTables(fromTableId: string, intoTableId: string): Promise<void>
  /** Libera la mesa sin cobrar ('liberada') o como 'incobrable' (se fueron sin pagar). */
  releaseTable(tableId: string, reason: 'liberada' | 'incobrable', note?: string): Promise<void>
  undoPayment(paymentId: string): Promise<void>
  listPayments(venueId: string): Promise<Payment[]>
  closeShift(venueId: string, declared: Record<string, number>, note: string): Promise<string>
  listClosings(venueId: string): Promise<CashClosing[]>
  checkPromo(venueId: string, code: string): Promise<{ code: string; name: string; message: string; used: boolean }>
  heartbeat(venueId: string, screen: Heartbeat['screen']): Promise<void>
  listHeartbeats(venueId: string): Promise<Heartbeat[]>

  // Dueño
  listCustomers(venueId: string): Promise<Customer[]>
  customerOptOut(customerId: string): Promise<void>
  customerDelete(customerId: string): Promise<void>
  /** el dueño corrige los sellos de un socio */
  setStamps(customerId: string, stamps: number): Promise<void>
  /** Genera un código de canje para mandarle una promo a un cliente con consentimiento. */
  preparePromo(customerId: string, message: string): Promise<{ code: string; phone: string }>
  salesReport(venueId: string, from: string, to: string): Promise<SalesReport>
  getBilling(venueId: string): Promise<Billing | null>
  listFeedback(venueId: string): Promise<Feedback[]>
  /** guarda el token de Mercado Pago (no se puede volver a leer) */
  setMpToken(venueId: string, token: string): Promise<void>
  /** Crea el modelo 3D de un plato a partir de 1 a 4 vistas (sacadas del video). Devuelve el trabajo. */
  start3d(venueId: string, itemId: string, frames: Blob[]): Promise<{ jobId: string }>
  /** Estado del trabajo 3D: procesando (con %), listo (con la URL del modelo) o error. 'demo' = en la demo no se genera. */
  job3d(jobId: string): Promise<{ status: 'procesando' | 'listo' | 'error' | 'demo'; progress: number; url?: string; error?: string }>
  /** Sin el adicional 3D: manda las vistas a Sazona para que arme el modelo. */
  requestModel(venueId: string, itemId: string, frames: Blob[], note: string): Promise<string>
  /** Pedidos 3D del local (para mostrar el estado en cada plato). */
  listModelRequests(venueId: string): Promise<ModelRequest[]>
  /** Panel de Santi: pedidos 3D pendientes de todos los locales; completar con el .glb o rechazar con motivo. */
  platformModelRequests(): Promise<ModelRequest[]>
  completeModelRequest(req: ModelRequest, glb: Blob | null, reply: string): Promise<void>
  setAddon(venueId: string, key: 'modelos_3d', value: boolean): Promise<void>
  /** sube un archivo (modelo 3D .glb) y devuelve la URL pública */
  uploadFile(venueId: string, name: string, file: Blob): Promise<string>
  setFeature(venueId: string, key: 'orders' | 'customers', value: boolean): Promise<void>
  saveVenue(venue: Partial<Venue> & { id: string }): Promise<void>
  saveItem(item: Partial<MenuItem> & { venue_id: string; category_id: string }): Promise<void>
  deleteItem(id: string): Promise<void>
  bulkPrice(venueId: string, percent: number, categoryId: string | null, round: number): Promise<number>
  saveCategory(cat: Partial<Category> & { venue_id: string; name: string }): Promise<void>
  addTable(venueId: string, number: number): Promise<Table>
  /** Sube una foto ya achicada (WebP) y devuelve su URL. variant: 'full' (1200 px) o 'sm' (480 px). */
  uploadImage(venueId: string, name: string, full: Blob, small: Blob): Promise<string>

  // Santi
  platformOverview(): Promise<PlatformVenue[]>

  /** Avisa cuando cambian pedidos, llamados, pagos, mesas o la carta del local. Devuelve la función para desuscribirse. */
  subscribe(venueId: string, onChange: () => void): () => void
}

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const api: Api = url && key ? createSupabaseApi(url, key) : demoApi

/** Funciones habilitadas del local (por defecto, todo prendido). */
export const featuresOf = (v: Venue) => ({ orders: v.features?.orders ?? true, customers: v.features?.customers ?? true })
