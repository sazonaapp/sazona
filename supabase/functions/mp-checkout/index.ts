// Edge Function: arma la preferencia de Mercado Pago para una intención de pago (monto congelado en la base).
// El Access Token del local vive en venue_secrets y nunca llega al navegador.
// Deploy: supabase functions deploy mp-checkout --no-verify-jwt
import { createClient } from 'npm:@supabase/supabase-js@2'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const { intent, back_url } = await req.json()
    if (!/^[0-9a-f-]{36}$/.test(intent ?? '')) return json({ error: 'PEDIDO_INVALIDO' }, 400)
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const { data: i } = await sb.from('payment_intents').select('id, venue_id, amount, tip, status, created_at').eq('id', intent).single()
    if (!i || i.status !== 'pendiente') return json({ error: 'NO_EXISTE' }, 404)
    if (Date.now() - Date.parse(i.created_at) > 30 * 60_000) return json({ error: 'VENCIDO' }, 410)
    const { data: v } = await sb.from('venues').select('name').eq('id', i.venue_id).single()
    const { data: s } = await sb.from('venue_secrets').select('mp_access_token').eq('venue_id', i.venue_id).single()
    if (!s?.mp_access_token) return json({ error: 'DESACTIVADO' }, 400)
    const total = Number(i.amount) + Number(i.tip)
    const r = await fetch('https://api.mercadopago.com/checkout/preferences', {
      method: 'POST',
      headers: { Authorization: `Bearer ${s.mp_access_token}`, 'Content-Type': 'application/json', 'X-Idempotency-Key': i.id },
      body: JSON.stringify({
        items: [{ title: `Consumo en ${v?.name ?? 'el local'}`, quantity: 1, unit_price: total, currency_id: 'ARS' }],
        external_reference: i.id,
        notification_url: `${Deno.env.get('SUPABASE_URL')}/functions/v1/mp-webhook?venue=${i.venue_id}`,
        back_urls: { success: back_url, pending: back_url, failure: back_url },
        auto_return: 'approved',
        expires: true, expiration_date_to: new Date(Date.now() + 30 * 60_000).toISOString(),
      }),
    })
    const p = await r.json()
    if (!r.ok) return json({ error: 'MP_ERROR', detail: p?.message }, 502)
    await sb.from('payment_intents').update({ mp_preference_id: p.id }).eq('id', i.id)
    return json({ init_point: p.init_point })
  } catch (e) {
    return json({ error: 'RED', detail: String(e) }, 500)
  }
})
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
