import { createContext, useContext } from 'react'
import type { Lang, OrderStatus } from '../../lib/types'

/**
 * Textos de la carta del cliente en español, inglés y portugués (turistas de verano).
 * Los platos se traducen desde la carta (campo i18n); acá van los textos de la app.
 */
const D = {
  mesa: ['Mesa', 'Table', 'Mesa'],
  retiro: ['Para retirar', 'Pick-up', 'Para retirar'],
  salir: ['‹ Salir de la demo', '‹ Exit demo', '‹ Sair da demo'],
  recomendados: ['Recomendados', 'Recommended', 'Recomendados'],
  laCarta: ['La carta', 'Menu', 'Cardápio'],
  opcion: ['opción', 'item', 'opção'],
  opciones: ['opciones', 'items', 'opções'],
  privacidad: ['Privacidad', 'Privacy', 'Privacidade'],
  ilustrativas: ['Las imágenes son ilustrativas.', 'Images are for illustration only.', 'As imagens são ilustrativas.'],
  carta: ['Carta', 'Menu', 'Cardápio'],
  volverCarta: ['Volver a la carta', 'Back to menu', 'Voltar ao cardápio'],
  siguiente: ['Siguiente', 'Next', 'Próximo'],
  mozo: ['Mozo', 'Waiter', 'Garçom'],
  cuenta: ['Cuenta', 'Bill', 'Conta'],
  verPedido: ['Ver pedido', 'View order', 'Ver pedido'],
  misPedidos: ['Mis pedidos', 'My orders', 'Meus pedidos'],
  pedido: ['Pedido', 'Order', 'Pedido'],
  buenosDias: ['Buen día', 'Good morning', 'Bom dia'],
  buenasTardes: ['Buenas tardes', 'Good afternoon', 'Boa tarde'],
  buenasNoches: ['Buenas noches', 'Good evening', 'Boa noite'],
  // cobro anticipado
  pagarPedido: ['Pagar pedido', 'Pay order', 'Pagar pedido'],
  pagarTitulo: ['¿Cómo pagás?', 'How do you pay?', 'Como você paga?'],
  pagarSub: ['Tu pedido entra a cocina apenas se confirma el pago.', 'Your order goes to the kitchen as soon as payment is confirmed.', 'Seu pedido vai para a cozinha assim que o pagamento for confirmado.'],
  pagarMP: ['Pagar ahora con Mercado Pago', 'Pay now with Mercado Pago', 'Pagar agora com Mercado Pago'],
  pagarMPsub: ['Sale directo a cocina', 'Goes straight to the kitchen', 'Vai direto para a cozinha'],
  pagarEfectivo: ['Efectivo', 'Cash', 'Dinheiro'],
  pagarTarjeta: ['Tarjeta al mozo', 'Card to the waiter', 'Cartão com o garçom'],
  pagarMozoSub: ['Viene el mozo a cobrarte y lo confirma', 'The waiter comes to charge and confirms it', 'O garçom vem cobrar e confirma'],
  esperandoMozo: ['Esperando al mozo', 'Waiting for the waiter', 'Aguardando o garçom'],
  esperandoMozoH: ['Ya le avisamos que pagás en {x}. Apenas cobre, entra a cocina.', 'We let them know you pay by {x}. Once charged, it goes to the kitchen.', 'Avisamos que você paga com {x}. Assim que cobrar, vai para a cozinha.'],
  faltaPagar: ['Falta pagar tu pedido', 'Your order is not paid yet', 'Falta pagar seu pedido'],
  faltaPagarH: ['Tocá para pagar y que entre a cocina', 'Tap to pay and send it to the kitchen', 'Toque para pagar e enviar à cozinha'],
  pagadoACocina: ['¡Pagado! Ya está en cocina', 'Paid! It is in the kitchen', 'Pago! Já está na cozinha'],
  enviarYPagar: ['Confirmar y pagar', 'Confirm and pay', 'Confirmar e pagar'],
  // club
  club: ['Club', 'Club', 'Clube'],
  clubSellos: ['{x} de {y} sellos', '{x} of {y} stamps', '{x} de {y} selos'],
  clubSumate: ['Sumate al {x}', 'Join {x}', 'Entre no {x}'],
  clubSumateH: ['Dejá tu WhatsApp y empezá a juntar sellos.', 'Leave your WhatsApp and start collecting stamps.', 'Deixe seu WhatsApp e comece a juntar selos.'],
  clubSumaPedido: ['¡Anotate YA y sumá este pedido!', 'Join now and add this order!', 'Entre agora e some este pedido!'],
  clubSumaPedidoH: ['Este pedido te da {x}. ¿Te lo guardamos?', 'This order earns you {x}. Shall we save it?', 'Este pedido dá {x}. Guardamos para você?'],
  clubAnotarme: ['Anotarme', 'Join', 'Entrar'],
  clubBienvenida: ['¡Bienvenido al {x}! Tenés {y}', 'Welcome to {x}! You have {y}', 'Bem-vindo ao {x}! Você tem {y}'],
  clubPremio: ['Tenés un premio', 'You have a reward', 'Você tem um prêmio'],
  clubCanjear: ['Canjear mi premio', 'Redeem my reward', 'Resgatar meu prêmio'],
  clubCanjearH: ['Elegí cuál querés: va sin cargo en tu próximo pedido.', 'Pick one: it goes free in your next order.', 'Escolha um: vai grátis no seu próximo pedido.'],
  clubPremioLinea: ['Premio {x}', '{x} reward', 'Prêmio {x}'],
  clubFalta: ['{x} para el premio', '{x} more for your reward', '{x} para o prêmio'],
  clubSoloSocios: ['Hacete socio para juntar sellos', 'Join to collect stamps', 'Entre para juntar selos'],
  oferta: ['Oferta', 'Sale', 'Oferta'],
  todo: ['Todo', 'All', 'Tudo'],
  buscar: ['Buscar un antojo', 'Search the menu', 'Buscar no cardápio'],
  sinResultados: ['No encontramos nada con eso', 'Nothing found', 'Nada encontrado'],
  queTeTienta: ['¿Cuál te tienta hoy?', 'What are you craving today?', 'O que te dá vontade hoje?'],
  // avisos
  thanksT: ['¡Gracias por venir!', 'Thanks for coming!', 'Obrigado pela visita!'],
  thanksH: ['La mesa quedó cerrada. Te esperamos pronto.', 'Your table is closed. See you soon.', 'A mesa foi fechada. Até breve.'],
  paidT: ['Mesa cobrada', 'Bill paid', 'Conta paga'],
  paidH: ['Si querés algo más, llamá al mozo.', 'Want something else? Call the waiter.', 'Quer algo mais? Chame o garçom.'],
  pausedT: ['Pedidos por QR en pausa', 'QR ordering paused', 'Pedidos por QR pausados'],
  pausedH: ['La cocina está a full: pedile al mozo.', 'The kitchen is busy: please ask the waiter.', 'A cozinha está cheia: peça ao garçom.'],
  unconfT: ['Esperando al mozo', 'Waiting for the waiter', 'Aguardando o garçom'],
  unconfH: ['Confirma tu mesa en un momento.', 'They will confirm your table shortly.', 'Ele confirma sua mesa em instantes.'],
  dockPaid: ['Tu mesa ya está cobrada. ¡Gracias! Si querés algo más, llamá al mozo.', 'Your bill is paid. Thanks! Call the waiter if you need anything.', 'Sua conta está paga. Obrigado! Chame o garçom se precisar.'],
  dockPaused: ['La cocina pausó los pedidos por un rato. Podés llamar al mozo.', 'The kitchen paused orders for a while. You can call the waiter.', 'A cozinha pausou os pedidos. Você pode chamar o garçom.'],
  enCurso: ['pedidos en curso', 'orders in progress', 'pedidos em andamento'],
  // plato
  aclaracion: ['Aclaración', 'Note', 'Observação'],
  aclaracionPh: ['Sin sal, bien cocida, sin TACC…', 'No salt, well done, gluten free…', 'Sem sal, bem passado, sem glúten…'],
  yaTenes: ['Ya tenés {n} en tu pedido. Si ponés otra aclaración, va como un plato aparte.', 'You already have {n} in your order. A different note goes as a separate dish.', 'Você já tem {n} no pedido. Outra observação vai como prato separado.'],
  alergias: ['¿Alergias o intolerancias? Avisale al mozo antes de pedir.', 'Allergies or intolerances? Tell the waiter before ordering.', 'Alergias ou intolerâncias? Avise o garçom antes de pedir.'],
  imagenIlus: ['La imagen es ilustrativa.', 'Image for illustration only.', 'A imagem é ilustrativa.'],
  agregar: ['Agregar', 'Add', 'Adicionar'],
  elegi: ['Elegí {n}', 'Choose {n}', 'Escolha {n}'],
  hasta: ['Hasta {n}', 'Up to {n}', 'Até {n}'],
  obligatorio: ['Obligatorio', 'Required', 'Obrigatório'],
  opcional: ['Opcional', 'Optional', 'Opcional'],
  completaOpciones: ['Elegí las opciones', 'Choose the options', 'Escolha as opções'],
  ver3d: ['Ver en 3D', 'View in 3D', 'Ver em 3D'],
  verMesa: ['Verlo en tu mesa', 'See it on your table', 'Ver na sua mesa'],
  girar: ['Girá con el dedo. "Verlo en tu mesa" usa la cámara (realidad aumentada).', 'Drag to rotate. "See it on your table" uses the camera (AR).', 'Gire com o dedo. "Ver na sua mesa" usa a câmera (RA).'],
  modelo3d: ['Modelo 3D de referencia', 'Reference 3D model', 'Modelo 3D de referência'],
  happyHour: ['Happy hour', 'Happy hour', 'Happy hour'],
  // carrito
  tuPedido: ['Tu pedido', 'Your order', 'Seu pedido'],
  vacio: ['Tu pedido está vacío.', 'Your order is empty.', 'Seu pedido está vazio.'],
  agregarAcl: ['Agregar aclaración', 'Add a note', 'Adicionar observação'],
  paraCocina: ['Para la cocina', 'For the kitchen', 'Para a cozinha'],
  algoMas: ['¿Algo más? Tiempos, sin cubiertos…', 'Anything else? Timing, no cutlery…', 'Algo mais? Tempo, sem talheres…'],
  total: ['Total', 'Total', 'Total'],
  enviando: ['Enviando…', 'Sending…', 'Enviando…'],
  enviarPedido: ['Enviar pedido', 'Send order', 'Enviar pedido'],
  pedidoEnviado: ['Pedido enviado', 'Order sent', 'Pedido enviado'],
  alPedido: ['{x} al pedido', '{x} added', '{x} no pedido'],
  // contacto
  aNombre: ['¿A nombre de quién?', 'Name for the order?', 'Em nome de quem?'],
  promosDe: ['Promos de {v}', '{v} offers', 'Promoções de {v}'],
  paraQue: ['Para que la cocina y el mozo sepan de quién es cada pedido.', 'So the kitchen and waiter know whose order it is.', 'Para a cozinha e o garçom saberem de quem é cada pedido.'],
  dejaWa: ['Dejá tu WhatsApp si querés enterarte de promos y novedades. Es opcional.', 'Leave your WhatsApp to hear about offers. Optional.', 'Deixe seu WhatsApp para saber das promoções. É opcional.'],
  nombre: ['Nombre', 'Name', 'Nome'],
  tuNombre: ['Tu nombre', 'Your name', 'Seu nome'],
  opcionalPh: ['Opcional', 'Optional', 'Opcional'],
  telInvalido: ['Revisá el número: código de área + número, ej. 223 555 1234.', 'Check the number: area code + number, e.g. 223 555 1234.', 'Confira o número: DDD + número, ex. 223 555 1234.'],
  consent: ['Acepto recibir promociones de {v} por WhatsApp. Puedo darme de baja respondiendo BAJA o desde esta app.', 'I agree to receive {v} offers by WhatsApp. I can unsubscribe by replying BAJA or from this app.', 'Aceito receber promoções de {v} por WhatsApp. Posso cancelar respondendo BAJA ou por este app.'],
  recordar: ['Recordar mis datos en este teléfono (para no escribirlos la próxima vez)', 'Remember my details on this phone', 'Lembrar meus dados neste celular'],
  guardaLocal: ['Tus datos los guarda {v} (Sazona solo da el sistema). No los vendemos ni compartimos.', 'Your data is kept by {v} (Sazona only provides the system). We never sell or share it.', 'Seus dados ficam com {v} (o Sazona só fornece o sistema). Não vendemos nem compartilhamos.'],
  soloNombre: ['Solo usamos tu nombre para esta visita.', 'We only use your name for this visit.', 'Só usamos seu nome nesta visita.'],
  comoUsamos: ['Cómo usamos tus datos', 'How we use your data', 'Como usamos seus dados'],
  unSegundo: ['Un segundo…', 'One moment…', 'Um momento…'],
  continuarEnviar: ['Continuar y enviar', 'Continue and send', 'Continuar e enviar'],
  sumarme: ['Sumarme a las promos', 'Sign me up', 'Quero receber'],
  marcaCasilla: ['Marcá la casilla para sumarte', 'Tick the box to sign up', 'Marque a caixa para participar'],
  retiroDatos: ['Tus datos para retirar', 'Your pick-up details', 'Seus dados para retirada'],
  retiroLead: ['Te avisamos por acá cuando esté listo. El WhatsApp es por si hay algún problema con el pedido.', 'We will show here when it is ready. WhatsApp is only in case of a problem.', 'Avisamos aqui quando estiver pronto. O WhatsApp é só se houver algum problema.'],
  // cuenta
  pedirCuenta: ['Pedir la cuenta', 'Ask for the bill', 'Pedir a conta'],
  sinConsumo: ['Todavía no hay consumo cargado en esta mesa. Si pediste al mozo, llamalo y te trae la cuenta.', 'Nothing on this table yet. If you ordered with the waiter, call them for the bill.', 'Ainda não há consumo nesta mesa. Se pediu ao garçom, chame-o.'],
  llamarMozo: ['Llamar al mozo', 'Call the waiter', 'Chamar o garçom'],
  totalMesa: ['Total de la mesa', 'Table total', 'Total da mesa'],
  descuento: ['Descuento', 'Discount', 'Desconto'],
  loTuyo: ['Lo que pediste vos: {x}', 'What you ordered: {x}', 'O que você pediu: {x}'],
  elegiComo: ['Elegí cómo van a pagar y el mozo te trae la cuenta.', 'Choose how you will pay and the waiter brings the bill.', 'Escolha como vão pagar e o garçom traz a conta.'],
  comoPagan: ['¿Cómo van a pagar?', 'How will you pay?', 'Como vão pagar?'],
  efectivo: ['Efectivo', 'Cash', 'Dinheiro'],
  efectivoH: ['El mozo trae el cambio', 'The waiter brings change', 'O garçom traz o troco'],
  tarjeta: ['Tarjeta', 'Card', 'Cartão'],
  tarjetaH: ['Débito o crédito, con posnet', 'Debit or credit, card machine', 'Débito ou crédito, na maquininha'],
  mp: ['Mercado Pago', 'Mercado Pago', 'Mercado Pago'],
  mpH: ['El mozo te muestra el QR del local', 'The waiter shows the QR code', 'O garçom mostra o QR'],
  dividen: ['¿Dividen la cuenta?', 'Splitting the bill?', 'Vão dividir a conta?'],
  todoJunto: ['Todo junto', 'All together', 'Tudo junto'],
  enPartes: ['En {n} partes iguales', '{n} equal parts', 'Em {n} partes iguais'],
  cadaUno: ['{x} cada uno', '{x} each', '{x} cada'],
  porPlato: ['Por plato: ¿cuánto pago yo?', 'By dish: how much do I pay?', 'Por prato: quanto eu pago?'],
  porPlatoH: ['Tocá lo que comiste vos. Lo compartido se divide entre los que lo marquen.', 'Tap what you had. Shared dishes are split between those who mark them.', 'Toque o que você comeu. O que foi dividido se divide entre quem marcar.'],
  tuParte: ['Tu parte', 'Your share', 'Sua parte'],
  conPropina: ['con propina', 'with tip', 'com gorjeta'],
  propina: ['Propina (opcional)', 'Tip (optional)', 'Gorjeta (opcional)'],
  sinPropina: ['Sin propina', 'No tip', 'Sem gorjeta'],
  totalConPropina: ['Total con propina: {x}', 'Total with tip: {x}', 'Total com gorjeta: {x}'],
  avisando: ['Avisando…', 'Notifying…', 'Avisando…'],
  elegiPago: ['Elegí cómo van a pagar', 'Choose how you will pay', 'Escolha como vão pagar'],
  pagoConMozo: ['El mozo viene con lo necesario. El pago se hace con él.', 'The waiter brings what is needed. You pay with them.', 'O garçom traz o necessário. O pagamento é com ele.'],
  pagarAhora: ['Pagar ahora con Mercado Pago', 'Pay now with Mercado Pago', 'Pagar agora com Mercado Pago'],
  pagarAhoraH: ['Pagás desde el celular y listo, sin esperar al mozo.', 'Pay from your phone, no need to wait.', 'Pague pelo celular, sem esperar.'],
  pagando: ['Abriendo Mercado Pago…', 'Opening Mercado Pago…', 'Abrindo o Mercado Pago…'],
  pagado: ['Pago aprobado · {x}', 'Payment approved · {x}', 'Pagamento aprovado · {x}'],
  pidioCuenta: ['Pedimos tu cuenta', 'Bill requested', 'Conta pedida'],
  avisamosMozo: ['Le avisamos al mozo', 'The waiter has been notified', 'Avisamos o garçom'],
  mozoViene: ['El mozo ya viene en camino', 'The waiter is on the way', 'O garçom está a caminho'],
  cuentaCerrada: ['¡Gracias! La cuenta quedó cerrada', 'Thanks! The bill is closed', 'Obrigado! A conta foi fechada'],
  agotado: ['Se agotó: {x}. Lo sacamos de tu pedido.', 'Sold out: {x}. We removed it from your order.', 'Esgotado: {x}. Removemos do seu pedido.'],
  // seguimiento
  tusPedidos: ['Tus pedidos', 'Your orders', 'Seus pedidos'],
  sinPedidos: ['Todavía no hiciste pedidos desde este teléfono.', 'No orders from this phone yet.', 'Nenhum pedido deste celular ainda.'],
  loQuePediste: ['Lo que pediste', 'Your total', 'O que você pediu'],
  cambiarAlgo: ['¿Querés cambiar algo que ya mandaste? Llamá al mozo.', 'Need to change something? Call the waiter.', 'Quer mudar algo? Chame o garçom.'],
  sumasPromos: ['¿Te sumás a las promos de {v}?', 'Get {v} offers?', 'Quer receber promoções de {v}?'],
  sumasPromosH: ['Por WhatsApp, cuando quieras te das de baja.', 'By WhatsApp, unsubscribe anytime.', 'Por WhatsApp, cancele quando quiser.'],
  suscripto: ['Estás suscripto a las promos.', 'You are subscribed to offers.', 'Você recebe as promoções.'],
  noMas: ['No quiero recibir más', 'Unsubscribe', 'Não quero mais receber'],
  barra: ['Barra', 'Bar', 'Bar'],
  barraTiene: ['La barra ya lo tiene', 'The bar has it', 'O bar já recebeu'],
  preparandoBarra: ['Lo están preparando', 'Being prepared', 'Sendo preparado'],
  invitaCasa: ['invita la casa', 'on the house', 'cortesia da casa'],
  // reseña
  comoEstuvo: ['¿Cómo la pasaste?', 'How was it?', 'Como foi?'],
  comoEstuvoH: ['Tu opinión le llega directo al dueño.', 'Your opinion goes straight to the owner.', 'Sua opinião vai direto para o dono.'],
  graciasGoogle: ['¡Qué bueno! ¿Nos dejás la reseña en Google? Son 20 segundos y nos ayuda un montón.', 'Great! Would you leave us a Google review? It takes 20 seconds and helps a lot.', 'Que bom! Pode deixar uma avaliação no Google? Leva 20 segundos e ajuda muito.'],
  irGoogle: ['Dejar reseña en Google', 'Review us on Google', 'Avaliar no Google'],
  queMejorar: ['¿Qué podemos mejorar? Lo lee solo el dueño.', 'What can we improve? Only the owner reads this.', 'O que podemos melhorar? Só o dono lê.'],
  queTeGusto: ['¿Qué fue lo que más te gustó? (opcional)', 'What did you like most? (optional)', 'O que você mais gostou? (opcional)'],
  comentarioOpc: ['Contanos en pocas palabras (opcional)', 'Tell us in a few words (optional)', 'Conte em poucas palavras (opcional)'],
  copiado: ['Copiamos tu comentario: pegalo en Google para no escribirlo de nuevo.', 'We copied your comment: paste it on Google so you do not have to type it again.', 'Copiamos seu comentário: cole no Google para não digitar de novo.'],
  tocaEstrellas: ['Tocá las estrellas', 'Tap the stars', 'Toque nas estrelas'],
  calif: ['Muy mala|Mala|Regular|Buena|¡Excelente!', 'Very bad|Bad|Okay|Good|Excellent!', 'Muito ruim|Ruim|Regular|Boa|Excelente!'],
  enviar: ['Enviar', 'Send', 'Enviar'],
  graciasOpinion: ['¡Gracias por contarnos!', 'Thanks for telling us!', 'Obrigado pelo retorno!'],
  ahoraNo: ['Ahora no', 'Not now', 'Agora não'],
  // retiro
  retiroTitulo: ['Pedí para retirar', 'Order for pick-up', 'Peça para retirar'],
  retiroSub: ['Armás el pedido, lo pagás acá o al retirar, y te avisamos cuando esté listo.', 'Build your order, pay here or at pick-up, and we let you know when it is ready.', 'Monte o pedido, pague aqui ou na retirada, e avisamos quando estiver pronto.'],
  retiroCodigo: ['Tu código de retiro', 'Your pick-up code', 'Seu código de retirada'],
  retiroEsperando: ['Esperando que el local acepte tu pedido…', 'Waiting for the restaurant to accept…', 'Aguardando o restaurante aceitar…'],
  retiroListoA: ['Estará listo cerca de las {x}', 'Ready around {x}', 'Pronto por volta das {x}'],
  retiroListo: ['¡Listo! Pasá a retirarlo con tu código.', 'Ready! Pick it up with your code.', 'Pronto! Retire com seu código.'],
  retiroPagado: ['Pagado', 'Paid', 'Pago'],
  retiroOff: ['Este local no toma pedidos para retirar por ahora.', 'This place is not taking pick-up orders right now.', 'Este local não aceita pedidos para retirar agora.'],
  pagarAlRetirar: ['Pagás al retirar (o ahora, si querés).', 'Pay at pick-up (or now, if you like).', 'Pague na retirada (ou agora, se quiser).'],
  idioma: ['Idioma', 'Language', 'Idioma'],
} as const

