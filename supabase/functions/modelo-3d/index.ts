// Edge Function: crea el modelo 3D de un plato a partir de 4 vistas sacadas del video (Meshy Multi-Image to 3D).
//   POST { action: 'crear', item_id, frame_urls }  → { job }
//   POST { action: 'estado', job }                 → { status, progress, url?, error? }
// Solo el dueño del local. La API key de Meshy es de la plataforma (secreto MESHY_API_KEY), nunca del navegador.
// Deploy: supabase secrets set MESHY_API_KEY=...  &&  supabase functions deploy modelo-3d
import { createClient } from 'npm:@supabase/supabase-js@2'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const MESHY = 'https://api.meshy.ai/openapi/v1/multi-image-to-3d'
const MAX_POR_DIA = 10

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const url = Deno.env.get('SUPABASE_URL')!
  const key = Deno.env.get('MESHY_API_KEY')
  if (!key) return json({ error: 'DESACTIVADO' })
  // quién llama (con su sesión) y un cliente de servicio para escribir
  const user = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
  const { data: { user: me } } = await user.auth.getUser()
  if (!me) return json({ error: 'SIN_PERMISO' }, 401)
  const sb = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const isOwner = async (venue: string) =>
    !!(await sb.from('venue_members').select('role').eq('venue_id', venue).eq('user_id', me.id).eq('role', 'owner').maybeSingle()).data

  const body = await req.json().catch(() => ({}))
  try {
    if (body.action === 'crear') {
      const { data: item } = await sb.from('menu_items').select('id, venue_id, name').eq('id', body.item_id).single()
      if (!item || !(await isOwner(item.venue_id))) return json({ error: 'SIN_PERMISO' }, 403)
      // generar al instante es un adicional del plan; sin él, el dueño le manda el pedido a Sazona (request_model)
      const { data: bill } = await sb.from('venue_billing').select('allowed_features').eq('venue_id', item.venue_id).single()
      if (!bill?.allowed_features?.modelos_3d) return json({ error: 'NO_INCLUIDO' }, 402)
      const frames: string[] = Array.isArray(body.frame_urls) ? body.frame_urls.slice(0, 4) : []
      // solo fotos del Storage de este local (no se le pide a Meshy que baje cualquier URL)
      const prefix = `${url}/storage/v1/object/public/media/${item.venue_id}/`
      if (!frames.length || frames.some((f) => typeof f !== 'string' || !f.startsWith(prefix))) return json({ error: 'PEDIDO_INVALIDO' }, 400)
      const { count } = await sb.from('model_jobs').select('id', { count: 'exact', head: true })
        .eq('venue_id', item.venue_id).gte('created_at', new Date(Date.now() - 864e5).toISOString())
      if ((count ?? 0) >= MAX_POR_DIA) return json({ error: 'LIMITE' }, 429)
      const r = await fetch(MESHY, {
        method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ image_urls: frames, should_texture: true, enable_pbr: true, target_polycount: 30000, target_formats: ['glb'] }),
      })
      const t = await r.json()
      if (!r.ok) return json({ error: 'SERVICIO_3D', detail: t?.message }, 502)
      const { data: job } = await sb.from('model_jobs').insert({ venue_id: item.venue_id, item_id: item.id, provider_task_id: t.result, frame_urls: frames, created_by: me.id })
        .select('id').single()
      return json({ job: job!.id })
    }

    if (body.action === 'estado') {
      const { data: job } = await sb.from('model_jobs').select('*').eq('id', body.job).single()
      if (!job || !(await isOwner(job.venue_id))) return json({ error: 'SIN_PERMISO' }, 403)
      if (job.status !== 'procesando') return json({ status: job.status, progress: job.progress, url: job.result_url, error: job.error })
      const r = await fetch(`${MESHY}/${job.provider_task_id}`, { headers: { Authorization: `Bearer ${key}` } })
      const t = await r.json()
      if (t.status === 'FAILED' || t.status === 'CANCELED') {
        await sb.from('model_jobs').update({ status: 'error', error: t.task_error?.message ?? 'falló', updated_at: new Date().toISOString() }).eq('id', job.id)
        return json({ status: 'error', progress: 100, error: 'No se pudo armar el modelo. Probá con otro video: plato solo, buena luz y girando despacio.' })
      }
      if (t.status !== 'SUCCEEDED' || !t.model_urls?.glb) {
        await sb.from('model_jobs').update({ progress: t.progress ?? 0, updated_at: new Date().toISOString() }).eq('id', job.id)
        return json({ status: 'procesando', progress: t.progress ?? 0 })
      }
      // listo: lo bajamos a nuestro Storage (los links de Meshy vencen) y lo ponemos en el plato
      const glb = await (await fetch(t.model_urls.glb)).arrayBuffer()
      const path = `${job.venue_id}/3d/${job.item_id}-${job.id.slice(0, 8)}.glb`
      const up = await sb.storage.from('media').upload(path, glb, { contentType: 'model/gltf-binary', upsert: true, cacheControl: '31536000' })
      if (up.error) return json({ status: 'procesando', progress: 99 })
      const pub = sb.storage.from('media').getPublicUrl(path).data.publicUrl
      await sb.from('menu_items').update({ model_url: pub }).eq('id', job.item_id)
      await sb.from('model_jobs').update({ status: 'listo', progress: 100, result_url: pub, updated_at: new Date().toISOString() }).eq('id', job.id)
      return json({ status: 'listo', progress: 100, url: pub })
    }
    return json({ error: 'PEDIDO_INVALIDO' }, 400)
  } catch (e) {
    return json({ error: 'RED', detail: String(e) }, 500)
  }
})
