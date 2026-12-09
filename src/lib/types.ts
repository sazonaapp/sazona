export type VenueFeatures = {
  /** pedidos desde la mesa a cocina/barra. Apagado = plan "carta + mozo + cuenta". */
  orders: boolean
  /** base de clientes (WhatsApp/email opcionales con consentimiento). */
  customers: boolean
}

export type Venue = {
  id: string
  slug: string
  name: string
  tagline?: string | null
  color: string
  currency: string
  logo_url?: string | null
  cover_image_url?: string | null
  cover_video_url?: string | null
  features?: VenueFeatures | null
  /** razón social del local: es el responsable de la base de clientes */
  legal_name?: string | null
  /** email o WhatsApp donde el cliente puede pedir acceso, corrección o baja de sus datos */
  privacy_contact?: string | null
  /** domicilio del responsable de la base de datos */
  address?: string | null
  /** idiomas de la carta además del español */
  languages?: Lang[]
  happy_hour?: HappyHour | null
  /** link "dejar reseña" de Google (después de pagar, a quien puntúa 4 o 5) */
  google_review_url?: string | null
  /** pedidos para retirar por link / QR del mostrador */
  takeaway_enabled?: boolean
  /** pago desde el celular con Mercado Pago (el token se guarda aparte, nunca llega al navegador) */
  online_payments?: boolean
  /** solo para la demo: si ya se cargó el token de Mercado Pago */
  mp_connected?: boolean
  /** tope de descuento que puede hacer el mozo (%) */
  staff_max_discount?: number
  active?: boolean
  timezone?: string
  /** hora (0-12) en que termina la jornada comercial: 6 = la noche del sábado cuenta hasta el domingo 6 AM */
  day_cutoff?: number
  /** "pausar pedidos por QR" cuando la cocina está saturada */
  ordering_paused?: boolean
  /** muestra "Las imágenes son ilustrativas" en la carta */
  photos_illustrative?: boolean
  /** el mozo puede mover las comandas de barra (bares donde el mozo hace los tragos) */
  staff_runs_bar?: boolean
  /** cobro anticipado: el pedido entra a cocina recién cuando se paga online o un mozo lo confirma (efectivo, o "paga después") */
  prepay?: boolean
  /** club de clientes con sellos (CHE Club): cada producto de las categorías elegidas suma un sello */
  club?: ClubConfig | null
  /** estética de la carta del cliente */
  theme?: VenueTheme | null
}

export type ClubConfig = {
  enabled: boolean
  /** "CHE Club" */
  name: string
  /** sellos para el premio */
  goal: number
  /** "El próximo CHE lo invita la casa" */
  reward: string
  /** categorías que suman sello y que se pueden canjear como premio */
  category_ids: string[]
}

export type VenueTheme = {
  /** 'che': tarjetas redondeadas tipo app de delivery, grilla de productos en el inicio; 'ios': la carta clásica */
  style?: 'ios' | 'che'
  /** color de acento secundario (el verde oliva de CHE) */
  accent?: string
  /** fondo de la carta */
  background?: string
  /** tipografía del logo (Google Fonts) */
  display_font?: string
  /** tipografía del texto (Google Fonts) */
  body_font?: string
  /** promos del carrusel del inicio */
  promos?: Promo[]
  /** pestaña "El local": título de la foto, horarios y datos extra (pet friendly, Instagram…) */
  place_title?: string
  place_subtitle?: string
  hours?: string
  instagram?: string
  /** dato extra con botón: 'agua' llama al mozo (ej. "Pet friendly · Pedir agua") */
  perks?: { title: string; text: string; action?: 'agua' | null }[]
  /** pantalla de bienvenida (toldo + fotos) al abrir la carta */
  splash?: boolean
  /** filtros rápidos de la carta (por etiqueta) */
  filters?: { label: string; tags: string[] }[]
}
export type Promo = { id: string; kicker: string; title: string; text: string; image_url?: string | null; item_id?: string | null; gradient?: string; active: boolean }

/** Plan del local: lo maneja Santi, el dueño solo lo ve. */
export type Billing = {
  plan: 'carta' | 'completo'
  /** modelos_3d: adicional pago para generar el 3D al instante */
  allowed_features: VenueFeatures & { modelos_3d?: boolean }
  status: 'prueba' | 'activo' | 'moroso' | 'suspendido'
  trial_ends_at?: string | null
  paid_until?: string | null
}

