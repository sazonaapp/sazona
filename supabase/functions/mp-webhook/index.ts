// Edge Function: Mercado Pago avisa un pago. NO se confía en el aviso: se consulta el pago a la API de MP
// con el token del local y, si está aprobado y el monto coincide, se registra el cobro (confirm_online_payment).
// Si el monto no coincide o la mesa cambió, la intención queda "revisar" y el salón lo ve.
// Deploy: supabase functions deploy mp-webhook --no-verify-jwt
import { createClient } from 'npm:@supabase/supabase-js@2'

Deno.serve(async (req) => {
  const url = new URL(req.url)
  const venue = url.searchParams.get('venue') ?? ''
  const body = await req.json().catch(() => ({}))
  const paymentId = body?.data?.id ?? url.searchParams.get('data.id') ?? url.searchParams.get('id')
  const type = body?.type ?? url.searchParams.get('type') ?? url.searchParams.get('topic')
  if (type !== 'payment' || !paymentId || !/^[0-9a-f-]{36}$/.test(venue)) return new Response('ignorado', { status: 200 })
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const { data: s } = await sb.from('venue_secrets').select('mp_access_token').eq('venue_id', venue).single()
  if (!s?.mp_access_token) return new Response('sin token', { status: 200 })
  const r = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(paymentId)}`, { headers: { Authorization: `Bearer ${s.mp_access_token}` } })
  if (!r.ok) return new Response('no encontrado', { status: 200 })
  const p = await r.json()
  if (p.status !== 'approved' || !p.external_reference) return new Response('no aprobado', { status: 200 })
  const { error } = await sb.rpc('confirm_online_payment', { p_intent: p.external_reference, p_mp_payment_id: String(p.id), p_paid: Number(p.transaction_amount) })
  if (error) console.error(error)
  return new Response('ok', { status: 200 })
})
