import { useCallback, useEffect, useRef, useState } from 'react'
import { Contrast, Download, ExternalLink, Maximize2, Minimize2, RefreshCcw, RotateCw, ZoomIn, ZoomOut } from 'lucide-react'
import { useT } from '../lib/i18n'
import { saveFile } from '../lib/saveFile'
import { NodeLinkSpin } from './GraphLoader'

type MolModule = typeof import('3dmol')
type Representation = 'cartoon' | 'surface' | 'stick' | 'line'
type Coloring = 'plddt' | 'uniform' | 'spectrum'
type Status = 'idle' | 'loading' | 'ready' | 'missing' | 'error'

/** AlphaFold's own confidence bands and their canonical colors. */
const PLDDT_BANDS = [
  { min: 90, color: 0x0053d6, css: '#0053d6', label: 'Very high (> 90)' },
  { min: 70, color: 0x65cbf3, css: '#65cbf3', label: 'High (70–90)' },
  { min: 50, color: 0xffdb13, css: '#ffdb13', label: 'Low (50–70)' },
  { min: 0, color: 0xff7d45, css: '#ff7d45', label: 'Very low (< 50)' },
] as const

const plddtColor = (b: number) => (PLDDT_BANDS.find(band => b >= band.min) ?? PLDDT_BANDS[3]).color
const UNIFORM_COLOR = 0xb39043
const LIGHT_CANVAS = '#fdfaf1'
const DARK_CANVAS = '#0c2348'

function structureUrl(uniprotId: string) {
  return `/api/v1/assets/enzymes/${encodeURIComponent(uniprotId)}/structure.pdb`
}

type SurfaceHolder = { id: number | null; coloring: Coloring }

function applyStyle(viewer: import('3dmol').GLViewer, representation: Representation, coloring: Coloring, opacity: number, surface: SurfaceHolder) {
  // Duck-typed gradient: 3Dmol accepts any object with range()/valueToHex(),
  // which keeps the surface bands identical to the cartoon colorfunc bands.
  const plddtGradient = { range: () => [0, 100], valueToHex: (value: number) => plddtColor(value) }
  let scheme: import('3dmol').ColorschemeSpec | undefined
  if (coloring === 'plddt') {
    scheme = { prop: 'b', gradient: plddtGradient } as import('3dmol').ColorschemeSpec
  } else if (coloring === 'spectrum') {
    if (representation === 'surface') {
      // The surface vertex-color path ignores the built-in 'spectrum' scheme
      // (renders white), so drive the same N→C ramp through a resi gradient.
      let min = Infinity
      let max = -Infinity
      for (const atom of viewer.selectedAtoms({})) {
        const resi = Number(atom.resi)
        if (resi < min) min = resi
        if (resi > max) max = resi
      }
      scheme = { prop: 'resi', gradient: 'roygb', min, max } as import('3dmol').ColorschemeSpec
    } else {
      scheme = 'spectrum'
    }
  }
  // 'spectrum' is a special color value for cartoon/stick/line, not a
  // colorscheme — passing it as a scheme renders the model gray.
  const color = coloring === 'uniform' ? UNIFORM_COLOR
    : coloring === 'spectrum' && representation !== 'surface' ? 'spectrum' : undefined
  const colorfunc = coloring === 'plddt' ? (atom: import('3dmol').AtomSpec) => plddtColor(atom.b ?? 0) : undefined
  if (representation === 'surface') {
    viewer.setStyle({}, {})
    const style = { opacity, colorscheme: scheme, color }
    if (surface.id != null && surface.coloring === coloring) {
      // Opacity-only change: re-material the cached mesh instead of rebuilding it.
      viewer.setSurfaceMaterialStyle(surface.id, style)
    } else {
      viewer.removeAllSurfaces()
      surface.id = viewer.addSurface('VDW', style, {}, {})
      surface.coloring = coloring
    }
  } else {
    if (surface.id != null) {
      viewer.removeAllSurfaces()
      surface.id = null
    }
    if (representation === 'stick') {
      viewer.setStyle({}, { stick: { radius: 0.18, colorscheme: scheme, color, colorfunc } })
    } else if (representation === 'line') {
      viewer.setStyle({}, { line: { linewidth: 2, colorscheme: scheme, color, colorfunc } })
    } else {
      viewer.setStyle({}, { cartoon: { colorscheme: scheme, color, colorfunc } })
    }
  }
  viewer.render()
}

/** AlphaFold predicted structure for one enzyme: a lazily initialised 3Dmol
 *  viewer fed through the backend proxy, with pLDDT coloring and PDB download.
 *  Nothing is fetched until the section scrolls near the viewport. */
