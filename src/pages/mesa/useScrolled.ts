import { useEffect, useState } from 'react'

/** true cuando la página bajó más de `px`: la barra pasa a translúcida con título chico, como en iOS. */
export function useScrolled(px = 56) {
  const [on, setOn] = useState(false)
  useEffect(() => {
    const f = () => setOn(window.scrollY > px)
    f(); window.addEventListener('scroll', f, { passive: true })
    return () => window.removeEventListener('scroll', f)
  }, [px])
  return on
}

export function greeting() {
  const h = new Date().getHours()
  if (h >= 6 && h < 13) return 'Buen día'
  if (h >= 13 && h < 20) return 'Buenas tardes'
  return 'Buenas noches'
}