export type TKey = keyof typeof D
const IDX: Record<Lang, number> = { es: 0, en: 1, pt: 2 }

export function makeT(lang: Lang) {
  return (k: TKey, vars?: Record<string, string | number>) => {
    let s: string = D[k][IDX[lang]] ?? D[k][0]
    if (vars) for (const [a, b] of Object.entries(vars)) s = s.replace(`{${a}}`, String(b))
    return s
  }
}
export type TFn = ReturnType<typeof makeT>

export const LangCtx = createContext<{ lang: Lang; t: TFn; setLang: (l: Lang) => void }>({ lang: 'es', t: makeT('es'), setLang: () => {} })
export const useT = () => useContext(LangCtx)

export const LANG_LABEL: Record<Lang, string> = { es: 'ES', en: 'EN', pt: 'PT' }

/** Idioma inicial: el que eligió antes, o el del teléfono si el local lo ofrece. */
export function initialLang(available: Lang[]): Lang {
  try { const saved = localStorage.getItem('sazona-lang') as Lang | null; if (saved && available.includes(saved)) return saved } catch { /* */ }
  const nav = (navigator.language || 'es').slice(0, 2) as Lang
  return available.includes(nav) ? nav : 'es'
}
export function saveLang(l: Lang) { try { localStorage.setItem('sazona-lang', l) } catch { /* */ } }

