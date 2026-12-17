import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUpRight, Check, Download, ExternalLink, FlaskConical, ListPlus, Loader2, ScanSearch, X } from 'lucide-react'
import { loadBlastSubjects, loadEnzymeDetail, runBlastSearch } from '../api'
import { sourceLabel } from '../lib/sourceLabels'
import type { BlastHit, BlastPayload } from '../api'
import type { Entity } from '../types'
import '../styles/blast.css'
import { useLang, useT } from '../lib/i18n'

/**
 * Slide-out BLAST drawer (mirrors the Structure-search drawer).
 *
 * Paste a protein/FASTA sequence and run a local NCBI BLAST+ search against the
 * enzyme library. The library is enzyme sequences plus the true isoform
 * variants; its size is a function of the search set, so it is **asked for**
 * (`loadBlastSubjects`) rather than written into the copy — a hardcoded count
 * here goes stale the moment the search set changes, silently, while the search
 * itself keeps using the right set. Each hit renders real alignment metrics;
 * hits open the enzyme detail page and can be added to the download list. State
 * survives close/reopen so a previous result is still there when the drawer is
 * opened again.
 */

const MIN_AA = 15

const THRESHOLDS: Array<{ label: string; value: number }> = [
  { label: '1e-3', value: 1e-3 },
  { label: '1e-5', value: 1e-5 },
  { label: '1e-10', value: 1e-10 },
  { label: '10 (lenient)', value: 10 },
]

function compactProtein(value: string): string {
  return value
    .replace(/^>.*$/gm, '')
    .replace(/[^A-Za-z]/g, '')
    .toUpperCase()
}

function entityField(label: string, rawValue: string | number | null | undefined) {
  if (rawValue === null || rawValue === undefined || rawValue === '') return null
  return { label, value: String(rawValue) }
}

function hitToEntity(hit: BlastHit): Entity {
  const card = hit.card
  return {
    id: hit.enzymeId,
    kind: 'enzyme',
    name: card?.primaryName || hit.enzymeId,
    subtitle: card?.uniprotId || card?.databaseCode || hit.enzymeId,
    description: card?.reactionEquation || 'Enzyme record from the terpene pathway database.',
    tags: ['Enzyme'],
    species: card?.organismName || undefined,
    fields: [
      entityField('UniProt', card?.uniprotId),
      entityField('Organism', card?.organismName),
      entityField('Gene name', card?.geneName),
      entityField('EC number', card?.ecNumber),
      entityField('Identity', `${hit.identity.toFixed(1)}%`),
      entityField('E-value', hit.eValue.toExponential(2)),
      entityField('Query coverage', `${hit.queryCover.toFixed(1)}%`),
      entityField('Bitscore', hit.bitscore.toFixed(1)),
    ].filter(Boolean) as Array<{ label: string; value: string }>,
    related: [],
  }
}

function thresholdLabel(value: number): string {
  return value === 10 ? '10' : value.toExponential(0)
}

/** Backend BLAST+ failures arrive as English RuntimeError text; localise the
 *  ones a user can actually act on when the interface is Chinese. */
function localizeBlastError(message: string, zh: boolean): string {
  if (!zh) return message
  const missingBin = message.match(/^NCBI BLAST\+ binary '([^']+)' was not found under '([^']+)'\./)
  if (missingBin) {
    return `未找到 NCBI BLAST+ 程序“${missingBin[1]}”（查找目录：${missingBin[2]}）。请将 blastp 和 makeblastdb 放到该目录后重试。`
  }
  const notBuilt = message.match(/^BLAST database could not be built: ([\s\S]*)$/)
  if (notBuilt) return `无法构建 BLAST 数据库：${notBuilt[1]}`
  const makeDb = message.match(/^makeblastdb failed \(exit (\d+)\): ([\s\S]*)$/)
  if (makeDb) return `makeblastdb 运行失败（退出码 ${makeDb[1]}）：${makeDb[2]}`
  const timedOut = message.match(/^blastp timed out after (\d+)s; the query may be too long\.$/)
  if (timedOut) return `blastp 超过 ${timedOut[1]} 秒未完成；查询序列可能过长。`
  const blastpFailed = message.match(/^blastp failed \(exit (\d+)\): ([\s\S]*)$/)
  if (blastpFailed) return `blastp 运行失败（退出码 ${blastpFailed[1]}）：${blastpFailed[2]}`
  return message
}

