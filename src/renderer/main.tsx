import React, { Suspense } from 'react'
import ReactDOM from 'react-dom/client'
import './styles/index.css'

const urlMode =
  typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('mode') : null

const QuickSearchApp = React.lazy(() =>
  import('./components/QuickSearchApp').then((m) => ({ default: m.QuickSearchApp }))
)
const PinRefApp = React.lazy(() =>
  import('./components/PinRefApp').then((m) => ({ default: m.PinRefApp }))
)
const MainApp = React.lazy(() => import('./App').then((m) => ({ default: m.App })))

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Suspense fallback={null}>
      {urlMode === 'quicksearch' ? (
        <QuickSearchApp />
      ) : urlMode === 'pinref' ? (
        <PinRefApp />
      ) : (
        <MainApp />
      )}
    </Suspense>
  </React.StrictMode>
)