/** Secciones comunes de las cartas (las del local se pueden traducir desde el panel en el futuro). */
const SECTIONS: Record<string, [string, string]> = {
  Cervezas: ['Beers', 'Cervejas'], Vinos: ['Wines', 'Vinhos'], Tragos: ['Cocktails', 'Drinks'], 'Sin alcohol': ['Non-alcoholic', 'Sem álcool'],
  'De la parrilla': ['From the grill', 'Da parrilla'], Clásicos: ['Classics', 'Clássicos'], Pastas: ['Pasta', 'Massas'], 'Del mar': ['From the sea', 'Do mar'],
}
export const trSection = (s: string, lang: Lang) => lang === 'es' ? s : SECTIONS[s]?.[lang === 'en' ? 0 : 1] ?? s
const TAGS: Record<string, [string, string]> = {
  Veggie: ['Veggie', 'Vegetariano'], 'Del mar': ['Seafood', 'Do mar'], 'Para compartir': ['To share', 'Para dividir'],
  'La más pedida': ['Most ordered', 'O mais pedido'], Tirada: ['Draft', 'Chope'], 'Sin TACC': ['Gluten free', 'Sem glúten'], Picante: ['Spicy', 'Picante'],
}
export const trTag = (s: string, lang: Lang) => lang === 'es' ? s : TAGS[s]?.[lang === 'en' ? 0 : 1] ?? s