export function BlastDrawer({
  open,
  onClose,
  onOpenDownloads,
  onOpenEnzyme,
  onToggleQueue,
  isQueued,
  queueCount,
  onOpenResults,
  searchSet,
}: {
  open: boolean
  onClose: () => void
  onOpenDownloads: () => void
  onOpenEnzyme: (enzymeId: string) => void
  onToggleQueue: (entry: string | Entity) => void
  isQueued: (id: string) => boolean
  queueCount: number
  /** Open this run in the shared keyword-style result views (table form or map). */
  onOpenResults: (payload: BlastPayload, mode: 'table' | 'map') => void
  /** 搜索集。BLAST 算搜索，所以它对 BLAST **真的**生效（后端按搜索集另建序列库）。 */
  searchSet: string[]
}) {
  const t = useT()
  const { lang } = useLang()
  const zh = lang === 'zh'
  const [draft, setDraft] = useState('')
  const [threshold, setThreshold] = useState(1e-5)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [payload, setPayload] = useState<BlastPayload | null>(null)
  const [loadedOnce, setLoadedOnce] = useState(false)
  /** 当前搜索集下的真实主体条数。null = 还没问到 —— **不显示上一个搜索集的数**。 */
  const [subjectCount, setSubjectCount] = useState<number | null>(null)

  // 依赖用稳定串：searchSet 每次渲染都是新数组身份，直接进 deps 会每次重查。
  const searchSetKey = useMemo(() => [...searchSet].sort().join(','), [searchSet])

  // 主体条数**与选中的搜索集一一对应**，所以搜索集变了必须重新问；置回 null 是
  // 有意的 —— 把上一个搜索集的数继续留在屏幕上，正是这次要修掉的那个 bug
  // （数字一动不动，看起来像"搜索集没生效"，而实际搜索是对的，所以没人会去查）。
  useEffect(() => {
    if (!open) return
    let cancelled = false
    setSubjectCount(null)
    loadBlastSubjects(searchSet)
      .then((count) => {
        if (!cancelled) setSubjectCount(count)
      })
      // 问不到就不显示数字 —— 比显示一个不属于当前搜索集的数诚实。
      .catch(() => {
        if (!cancelled) setSubjectCount(null)
      })
    return () => {
      cancelled = true
    }
  }, [open, searchSetKey])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  // Keep the box editable while browsing results for a different query.
  const invalidReason = useMemo(() => {
    const compact = compactProtein(draft)
    if (draft.trim() && compact.length < MIN_AA) {
      return t('Sequence too short ({count} aa) — need at least {min} residues.', { count: compact.length, min: MIN_AA })
    }
    return null
  }, [draft, t])

  const loadExample = async () => {
    setError(null)
    try {
      const detail = await loadEnzymeDetail('ENZ000097')
      setDraft(detail.sequence || '')
      setLoadedOnce(true)
    } catch {
      setError(t('Could not load an example sequence.'))
    }
  }

  const runSearch = async () => {
    const seq = draft.trim()
    if (!seq) {
      setError(t('Paste a protein sequence first.'))
      return
    }
    if (compactProtein(seq).length < MIN_AA) {
      setError(invalidReason || t('Sequence too short.'))
      return
    }
    setRunning(true)
    setError(null)
    try {
      const result = await runBlastSearch({ sequence: seq, eValueThreshold: threshold, maxResults: 100, sourceTypes: searchSet })
      setPayload(result)
      setLoadedOnce(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('BLAST search failed.'))
      setPayload(null)
    } finally {
      setRunning(false)
    }
  }

  const hits = payload?.hits ?? []
  const hitCount = hits.length

  return createPortal(
    <div className={`blast-drawer-layer ${open ? 'is-open' : ''}`} aria-hidden={!open}>
      <div className="blast-drawer-backdrop" onClick={onClose} />
      <aside className="blast-drawer" role="dialog" aria-modal="true" aria-label={t("Sequence search (BLASTp)")}>
        <div className="blast-drawer-head">
          <div className="blast-drawer-title">
            <span className="blast-drawer-icon">
              <ScanSearch size={17} />
            </span>
            <div>
              <div className="blast-drawer-kicker">{t("Sequence search · BLASTp")}</div>
              <h2>{t("Find homologous enzymes")}</h2>
            </div>
          </div>
          <button className="blast-drawer-close" type="button" onClick={onClose} title={t("Close")}>
            <X size={18} />
          </button>
        </div>

        <div className="blast-query-card">
          <div className="blast-query-head">
            <div className="blast-query-title">
              <strong>{t("Paste a protein sequence")}</strong>
              <small>{t('FASTA header optional · at least {min} amino acids', { min: MIN_AA })}</small>
            </div>
            {/* 搜索集变 → 这个数跟着变（后端与建库共用谓词，见 loadBlastSubjects）。
                问不到时显示 "…"：宁可不说，也不说一个不属于当前搜索集的数。 */}
            <span className="blast-pool-chip" title={t("Sequences BLAST will search in the current search set")}>
              {subjectCount === null ? '…' : t('{count} subjects', { count: subjectCount.toLocaleString() })}
            </span>
          </div>

          <textarea
            className="blast-query-input"
            rows={6}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) void runSearch()
            }}
            placeholder={t('e.g.\n\n>putative terpene synthase\nMS… (paste the whole protein)')}
            aria-label={t("Protein sequence to search")}
            spellCheck={false}
          />

          <div className="blast-query-actions">
            <div className="blast-threshold" role="group" aria-label={t("E-value threshold")}>
              <span className="blast-threshold-label">{t("E-value ≤")}</span>
              {THRESHOLDS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={threshold === option.value ? 'on' : ''}
                  onClick={() => setThreshold(option.value)}
                >
                  {t(option.label)}
                </button>
              ))}
            </div>
            <div className="blast-query-buttons">
              {draft.trim() && (
                <button type="button" className="blast-clear" onClick={() => { setDraft(''); setPayload(null); setError(null) }} title={t("Clear query")}>
                  <X size={13} />
                  {t("Clear")}
                </button>
              )}
              <button type="button" className="blast-example" onClick={() => void loadExample()} title={t("Fill the box with a library enzyme sequence")}>
                <FlaskConical size={14} />
                {t("Example")}
              </button>
              <button type="button" className="blast-run" onClick={() => void runSearch()} disabled={running || !draft.trim()}>
                {running ? <Loader2 size={15} className="spin" /> : <ScanSearch size={15} />}
                {running ? t('Searching…') : t('Run BLAST')}
              </button>
            </div>
          </div>
          {invalidReason && <p className="blast-query-error">{invalidReason}</p>}
        </div>

        <div className="blast-drawer-scroll">
          {error && !running && (
            <div className="blast-error-panel">
              <X size={16} />
              <span>{t(localizeBlastError(error, zh))}</span>
            </div>
          )}

          {running && (
            <div className="blast-feedback">
              <Loader2 size={18} className="spin" />
              {subjectCount === null
                ? t('Aligning against the enzyme subject library…')
                : t('Aligning against {count} enzyme subjects…', { count: subjectCount.toLocaleString() })}
            </div>
          )}

          {!running && payload && hitCount === 0 && (
            <div className="blast-empty-panel">
              <ScanSearch size={22} />
              <h3>{t("No significant hits")}</h3>
              <p>{t('Nothing matched above the E-value threshold (≤ {threshold}). Try a looser threshold or a longer sequence.', { threshold: thresholdLabel(threshold) })}</p>
            </div>
          )}

          {!running && payload && hitCount > 0 && (
            <div className="blast-results">
              <div className="blast-result-summary">
                <span>
                  {t('Query {length} aa · searched {subjects} subjects · threshold ≤ {threshold}', {
                    length: payload.queryLength,
                    subjects: payload.searchedSubjects,
                    threshold: thresholdLabel(payload.threshold),
                  })}
                </span>
                <strong>{t(hitCount === 1 ? '{count} hit' : '{count} hits', { count: hitCount })}</strong>
              </div>

              {/* 搜索集把库改小了 → E-value 的统计语境跟着变。同一个序列在 1,535 条里
                  会比在 95,899 条里"看起来更显著"，这不是 bug，但很容易被误读成
                  「在全库里也这么显著」，所以必须写出来。 */}
              {searchSet.length > 0 && (
                <p className="blast-scope-note" role="note">
                  {zh ? (
                    <>
                      仅在 <strong>{searchSet.map((source) => t(sourceLabel(source))).join('、')}</strong> 检索集内搜索 ——
                      数据库更小，E-values 会显得更显著。切换到 <em>{t("All sources")}</em> 可对比。
                    </>
                  ) : (
                    <>
                      Searched inside the <strong>{searchSet.map((source) => t(sourceLabel(source))).join(', ')}</strong> search set only —
                      E-values look stronger on a smaller database. Switch the search set to <em>{t("All sources")}</em> to compare.
                    </>
                  )}
                </p>
              )}

              <div className="blast-view-bar">
                <div className="blast-view-copy">
                  <strong>{t("Review in the library results")}</strong>
                  <span>{t('Shown with the same table / map views as a keyword search — the filters work there too.')}</span>
                </div>
                <div className="blast-view-actions">
                  <button type="button" className="blast-view-action" onClick={() => onOpenResults(payload, 'table')}>
                    {t("Table results")} <ArrowUpRight size={13} />
                  </button>
                  <button type="button" className="blast-view-action map" onClick={() => onOpenResults(payload, 'map')}>
                    {t("View on map")} <ArrowUpRight size={13} />
                  </button>
                </div>
              </div>

              <div className="blast-hit-list">
                {hits.map((hit, index) => {
                  const queued = isQueued(hit.enzymeId)
                  const card = hit.card
                  return (
                    <article key={`${hit.enzymeId}:${hit.isoformId || 'canonical'}`} className={`blast-hit ${hit.subjectType === 'isoform' ? 'isoform' : ''}`}>
                      <div className="blast-hit-title-row">
                        <span className="blast-hit-rank">{index + 1}</span>
                        <h3 title={card?.primaryName || hit.enzymeId}>{card?.primaryName || hit.enzymeId}</h3>
                        {hit.subjectType === 'isoform' ? (
                          <span className="blast-subject-tag isoform" title={t('Isoform variant {id}', { id: hit.isoformId ?? '' })}>
                            {t('isoform {id} · {length} aa', { id: hit.isoformId ?? '', length: hit.subjectLength })}
                          </span>
                        ) : (
                          <span className="blast-subject-tag canonical">{t('canonical')}</span>
                        )}
                      </div>
                      <div className="blast-hit-idrow">
                        {card?.uniprotId ? (
                          <a className="blast-hit-uniprot" href={`https://www.uniprot.org/uniprotkb/${card.uniprotId}`} target="_blank" rel="noreferrer" title={t('Open {name} on UniProt', { name: card.uniprotId })}>
                            <span className="blast-hit-uniprot-key">UniProt</span>
                            <strong>{card.uniprotId}</strong>
                            <ExternalLink size={11} />
                          </a>
                        ) : (
                          <span className="blast-hit-uniprot is-missing" title={t("No UniProt entry in the library")}>
                            <span className="blast-hit-uniprot-key">{t("Library")}</span>
                            <strong>{card?.databaseCode || hit.enzymeId}</strong>
                          </span>
                        )}
                        {card?.geneName && <span className="blast-hit-gene"><small>{t('gene')}</small> {card.geneName}</span>}
                      </div>
                      <p className="blast-hit-meta">
                        {[card?.organismName].filter(Boolean).join(' · ') || hit.enzymeId}
                      </p>
                      <div className="blast-hit-stats">
                        <span title={t("Percent identity")}><strong>{hit.identity.toFixed(1)}%</strong> {t('identity')}</span>
                        <span title={t("Query coverage")}><strong>{hit.queryCover.toFixed(0)}%</strong> {t('query cover')}</span>
                        <span title={t("Alignment length")}><strong>{hit.alignmentLength}</strong> {t('aligned aa')}</span>
                        <span title={t("E-value")}><strong>{hit.eValue.toExponential(2)}</strong> E-value</span>
                        <span title={t("Bit score")}><strong>{hit.bitscore.toFixed(1)}</strong> {t('bitscore')}</span>
                      </div>
                      <div className="blast-hit-actions">
                        {card?.sourceType && (
                          <span className={`search-table-source-tag ${card.sourceType}`}>{t(sourceLabel(card.sourceType))}</span>
                        )}
                        <button
                          type="button"
                          className={`blast-queue ${queued ? 'checked' : ''}`}
                          onClick={() => onToggleQueue(queued ? hit.enzymeId : hitToEntity(hit))}
                          aria-pressed={queued}
                          title={queued ? t('Remove from download list') : t('Add to download list')}
                        >
                          {queued ? <Check size={15} /> : <ListPlus size={16} />}
                        </button>
                        <button type="button" className="blast-open-link" onClick={() => onOpenEnzyme(hit.enzymeId)}>
                          {t('Open detail')} <ArrowUpRight size={13} />
                        </button>
                      </div>
                    </article>
                  )
                })}
              </div>
            </div>
          )}

          {!running && !payload && !error && (
            <div className="blast-drawer-idle">
              <h3>{t("Sequence search against the enzyme library")}</h3>
              {zh ? (
                <p>
                  粘贴蛋白质序列并点击 <strong>{t("Run BLAST")}</strong>。本地 NCBI BLASTp 会在当前检索集的{' '}
                  <strong>
                    {subjectCount === null ? '酶序列' : `${subjectCount.toLocaleString()} 条酶序列`}
                  </strong>{' '}
                  中进行比对，并按 E-value 列出最佳命中。
                </p>
              ) : (
                <p>
                  Paste a protein and hit <strong>{t("Run BLAST")}</strong>. The local NCBI BLASTp aligns it against{' '}
                  <strong>
                    {subjectCount === null
                      ? 'the enzyme sequences'
                      : `${subjectCount.toLocaleString()} enzyme sequences`}
                  </strong>{' '}
                  in the current search set, then lists the top hits by E-value.
                </p>
              )}
              <button type="button" className="blast-example-inline" onClick={() => void loadExample()}>
                <FlaskConical size={14} />
                {t("Try a library sequence")}
              </button>
            </div>
          )}
        </div>

        <div className="blast-drawer-footer">
          <span className="blast-drawer-footer-copy">
            {loadedOnce || payload
              ? queueCount > 0
                ? t(queueCount === 1 ? '{count} enzyme in the download list' : '{count} enzymes in the download list', { count: queueCount })
                : t('Download list is empty')
              : t('No enzymes selected yet')}
          </span>
          <button className="blast-drawer-download" type="button" onClick={onOpenDownloads} title={t("Open download list")}>
            <Download size={14} />
            <span>{t("Downloading table")}</span>
            {queueCount > 0 && <span className="download-list-badge">{queueCount}</span>}
          </button>
        </div>
      </aside>
    </div>,
    document.body,
  )
}
