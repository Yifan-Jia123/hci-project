import type { FeedbackNotice } from '../components/OperationFeedback'
import { useNarrowScreen } from '../lib/useNarrowScreen'
import { ResultPagination, useLocalPagination } from '../components/ResultPagination'
import { DownloadHistory, ExportTemplates, exportTemplateName } from '../components/DownloadTools'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Check,
  ChevronDown,
  CircleHelp,
  Download,
  ExternalLink,
  Loader2,
  Route,
  Search,
  X,
} from 'lucide-react'
import type { Entity } from '../types'
import { enzymeAccession, getExternalRecordUrl } from '../lib/entities'
import { compoundLabel, organismLabel } from '../lib/chineseNames'
import { createDownload, fetchDownloadFields } from '../api'
import type {
  DownloadFieldCatalog,
  DownloadItem,
  DownloadRequest,
  DownloadResult,
} from '../api'
import { fileNameFromUrl, saveFile } from '../lib/saveFile'
import { useT, useLang } from '../lib/i18n'

type Tab = 'enzymes' | 'pathways'

/** The tabs are plural, the backend's page names are singular — `formats` and
 *  `downloadType` both key off the singular form. */
const PAGE: Record<Tab, 'enzyme' | 'pathway'> = { enzymes: 'enzyme', pathways: 'pathway' }

const PATHWAY_ZIP_HELP =
  'One folder per route, holding a table for each step, a combined table with a Step column, and a Markdown diagram of the route. Steps with no chosen enzyme fall back to every enzyme the database has for that step.'

/** FASTA's header is a line, not a table, so its picker offers only the four
 *  fields that read well in one — in the order the format is documented in.
 *  `sequence` is not a column: the backend appends it to every record. */
const FASTA_HEADER_FIELDS = ['uniprotId', 'organismName', 'primaryName', 'geneName']

/** Group key: startId + endId of the route. Routes sharing the same pair are
 *  drawn as one big card so the user sees "all the ways from A to B". */
const pairKey = (item: Entity) =>
  item.pathway ? `${item.pathway.startId}::${item.pathway.endId}` : item.id

/** An enzyme row only needs its id — the backend resolves everything else. */
const toEnzymeItem = (entity: Entity): DownloadItem => ({
  entityType: 'enzyme',
  entityId: entity.id,
  displayLabel: entity.name,
})

const enzymeOrganism = (entity: Entity) =>
  entity.fields.find((field) => field.label === 'Organism')?.value?.trim() || entity.species?.trim() || ''

/** A route has no server-side id to resolve against, so its compound chain and
 *  any per-step enzyme choices travel in the request. `displayLabel` becomes
 *  both the ZIP folder name and the diagram title. */
const toPathwayItem = (entity: Entity): DownloadItem | null => {
  const meta = entity.pathway
  if (!meta) return null
  return {
    entityType: 'pathway',
    entityId: entity.id,
    displayLabel: entity.name,
    compoundIds: meta.compoundIds,
    compoundNames: meta.compoundNames,
    steps: meta.enzymesByStep?.map((step) => ({
      step: step.step,
      sourceId: step.sourceId,
      sourceName: step.sourceName,
      targetId: step.targetId,
      targetName: step.targetName,
      enzymes: step.enzymes.map((enzyme) => ({
        enzymeId: enzyme.enzymeId,
        name: enzyme.name,
        organismName: enzyme.organismName ?? null,
        uniprotId: enzyme.uniprotId ?? null,
      })),
    })),
  }
}