export function EnzymeStructureViewer({ uniprotId }: { uniprotId?: string | null }) {
  const t = useT()
  const [status, setStatus] = useState<Status>('idle')
  const [representation, setRepresentation] = useState<Representation>('cartoon')
  const [coloring, setColoring] = useState<Coloring>('plddt')
  const [spinning, setSpinning] = useState(true)
  const [darkCanvas, setDarkCanvas] = useState(false)
  const [surfaceOpacity, setSurfaceOpacity] = useState(0.85)
  const [meanPlddt, setMeanPlddt] = useState<number | null>(null)
  const [fullscreen, setFullscreen] = useState(false)

  const wrapperRef = useRef<HTMLDivElement | null>(null)
  const hostRef = useRef<HTMLDivElement | null>(null)
  const viewerRef = useRef<import('3dmol').GLViewer | null>(null)
  const modRef = useRef<MolModule | null>(null)
  const pdbRef = useRef<string | null>(null)
  const initialViewRef = useRef<unknown[] | null>(null)
  const surfaceRef = useRef<SurfaceHolder>({ id: null, coloring: 'plddt' })
  const tokenRef = useRef(0)
  const controlsRef = useRef({ representation, coloring, surfaceOpacity, spinning, darkCanvas })
  controlsRef.current = { representation, coloring, surfaceOpacity, spinning, darkCanvas }

  const start = useCallback(async () => {
    if (!uniprotId) return
    const token = ++tokenRef.current
    setStatus('loading')
    setMeanPlddt(null)
    try {
      const [mod, resp] = await Promise.all([import('3dmol'), fetch(structureUrl(uniprotId))])
      if (token !== tokenRef.current) return
      if (resp.status === 404) { setStatus('missing'); return }
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
      const text = await resp.text()
      if (token !== tokenRef.current) return
      modRef.current = mod
      pdbRef.current = text
      setStatus('ready')
    } catch {
      if (token === tokenRef.current) setStatus('error')
    }
  }, [uniprotId])

  useEffect(() => {
    if (!uniprotId) return
    const node = wrapperRef.current
    if (!node) return
    if (!('IntersectionObserver' in window)) { void start(); return }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect()
        void start()
      }
    }, { rootMargin: '300px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [uniprotId, start])

  useEffect(() => {
    if (status !== 'ready') return
    const host = hostRef.current
    const mod = modRef.current
    const text = pdbRef.current
    if (!host || !mod || !text) return
    const controls = controlsRef.current
    let viewer: import('3dmol').GLViewer
    try {
      viewer = mod.createViewer(host, {
        backgroundColor: controls.darkCanvas ? DARK_CANVAS : LIGHT_CANVAS,
        antialias: true,
        disableFog: true,
      })
      viewer.addModel(text, 'pdb')
      applyStyle(viewer, controls.representation, controls.coloring, controls.surfaceOpacity, surfaceRef.current)
      viewer.zoomTo()
      viewer.render()
    } catch {
      setStatus('error')
      return
    }
    viewerRef.current = viewer
    initialViewRef.current = viewer.getView()
    const residues = viewer.selectedAtoms({ atom: 'CA' })
    if (residues.length > 0) {
      setMeanPlddt(residues.reduce((sum, atom) => sum + (atom.b || 0), 0) / residues.length)
    }
    if (controls.spinning) viewer.spin('y', 0.5)
    const resize = () => viewer.resize()
    const observer = new ResizeObserver(resize)
    observer.observe(host)
    window.addEventListener('resize', resize)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', resize)
      viewer.spin(false)
      viewer.clear()
      host.replaceChildren()
      viewerRef.current = null
      surfaceRef.current = { id: null, coloring: controlsRef.current.coloring }
    }
  }, [status])

  useEffect(() => {
    const viewer = viewerRef.current
    if (viewer) applyStyle(viewer, representation, coloring, surfaceOpacity, surfaceRef.current)
  }, [representation, coloring, surfaceOpacity])

  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) return
    viewer.setBackgroundColor(darkCanvas ? DARK_CANVAS : LIGHT_CANVAS, 1)
    viewer.render()
  }, [darkCanvas])

  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) return
    if (spinning) viewer.spin('y', 0.5)
    else viewer.spin(false)
  }, [spinning])

  useEffect(() => {
    const onChange = () => {
      setFullscreen(document.fullscreenElement === wrapperRef.current)
      viewerRef.current?.resize()
    }
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  if (!uniprotId) {
    return <p className="muted-copy">{t('This record has no UniProt accession, so no predicted structure can be fetched.')}</p>
  }

  const afEntryUrl = `https://alphafold.ebi.ac.uk/entry/${uniprotId}`
  const ready = status === 'ready'

  const resetView = () => {
    const viewer = viewerRef.current
    if (!viewer || !initialViewRef.current) return
    viewer.setView(initialViewRef.current)
    viewer.render()
  }

  const zoomBy = (factor: number) => {
    const viewer = viewerRef.current
    if (!viewer) return
    viewer.zoom(factor)
    viewer.render()
  }

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void wrapperRef.current?.requestFullscreen()
  }

  const downloadPdb = () => {
    const text = pdbRef.current
    if (!text) return
    const url = URL.createObjectURL(new Blob([text], { type: 'chemical/x-pdb' }))
    saveFile(url, `AF-${uniprotId}-F1-model.pdb`)
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <div className="detail-card enzyme-structure-card" ref={wrapperRef}>
      <div className="enzyme-structure-toolbar">
        <label className="enzyme-structure-field">
          <span>{t('Representation')}</span>
          <select value={representation} disabled={!ready} onChange={event => setRepresentation(event.target.value as Representation)}>
            <option value="cartoon">{t('Cartoon')}</option>
            <option value="surface">{t('Surface')}</option>
            <option value="stick">{t('Ball & stick')}</option>
            <option value="line">{t('Line')}</option>
          </select>
        </label>
        <label className="enzyme-structure-field">
          <span>{t('Coloring')}</span>
          <select value={coloring} disabled={!ready} onChange={event => setColoring(event.target.value as Coloring)}>
            <option value="plddt">{t('pLDDT confidence')}</option>
            <option value="uniform">{t('Uniform')}</option>
            <option value="spectrum">{t('Spectrum (N→C)')}</option>
          </select>
        </label>
        <label className="enzyme-structure-field is-slider">
          <span>{t('Surface opacity')}</span>
          <input
            type="range"
            min={0.2}
            max={1}
            step={0.05}
            value={surfaceOpacity}
            disabled={!ready || representation !== 'surface'}
            onChange={event => setSurfaceOpacity(Number(event.target.value))}
          />
        </label>
        <div className="enzyme-structure-actions">
          <button type="button" className="enzyme-structure-toggle" aria-pressed={spinning} disabled={!ready} onClick={() => setSpinning(value => !value)}>
            <RotateCw size={14} />{t('Spin')}
          </button>
          <button type="button" className="enzyme-structure-toggle" aria-pressed={darkCanvas} disabled={!ready} onClick={() => setDarkCanvas(value => !value)}>
            <Contrast size={14} />{t('Dark canvas')}
          </button>
          <button type="button" className="enzyme-structure-icon" disabled={!ready} onClick={() => zoomBy(0.8)} title={t('Zoom out')} aria-label={t('Zoom out')}>
            <ZoomOut size={15} />
          </button>
          <button type="button" className="enzyme-structure-icon" disabled={!ready} onClick={() => zoomBy(1.25)} title={t('Zoom in')} aria-label={t('Zoom in')}>
            <ZoomIn size={15} />
          </button>
          <button type="button" className="enzyme-structure-icon" disabled={!ready} onClick={resetView} title={t('Reset view')} aria-label={t('Reset view')}>
            <RefreshCcw size={14} />
          </button>
        </div>
        <div className="enzyme-structure-actions is-end">
          <button type="button" className="enzyme-structure-download" disabled={!ready} onClick={downloadPdb}>
            <Download size={14} />{t('Download PDB')}
          </button>
          <button type="button" className="enzyme-structure-icon" disabled={!ready} onClick={toggleFullscreen} title={t(fullscreen ? 'Exit fullscreen' : 'Fullscreen')} aria-label={t(fullscreen ? 'Exit fullscreen' : 'Fullscreen')}>
            {fullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
        </div>
      </div>

      <div className={`enzyme-structure-viewport${darkCanvas ? ' is-dark' : ''}`}>
        {ready && <div ref={hostRef} className="enzyme-structure-canvas" title={t('Drag to rotate · scroll to zoom')} />}
        {(status === 'idle' || status === 'loading') && (
          <div className="enzyme-structure-state" role="status">
            <NodeLinkSpin size="sm" />
            <span>{t('Loading predicted structure…')}</span>
          </div>
        )}
        {status === 'missing' && (
          <div className="enzyme-structure-state">
            <p>{t('No AlphaFold prediction is available for this protein.')}</p>
            <a href={afEntryUrl} target="_blank" rel="noreferrer">{t('Open in AlphaFold DB')} <ExternalLink size={12} /></a>
          </div>
        )}
        {status === 'error' && (
          <div className="enzyme-structure-state">
            <p>{t('Could not load the predicted structure.')}</p>
            <div>
              <button type="button" onClick={() => void start()}>{t('Retry')}</button>
              <a href={afEntryUrl} target="_blank" rel="noreferrer">{t('Open in AlphaFold DB')} <ExternalLink size={12} /></a>
            </div>
          </div>
        )}
        {ready && meanPlddt != null && (
          <span className="enzyme-structure-score" title={t('Mean pLDDT over all residues')}>
            <i style={{ background: `#${plddtColor(meanPlddt).toString(16).padStart(6, '0')}` }} />
            {t('Mean pLDDT')} {meanPlddt.toFixed(1)}
          </span>
        )}
      </div>

      <div className="enzyme-structure-foot">
        {ready && coloring === 'plddt' && (
          <div className="enzyme-structure-legend" aria-label={t('pLDDT confidence bands')}>
            {PLDDT_BANDS.map(band => (
              <span key={band.label}><i style={{ background: band.css }} />{t(band.label)}</span>
            ))}
          </div>
        )}
        <p className="enzyme-structure-credit">
          {t('Predicted structure from AlphaFold DB (EMBL-EBI) — not an experimentally determined structure.')}{' '}
          <a href={afEntryUrl} target="_blank" rel="noreferrer">{t('Open in AlphaFold DB')} <ExternalLink size={11} /></a>
        </p>
      </div>
    </div>
  )
}