import { Component, type ReactNode } from 'react'

/** Si una pantalla se rompe, muestra un botón para recargar en vez de quedar en blanco en medio del servicio. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(e: unknown) { console.error('[Sazona]', e) }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="center-msg">
        <p>Algo falló en esta pantalla.</p>
        <button className="btn primary" onClick={() => location.reload()}>Recargar</button>
      </div>
    )
  }
}
