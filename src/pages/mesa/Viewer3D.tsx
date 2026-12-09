import { createElement, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import Icon from '../../components/Icon'
import { useT } from './i18n'

/**
 * Plato en 3D con <model-viewer>: se gira con el dedo y, en celulares compatibles, se ve sobre la mesa
 * con la cámara (realidad aumentada: Scene Viewer en Android, Quick Look en iPhone).
 * La librería (~250 KB) se baja solo cuando alguien toca "Ver en 3D".
 */
export default function Viewer3D({ src, poster, name, onClose }: { src: string; poster?: string; name: string; onClose: () => void }) {
  const { t } = useT()
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    import('@google/model-viewer').then(() => setReady(true)).catch(() => setFailed(true))
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  // portal: la hoja del plato tiene transform, y un position: fixed adentro quedaría encerrado en ella
  return createPortal(
    <div className="viewer3d" role="dialog" aria-modal="true" aria-label={`${t('ver3d')}: ${name}`}>
      <header>
        <b>{name}</b>
        <button className="icon-btn" onClick={onClose} aria-label="Cerrar"><Icon name="close" size={16} stroke={2.2} /></button>
      </header>
      {failed ? <p className="lead">No se pudo cargar el visor 3D.</p> : !ready ? <div className="spinner" /> : createElement('model-viewer', {
        src, poster, alt: name, 'camera-controls': true, 'auto-rotate': true, 'rotation-per-second': '20deg', 'interaction-prompt': 'auto',
        ar: true, 'ar-modes': 'webxr scene-viewer quick-look', 'ar-scale': 'fixed', 'shadow-intensity': '1', exposure: '1.05',
        'environment-image': 'neutral', 'camera-orbit': '0deg 62deg 78%', 'touch-action': 'pan-y',
        style: { width: '100%', height: '100%', background: 'transparent' },
      }, createElement('button', { slot: 'ar-button', className: 'ar-btn' }, t('verMesa')))}
      <p className="viewer3d-hint">{t('girar')} <span>{t('modelo3d')}.</span></p>
    </div>,
    document.body,
  )
}
