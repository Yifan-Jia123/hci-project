import { useEffect, useState, type CSSProperties } from 'react'
import { useT } from '../lib/i18n'
import './GraphLoader.css'

const path = '20,63 71,23 122,58 173,20'
const dots = [
  { left: '10.36%', top: '75%' },
  { left: '36.79%', top: '27.38%' },
  { left: '63.21%', top: '69.05%' },
  { left: '89.64%', top: '23.81%' },
]
const CYCLE_MS = 2000
const EPOCH = Date.now()

export type NodeLinkSpinSize = 'md' | 'sm' | 'xs'

/** The constellation draw-in loop: nodes light up in order while the link
 *  polyline clips in behind them. Shared by every loading surface. */
export function NodeLinkSpin({ size = 'md' }: { size?: NodeLinkSpinSize }) {
  // The spinner can remount mid-load (Suspense fallback -> in-stage loader, or a
  // StrictMode double mount). A fresh CSS animation would snap the polyline back
  // to its stub on every switch, so carry the draw-in phase across mounts.
  const phase = -((Date.now() - EPOCH) % CYCLE_MS)
  return (
    <span
      className={`node-link-spin node-link-spin-${size}`}
      aria-hidden="true"
      style={{ '--loader-phase': `${phase}ms` } as CSSProperties}
    >
      <span className="graph-loader-track">
        <svg viewBox="0 0 193 84">
          <polyline points={path} fill="none" stroke="#e0cf87" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        </svg>
        {dots.map(dot => <span key={dot.left} style={dot} />)}
      </span>
    </span>
  )
}

export function GraphLoader() {
  const t = useT()
  return (
    <div className="graph-loader" role="status">
      <NodeLinkSpin />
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
