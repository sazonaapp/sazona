import React, { lazy, Suspense } from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter, HashRouter, Route, Routes } from 'react-router-dom'
import { HASH_ROUTER, SINGLE_VENUE } from './lib/util'
import { Navigate, useParams } from 'react-router-dom'
import './styles.css'
import './ios.css'
import './che.css'
import './che-app.css'
// tipografías de la estética 'che' incluidas en el build (andan sin internet y en cualquier visor)
import '@fontsource/allura/400.css'
import '@fontsource/poppins/400.css'
import '@fontsource/poppins/500.css'
import '@fontsource/poppins/600.css'
import '@fontsource/poppins/700.css'
// tipografías de la marca Sazona
import '@fontsource/playfair-display/600.css'
import '@fontsource/playfair-display/700.css'
import '@fontsource/playfair-display/400-italic.css'
import '@fontsource/montserrat/400.css'
import '@fontsource/montserrat/500.css'
import '@fontsource/montserrat/600.css'
import './sazona.css'
import Mesa from './pages/mesa/Mesa'
import StaffGate from './components/StaffGate'
import ErrorBoundary from './components/ErrorBoundary'

// La carta del cliente carga primero y sola; las pantallas del staff se bajan solo si se abren.
const Home = lazy(() => import('./pages/Home'))
const Mozo = lazy(() => import('./pages/Mozo'))
const Cocina = lazy(() => import('./pages/Cocina'))
const Admin = lazy(() => import('./pages/Admin'))
const Presentacion = lazy(() => import('./pages/Presentacion'))
const Kit = lazy(() => import('./pages/Kit'))
const Folleto = lazy(() => import('./pages/Folleto'))
const Santi = lazy(() => import('./pages/Santi'))
const VenueHome = lazy(() => import('./pages/VenueHome'))

/** En una instalación propia solo existe el local de esa instalación. */
function OnlyVenue({ children }: { children: React.ReactElement }) {
  const { slug } = useParams()
  if (SINGLE_VENUE && slug !== SINGLE_VENUE) return <div className="center-msg">Página no encontrada</div>
  return children
}
const sv = (el: React.ReactElement) => <OnlyVenue>{el}</OnlyVenue>

const Router = HASH_ROUTER ? HashRouter : BrowserRouter
const Loading = <div className="center-msg">Cargando…</div>

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
    <Router>
      <Suspense fallback={Loading}>
        <Routes>
          <Route path="/" element={SINGLE_VENUE ? <VenueHome /> : <Home />} />
          <Route path="/:slug/mesa/:number/:cat?" element={sv(<Mesa />)} />
          <Route path="/:slug/retirar/:cat?" element={sv(<Mesa takeaway />)} />
          <Route path="/:slug/mozo" element={sv(<StaffGate allow={['owner', 'staff']}><Mozo /></StaffGate>)} />
          <Route path="/:slug/cocina" element={sv(<StaffGate allow={['owner', 'kitchen']}><Cocina station="cocina" /></StaffGate>)} />
          <Route path="/:slug/barra" element={sv(<StaffGate allow={['owner', 'staff', 'kitchen']}><Cocina station="barra" /></StaffGate>)} />
          <Route path="/:slug/admin" element={sv(<StaffGate allow={['owner']}><Admin /></StaffGate>)} />
          <Route path="/:slug/kit" element={sv(<StaffGate allow={['owner']}><Kit /></StaffGate>)} />
          {!SINGLE_VENUE && <>
            <Route path="/:slug/presentacion" element={<Presentacion />} />
            <Route path="/folleto" element={<Folleto />} />
            <Route path="/santi" element={<Santi />} />
          </>}
          {SINGLE_VENUE && <Route path="/folleto" element={<Navigate to="/" replace />} />}
          <Route path="*" element={<div className="center-msg">Página no encontrada</div>} />
        </Routes>
      </Suspense>
    </Router>
    </ErrorBoundary>
  </React.StrictMode>,
)
