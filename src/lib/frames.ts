/**
 * Del video del plato a 4 fotos: toma cuadros repartidos a lo largo del giro y, cerca de cada uno,
 * se queda con el más nítido (el celular en movimiento deja cuadros movidos). Todo en el teléfono, nada se sube hasta confirmar.
 * También acepta 1 a 4 fotos sueltas.
 */
export type Frames = { blobs: Blob[]; previews: string[] }

const MAX = 1024

function sharpness(ctx: CanvasRenderingContext2D, w: number, h: number) {
  // varianza del laplaciano sobre una versión chica en grises: más alto = más nítido
  const { data } = ctx.getImageData(0, 0, w, h)
  const g = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) g[i] = data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114
  let sum = 0, sum2 = 0, n = 0
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x
    const l = g[i - w] + g[i + w] + g[i - 1] + g[i + 1] - 4 * g[i]
    sum += l; sum2 += l * l; n++
  }
  const m = sum / n
  return sum2 / n - m * m
}

const toBlob = (c: HTMLCanvasElement) => new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('RED'))), 'image/jpeg', 0.9))

function draw(src: CanvasImageSource, w: number, h: number) {
  const s = Math.min(1, MAX / Math.max(w, h))
  const c = document.createElement('canvas')
  c.width = Math.round(w * s); c.height = Math.round(h * s)
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height)
  return c
}

async function fromImages(files: File[]): Promise<Frames> {
  const blobs: Blob[] = []
  for (const f of files.slice(0, 4)) {
    const bmp = await createImageBitmap(f)
    blobs.push(await toBlob(draw(bmp, bmp.width, bmp.height)))
  }
  return { blobs, previews: blobs.map((b) => URL.createObjectURL(b)) }
}

async function seek(v: HTMLVideoElement, t: number) {
  await new Promise<void>((res) => {
    const done = () => { v.removeEventListener('seeked', done); res() }
    v.addEventListener('seeked', done)
    v.currentTime = Math.min(Math.max(t, 0), Math.max(0, v.duration - 0.05))
  })
}

export async function extractFrames(files: File[], onProgress?: (p: number) => void): Promise<Frames> {
  if (files.every((f) => f.type.startsWith('image/'))) return fromImages(files)
  const file = files[0]
  const v = document.createElement('video')
  v.muted = true; v.playsInline = true; v.preload = 'auto'
  v.src = URL.createObjectURL(file)
  await new Promise<void>((res, rej) => { v.onloadeddata = () => res(); v.onerror = () => rej(new Error('VIDEO_INVALIDO')) })
  if (!isFinite(v.duration) || v.duration < 3) throw new Error('VIDEO_CORTO')
  const small = document.createElement('canvas'); small.width = 160; small.height = Math.round(160 * v.videoHeight / v.videoWidth)
  const sctx = small.getContext('2d', { willReadFrequently: true })!
  const blobs: Blob[] = []
  const N = 4, CAND = 5, d = v.duration
  for (let k = 0; k < N; k++) {
    // 4 vistas repartidas en el giro (evita el principio y el final, que suelen estar movidos)
    const center = d * (0.08 + 0.84 * (k / (N - 1)))
    let best = -1, bestT = center
    for (let j = 0; j < CAND; j++) {
      const t = center + (j - (CAND - 1) / 2) * Math.min(0.25, d / 40)
      await seek(v, t)
      sctx.drawImage(v, 0, 0, small.width, small.height)
      const sh = sharpness(sctx, small.width, small.height)
      if (sh > best) { best = sh; bestT = t }
      onProgress?.((k * CAND + j + 1) / (N * CAND))
    }
    await seek(v, bestT)
    blobs.push(await toBlob(draw(v, v.videoWidth, v.videoHeight)))
  }
  URL.revokeObjectURL(v.src)
  return { blobs, previews: blobs.map((b) => URL.createObjectURL(b)) }
}
