import { useEffect, useState, type CSSProperties } from 'react'
import { useT } from '../lib/i18n'
import './GraphLoader.css'

const points = [[20, 63], [71, 23], [122, 58], [173, 20]]
const path = points.map(point => point.join(',')).join(' ')
const CYCLE_MS = 2000
const EPOCH = Date.now()

export function GraphLoader() {
  const t = useT()
  // The loader can remount mid-load (Suspense fallback -> in-stage loader, or a
  // StrictMode double mount). A fresh CSS animation would snap the polyline back
  // to its stub on every switch, so carry the draw-in phase across mounts.
  const phase = -((Date.now() - EPOCH) % CYCLE_MS)
  return (
    <div className="graph-loader" role="status">
      <div className="graph-loader-track" aria-hidden="true" style={{ '--loader-phase': `${phase}ms` } as CSSProperties}>
        <svg width="193" height="84" viewBox="0 0 193 84">
          <polyline points={path} fill="none" stroke="#e0cf87" strokeWidth="2" />
        </svg>
        {points.map(([left, top]) => <span key={left} style={{ left, top }} />)}
      </div>
      {t('Loading graph…')}
    </div>
  )
}

/** Suspense fallback that waits out short suspends, so a cached chunk never
 *  flashes a loader for a single frame before the real page mounts. */
export function GraphLoaderFallback() {
  const [show, setShow] = useState(false)
  useEffect(() => {
    const id = window.setTimeout(() => setShow(true), 300)
    return () => window.clearTimeout(id)
  }, [])
  return show ? <GraphLoader /> : null
}