/** Read back what the writer actually produced, in the file's own terms. */
function describeStats(stats: Record<string, number>, tab: Tab, zh = false): string {
  if (zh) {
    if (tab === 'pathways') {
      const parts = [
        `${stats.pathways ?? 0} 条通路`,
        `${stats.steps ?? 0} 步`,
        `各步骤表共 ${stats.enzymes ?? 0} 条酶记录`,
      ]
      if (stats.enzyme_rows) parts.push(`酶表 ${stats.enzyme_rows} 行`)
      return parts.join(' · ')
    }
    const parts = [`${stats.enzyme_rows ?? 0} 行`]
    if (stats.sequences !== undefined) parts.push(`写入 ${stats.sequences} 条序列`)
    return parts.join(' · ')
  }

  const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`

  if (tab === 'pathways') {
    const parts = [
      plural(stats.pathways ?? 0, 'route'),
      plural(stats.steps ?? 0, 'step'),
      `${plural(stats.enzymes ?? 0, 'enzyme row')} across the step tables`,
    ]
    if (stats.enzyme_rows) parts.push(`${plural(stats.enzyme_rows, 'row')} in the enzyme-page table`)
    return parts.join(' · ')
  }

  const parts = [plural(stats.enzyme_rows ?? 0, 'row')]
  if (stats.sequences !== undefined) parts.push(`${plural(stats.sequences, 'sequence')} written`)
  return parts.join(' · ')
}

export function DownloadsPage({
  hidden,
  downloadedItems,
  removeFromQueue,
  clearCategory,
  clearExported,
  restoreQueue,
  queueAction,
  onOpenEntity,
  queueCount,
  onResetHome,
  onOpenSearch,
  onOpenBlast,
  onOpenMap,
  onOpenPathwaySearch,
}: {
  hidden?: boolean
  downloadedItems: Entity[]
  removeFromQueue: (target: string | string[]) => void
  queueAction?: FeedbackNotice['action']
  clearCategory: (kind: 'enzyme' | 'pathway') => void
  /** Prune whatever an export just wrote. The history entry for that export
   *  keeps the queue snapshot, so undo and history restore both bring it back. */
  clearExported: (ids: string[]) => void
  restoreQueue: (entries: Entity[], mode: 'replace' | 'add') => void
  /** The entity itself, not its id: see the call site for why. */
  onOpenEntity: (entity: Entity) => void
  /** For the home-style top bar: the queue badge, the brand button and the
   *  search box / nav all leave this page. */
  queueCount: number
  onResetHome: () => void
  onOpenSearch: (query: string) => void
  onOpenBlast: () => void
  /** The Map half of the bar's Map|Table toggle: hand the query to the home map. */
  onOpenMap: (query: string) => void
  /** The Pathway half of the mode toggle: the map opens its chain composer. */
  onOpenPathwaySearch: () => void
}) {
  const t = useT()
  const { lang } = useLang()
  const narrow = useNarrowScreen()
  const [editingFields, setEditingFields] = useState(false)
  const [showTemplates, setShowTemplates] = useState(false)
  const [activeTab, setActiveTab] = useState<Tab>('enzymes')
  const [catalog, setCatalog] = useState<DownloadFieldCatalog | null>(null)
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const [formats, setFormats] = useState<Record<Tab, string>>({ enzymes: 'csv', pathways: 'zip' })
  const [fields, setFields] = useState<string[]>([])
  const [pathwayFields, setPathwayFields] = useState<string[]>([])
  /** FASTA's pick is kept apart from the general one: the two offer different
   *  fields, so switching format back and forth must not rewrite the other's. */
  const [fastaFields, setFastaFields] = useState<string[]>(FASTA_HEADER_FIELDS)
  const [searchDraft, setSearchDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{
    kind: 'done' | 'error'
    text: string
    /** Where the built file can be fetched again, so the report of a download
     *  that the browser swallowed is still actionable. */
    fileUrl?: string
    fileName?: string
  } | null>(null)
  const [zipHelpOpen, setZipHelpOpen] = useState(false)
  const zipHelpRef = useRef<HTMLSpanElement | null>(null)

  useEffect(() => {
    if (!zipHelpOpen) return
    const dismiss = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== 'Escape') return
      if (event instanceof PointerEvent && zipHelpRef.current?.contains(event.target as Node)) return
      setZipHelpOpen(false)
    }
    window.addEventListener('pointerdown', dismiss)
    window.addEventListener('keydown', dismiss)
    return () => {
      window.removeEventListener('pointerdown', dismiss)
      window.removeEventListener('keydown', dismiss)
    }
  }, [zipHelpOpen])

  useEffect(() => {
    let cancelled = false
    fetchDownloadFields()
      .then((next) => {
        if (cancelled) return
        setCatalog(next)
        setFields(next.defaultFields)
        setPathwayFields(next.defaultFields)
        // The four FASTA header fields, minus any the catalog does not offer —
        // the picker must never be able to arm a field the backend will ignore.
        const offered = new Set(next.groups.flatMap((group) => group.fields.map((f) => f.key)))
        setFastaFields(FASTA_HEADER_FIELDS.filter((key) => offered.has(key)))
        setFormats((current) => ({
          enzymes: next.formats.enzyme?.some((f) => f.key === current.enzymes)
            ? current.enzymes
            : next.formats.enzyme?.[0]?.key ?? '',
          pathways: next.formats.pathway?.some((f) => f.key === current.pathways)
            ? current.pathways
            : next.formats.pathway?.[0]?.key ?? '',
        }))

      })
      .catch((error: Error) => !cancelled && setCatalogError(error.message))
    return () => {
      cancelled = true
    }
  }, [])

  // Keep the complete groups for export and group removal, even across page boundaries.
  /** 自选酶路线的酶清单默认收起，点向下箭头展开；按路线 id 记住各自的开合。 */
  const [openEnzymeRoutes, setOpenEnzymeRoutes] = useState<Record<string, boolean>>({})
  const { enzymeItems, pathwayItems, pathwayEntities, groups } = useMemo(() => {
    const enzymeItems = downloadedItems.filter(item => item.kind === 'enzyme')
    const pathwayEntities = downloadedItems.filter(item => item.kind === 'pathway')
    const pathwayItems = pathwayEntities.filter(item => item.pathway)
    const grouped = new Map<string, Entity[]>()
    for (const item of pathwayItems) {
      const key = pairKey(item)
      const routes = grouped.get(key)
      if (routes) routes.push(item)
      else grouped.set(key, [item])
    }
    let start = 0
    const groups = Array.from(grouped, ([key, routes]) => {
      routes.sort((a, b) => a.pathway!.stepCount - b.pathway!.stepCount)
      const group = { key, name: routes[0].name, routes, start }
      start += routes.length
      return group
    })
    return { enzymeItems, pathwayItems, pathwayEntities, groups }
  }, [downloadedItems])
  const unexportable = downloadedItems.length - enzymeItems.length - pathwayItems.length
  const enzymes = useLocalPagination(enzymeItems.length)
  const pathways = useLocalPagination(pathwayItems.length)
  const pagination = activeTab === 'enzymes' ? enzymes : pathways
  const { offset, pageSize } = pagination
  const end = offset + pageSize
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    listRef.current?.scrollTo(0, 0)
  }, [activeTab, offset, pageSize])

  const tabFormats = catalog?.formats[PAGE[activeTab]] ?? []
  const format = formats[activeTab]
  const items = activeTab === 'enzymes' ? enzymeItems : pathwayItems
  const compact = narrow && items.length > 0
  // FASTA is only ever offered for enzymes, so the restricted picker cannot be
  // armed while the pathway archive is being set up.
  const isFasta = format === 'fasta'
  const activeFields = isFasta ? fastaFields : activeTab === 'pathways' ? pathwayFields : fields

  const labelByKey = useMemo(() => {
    const map = new Map<string, string>()
    for (const group of catalog?.groups ?? []) {
      for (const field of group.fields) map.set(field.key, field.label)
    }
    return map
  }, [catalog])

  /** What the picker lists. FASTA writes a header line rather than a table, so
   *  it offers the four header fields instead of the library-wide column list. */
  const pickerGroups = useMemo(() => {
    if (!catalog) return []
    if (!isFasta) return catalog.groups
    return [
      {
        key: 'fasta-header',
        label: 'FASTA header',
        fields: FASTA_HEADER_FIELDS.filter((key) => labelByKey.has(key)).map((key) => ({
          key,
          label: labelByKey.get(key) as string,
        })),
      },
    ]
  }, [catalog, isFasta, labelByKey])

  const totalFields = isFasta
    ? FASTA_HEADER_FIELDS.filter((key) => labelByKey.has(key)).length
    : (catalog?.groups ?? []).reduce((sum, group) => sum + group.fields.length, 0)
  const chosenFields = useMemo(() => new Set(activeFields), [activeFields])

  const buildPayload = (): DownloadRequest | null => {
    if (!format) return null
    const pathwayPayload = pathwayItems.map(toPathwayItem).filter(Boolean) as DownloadItem[]
    return {
      downloadType: PAGE[activeTab],
      format,
      fields: activeFields,
      items: activeTab === 'enzymes' ? enzymeItems.map(toEnzymeItem) : pathwayPayload,
      // A pathway download is the whole folder tree, so the enzyme page's own
      // table rides along in it whenever the queue is holding enzymes.
      ...(activeTab === 'pathways' ? { enzymeItems: enzymeItems.map(toEnzymeItem) } : {}),
    }
  }

  const setPick = (next: string[] | ((current: string[]) => string[])) => {
    setResult(null)
    if (isFasta) setFastaFields(next)
    else if (activeTab === 'pathways') setPathwayFields(next)
    else setFields(next)
  }

  const toggleField = (key: string) => {
    setPick((current) => (current.includes(key) ? current.filter((f) => f !== key) : [...current, key]))
  }

  const download = async () => {
    const request = buildPayload()
    if (!request || !request.items.length) return
    setBusy(true)
    setResult(null)
    try {
      const queue = activeTab === 'pathways' ? [...pathwayItems, ...enzymeItems] : enzymeItems
      const payload: DownloadResult = await createDownload(request, queue, exportTemplateName(request))
      const fileName = fileNameFromUrl(payload.fileUrl)
      saveFile(payload.fileUrl, fileName)
      // Only a recorded export may leave the list: 'ready' is exactly the status
      // that stored this queue snapshot in history, so the items stay restorable.
      if (payload.status === 'ready') clearExported(queue.map(item => item.id))
      const unknown = payload.unknownFields.length
        ? lang === 'zh'
          ? ` · 已忽略 ${payload.unknownFields.length} 个无法识别的列`
          : ` · ${payload.unknownFields.length} unrecognised column(s) ignored`
        : ''
      setResult({
        kind: 'done',
        text: `${describeStats(payload.stats, activeTab, lang === 'zh')}${unknown}`,
        fileUrl: payload.fileUrl,
        fileName,
      })
    } catch (error) {
      setResult({ kind: 'error', text: error instanceof Error ? error.message : t('Download failed') })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={`home-map-page downloads-atlas-page${hidden ? ' map-hidden' : ''}`}>

      {/* No page heading: the bar above already names the page, and every pixel
          it would take comes off the bottom of the export panel — whose docked
          download button has to be on screen the moment the page opens. */}
      <div className="content-wrap downloads-page">
      <section className={`downloads-shell${compact ? ' compact-export' : ''}`}>
        <aside className="downloads-sidebar section-panel">
          <div className="panel-header download-template-header">
            <h2>{t("Export setup")}</h2>
            {compact && (
              <button className="downloads-template-toggle" type="button" aria-expanded={showTemplates}
                onClick={() => setShowTemplates(!showTemplates)}>
                {lang === 'zh' ? '模板' : 'Templates'} {showTemplates ? '▴' : '▾'}
              </button>
            )}
            <ExportTemplates
              key={activeTab}
              type={PAGE[activeTab]}
              format={format}
              fields={activeFields}
              labels={labelByKey}
              supported={preset => tabFormats.some(option => option.key === preset.format)
                && preset.fields.every(key => labelByKey.has(key)
                  && (preset.format !== 'fasta' || FASTA_HEADER_FIELDS.includes(key)))}
              onSelect={preset => {
                setResult(null)
                setFormats(current => ({ ...current, [activeTab]: preset.format }))
                if (preset.format === 'fasta') setFastaFields(preset.fields)
                else if (activeTab === 'pathways') setPathwayFields(preset.fields)
                else setFields(preset.fields)
              }}
            />
          </div>

          <div className="downloads-option-group">
            <div className="downloads-option-label">
              <span className="downloads-format-label">
                {t("Format")}
                {activeTab === 'pathways' && format === 'zip' && (
                  <span className="downloads-help" ref={zipHelpRef}>
                    <button
                      type="button"
                      className={`downloads-help-button ${zipHelpOpen ? 'is-open' : ''}`}
                      onClick={() => setZipHelpOpen((open) => !open)}
                      aria-expanded={zipHelpOpen}
                      aria-label={t("What is in the ZIP archive?")}
                      title={t("What is in the ZIP archive?")}
                    >
                      <CircleHelp size={14} />
                    </button>
                    {zipHelpOpen && (
                      <span className="downloads-help-card" role="note">
                        <strong>{t("ZIP folder structure")}</strong>
                        <span>{t(PATHWAY_ZIP_HELP)}</span>
                      </span>
                    )}
                  </span>
                )}
              </span>
            </div>
            <div className="downloads-format-list">
              {tabFormats.map((option) => (
                <button
                  key={option.key}
                  type="button"
                  className={`downloads-format-item ${format === option.key ? 'is-selected' : ''}`}
                  aria-pressed={format === option.key}
                  onClick={() => {
                    setResult(null)
                    setFormats((current) => ({ ...current, [activeTab]: option.key }))
                  }}
                >
                  <span className="downloads-format-name">
                    {option.key.toUpperCase()}
                    {format === option.key && <Check size={14} />}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="downloads-option-group downloads-field-picker">
            <div className="downloads-option-label">
              {activeTab === 'pathways' ? t("Enzyme table fields") : t("Columns")}
              <span className="downloads-column-count">
                {activeFields.length}/{totalFields || '—'}
              </span>
              {compact && catalog && !catalogError && (
                <button className="downloads-edit-fields" type="button" aria-expanded={editingFields}
                  aria-controls="export-field-options" onClick={() => setEditingFields(!editingFields)}>
                  {editingFields ? (lang === 'zh' ? '收起字段' : 'Hide fields') : (lang === 'zh' ? '编辑字段' : 'Edit fields')}
                </button>
              )}
            </div>
            <div id="export-field-options" hidden={compact && !editingFields && !!catalog && !catalogError}>
              <div className="downloads-column-quick">
                <button
                  type="button"
                  onClick={() => setPick(isFasta ? [...FASTA_HEADER_FIELDS] : catalog?.defaultFields ?? [])}
                >
                  {t("Defaults")}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setPick(
                      isFasta
                        ? [...FASTA_HEADER_FIELDS]
                        : (catalog?.groups ?? []).flatMap((group) => group.fields.map((f) => f.key)),
                    )
                  }
                >
                  {t("All")}
                </button>
                <button type="button" onClick={() => setPick([])}>
                  {t("None")}
                </button>
              </div>
              {catalogError ? (
                <p className="downloads-format-note is-error">
                  {t('Could not load the column list: {error}', { error: t(catalogError) })}
                </p>
              ) : !catalog ? (
                <p className="downloads-format-note">{t("Loading columns…")}</p>
              ) : (
                <div className="downloads-columns-list">
                  {pickerGroups.map((group) => {
                    const on = group.fields.filter((field) => chosenFields.has(field.key)).length
                    return (
                      <details key={group.key} className="downloads-field-group" open>
                        <summary>
                          {t(group.label)}
                          <span className={on ? 'is-on' : ''}>
                            {on}/{group.fields.length}
                          </span>
                        </summary>
                        <div className="downloads-field-items">
                          {group.fields.map((field) => (
                            <label
                              key={field.key}
                              className={`downloads-field-item ${chosenFields.has(field.key) ? 'is-on' : ''}`}
                            >
                              <input
                                type="checkbox"
                                checked={chosenFields.has(field.key)}
                                onChange={() => toggleField(field.key)}
                              />
                              <span>{t(field.label)}</span>
                            </label>
                          ))}
                        </div>
                      </details>
                    )
                  })}
                </div>
              )}
            </div>
            {compact && catalog && !catalogError && !activeFields.length && (
              <p className="downloads-format-note is-error" role="status">
                {lang === 'zh' ? '请至少选择一个导出字段。' : 'Select at least one field to download.'}
              </p>
            )}
          </div>

          <div className="downloads-submit-dock">
            {result && (
              <p className={`downloads-export-status is-${result.kind}`} role={result.kind === 'error' ? 'alert' : 'status'}>
                {result.kind === 'error' ? <AlertTriangle size={14} /> : <Check size={14} />}
                <span>
                  {result.kind === 'error' ? t(result.text) : result.text}
                  {/* The file, by name and by link. A browser can take a download
                      and give nothing back — a blocked download, a save dialog
                      opened behind the window, a folder that is not the one the
                      user is looking in — and the page cannot tell that apart
                      from a download that worked. Naming the file says what to
                      look for; the link is the retry that does not rebuild it. */}
                  {result.fileName && (
                    <a className="downloads-export-file" href={result.fileUrl} download={result.fileName}>
                      {result.fileName}
                    </a>
                  )}
                </span>
              </p>
            )}

            <button
              className="download-submit-pill"
              onClick={download}
              disabled={busy || items.length === 0 || activeFields.length === 0 || !format}
            >
              {busy ? <Loader2 size={16} className="spin" /> : <Download size={16} />}
              {busy
                ? t('Building…')
                : items.length === 0
                  ? t('Download')
                  : activeTab === 'enzymes'
                    ? t('Download enzymes ({count})', { count: items.length })
                    : t('Download pathways ({count})', { count: items.length })}
              {compact && !busy && format && <span> · {format.toUpperCase()}</span>}
            </button>
          </div>
        </aside>

        <div className="downloads-main section-panel">
          <div className="downloads-tabbar">
            <button
              type="button"
              className={`downloads-tab ${activeTab === 'enzymes' ? 'active' : ''}`}
              onClick={() => { setResult(null); setZipHelpOpen(false); setActiveTab('enzymes') }}
            >
              {t("Enzymes")} <span>{enzymeItems.length}</span>
            </button>
            <button
              type="button"
              className={`downloads-tab ${activeTab === 'pathways' ? 'active' : ''}`}
              onClick={() => { setResult(null); setZipHelpOpen(false); setActiveTab('pathways') }}
            >
              {t("Pathways")} <span>{pathwayItems.length}</span>
            </button>
            <div className="downloads-list-actions">
              <DownloadHistory describeStats={describeStats} queueCount={queueCount}
                onRestore={(entries, mode, type) => {
                  restoreQueue(entries, mode)
                  setActiveTab(type === 'enzyme' ? 'enzymes' : 'pathways')
                  setResult(null)
                  setZipHelpOpen(false)
                }} />
              {queueAction && (
                <button
                  type="button"
                  className="downloads-history"
                  title={t(queueAction.label === 'Undo' ? 'Undo last download list change' : 'Redo last download list change')}
                  onClick={() => { setResult(null); queueAction.onClick() }}
                >
                  {t(queueAction.label)}
                </button>
              )}
            <button
              type="button"
              className="downloads-clear-tab"
              onClick={() => { setResult(null); clearCategory(PAGE[activeTab]) }}
              disabled={activeTab === 'enzymes' ? enzymeItems.length === 0 : pathwayEntities.length === 0}
            >
              <X size={14} />
              {t('Clear current category')}
            </button>
            </div>
          </div>

          {unexportable > 0 && (
            <p className="downloads-format-note is-error">
              <AlertTriangle size={14} />
              {t(
                unexportable === 1
                  ? '{count} queued record cannot be exported — only enzymes and pathways are downloadable. Remove it with the × button.'
                  : '{count} queued records cannot be exported — only enzymes and pathways are downloadable. Remove them with the × button.',
                { count: unexportable },
              )}
            </p>
          )}

          <div className="downloads-panel-group" ref={listRef}>
            {activeTab === 'enzymes' ? (
              <div className="download-table-header downloads-enzyme-header" aria-hidden="true">
                <span>{t("Enzyme name")}</span>
                <span>{t("UniProt ID")}</span>
                <span>{t("Species")}</span>
                <span>{t("Actions")}</span>
              </div>
            ) : (
              <div className="download-table-header" aria-hidden="true">
                <span>{t("Record")}</span>
                <span>{t("Actions")}</span>
              </div>
            )}
            {activeTab === 'enzymes' ? (
              enzymeItems.length > 0 ? (
                enzymeItems.slice(offset, end).map((entity) => {
                  const organism = enzymeOrganism(entity)
                  const recordUrl = getExternalRecordUrl(entity)
                  const accession = enzymeAccession(entity)
                  return (
                    <article key={entity.id} className="download-row download-row-enzyme">
                      <button
                        type="button"
                        className="downloads-enzyme-name"
                        title={t("Open enzyme page")}
                        onClick={() => onOpenEntity(entity)}
                      >
                        {entity.name}
                      </button>
                      {recordUrl ? (
                        <a
                          className="downloads-enzyme-uniprot"
                          href={recordUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={t('Open {name} on UniProt', { name: entity.name })}
                        >
                          <span>{accession}</span>
                          <ExternalLink size={13} />
                        </a>
                      ) : (
                        <span
                          className="downloads-enzyme-uniprot downloads-enzyme-missing"
                          title={t('No UniProt record for this enzyme')}
                        >
                          —
                        </span>
                      )}
                      <span
                        className={`downloads-enzyme-species ${organism ? '' : 'downloads-enzyme-missing'}`}
                        title={organism || undefined}
                      >
                        {organism ? organismLabel(organism, lang) : '—'}
                      </span>
                      <button
                        type="button"
                        className="icon-button downloads-enzyme-remove"
                        title={t("Remove from queue")}
                        aria-label={t("Remove from queue")}
                        onClick={() => removeFromQueue(entity.id)}
                      >
                        <X size={15} />
                      </button>
                    </article>
                  )
                })
              ) : (
                <div className="empty-home downloads-empty">
                  <p>{t("No enzyme records yet.")}</p>
                  <small>{t('Add enzymes from search results or the map.')}</small>
                  <button type="button" className="downloads-empty-action" onClick={() => onOpenSearch('')}>
                    <Search size={15} /> {t('Find enzymes')}
                  </button>
                </div>
              )
            ) : pathwayItems.length > 0 ? (
              groups.filter(group => group.start < end && group.start + group.routes.length > offset).map((group) => {
                const headMeta = group.routes[0].pathway!
                const headLabel = `${compoundLabel(headMeta.startId, headMeta.compoundNames[0], lang)} → ${compoundLabel(headMeta.endId, headMeta.compoundNames[headMeta.compoundNames.length - 1], lang)}`
                return (
                <article key={group.key} className="downloads-pw-group">
                  <div className="downloads-pw-group-head">
                    <span className="queue-icon pathway">
                      <Route size={15} />
                    </span>
                    <span className="queue-copy">
                      <strong>{headLabel}</strong>
                      <small>
                        {t(group.routes.length === 1 ? '{count} route' : '{count} routes', { count: group.routes.length })}
                      </small>
                    </span>
                    <span className="downloads-pw-group-count">{group.routes.length}</span>
                    <button
                      className="icon-button"
                      title={t("Remove every route in this group")}
                      onClick={() => removeFromQueue(group.routes.map(route => route.id))}
                    >
                      <X size={15} />
                    </button>
                  </div>
                  <div className="downloads-pw-group-body">
                    {group.routes.slice(Math.max(0, offset - group.start), end - group.start).map((route, routeIndex) => {
                      const meta = route.pathway
                      if (!meta) return null
                      // Enzyme-picked variants (created via the pathway detail page's
                      // download picker) carry per-step chosen enzymes; plain routes
                      // omit them and export using the database's own enzymes for
                      // each step. The enzyme listing is the LAST child on purpose: it
                      // is pinned to a second grid row by CSS (explicit row/col), so
                      // appending it after the remove button never disturbs the header
                      // row's auto-placement.
                      const hasEnzymes = Boolean(meta.enzymesByStep && meta.enzymesByStep.length > 0)
                      const enzymesOpen = hasEnzymes && Boolean(openEnzymeRoutes[route.id])
                      const pickedEnzymeCount = hasEnzymes
                        ? meta.enzymesByStep!.reduce((count, step) => count + step.enzymes.length, 0)
                        : 0
                      return (
                        <div key={route.id} className={`downloads-pw-route ${hasEnzymes ? 'has-enzymes' : ''}`}>
                          <span className="downloads-pw-route-index">{Math.max(0, offset - group.start) + routeIndex + 1}</span>
                          <span className="downloads-pw-chain">
                            {meta.compoundNames.map((name, i) => (
                              <span key={`${route.id}-${i}`} className="downloads-pw-node" title={meta.compoundIds[i]}>
                                {compoundLabel(meta.compoundIds[i], name, lang)}
                              </span>
                            ))}
                          </span>
                          <span className="downloads-pw-route-meta">
                            {t(meta.stepCount === 1 ? '{count} step' : '{count} steps', { count: meta.stepCount })}
                            {hasEnzymes ? (
                              <span className="downloads-pw-route-badge" title={t("A specific enzyme is picked for every step")}>
                                {t("Enzymes picked")}{pickedEnzymeCount > 0 ? ` · ${pickedEnzymeCount}` : ''}
                              </span>
                            ) : (
                              <span className="downloads-pw-route-badge is-auto" title={t("No per-step picks; the export uses every enzyme in the database that can catalyse that step")}>
                                {t("Auto")}
                              </span>
                            )}
                            {hasEnzymes && (
                              <button
                                type="button"
                                className={`downloads-pw-enzyme-toggle ${enzymesOpen ? 'is-open' : ''}`}
                                aria-expanded={enzymesOpen}
                                aria-controls={`pw-enzymes-${route.id}`}
                                title={enzymesOpen ? t('Hide picked enzymes') : t('Show picked enzymes')}
                                onClick={() => setOpenEnzymeRoutes((prev) => ({ ...prev, [route.id]: !prev[route.id] }))}
                              >
                                <ChevronDown size={15} />
                              </button>
                            )}
                          </span>
                          <button
                            className="icon-button"
                            title={t("Remove this route from the queue")}
                            onClick={() => removeFromQueue(route.id)}
                          >
                            <X size={15} />
                          </button>
                          {hasEnzymes && enzymesOpen && meta.enzymesByStep && (
                            <div className="downloads-pw-route-enzymes" id={`pw-enzymes-${route.id}`}>
                              {meta.enzymesByStep.map((step) => (
                                <div key={step.step} className="downloads-pw-enzyme-step">
                                  <span className="downloads-pw-enzyme-step-label">
                                    {step.step}. {compoundLabel(step.sourceId, step.sourceName, lang)} → {compoundLabel(step.targetId, step.targetName, lang)}
                                  </span>
                                  <span className="downloads-pw-enzyme-row">
                                    {step.enzymes.length === 0 ? (
                                      <span className="downloads-pw-enzyme-missing">{t('(no enzyme picked for this step)')}</span>
                                    ) : (
                                      step.enzymes.map((enzyme) => (
                                        <span
                                          key={enzyme.enzymeId}
                                          className="downloads-pw-enzyme-chip"
                                          title={enzyme.sourceType ?? enzyme.enzymeId}
                                        >
                                          {enzyme.name}
                                          {enzyme.organismName ? <em>{enzyme.organismName}</em> : null}
                                          {/* 分数来自 `dedupeEnzymeChoices` 抄下来的 card 字段；
                                              导出时的真实数值由后端按 enzymeId 从库里取。 */}
                                          {enzyme.deepSolnetScore != null ? (
                                            <em>{t('DeepSolNet prediction score')} {enzyme.deepSolnetScore.toFixed(3)}{enzyme.membrane === 'membrane' ? ` · ${t('Membrane')}` : ''}</em>
                                          ) : null}
                                        </span>
                                      ))
                                    )}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </article>
                )
              })
            ) : (
              <div className="empty-home downloads-empty">
                <p>{t('No pathway records yet.')}</p>
                <small>{t('Pick enzymes along a route on the map.')}</small>
                <button type="button" className="downloads-empty-action" onClick={onOpenPathwaySearch}>
                  <Route size={15} /> {t('Find pathways')}
                </button>
              </div>
            )}
          </div>
          {items.length > 0 && (!compact || pagination.total > pageSize) && <ResultPagination {...pagination} />}
        </div>
        </section>
      </div>

    </div>
  )
}
