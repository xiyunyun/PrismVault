import React, { Suspense } from 'react'
import ReactDOM from 'react-dom/client'
import './styles/index.css'

const isQuickSearchMode =
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('mode') === 'quicksearch'

const QuickSearchApp = React.lazy(() =>
  import('./components/QuickSearchApp').then((m) => ({ default: m.QuickSearchApp }))
)
const MainApp = React.lazy(() => import('./App').then((m) => ({ default: m.App })))

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Suspense fallback={null}>{isQuickSearchMode ? <QuickSearchApp /> : <MainApp />}</Suspense>
  </React.StrictMode>
)
