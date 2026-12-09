# Fotos y videos (trabajo con Gemini)

La app ya tiene el lugar para cada foto y video. **Guardás el archivo con el nombre indicado y aparece solo**. Lo que falta se ve con un fondo neutro, así que podés ir sumando de a poco.

## Estado de la demo

Están las 45 fotos: portada, 6 categorías y 38 platos (34 con Gemini y 11 de bebidas/cafetería con Higgsfield, Nano Banana 2.1, misma dirección visual). Si un plato nuevo no tiene foto, **muestra la de su categoría** hasta que se la cargues.

## Flujo

1. `npm run media` muestra qué archivos faltan y cuáles ya están (✓).
2. `npm run media -- --prompts` agrega un prompt listo para Gemini por cada archivo que falta. Usá Nano Banana para las fotos y Veo para los videos.
3. Guardá cada resultado en `public/media/demo/…` con el nombre exacto y recargá la página.

## Medidas

| Qué | Dónde aparece | Medida | Formato |
|---|---|---|---|
| Portada del local | Arriba de todo, en el inicio | 1600×1000 (16:10) | `.webp` (+ `-sm.webp`) |
| Logo | (reservado para la barra) | 512×512 | `.png` transparente |
| Categoría | Tarjetas de "La carta" y cabecera del panel | 1200×1300 (casi cuadrada) | `.webp` (+ `-sm.webp`) |
| Plato | Lista, detalle y recomendados | 1200×900 (4:3) | `.webp` (+ `-sm.webp`) |

- **Fotos:** WebP. Cada foto va en dos tamaños: `plato.webp` (1200 px, ~80 KB) para el detalle y `plato-sm.webp` (480 px, ~20 KB) para listas y tarjetas. La carta abre con miniaturas, así carga rápido con el 4G de un salón lleno.
- Para convertir: `cwebp -q 74 -resize 1200 0 in.jpg -o plato.webp && cwebp -q 70 -resize 480 0 in.jpg -o plato-sm.webp`.
- **Videos (opcionales):** MP4 H.264, sin audio, de 4 a 10 s en loop, menos de 2 MB. Cuando los agregues, poné `HAS_VIDEOS = true` en `src/lib/seed.ts`. Si no cargan, se muestra la foto.
- **Ojo con los bordes:** las fotos se recortan para llenar el espacio (en la lista se ven cuadradas y en los recomendados, verticales). Dejá el plato centrado y con aire alrededor.

Para comprimir: `ffmpeg -i in.mov -an -vf scale=1200:-2 -c:v libx264 -preset veryfast -crf 28 -movflags +faststart out.mp4`

## Dirección visual (para que todo se vea de la misma familia)

- Luz natural cálida de costado, como de ventana. Nada de flash.
- Superficies: madera oscura, lino crudo, cerámica mate. Sin fondos blancos de catálogo.
- Encuadre: cenital o a 45°, el plato ocupando un 60–70 % del cuadro.
- Paleta: tierra, crema y verdes apagados. Que el color fuerte lo ponga la comida.
- Sin texto, logos, manos ni personas en las fotos de platos.
- Videos: cámara casi quieta, movimiento lento (vapor, burbujas de cerveza, queso que se estira). Loop sin corte visible.

## Prompt para usar Gemini como director de arte

Pegalo en Gemini junto con capturas de la app y del local real:

> Sos director de arte de una carta digital con estética de app nativa de iPhone: minimalista, translúcida, elegante. Te paso capturas de la app y fotos reales del local. Proponé una dirección visual única para todas las fotos y videos de la carta: luz, superficies, encuadre, paleta y estilo. Después escribí un prompt de imagen para cada archivo de esta lista, respetando la medida indicada: [pegar la salida de `npm run media -- --prompts`]. Todo tiene que verse como una sola sesión de fotos.
>
> Antes de entregar, hacé al menos 2 rondas:
> - CONSTRUCTOR: produce/corrige el resultado.
> - CRÍTICO ADVERSARIO: lo compara contra la estética de la app (iOS, minimalista, elegante) y contra las fotos reales del local, lista cada falla concreta y le pone nota del 1 al 10 en coherencia visual entre todas las piezas, fidelidad al local real y apetito / calidad gastronómica.
> Seguí iterando hasta que todos los criterios estén en 9+ o no haya fallas graves. Mostrame solo la versión final y un resumen de qué corrigió el crítico.

## Para un cliente real (Supabase)

Las fotos van en Supabase Storage o en cualquier URL pública. En el **Panel del dueño → Carta**, cada plato y cada categoría tiene campos de foto y video donde pegás el link.
