/**
 * Datos comerciales de Sazona que se muestran en la vidriera, el folleto y el kit.
 * Editá acá precio y contacto: no están desparramados por el código.
 */
export const BRAND = {
  name: 'Sazona',
  slogan: 'Cociná. Organizá. Crecé.',
  tagline: 'Una marca, muchas posibilidades',
  /** paleta de la marca (referencia: docs/marca/referencia-marca-sazona.png) */
  colors: { oliva: '#1B2E1F', borgona: '#8B1E2B', crema: '#F8F6EE', arena: '#D4B996' },
  fonts: { display: 'Playfair Display', body: 'Montserrat' },
  owner: 'Santiago Alfaro',
  city: 'Mar del Plata',
  /** Precio de lista orientativo. Confirmalo antes de imprimir el folleto. */
  priceFrom: 'Desde $30.000 por mes',
  priceNote: 'Precio orientativo, final más IVA si corresponde. Sin costo de instalación, sin comisión por venta, sin permanencia: das de baja con 30 días de aviso.',
  trial: '15 días de prueba en tu local, con la carta cargada por nosotros',
  instagram: '@santiagoalfaro.mdq',
  instagramUrl: 'https://ig.me/m/santiagoalfaro.mdq',
  /** WhatsApp comercial en formato 549223XXXXXXX. Vacío = no se muestra. */
  whatsapp: '',
}

export const contactUrl = (msg = 'Hola! Vi la demo de Sazona y quiero que la vean en mi local.') =>
  BRAND.whatsapp ? `https://wa.me/${BRAND.whatsapp}?text=${encodeURIComponent(msg)}` : BRAND.instagramUrl

export const PLANS = [
  { id: 'carta', name: 'Carta + mozo + cuenta', points: ['Carta digital con fotos, en español, inglés y portugués', 'Llamar al mozo y pedir la cuenta (forma de pago, división, propina)', 'Reseñas de Google después de pagar', 'Panel del salón, cierre de turno y resumen de ventas'] },
  { id: 'completo', name: 'Completo', points: ['Todo lo anterior', 'Pedidos desde la mesa a cocina y barra (pantalla o comandera)', 'Pago desde el celular con Mercado Pago y cuenta dividida por plato', 'Pedidos para retirar sin comisión', 'Platos en 3D armados por Sazona: grabás el plato y te lo devolvemos listo', 'Happy hour y promos con código por WhatsApp', 'Cobro anticipado: el pedido entra a cocina recién cuando se paga', 'Club de sellos con premio canjeable desde la app'] },
  { id: 'addon-3d', name: 'Adicional: 3D al instante', points: ['El dueño graba el plato y el modelo se arma solo en minutos, sin esperar a Sazona', 'Hasta 10 por día'] },
]
