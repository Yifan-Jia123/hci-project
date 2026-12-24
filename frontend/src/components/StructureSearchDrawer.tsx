import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { inchikeyPattern } from '../lib/assistantStructure'
import { Beaker, CornerDownLeft, ExternalLink, Loader2, Search, Sparkles, Trash2, X } from 'lucide-react'
import { searchStructureByInchikey, type StructureSearchCompoundHit } from '../api'
import { useLang, useT } from '../lib/i18n'
import { localizeKetcherUi, themeKetcherUi } from '../lib/ketcherUi'

type KetcherApi = {
  getSmiles: () => Promise<string> | string
  getInChIKey: () => Promise<string> | string
  setMolecule: (smiles?: string) => Promise<void> | void
}

const SAMPLE_SMILES = 'CC1=CCC2CC1C2(C)C'

/** The ChEBI accession to hand to the page's search box, when the hit has one. */
function chebiTarget(compound: StructureSearchCompoundHit): string | null {
  if (compound.chebiId?.startsWith('CHEBI:')) return compound.chebiId
  if (compound.compoundId?.startsWith('CHEBI:')) return compound.compoundId
  return null
}

export function StructureSearchDrawer({
  guide,
  open,
  initialText,
  autoSearch,
  onTransferChebi,
}: {
  guide?: React.ReactNode
  open: boolean
  initialText?: string
  autoSearch?: boolean
  /** Continue to the library search using the matched compound's ChEBI accession. */
  onTransferChebi?: (chebiId: string) => void
}) {
  const t = useT()
  const { lang } = useLang()
  const [editorDocument, setEditorDocument] = useState<Document | null>(null)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const [notation, setNotation] = useState('')
  const text = notation.trim().replace(/^SMILES\s*=\s*/i, '')
  const key = text.replace(/^InChIKey\s*=\s*/i, '')
  const byKey = inchikeyPattern.test(key)
  const zh = lang === 'zh'
  const [editorReady, setEditorReady] = useState(false)
  const [editorFailed, setEditorFailed] = useState(false)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [status, setStatus] = useState('Loading Ketcher editor...')
  const [currentSmiles, setCurrentSmiles] = useState('')
  const [currentInchikey, setCurrentInchikey] = useState('')
  const [compounds, setCompounds] = useState<StructureSearchCompoundHit[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Both helpers install observers/intervals inside the iframe document. They
  // must stop when the drawer closes, otherwise the theme scanner keeps walking
  // document.styleSheets for the rest of the session on a hidden editor.
  useEffect(() => {
    if (!open || !editorDocument) return
    return localizeKetcherUi(editorDocument, lang)
  }, [open, editorDocument, lang])

  useEffect(() => {
    if (!open || !editorDocument) return
    return themeKetcherUi(editorDocument)
  }, [open, editorDocument])

  // Ketcher's iframe has no onError signal that reaches us reliably, so a hard
  // timeout is the only way out of a stuck "Loading" state: without it every
  // action button stays disabled forever with no retry.
  useEffect(() => {
    if (!open || editorReady || editorFailed) return
    const timer = window.setTimeout(() => {
      setEditorFailed(true)
      setStatus('The structure editor did not load.')
    }, 20000)
    return () => window.clearTimeout(timer)
  }, [open, editorReady, editorFailed, reloadNonce])

  const retryEditor = () => {
    setEditorReady(false)
    setEditorFailed(false)
    setEditorDocument(null)
    setStatus('Loading Ketcher editor...')
    setReloadNonce((nonce) => nonce + 1)
  }

  function updateNotation(next: string) {
    setNotation(next)
    setError(null)
    setCompounds(null)
    setCurrentSmiles('')
    setCurrentInchikey('')
    setStatus('')
  }

  useEffect(() => {
    if (initialText) updateNotation(initialText)
  }, [initialText])

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return
      if (event.data?.eventType !== 'init') return
      setEditorReady(true)
      setEditorFailed(false)
      setStatus(current => current === 'Loading Ketcher editor...' || current === 'The structure editor did not load.' ? '' : current)
    }

    window.addEventListener('message', handleMessage)
    return () => window.removeEventListener('message', handleMessage)
  }, [])

  const ketcher = useMemo(
    () => ({
      async getSmiles() {
        const api = await waitForKetcher(iframeRef)
        return api.getSmiles()
      },
      async getInChIKey() {
        const api = await waitForKetcher(iframeRef)
        return api.getInChIKey()
      },
      async setMolecule(smiles?: string) {
        const api = await waitForKetcher(iframeRef)
        await api.setMolecule(smiles || '')
      },
    }),
    [],
  )

  const pending = useRef(false)
  const active = useRef(0)
  useEffect(() => {
    pending.current = Boolean(open && autoSearch && initialText)
    return () => { active.current++ }
  }, [open, autoSearch, initialText])

  const analyzeCurrentStructure = async (automatic = false) => {
    if (loading) return
    pending.current = false
    const run = ++active.current
    setLoading(true)
    setError(null)
    setCompounds(null)
    setCurrentSmiles('')
    setCurrentInchikey('')
    setStatus('Resolving molecule...')

    try {
      if (text && !byKey) {
        await ketcher.setMolecule(text)
        if (run !== active.current) return
        setNotation('')
      }
      const smiles = byKey ? '' : String(await ketcher.getSmiles()).trim()
      if (!byKey && !smiles) {
        setStatus('Draw a molecule first')
        setError('Please draw a molecule in the editor.')
        return
      }

      const inchikey = byKey ? key.toUpperCase() : String(await ketcher.getInChIKey()).trim()
      if (!inchikey) {
        setCurrentSmiles(smiles)
        setCurrentInchikey('')
        setCompounds(null)
        setStatus('No InChIKey returned')
        setError('The editor did not return an InChIKey for this molecule.')
        return
      }

      const payload = await searchStructureByInchikey(inchikey)
      if (run !== active.current) return
      setCurrentSmiles(smiles)
      setCurrentInchikey(inchikey)
      setCompounds(payload.compounds)
      setStatus(payload.compounds.length > 0 ? 'Search complete' : 'No compound matched this structure')
      if (automatic && payload.compounds.length === 1) {
        const target = chebiTarget(payload.compounds[0])
        if (target) onTransferChebi?.(target)
      }
    } catch (err) {
      if (run !== active.current) return
      const message = err instanceof Error ? err.message : 'Unknown error'
      setError(message)
      setStatus('Search failed')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (pending.current && notation === initialText && !loading && (byKey || editorReady)) {
      void analyzeCurrentStructure(true)
    }
  }, [open, autoSearch, initialText, notation, loading, byKey, editorReady])

  const clearCanvas = async () => {
    setNotation('')
    try {
      if (editorReady) await ketcher.setMolecule('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error')
      return
    }
    setCurrentSmiles('')
    setCurrentInchikey('')
    setCompounds(null)
    setError(null)
    setStatus('Canvas cleared')
  }

  const loadExample = async () => {
    try {
      await ketcher.setMolecule(SAMPLE_SMILES)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error')
      return
    }
    setNotation('')
    setCurrentSmiles(SAMPLE_SMILES)
    setCurrentInchikey('')
    setCompounds(null)
    setError(null)
    setStatus('Example loaded — press Search')
  }

  const structureImageUrl = (compound: StructureSearchCompoundHit) => {
    const chebiId = compound.chebiId || compound.compoundId
    if (chebiId?.startsWith('CHEBI:')) return `/api/v1/assets/compounds/${encodeURIComponent(chebiId)}/structure.svg?v=4`
    return compound.structureImageUrl || null
  }

  return (
    <section className="structure-drawer" hidden={!open}>
      {guide}
      <div className="structure-drawer-body">
        <div className="structure-notation">
          <input data-tool-input="" readOnly={loading} value={notation} spellCheck={false} autoCapitalize="off"
            aria-label={zh ? 'SMILES 或 InChIKey' : 'SMILES or InChIKey'}
            placeholder={zh ? '输入 SMILES 或 InChIKey' : 'SMILES or InChIKey'}
            onChange={event => updateNotation(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && (byKey || editorReady)) void analyzeCurrentStructure()
            }}
          />
          {notation && <button type="button" disabled={loading} aria-label={t('Clear query')} onClick={() => updateNotation('')}>
            <X size={16} />
          </button>}
        </div>
        {status && (
          <div className={`structure-drawer-status ${error || editorFailed ? 'is-error' : ''}`} role="status">{t(status)}</div>
        )}

        <div className="structure-editor-block" hidden={byKey}>
          <iframe
            key={reloadNonce}
            ref={iframeRef}
            title={t("Ketcher structure editor")}
            src="/ketcher_standalone/index.html"
            onLoad={() => setEditorDocument(iframeRef.current?.contentDocument ?? null)}
            onError={() => {
              setEditorFailed(true)
              setStatus('The structure editor did not load.')
            }}
          />
          {editorFailed && (
            <div className="structure-editor-failed" role="alert">
              <p>{t('The structure editor did not load.')}</p>
              <button type="button" className="structure-drawer-btn ghost" onClick={retryEditor}>
                {t('Retry')}
              </button>
            </div>
          )}
        </div>

        <div className="structure-drawer-actions">
          <button type="button" className="structure-drawer-btn ghost" disabled={!editorReady || loading} onClick={() => void loadExample()}>
            <Sparkles size={15} />
            {t("Load example")}
          </button>
          <button type="button" className="structure-drawer-btn ghost" disabled={loading || (!editorReady && !notation)} onClick={() => void clearCanvas()}>
            <Trash2 size={15} />
            {t("Clear")}
          </button>
          <button
            type="button"
            className="structure-drawer-btn primary"
            onClick={() => void analyzeCurrentStructure()}
            disabled={loading || (!editorReady && !byKey)}
          >
            {loading ? <Loader2 size={15} className="spin" /> : <Search size={15} />}
            {byKey ? (zh ? '检索 InChIKey' : 'Search InChIKey') : text ? (zh ? '检索 SMILES' : 'Search SMILES') : t("Search database")}
          </button>
        </div>

        {compounds && <div className="structure-result-fields">
          <div className="structure-result-field">
            <span>SMILES</span>
            <strong>{currentSmiles || '—'}</strong>
          </div>
          <div className="structure-result-field">
            <span>InChIKey</span>
            <strong>{currentInchikey || '—'}</strong>
          </div>
        </div>}

        {error && <div className="structure-drawer-alert" role="alert">{t(error)}</div>}

        {compounds && <div className="structure-drawer-section">
          <div className="structure-drawer-section-head">
            <h3>{t("Matched compounds")}</h3>
            <span>{compounds?.length ?? 0}</span>
          </div>
          {compounds.length > 0 ? (
            <div className="structure-drawer-hit-list">
              {compounds.map((compound) => (
                <article key={compound.compoundId} className="structure-drawer-hit">
                  <div className="structure-drawer-hit-img">
                    {structureImageUrl(compound) ? (
                      <img src={structureImageUrl(compound) || undefined} alt={t('Structure of {name}', { name: compound.name })} />
                    ) : (
                      <Beaker size={16} />
                    )}
                  </div>
                  <div className="structure-drawer-hit-main">
                    <strong>{compound.name}</strong>
                    <span>{compound.compoundId}</span>
                    <small>
                      {compound.chebiId || t('ChEBI unavailable')}
                      {compound.smiles ? ` · ${compound.smiles}` : ''}
                    </small>
                  </div>
                  <div className="structure-drawer-hit-actions">
                    {onTransferChebi && chebiTarget(compound) && (
                      <button
                        type="button"
                        className="structure-drawer-hit-transfer"
                        onClick={() => onTransferChebi(chebiTarget(compound) as string)}
                        title={t('Find related enzymes')}
                        aria-label={`${t('Find related enzymes')}: ${compound.name}`}
                      >
                        <CornerDownLeft size={15} />
                      </button>
                    )}
                    {compound.chebiUrl ? (
                      <a className="structure-drawer-hit-link" href={compound.chebiUrl} target="_blank" rel="noreferrer" title={t("Open in ChEBI")}>
                        <ExternalLink size={15} />
                      </a>
                    ) : null}
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="structure-drawer-empty">
              {t('No compound in the dictionary matches this structure yet.')}
            </div>
          )}
        </div>}
      </div>
    </section>
  )
}

async function waitForKetcher(iframeRef: RefObject<HTMLIFrameElement | null>) {
  for (let i = 0; i < 150; i += 1) {
    const contentWindow = iframeRef.current?.contentWindow as (Window & { ketcher?: KetcherApi }) | null
    const api = contentWindow?.ketcher
    if (api) return api
    await new Promise((resolve) => window.setTimeout(resolve, 100))
  }
  const contentWindow = iframeRef.current?.contentWindow as (Window & { ketcher?: KetcherApi }) | null
  if (contentWindow?.ketcher) return contentWindow.ketcher
  throw new Error('The structure editor is not ready. Please reload the page and try again.')
}
