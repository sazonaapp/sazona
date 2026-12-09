// Lista todas las fotos y videos que usa la carta demo y marca cuáles ya están en public/.
// Uso:  npm run media            → checklist
//       npm run media -- --prompts → además, un prompt listo para Gemini por cada archivo que falta
import { build } from 'esbuild'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const out = await build({ entryPoints: [path.join(root, 'src/lib/seed.ts')], bundle: true, write: false, format: 'esm', platform: 'node' })
const mod = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'))
const { seedVenue: v, seedCategories: cats, seedItems: items } = mod

const rows = []
const add = (group, file, size, what) => file && rows.push({ group, file, size, what, ok: existsSync(path.join(root, 'public', file)) })

add('Portada', v.cover_image_url, '1600×1000 (16:10)', `Foto de ambiente de ${v.name}`)
add('Portada', v.cover_video_url, '1600×1000, 6–10 s, sin audio', 'Video de ambiente en loop')
add('Portada', v.logo_url, '512×512 PNG transparente', 'Logo')
cats.forEach((c) => { add('Categorías', c.image_url, '1200×1300 (vertical suave)', c.name); add('Categorías', c.video_url, '1200×1300, loop', c.name + ' (video)') })
items.forEach((i) => {
  const cat = cats.find((c) => c.id === i.category_id)?.name
  add(`Platos · ${cat}`, i.image_url, '1200×900 (4:3)', i.name)
  add(`Platos · ${cat}`, i.video_url, '1200×900, 4–6 s, loop', i.name + ' (video)')
})

let last = ''
for (const r of rows) {
  if (r.group !== last) { console.log(`\n${r.group}`); last = r.group }
  console.log(`  ${r.ok ? '✓' : '·'}  public${r.file}   ${r.size}   — ${r.what}`)
}
if (process.argv.includes('--prompts')) {
  const STYLE = 'Fotografía gastronómica editorial, luz natural cálida de ventana lateral, fondo de madera oscura y lino crudo, ' +
    'profundidad de campo corta, colores fieles y apetitosos, vajilla de cerámica artesanal mate, sin texto, sin logos, sin manos, sin personas.'
  console.log('\n─── Prompts para Gemini (imágenes con Nano Banana, videos con Veo) ───')
  for (const r of rows.filter((x) => !x.ok)) {
    const isVideo = r.file.endsWith('.mp4')
    const subject = r.group === 'Portada'
      ? (r.file.includes('logo') ? `Logo minimalista para "${v.name}", ${v.tagline}. Monograma simple de línea fina, fondo transparente.` : `Interior de ${v.name}, ${v.tagline}: salón cálido de bodegón moderno al atardecer, mesas de madera, luces cálidas.`)
      : r.group === 'Categorías' ? `Composición que represente "${r.what}" en un bodegón argentino, vista cenital levemente angulada.`
      : `${r.what}: ${items.find((i) => i.name === r.what.replace(' (video)', ''))?.description ?? ''}`
    const motion = isVideo ? ' Video de 5 segundos en loop perfecto, cámara casi fija con movimiento muy lento (push-in suave), vapor o brillo sutil, sin cortes.' : ''
    console.log(`\n▸ public${r.file}  (${r.size})\n${subject} ${r.file.includes('logo') ? '' : STYLE}${motion}`)
  }
}

const done = rows.filter((r) => r.ok).length
console.log(`\n${done}/${rows.length} archivos listos. Los que faltan se ven con un fondo neutro.\n`)