export const STATUS_T: Record<OrderStatus, [Record<Lang, string>, Record<Lang, string>]> = {
  por_pagar: [{ es: 'Falta pagar', en: 'Awaiting payment', pt: 'Aguardando pagamento' }, { es: 'Entra a cocina cuando se paga', en: 'Goes to the kitchen once paid', pt: 'Vai para a cozinha após o pagamento' }],
  pendiente: [{ es: 'Pedido recibido', en: 'Order received', pt: 'Pedido recebido' }, { es: 'La cocina ya lo tiene', en: 'The kitchen has it', pt: 'A cozinha já recebeu' }],
  preparando: [{ es: 'En preparación', en: 'Being prepared', pt: 'Em preparo' }, { es: 'Lo están cocinando', en: 'It is being cooked', pt: 'Está sendo preparado' }],
  listo: [{ es: 'Listo, ya sale', en: 'Ready, coming out', pt: 'Pronto, já sai' }, { es: 'El mozo lo lleva a tu mesa', en: 'The waiter is bringing it', pt: 'O garçom leva até sua mesa' }],
  entregado: [{ es: 'Entregado', en: 'Served', pt: 'Entregue' }, { es: '¡Que lo disfrutes!', en: 'Enjoy!', pt: 'Bom apetite!' }],
  cancelado: [{ es: 'Cancelado', en: 'Cancelled', pt: 'Cancelado' }, { es: 'Consultá con el mozo', en: 'Ask the waiter', pt: 'Fale com o garçom' }],
}

/** "1 sello" / "3 sellos" en el idioma de la carta */
export const sellos = (n: number, lang: Lang) => lang === 'en' ? `${n} stamp${n === 1 ? '' : 's'}` : lang === 'pt' ? `${n} selo${n === 1 ? '' : 's'}` : `${n} sello${n === 1 ? '' : 's'}`
/** "Te falta 1 sello" / "Te faltan 3 sellos" */
export const faltan = (n: number, lang: Lang) => lang === 'es' ? `Te falta${n === 1 ? '' : 'n'} ${sellos(n, lang)}` : lang === 'pt' ? `Falta${n === 1 ? '' : 'm'} ${sellos(n, lang)}` : sellos(n, lang)