export type Lang = 'es' | 'en' | 'pt'
export type I18n = Partial<Record<Exclude<Lang, 'es'>, { name?: string; description?: string }>>
export type HappyHour = { enabled: boolean; days?: number[]; from?: string; to?: string; percent?: number; category_ids?: string[] }

export type Table = { id: string; venue_id: string; number: number; label?: string | null; archived_at?: string | null; kind?: 'mesa' | 'retiro' }

/** Una mesa ocupada: la abre el primer escaneo o el mozo; se cierra al cobrar y entregar todo, o al liberarla. */
export type Occupancy = {
  id: string
  venue_id: string
  table_id: string
  opened_at: string
  opened_via: 'qr' | 'mozo'
  confirmed_at?: string | null
  paid_at?: string | null
  closed_at?: string | null
  close_reason?: 'cobrada' | 'liberada' | 'incobrable' | 'unida' | null
  kind?: 'mesa' | 'retiro'
  pickup_name?: string | null
  pickup_phone?: string | null
  pickup_code?: string | null
  pickup_ready_at?: string | null
  merged_into?: string | null
  discount_kind?: 'percent' | 'amount' | null
  discount_value?: number | null
  discount_reason?: string | null
}

/** Grupo de opciones de un plato: guarnición (elegí 1), punto de la carne, extras (hasta 2)… */
export type OptionChoice = { id: string; name: string; price: number; i18n?: I18n }
export type OptionGroup = { id: string; name: string; min: number; max: number; choices: OptionChoice[]; i18n?: I18n }

export type Station = 'cocina' | 'barra'

export type Category = {
  id: string
  venue_id: string
  name: string
  /** para la URL: /demo/mesa/4/bebidas */
  slug?: string | null
  description?: string | null
  image_url?: string | null
  video_url?: string | null
  position: number
  /** a qué pantalla van los pedidos de esta categoría */
  station?: Station | null
  i18n?: I18n
}

export type MenuItem = {
  id: string
  venue_id: string
  category_id: string
  name: string
  description?: string | null
  price: number
  /** sub-sección dentro de la categoría: Cervezas, Vinos, De la parrilla… */
  section?: string | null
  image_url?: string | null
  video_url?: string | null
  featured?: boolean | null
  /** se completa al cargar: foto de la categoría, por si el plato no tiene la suya */
  fallback_image_url?: string | null
  tags?: string[] | null
  available: boolean
  position: number
  options?: OptionGroup[]
  i18n?: I18n
  /** modelo 3D (GLB) del plato */
  model_url?: string | null
  /** bajada corta debajo del nombre en la grilla ("Cheddar y panceta") */
  subtitle?: string | null
  /** precio anterior: la carta lo muestra tachado (oferta) */
  compare_at_price?: number | null
}

export type VenueBundle = {
  venue: Venue
  tables: Table[]
  categories: Category[]
  items: MenuItem[]
}

export type Customer = {
  id: string
  venue_id: string
  name: string
  phone: string | null
  email?: string | null
  opt_in: boolean
  consent_at?: string | null
  opt_out_at?: string | null
  visits: number
  created_at: string
  last_visit_at: string
  /** socio del club de sellos */
  club_member?: boolean
  club_joined_at?: string | null
  stamps?: number
  rewards_redeemed?: number
}

/** Lo que guarda el teléfono del cliente: una sesión propia por dispositivo y mesa. */
export type CustomerSession = { id: string; token: string; tableId: string }

/** Datos que deja el cliente. Solo el nombre es obligatorio. */
export type ContactData = {
  name: string
  phone?: string
  email?: string
  opt_in: boolean
  /** texto exacto que aceptó (queda guardado como constancia) */
  consent_text?: string
}

export type OrderStatus = 'por_pagar' | 'pendiente' | 'preparando' | 'listo' | 'entregado' | 'cancelado'

export type OrderItem = {
  menu_item_id: string; name: string
  /** precio unitario final (con opciones y happy hour) */
  price: number
  qty: number; note?: string | null
  base?: number; hh?: number
  options?: { group: string; name: string; price: number }[]
  /** cortesía: invita la casa (o premio del club) */
  comp?: boolean; comp_reason?: string | null
}

export type Order = {
  id: string
  venue_id: string
  table_id: string
  table_number: number
  customer_id: string | null
  customer_name: string | null
  session_id?: string | null
  occupancy_id?: string | null
  /** 'qr' lo pidió el cliente; 'mozo' lo cargó el mozo */
  source?: 'qr' | 'mozo'
  cancel_reason?: string | null
  station: Station
  status: OrderStatus
  /** true cuando el mozo cobró y cerró la mesa (o, con cobro anticipado, cuando se pagó el pedido) */
  paid?: boolean
  /** ya sumó sellos al club */
  stamps_credited?: boolean
  note?: string | null
  total: number
  items: OrderItem[]
  created_at: string
}

