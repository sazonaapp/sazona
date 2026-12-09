import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// VITE_HASH=1 npm run build → build estático con rutas relativas (sirve para subirlo a cualquier hosting)
export default defineConfig({
  base: process.env.VITE_HASH === '1' ? './' : '/',
  plugins: [react()],
})
