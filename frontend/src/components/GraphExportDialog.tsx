import { useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Download, Loader2, X } from 'lucide-react'
import { useLang, useT } from '../lib/i18n'
import { useFeedback } from './OperationFeedback'
import {
  buildGraphExport,
  loadStageBackgroundDataUrl,
  runGraphExport,
  type GraphExportBackground,
  type GraphExportFormat,
  type GraphExportOptions,
  type GraphExportScale,
  type GraphExportScope,
} from '../lib/graphExport'
import '../styles/graph-export.css'

type GraphExportDialogProps = {
  open: boolean
  onClose: () => void
  svgRef: RefObject<SVGSVGElement | null>
  label?: string | null
}

const SCALES: GraphExportScale[] = [1, 2, 4]

export function GraphExportDialog({ open, onClose, svgRef, label }: GraphExportDialogProps) {
  const t = useT()
  const notify = useFeedback()
  const { lang } = useLang()
  const zh = lang === 'zh'

  const [format, setFormat] = useState<GraphExportFormat>('png')
  const [scope, setScope] = useState<GraphExportScope>('view')
  const [background, setBackground] = useState<GraphExportBackground>('current')
  const [scale, setScale] = useState<GraphExportScale>(2)
  const [showNames, setShowNames] = useState(true)
  const [keepHighlight, setKeepHighlight] = useState(true)
  const [addLegend, setAddLegend] = useState(false)

  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)

  const panelRef = useRef<HTMLDivElement>(null)
  const previewRef = useRef<string | null>(null)

  const swapPreview = (next: string | null) => {
    if (previewRef.current && previewRef.current !== next) URL.revokeObjectURL(previewRef.current)
    previewRef.current = next
    setPreviewUrl(next)
  }

  useEffect(() => {
    if (!open) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const raf = window.requestAnimationFrame(() => panelRef.current?.focus())
    return () => {
      window.cancelAnimationFrame(raf)
      previous?.focus?.()
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      // Capture phase: the map behind the modal also listens for Escape and
      // would otherwise clear its selection while the dialog stays open.
      event.stopPropagation()
      if (!exporting) onClose()
    }
    window.addEventListener('keydown', handleKey, true)
    return () => window.removeEventListener('keydown', handleKey, true)
  }, [open, exporting, onClose])

  useEffect(() => {
    if (!open) {
      swapPreview(null)
      setPreviewError(null)
      setExportError(null)
      setPreviewLoading(false)
      return
    }
    let cancelled = false
    setPreviewLoading(true)
    setPreviewError(null)
    const options: GraphExportOptions = { format, scope, background, scale, showNames, keepHighlight, addLegend }
    const timer = window.setTimeout(() => {
      const svg = svgRef.current
      const stage = svg ? (svg.closest('.atlas-live-stage') as HTMLElement | null) : null
      if (!svg) {
        if (!cancelled) {
          swapPreview(null)
          setPreviewError(t('Graph is not ready'))
          setPreviewLoading(false)
        }
        return
      }
      const run = async () => {
        try {
          const backgroundDataUrl = background === 'current' ? await loadStageBackgroundDataUrl(stage) : null
          if (cancelled) return
          const built = buildGraphExport({ svg, stage, zh, label, backgroundDataUrl }, options)
          const blob = new Blob([built.svg], { type: 'image/svg+xml;charset=utf-8' })
          const url = URL.createObjectURL(blob)
          if (cancelled) {
            URL.revokeObjectURL(url)
            return
          }
          swapPreview(url)
        } catch (error) {
          if (!cancelled) {
            swapPreview(null)
            setPreviewError(error instanceof Error ? error.message : t('Preview unavailable'))
          }
        } finally {
          if (!cancelled) setPreviewLoading(false)
        }
      }
      void run()
    }, 90)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
    // The preview is rebuilt whenever any visual option changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, svgRef, zh, label, format, scope, background, scale, showNames, keepHighlight, addLegend, t])

  useEffect(() => () => {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current)
  }, [])

  if (!open) return null

  const handleExport = async () => {
    if (exporting) return
    const svg = svgRef.current
    if (!svg) {
      setExportError(t('Graph is not ready'))
      return
    }
    const stage = svg.closest('.atlas-live-stage') as HTMLElement | null
    setExporting(true)
    setExportError(null)
    try {
      const backgroundDataUrl = background === 'current' ? await loadStageBackgroundDataUrl(stage) : null
      await new Promise<void>((resolve) => { window.setTimeout(resolve, 40) })
      await runGraphExport(
        { svg, stage, zh, label, backgroundDataUrl },
        { format, scope, background, scale, showNames, keepHighlight, addLegend },
      )
      setExporting(false)
      notify({ message: '{format} graph download started', params: { format: format.toUpperCase() } })
      onClose()
    } catch (error) {
      setExportError(error instanceof Error ? error.message : t('Export failed'))
      setExporting(false)
    }
  }

  return createPortal(
    <div
      className="graph-export-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !exporting) onClose()
      }}
    >
      <div
        ref={panelRef}
        className="graph-export-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="graph-export-title"
        tabIndex={-1}
      >
        <header className="graph-export-head">
          <h2 id="graph-export-title">{t('Export graph')}</h2>
          <button
            type="button"
            className="graph-export-close"
            onClick={() => { if (!exporting) onClose() }}
            aria-label={t('Close')}
            disabled={exporting}
          >
            <X size={18} />
          </button>
        </header>

        <div className="graph-export-body">
          <section className="graph-export-preview" aria-label={t('Preview')}>
            <div className="graph-export-preview-frame">
              {previewUrl
                ? <img src={previewUrl} alt={t('Graph preview')} />
                : <span className="graph-export-placeholder">{previewError ? t('Preview unavailable') : t('Generating preview…')}</span>}
              {previewLoading && (
                <span className="graph-export-preview-loading" aria-hidden="true">
                  <Loader2 size={20} className="graph-export-spin" />
                </span>
              )}
            </div>
            {previewError && <p className="graph-export-error" role="alert">{previewError}</p>}
          </section>

          <section className="graph-export-controls">
            <div className="graph-export-field">
              <span className="graph-export-label">{t('File format')}</span>
              <div className="graph-export-seg" role="group" aria-label={t('File format')}>
                <button type="button" aria-pressed={format === 'png'} onClick={() => setFormat('png')}>
                  {t('PNG high resolution')}
                </button>
                <button type="button" aria-pressed={format === 'svg'} onClick={() => setFormat('svg')}>
                  {t('SVG vector')}
                </button>
              </div>
            </div>

            <div className="graph-export-field">
              <span className="graph-export-label">{t('Export scope')}</span>
              <div className="graph-export-seg" role="group" aria-label={t('Export scope')}>
                <button type="button" aria-pressed={scope === 'view'} onClick={() => setScope('view')}>
                  {t('Current view')}
                </button>
                <button type="button" aria-pressed={scope === 'full'} onClick={() => setScope('full')}>
                  {t('Full graph')}
                </button>
              </div>
            </div>

            <div className="graph-export-field">
              <span className="graph-export-label">{t('Background style')}</span>
              <div className="graph-export-seg graph-export-seg-wrap" role="group" aria-label={t('Background style')}>
                <button type="button" aria-pressed={background === 'current'} onClick={() => setBackground('current')}>
                  {t('Current background')}
                </button>
                <button type="button" aria-pressed={background === 'plain'} onClick={() => setBackground('plain')}>
                  {t('Plain')}
                </button>
                <button type="button" aria-pressed={background === 'white'} onClick={() => setBackground('white')}>
                  {t('White')}
                </button>
                <button type="button" aria-pressed={background === 'transparent'} onClick={() => setBackground('transparent')}>
                  {t('Transparent')}
                </button>
              </div>
            </div>

            <div className="graph-export-field">
              <span className="graph-export-label">{t('Image resolution')}</span>
              {format === 'svg' ? (
                <span className="graph-export-note">{t('SVG is vector — resolution is not needed')}</span>
              ) : (
                <div className="graph-export-seg graph-export-seg-inline" role="group" aria-label={t('Image resolution')}>
                  {SCALES.map((value) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={scale === value}
                      onClick={() => setScale(value)}
                    >
                      {value}×
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="graph-export-checks">
              <label>
                <input type="checkbox" checked={showNames} onChange={(event) => setShowNames(event.target.checked)} />
                <span>{t('Show node names')}</span>
              </label>
              <label>
                <input type="checkbox" checked={keepHighlight} onChange={(event) => setKeepHighlight(event.target.checked)} />
                <span>{t('Keep current highlight')}</span>
              </label>
              <label>
                <input type="checkbox" checked={addLegend} onChange={(event) => setAddLegend(event.target.checked)} />
                <span>{t('Add legend')}</span>
              </label>
            </div>

            {exportError && <p className="graph-export-error" role="alert">{exportError}</p>}
          </section>
        </div>

        <footer className="graph-export-actions">
          <button type="button" className="graph-export-cancel" onClick={onClose} disabled={exporting}>
            {t('Cancel')}
          </button>
          <button type="button" className="graph-export-submit" onClick={() => void handleExport()} disabled={exporting}>
            {exporting ? <Loader2 size={16} className="graph-export-spin" /> : <Download size={16} />}
            <span>{exporting ? t('Exporting…') : t('Export graph')}</span>
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  )
}