export type RequestType = 'mozo' | 'cuenta'
export type PaymentMethod = 'efectivo' | 'tarjeta' | 'mercadopago'

export type ServiceRequest = {
  id: string
  venue_id: string
  table_id: string
  table_number: number
  customer_name: string | null
  type: RequestType
  payment?: PaymentMethod | null
  /** cuenta dividida en N partes iguales */
  split?: number | null
  tip_percent?: number | null
  status: 'abierto' | 'atendido'
  attended_at?: string | null
  occupancy_id?: string | null
  created_at: string
}

/** Lo que el cliente ve de su mesa. */
export type MyStatus = {
  /** la mesa se cerró (mostrar "gracias"); esta sesión ya no sirve */
  closed: boolean
  /** la mesa se cobró: el teléfono queda en solo lectura */
  paid: boolean
  /** un mozo ya vio la mesa (si no, solo se admiten 2 pedidos) */
  confirmed: boolean
  name: string | null
  hasContact: boolean
  optIn: boolean
  orders: Order[]
  requests: Pick<ServiceRequest, 'id' | 'type' | 'status' | 'attended_at' | 'created_at'>[]
  /** total sin cobrar de toda la mesa (con descuento) */
  tableTotal: number
  tableSubtotal?: number
  discount?: number
  kind?: 'mesa' | 'retiro'
  tableNumber?: number
  pickup?: { code: string; ready_at: string | null } | null
  feedbackDone?: boolean
  onlinePayments?: boolean
  /** cobro anticipado activo en el local */
  prepay?: boolean
  /** todos mis pedidos están pagos y entregados: es el momento de pedir la reseña */
  done?: boolean
  /** club de sellos: si soy socio, cuántos tengo */
  club?: { member: boolean; stamps: number; goal: number; canRedeem: boolean; earnedNow: number } | null
}

/** Pedido de 3D a Sazona: el dueño manda las vistas del plato y Santi arma el modelo. */
export type ModelRequest = {
  id: string; venue_id: string; item_id: string; frame_urls: string[]; note: string | null
  status: 'pendiente' | 'listo' | 'rechazado'; result_url?: string | null; reply?: string | null; created_at: string
  venue?: string; item?: string
}
export type Feedback = { id: string; venue_id: string; table_number: number | null; rating: number; comment: string | null; created_at: string }
export type PaymentPart = { method: PaymentMethod; amount: number; label?: string }

export type Payment = {
  id: string
  venue_id: string
  table_id: string | null
  table_number: number
  order_ids: string[]
  amount: number
  tip: number
  method: PaymentMethod | null
  created_by?: string | null
  created_at: string
  voided_at?: string | null
  occupancy_id?: string | null
  closing_id?: string | null
  business_day?: string | null
  promo_send_id?: string | null
  subtotal?: number | null
  discount?: number
  parts?: PaymentPart[] | null
  online_intent?: string | null
}

export type CashClosing = {
  id: string
  venue_id: string
  business_day: string
  closed_at: string
  expected: Record<string, number>
  declared?: Record<string, number> | null
  note?: string | null
}

/** Reporte por rango de jornadas. */
export type SalesReport = {
  days: { day: string; cobrado: number; propinas: number; mesas: number }[]
  by_method: Record<string, number> | null
  cancelled: { count: number; total: number }
  incobrable: number
  avg_response_s: number | null
  promos: { enviadas: number; canjeadas: number }
  top: { name: string; qty: number }[]
  discounts?: number
  comps?: number
  takeaway?: { count: number; total: number }
  online?: number
  rating?: { count: number; avg: number | null }
}

export type Heartbeat = { screen: 'cocina' | 'barra' | 'mozo'; last_seen: string }

export type PlatformVenue = {
  id: string; slug: string; name: string; active: boolean; plan: string; status: string
  trial_ends_at: string | null; paid_until: string | null; last_order: string | null
  orders_7d: number; cobrado_7d: number; contactos: number; promos_canjeadas_30d: number; cocina_visto: string | null
  addons?: { modelos_3d?: boolean }
}

export type StaffRole = 'owner' | 'staff' | 'kitchen'

export type CartLine = { key: string; item: MenuItem; qty: number; note?: string; options?: string[]; reward?: boolean }
