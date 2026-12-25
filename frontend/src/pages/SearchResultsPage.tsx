import { SearchConsole, type SearchToolRequest } from '../components/SearchConsole'
import type { FeedbackNotice } from '../components/OperationFeedback'
import type { LibraryFilters } from '../lib/assistantSearch'
import { ResultPagination } from '../components/ResultPagination'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { isString, isStringArray, useCachedState } from '../lib/browserCache'
import { ArrowUpRight, Check, ListPlus, Search, SlidersHorizontal, X } from 'lucide-react'
import { NodeLinkSpin } from '../components/GraphLoader'
import { suggestCompounds, loadMetadataFilters, loadTableOrganisms, searchTableEnzymes, searchTableEnzymesByIds } from '../api'
import type { AssistantLibrary, BlastHit, BlastSession, TableEnzymePayload, TableEnzymeRow } from '../api'
import { sourceLabel, sourceOptions } from '../lib/sourceLabels'
import type { Entity } from '../types'
import { useLang, useT } from '../lib/i18n'
import { displayName, organismLabel, organismMatches } from '../lib/chineseNames'
import { BatchSelectionBar } from '../components/BatchSelectionBar'
import { RecordComparison } from '../components/RecordComparison'
import { AssistantTrigger } from '../components/DatabaseAssistant'
import { ResultViewSwitch } from '../components/ResultViewSwitch'
import { useWorkspace } from '../lib/workspace'
import { SearchResultsTable } from '../components/SearchResultsTable'
import { displayRowKey, formatEValue, isEcPlaceholder, presentEcNumbers, type DisplayRow } from '../lib/searchRows'

/**
 * Table-form search results page ("Table" half of the home Map/Table toggle).
 *
 * Shares the home page search console (mode toggle, Map/List switch, gold
 * Search button) above a filter column (data source, organism, EC prefixes)
 * that narrows the enzyme rows returned for the current query; the right region
 * lists one enzyme card per match. Each card can be added to the download list.
 */


const ORGANISM_BATCH = 100
const PAGE_CACHE_TTL = 5 * 60 * 1000
const MAX_CACHED_PAGES = 5

/** Keyword search debounce. A common term costs ~10s server-side, so a chip click
 *  must not fire per chip — consecutive clicks collapse into one query. */
const SEARCH_DEBOUNCE_MS = 250

/** EC box debounce. Separate and longer than the above: typing `4.2.3.77` is 8
 *  keystrokes, and at `SEARCH_DEBOUNCE_MS` that would be 8 full searches. */
const EC_DEBOUNCE_MS = 400

/** Rows with no organism are shown under this label and filtered by the sentinel
 *  below, because an exact-string match on the label itself would match nothing. */
const UNKNOWN_ORGANISM_LABEL = 'Unknown organism'
const UNKNOWN_ORGANISM_SENTINEL = '__unknown__'

// Preserve the source spelling, including any strain or alias in parentheses.
function OrganismName({ name, lang }: { name: string; lang: string }) {
  const label = organismLabel(name, lang)
  const separator = name.indexOf(' (')
  const primary = separator < 0 ? name : name.slice(0, separator)
  return <>{label.slice(0, -name.length)}<strong>{primary}</strong>{name.slice(primary.length)}</>
}

function organismOptionKey(row: TableEnzymeRow) {
  return row.organismName || UNKNOWN_ORGANISM_LABEL
}

function toRequestOrganism(option: string) {
  return option === UNKNOWN_ORGANISM_LABEL ? UNKNOWN_ORGANISM_SENTINEL : option
}

function countOrganisms(rows: TableEnzymeRow[]): Array<[string, number]> {
  const counts = new Map<string, number>()
  rows.forEach((row) => {
    const name = organismOptionKey(row)
    counts.set(name, (counts.get(name) || 0) + 1)
  })
  return [...counts.entries()]
}

/** Stable dependency key for a set-valued filter: sorts and joins, so re-rendering
 *  with an equal set does not look like a change to the fetch effect. */
function listKey(values: string[]) {
  return values.length === 0 ? '' : [...values].sort().join('\0')
}

function entityField(label: string, rawValue: string | number | null | undefined) {
  if (rawValue === null || rawValue === undefined || rawValue === '') return null
  return { label, value: String(rawValue) }
}

export function rowToEntity(row: TableEnzymeRow): Entity {
  const ecs = presentEcNumbers(row)
  return {
    id: row.enzymeId,
    kind: 'enzyme',
    name: row.primaryName,
    subtitle: [row.uniprotId || row.enzymeId, ecs[0]].filter(Boolean).join(' · '),
    description: ecs.length > 0 ? `Catalyses EC ${ecs.join(', ')}.` : 'Enzyme record from the terpene pathway library.',
    tags: (row.sourceTypes.length > 0 ? row.sourceTypes.map(sourceLabel) : ['Enzyme']),
    species: row.organismName || undefined,
    fields: [
      entityField('UniProt', row.uniprotId),
      entityField('Organism', row.organismName),
      entityField('Gene name', row.geneName),
      entityField('EC numbers', ecs.join(', ') || null),
      entityField('Data source', row.sourceTypes.map(sourceLabel).join(', ')),
      entityField('Reactions', row.reactionCount > 0 ? `${row.reactionCount} reaction(s)` : null),
      entityField('DeepSolNet prediction score', row.deepSolnetScore != null ? row.deepSolnetScore.toFixed(3) : null),
      entityField('Membrane', row.membrane ? MEMBRANE_LABELS[row.membrane] ?? row.membrane : null),
    ].filter(Boolean) as Array<{ label: string; value: string }>,
    related: [],
  }
}

/** 膜三态的显示文案。`unannotated` 不是 `non-membrane` —— 前者是没注释（占八成），
 *  后者是明确非膜；两者都受 DeepSolNet 阈值约束，只有 `membrane` 豁免。 */
const MEMBRANE_LABELS: Record<string, string> = {
  membrane: 'Membrane (score-exempt)',
  'non-membrane': 'Non-membrane',
  unannotated: 'Unannotated',
}

function ecGroups(ec: string): string[] {
  const value = ec.replace(/^EC\s*/i, '').trim()
  if (!value) return []
  return value.split('.').map((part) => part.trim()).filter(Boolean)
}

function prefixMatches(ec: string, prefix: string[]): boolean {
  const groups = ecGroups(ec)
  if (groups.length < prefix.length) return false
  return prefix.every((part, index) => groups[index] === part)
}

/**
 * Parse the EC filter box. Entries are separated by commas / spaces / newlines.
 * Each entry is a left-to-right EC prefix (up to 4 dot-separated digits, e.g.
 * `4.2`, `4.2.3`, `4.2.3.77`); unfilled trailing digits do not narrow results.
 * A trailing dot after the last typed digit is tolerated.
 */
function parseEcFilter(text: string): { prefixes: string[][]; invalid: string | null } {
  const prefixes: string[][] = []
  let invalid: string | null = null
  text
    .split(/[\s,，;；、]+/)
    .map((token) => token.trim())
    .filter(Boolean)
    .forEach((token) => {
      if (invalid) return
      if (!/^[\d.]+$/.test(token)) {
        invalid = token
        return
      }
      let groups = token.split('.')
      if (groups[groups.length - 1] === '') groups = groups.slice(0, -1)
      if (groups.length === 0 || groups.length > 4) {
        invalid = token
        return
      }
      if (!groups.every((part) => /^\d+$/.test(part))) {
        invalid = token
        return
      }
      prefixes.push(groups)
    })
  return { prefixes, invalid }
}

function rowMatchesEc(row: TableEnzymeRow, prefixes: string[][]): boolean {
  if (prefixes.length === 0) return true
  const ecs = presentEcNumbers(row)
  if (ecs.length === 0) return false
  return ecs.some((ec) => prefixes.some((prefix) => prefixMatches(ec, prefix)))
}

function blastThresholdLabel(value: number): string {
  return value === 10 ? '10' : value.toExponential(0)
}

function displayRowToEntity(row: DisplayRow): Entity {
  const base = rowToEntity(row)
  const hit = row.blastHit
  if (!hit) return base
  return {
    ...base,
    fields: [
      ...base.fields,
      entityField('BLAST identity', `${hit.identity.toFixed(1)}%`),
      entityField('BLAST E-value', formatEValue(hit.eValue)),
      entityField('BLAST query coverage', `${hit.queryCover.toFixed(1)}%`),
      entityField('BLAST bitscore', hit.bitscore.toFixed(1)),
    ].filter(Boolean) as Array<{ label: string; value: string }>,
  }
}

/** Fallback rich row built from the representative card when the by-ids fetch fails. */
function cardFallbackRow(hit: BlastHit): TableEnzymeRow {
  const card = hit.card
  return {
    enzymeId: hit.enzymeId,
    primaryName: card?.primaryName || hit.enzymeId,
    uniprotId: card?.uniprotId ?? null,
    organismName: card?.organismName ?? null,
    geneName: card?.geneName ?? null,
    ecNumbers: card?.ecNumber && !isEcPlaceholder(card.ecNumber) ? [card.ecNumber] : [],
    sourceTypes: card?.sourceType ? [card.sourceType] : [],
    reactionCount: card ? 1 : 0,
  }
}

export function SearchResultsPage({
  hidden,
  onOpenAssistant,
  onAssistantLibrary,
  requestedFilters,
  onFiltersApplied,
  query,
  setQuery,
  onOpenGraph,
  onOpenPathwaySearch,
  onOpenEnzyme,
  onToggleQueue,
  onQueueMany,
  queueAction,
  isQueued,
  blastSession,
  onExitBlast,
  onOpenTool,
  onOpenBlastMap,
  onResetHome,
  searchSet,
  onSearchSetChange,
}: {
  hidden: boolean
  onOpenAssistant: () => void
  onAssistantLibrary: (library?: AssistantLibrary) => void
  requestedFilters?: LibraryFilters
  onFiltersApplied: (filters: undefined) => void
  query: string
  setQuery: (value: string) => void
  onOpenGraph: (query: string) => void
  onOpenPathwaySearch: () => void
  onOpenEnzyme: (enzymeId: string, references?: boolean) => void
  onToggleQueue: (entry: string | Entity) => void
  queueAction?: FeedbackNotice['action']
  onQueueMany: (entries: Entity[]) => FeedbackNotice['action']
  isQueued: (id: string) => boolean
  /** When set, this page shows the BLAST run through the keyword result views
   *  instead of the text-query table: rows arrive in E-value order and each
   *  card is annotated with the hit E-value. */
  blastSession?: BlastSession | null
  onExitBlast: () => void
  onOpenTool: (request: SearchToolRequest) => void
  onOpenBlastMap: () => void
  /** Brand click → clear app-wide search state and land on the home map. */
  onResetHome: () => void
  /** 搜索集（检索范围，`[]` = 全部）。与下面 "Data source" 那个**显示**筛选是两层。 */
  searchSet: string[]
  onSearchSetChange: (next: string[]) => void
}) {
  const t = useT()
  const { lang } = useLang()
  const [draft, setDraft] = useState(query)
  const [showCandidates, setShowCandidates] = useState(false)
  const [candidates, setCandidates] = useState<Awaited<ReturnType<typeof suggestCompounds>>>([])
  useEffect(() => {
    setCandidates([])
    if (!showCandidates || !draft.trim()) return
    let active = true
    const timer = window.setTimeout(async () => {
      const items = await suggestCompounds(draft.trim(), 12).catch(() => [])
      if (active) setCandidates(items)
    }, 180)
    return () => { active = false; window.clearTimeout(timer) }
  }, [draft, showCandidates])
  const [payload, setPayload] = useState<TableEnzymePayload | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [runNonce, setRunNonce] = useState(0)

  const [blastRows, setBlastRows] = useState<DisplayRow[] | null>(null)
  const [blastLoading, setBlastLoading] = useState(false)
  const [blastRowsError, setBlastRowsError] = useState<string | null>(null)

  const [selectedSources, setSelectedSources] = useCachedState<string[]>('table.sources', [], isStringArray)
  /** Backend `sourceTypes` enum (empty until `/metadata/filter-options` answers). */
  const [sourceTypesFromApi, setSourceTypesFromApi] = useState<string[]>([])
  const [selectedOrganisms, setSelectedOrganisms] = useCachedState<string[]>('table.organisms', [], isStringArray)
  const [organismQuery, setOrganismQuery] = useState('')
  // Counts cover the whole query and all other filters, regardless of the selected species.
  const [organismPool, setOrganismPool] = useState<Array<[string, number]>>([])
  const [organismPoolScopeKey, setOrganismPoolScopeKey] = useState('')
  const [organismsOpen, setOrganismsOpen] = useState(false)
  const [organismError, setOrganismError] = useState(false)
  const [organismLimit, setOrganismLimit] = useState(ORGANISM_BATCH)
  const [ecText, setEcText] = useCachedState('table.ec', '', isString)
  /** `ecText` after its own (longer) debounce — only this drives the fetch. */
  const [ecCommitted, setEcCommitted] = useState(ecText)
  const { settings: { pageSize, resultView }, update } = useWorkspace()
  const setPageSize = (value: number) => update({ pageSize: value })
  const [page, setPage] = useState(1)
  const lastSearch = useRef<string | null>(null)
  const resultsRef = useRef<HTMLDivElement>(null)
  const searchBandRef = useRef<HTMLDivElement | null>(null)
  const [searchBandHeight, setSearchBandHeight] = useState(84)
  const [selectedResultKey, setSelectedResultKey] = useState<string | null>(null)
  const [batchSelection, setBatchSelection] = useState<Map<string, DisplayRow>>(() => new Map())
  const [comparing, setComparing] = useState(false)
  useEffect(() => {
    if (hidden || batchSelection.size < 2) setComparing(false)
  }, [hidden, batchSelection])
  const [batchFeedback, setBatchFeedback] = useState<string | null>(null)
  const [batchUndo, setBatchUndo] = useState<FeedbackNotice['action']>()
  const batchFeedbackTimer = useRef<number | null>(null)

  const blastMode = Boolean(blastSession)
  const blastPayload = blastSession?.payload ?? null
  const blastHitTotal = blastPayload?.hits.length ?? 0
  const previousBlastId = useRef(blastSession?.id)

  // Keep the editable box in sync when the active query changes elsewhere.
  useEffect(() => {
    setDraft(query)
  }, [query])

  // The results body starts below the measured search band.
  useLayoutEffect(() => {
    const band = searchBandRef.current
    if (!band) return
    const update = () => {
      const height = band.getBoundingClientRect().height
      if (height > 1) setSearchBandHeight(Math.round(height * 10) / 10)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(band, { box: 'border-box' })
    return () => observer.disconnect()
  }, [])

  // Only use the source list here. Organisms must match the current query.
  useEffect(() => {
    let cancelled = false
    loadMetadataFilters('table')
      .then((payload) => {
        if (!cancelled) setSourceTypesFromApi(payload.sourceTypes || [])
      })
      .catch(() => {
        if (!cancelled) setSourceTypesFromApi([])
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Entering/leaving a BLAST session resets the client-side filters.
  useLayoutEffect(() => {
    const changed = previousBlastId.current !== blastSession?.id
    previousBlastId.current = blastSession?.id
    if (!changed && !requestedFilters) return
    const ec = requestedFilters?.ec.join(', ') ?? ''
    setSelectedSources(requestedFilters?.sources ?? [])
    setSelectedOrganisms(requestedFilters?.organisms ?? [])
    setOrganismQuery('')
    setEcText(ec)
    setEcCommitted(ec)
    if (requestedFilters) {
      setPage(1)
      onFiltersApplied(undefined)
    }
  }, [blastSession?.id, requestedFilters, onFiltersApplied])

  // The EC box commits on its own schedule — see EC_DEBOUNCE_MS.
  useEffect(() => {
    const timer = window.setTimeout(() => setEcCommitted(ecText), EC_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [ecText])

  const activeQuery = query.trim()

  // Live parse: validation feedback + the dropdown summary update as you type.
  const ecFilter = useMemo(() => parseEcFilter(ecText), [ecText])
  // Committed parse: this is what goes to the server, so a half-typed EC number
  // never becomes a request.
  const ecRequestFilter = useMemo(() => parseEcFilter(ecCommitted), [ecCommitted])
  const ecRequestPrefixes = useMemo(
    // 不合法时**一个都不发**，而不是发已解析出来的前几个 —— 发一半会让用户看到
    // 一个自己解释不了的结果集（框里同时还有红色错误说明）。
    () => (ecRequestFilter.invalid ? [] : ecRequestFilter.prefixes.map((groups) => groups.join('.'))),
    [ecRequestFilter],
  )

  // Dep keys for the set-valued filters. Using the arrays directly would make every
  // re-render look like a change (fresh array identity) and refetch for nothing.
  const sourceFilterKey = useMemo(() => listKey(selectedSources), [selectedSources])
  const organismFilterKey = useMemo(() => listKey(selectedOrganisms), [selectedOrganisms])
  const ecFilterKey = useMemo(() => ecRequestPrefixes.join(','), [ecRequestPrefixes])
  const organismScopeKey = useMemo(
    () => JSON.stringify([
      query.trim(),
      [...searchSet].sort(),
      [...selectedSources].sort(),
      [...ecRequestPrefixes].sort(),
    ]),
    [query, searchSet, selectedSources, ecRequestPrefixes],
  )

  const resultScope = JSON.stringify([organismScopeKey, organismFilterKey, blastSession?.id, runNonce, pageSize,
    blastMode ? ecText : null])
  // Temporary batch selection survives paging and view switches, but not a new
  // search term, filter, scope or BLAST run.
  const selectionScope = JSON.stringify([organismScopeKey, organismFilterKey, blastSession?.id, runNonce,
    blastMode ? ecText : null])
  const [pageScope, setPageScope] = useState(resultScope)
  if (pageScope !== resultScope) {
    setPageScope(resultScope)
    setPage(1)
  }
  const pages = useMemo(() => new Map<number, { data: TableEnzymePayload; expires: number }>(), [resultScope])
  const offset = (page - 1) * pageSize

  useEffect(() => {
    resultsRef.current?.scrollTo(0, 0)
    setSelectedResultKey(null)
  }, [page, resultScope])

  // Card and table rows have different heights, so keep a view switch at the top.
  useEffect(() => {
    resultsRef.current?.scrollTo(0, 0)
  }, [resultView])

  useEffect(() => {
    setBatchSelection((current) => (current.size === 0 ? current : new Map()))
    if (batchFeedbackTimer.current !== null) {
      window.clearTimeout(batchFeedbackTimer.current)
      batchFeedbackTimer.current = null
    }
    setBatchFeedback(null)
  }, [selectionScope])

  useEffect(() => () => {
    if (batchFeedbackTimer.current !== null) window.clearTimeout(batchFeedbackTimer.current)
  }, [])

  // Keyword table search — suspended while a BLAST session is being shown.
  //
  // The three toolbar filters are sent to the **server** rather than applied here.
  // `ORDER BY score DESC LIMIT n` has nothing to do with source / organism / EC, so
  // truncating first and filtering after yields "whichever of the top n happened to
  // be Swiss-Prot". Measured on `terpene synthase`: 2 rows at limit=600, 3 at 2000,
  // against 1,243 from the server-side predicate.
  useEffect(() => {
    if (blastSession) {
      setPayload(null)
      setLoading(false)
      setError(null)
      return
    }
    const q = query.trim()
    if (!q) {
      setPayload(null)
      setLoading(false)
      setError(null)
      return
    }
    const cached = pages.get(page)
    if (cached && cached.expires > Date.now()) {
      pages.delete(page)
      pages.set(page, cached)
      setPayload(cached.data)
      setLoading(false)
      setError(null)
      return
    }
    // Submitted keywords can run immediately. Debounce only successive changes
    // to the filters on the same query, not pagination, refresh or first load.
    const submitted = JSON.stringify([q, runNonce, pageSize])
    const delay = pages.size === 0 && lastSearch.current === submitted ? SEARCH_DEBOUNCE_MS : 0
    let cancelled = false
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    const timer = window.setTimeout(() => {
      lastSearch.current = submitted
      searchTableEnzymes({
        q, limit: pageSize, offset,
        sourceTypes: searchSet,
        filterSourceTypes: selectedSources,
        filterOrganismNames: selectedOrganisms.map(toRequestOrganism),
        filterEcPrefixes: ecRequestPrefixes,
        signal: controller.signal,
      })
        .then((result) => {
          if (cancelled) return
          if (page > 1 && offset >= result.total) {
            pages.clear()
            setPage(1)
            return
          }
          pages.set(page, { data: result, expires: Date.now() + PAGE_CACHE_TTL })
          if (pages.size > MAX_CACHED_PAGES) pages.delete(pages.keys().next().value!)
          setPayload(result)
          // Freeze the option list from a response that had no organism filter.
          if (selectedOrganisms.length === 0 && result.items.length === result.total) {
            setOrganismPool(countOrganisms(result.items))
            setOrganismPoolScopeKey(organismScopeKey)
          }
        })
        .catch((err) => {
          if (cancelled) return
          setError(err instanceof Error ? err.message : t('Search failed'))
          setPayload(null)
        })
        .finally(() => {
          if (!cancelled) setLoading(false)
        })
    }, delay)
    return () => {
      cancelled = true
      controller.abort()
      window.clearTimeout(timer)
    }
    // `searchSet` 必须在依赖里：换搜索集是要**重搜**的（检索范围变了），
    // 不只是把已有结果重新筛一遍。
    //
    // `*FilterKey` 是三个筛选的**序列化**形式，不是数组本身：数组每次 toggle 都是
    // 新身份，直接用会无谓重查。body 里读的是当次的 `selectedSources` /
    // `selectedOrganisms` / `ecRequestPrefixes`，与这三个 key 一一对应。
  }, [query, runNonce, blastSession, searchSet, sourceFilterKey, organismFilterKey, ecFilterKey, organismScopeKey, pages, page, pageSize, offset])

  // Reuse complete, unfiltered pages. For a restored filter or truncated page
  // request counts only when the dropdown is open, once per query/source/EC.
  const needOrganisms = !blastSession && !error && !!activeQuery && organismPoolScopeKey !== organismScopeKey
  useEffect(() => {
    if (!organismsOpen || !needOrganisms || loading || !payload) return
    const controller = new AbortController()
    setOrganismError(false)
    loadTableOrganisms(activeQuery, searchSet, selectedSources, ecRequestPrefixes, controller.signal)
      .then((counts) => {
        if (controller.signal.aborted) return
        setOrganismPool(Object.entries(counts).map(([name, count]) => [
          name === UNKNOWN_ORGANISM_SENTINEL ? UNKNOWN_ORGANISM_LABEL : name, count,
        ]))
        setOrganismPoolScopeKey(organismScopeKey)
      })
      .catch(() => {
        if (!controller.signal.aborted) setOrganismError(true)
      })
    return () => controller.abort()
  }, [organismsOpen, needOrganisms, loading, payload, activeQuery, searchSet, sourceFilterKey, ecFilterKey, organismScopeKey])

  useEffect(() => {
    setOrganismLimit(ORGANISM_BATCH)
  }, [organismQuery, organismScopeKey, organismsOpen])

  // Fetch the rich per-enzyme rows for the BLAST hits (same aggregation the
  // keyword table filters on), merged with per-hit E-value / alignment metrics.
  useEffect(() => {
    const session = blastSession
    if (!session) {
      setBlastRows(null)
      setBlastRowsError(null)
      setBlastLoading(false)
      return
    }
    let cancelled = false
    setBlastLoading(true)
    setBlastRowsError(null)
    const hits = session.payload.hits
    const ids = hits.map((hit) => hit.enzymeId)
    const mergeHits = (source: TableEnzymeRow[]): DisplayRow[] => {
      const pool = source.slice()
      return hits.map((hit, index) => {
        const poolIndex = pool.findIndex((row) => row.enzymeId === hit.enzymeId)
        const row = poolIndex >= 0 ? pool.splice(poolIndex, 1)[0] : cardFallbackRow(hit)
        return {
          ...row,
          blastHit: {
            rank: index + 1,
            eValue: hit.eValue,
            identity: hit.identity,
            queryCover: hit.queryCover,
            alignmentLength: hit.alignmentLength,
            bitscore: hit.bitscore,
            subjectType: hit.subjectType,
            isoformId: hit.isoformId,
            subjectLength: hit.subjectLength,
          },
        }
      })
    }
    searchTableEnzymesByIds(ids)
      .then((result) => {
        if (cancelled) return
        setBlastRows(mergeHits(result.items))
      })
      .catch((err) => {
        if (cancelled) return
        setBlastRowsError(err instanceof Error ? err.message : t('Could not enrich the BLAST hits.'))
        setBlastRows(mergeHits([]))
      })
      .finally(() => {
        if (!cancelled) setBlastLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [blastSession])

  const baseRows = blastSession ? (blastRows ?? []) : (payload?.items ?? [])

  const organismCounts = useMemo(() => {
    const complete = !blastSession && !!activeQuery && organismPoolScopeKey === organismScopeKey
    const counts = new Map<string, number | null>(complete ? organismPool : countOrganisms(loading ? [] : baseRows))
    // A partial page can identify a species, but cannot establish its full count.
    if (!complete && payload && payload.total > baseRows.length) {
      for (const name of counts.keys()) counts.set(name, null)
    }
    const selected = new Set(selectedOrganisms)
    for (const name of selected) {
      if (!counts.has(name)) counts.set(name, complete ? 0 : null)
    }
    const entries = [...counts.entries()].sort(([a], [b]) => a.localeCompare(b))
    // Keep restored choices reachable even when the list spans hundreds of pages.
    if (entries.length <= ORGANISM_BATCH || !selected.size) return entries
    return [...entries.filter(([name]) => selected.has(name)), ...entries.filter(([name]) => !selected.has(name))]
  }, [blastSession, activeQuery, organismPool, organismPoolScopeKey, organismScopeKey, baseRows, selectedOrganisms, loading, payload])

  const visibleOrganisms = useMemo(() => {
    const needle = organismQuery.trim().toLowerCase()
    if (!needle) return organismCounts
    return organismCounts.filter(([name]) => organismMatches(name, needle)
      || (name === UNKNOWN_ORGANISM_LABEL && t(name).toLowerCase().includes(needle)))
  }, [organismCounts, organismQuery, t])

  const filterCount = [selectedSources.length, selectedOrganisms.length, ecText.trim()].filter(Boolean).length
  const anyFilterActive = filterCount > 0

  /**
   * Data-source filter options. Taken from the backend's own `sourceTypes` list
   * (the only place the enum is defined) with any extra value seen in the rows
   * appended, so the filter can always reach every source that is on screen.
   * The local label map used to list only 2 of the 4 enum values.
   *
   * `baseRows` is no longer the whole domain once a source filter is applied (it is
   * now the server's reply), but that is harmless here: the API enum already covers
   * every value, so nothing drops out of the list.
   */
  const sourceFilterOptions = useMemo(() => {
    const seen = new Set<string>()
    baseRows.forEach((row) => row.sourceTypes.forEach((source) => seen.add(source)))
    return sourceOptions(sourceTypesFromApi, seen)
  }, [baseRows, sourceTypesFromApi])

  const searchSetSet = useMemo(() => new Set(searchSet), [searchSet])
  /** Selected sources the current search set cannot return — a guaranteed-empty
   *  combination. Surfaced as an explanation, never applied silently. */
  const sourcesOutsideSearchSet = useMemo(
    () => (searchSetSet.size === 0 ? [] : selectedSources.filter((source) => !searchSetSet.has(source))),
    [selectedSources, searchSetSet],
  )

  /**
   * Client-side predicate. **BLAST mode only.**
   *
   * In keyword mode the server already applied all three filters, and it is the only
   * authority — re-filtering here would silently drop more rows whenever the two
   * disagree. They can: `enzyme.organism_name` is `utf8mb4_unicode_ci` (case- and
   * accent-insensitive) while `Set.has` is exact, so a row the server counts as a
   * match can fail the check here and the count would come out lower than the rows
   * actually returned, with no visible reason.
   *
   * The BLAST path goes through `/search/table/by-ids`, which takes ids only and
   * carries no filters, so there the predicate is still needed.
   */
  const filteredItems = useMemo(() => {
    const sourceSet = new Set(selectedSources)
    const organismSet = new Set(selectedOrganisms)
    return baseRows.filter((row) => {
      if (selectedSources.length > 0 && !row.sourceTypes.some((source) => sourceSet.has(source))) return false
      if (selectedOrganisms.length > 0 && !organismSet.has(organismOptionKey(row))) return false
      if (!rowMatchesEc(row, ecFilter.invalid ? [] : ecFilter.prefixes)) return false
      return true
    })
  }, [baseRows, selectedSources, selectedOrganisms, ecFilter])

  const displayedRows: DisplayRow[] = blastSession ? filteredItems : (payload?.items ?? [])
  const shownCount = displayedRows.length
  const total = blastMode ? shownCount : payload?.total ?? 0
  const renderedRows = blastMode ? displayedRows.slice(offset, offset + pageSize) : displayedRows
  const visibleIds = renderedRows.slice(0, 20).map(row => row.enzymeId).join(',')
  useEffect(() => {
    if (hidden || loading || blastLoading || requestedFilters || (!blastMode && ecCommitted !== ecText)) {
      onAssistantLibrary(undefined)
      return
    }
    onAssistantLibrary({
      page, total,
      applied: { sources: selectedSources, organisms: selectedOrganisms, ec: ecRequestPrefixes },
      blastOrganisms: blastRows ? [...new Set(blastRows.map(organismOptionKey))] : undefined,
      failed: Boolean(blastMode ? blastRowsError : error),
      filters: [...selectedSources, ...selectedOrganisms, ecCommitted].filter(Boolean).join(', ').slice(0, 500),
      visibleIds: visibleIds ? visibleIds.split(',') : [],
      checked: [...batchSelection.values()].map(row => row.enzymeId),
      checkedCount: batchSelection.size,
    })
  }, [hidden, loading, blastLoading, blastRows, blastRowsError, blastMode, error, requestedFilters, page, total, visibleIds, selectedSources, selectedOrganisms, ecText, ecCommitted, ecRequestPrefixes, batchSelection, onAssistantLibrary])

  useEffect(() => {
    if (!selectedResultKey) return
    const selectionVisible = displayedRows.some((row) => displayRowKey(row) === selectedResultKey)
    if (!selectionVisible) setSelectedResultKey(null)
  }, [displayedRows, selectedResultKey])

  const clearBatchFeedback = () => {
    if (batchFeedbackTimer.current !== null) {
      window.clearTimeout(batchFeedbackTimer.current)
      batchFeedbackTimer.current = null
    }
    setBatchFeedback(null)
  }

  const showBatchFeedback = (message: string) => {
    if (batchFeedbackTimer.current !== null) window.clearTimeout(batchFeedbackTimer.current)
    setBatchFeedback(message)
    batchFeedbackTimer.current = window.setTimeout(() => {
      batchFeedbackTimer.current = null
      setBatchFeedback(null)
    }, 5000)
  }

  const highlightRow = (row: DisplayRow) => {
    const key = displayRowKey(row)
    setSelectedResultKey((current) => (current === key ? null : key))
  }

  const queueRow = (row: DisplayRow) => {
    onToggleQueue(isQueued(row.enzymeId) ? row.enzymeId : displayRowToEntity(row))
  }

  const toggleBatchRow = (row: DisplayRow) => {
    const key = displayRowKey(row)
    clearBatchFeedback()
    setBatchSelection((current) => {
      const next = new Map(current)
      if (next.has(key)) next.delete(key)
      else next.set(key, row)
      return next
    })
  }

  const togglePageSelection = () => {
    const pageRows = renderedRows
    clearBatchFeedback()
    setBatchSelection((current) => {
      const next = new Map(current)
      const allSelected = pageRows.length > 0 && pageRows.every((row) => next.has(displayRowKey(row)))
      pageRows.forEach((row) => {
        const key = displayRowKey(row)
        if (allSelected) next.delete(key)
        else next.set(key, row)
      })
      return next
    })
  }

  const clearBatchSelection = () => {
    clearBatchFeedback()
    setBatchSelection((current) => (current.size === 0 ? current : new Map()))
  }

  const handleBatchAdd = () => {
    const unique = new Map<string, DisplayRow>()
    batchSelection.forEach((row) => {
      if (!unique.has(row.enzymeId)) unique.set(row.enzymeId, row)
    })
    if (unique.size === 0) return
    let added = 0
    let existing = 0
    const entries: Entity[] = []
    unique.forEach((row, enzymeId) => {
      if (isQueued(enzymeId)) {
        existing += 1
        return
      }
      added += 1
      entries.push(displayRowToEntity(row))
    })
    setBatchUndo(entries.length > 0 ? onQueueMany(entries) : undefined)
    if (added === 0) showBatchFeedback(t('All {count} selected items are already in the download list', { count: existing }))
    else if (existing > 0) showBatchFeedback(t('Added {count} to the download list ({existing} already in the list)', { count: added, existing }))
    else showBatchFeedback(t('Added {count} to the download list', { count: added }))
  }

  const allPageSelected = renderedRows.length > 0 && renderedRows.every((row) => batchSelection.has(displayRowKey(row)))

  const resetFilters = () => {
    setSelectedSources([])
    setSelectedOrganisms([])
    setOrganismQuery('')
    setEcText('')
    setEcCommitted('')
  }

  const submitSearch = (text: string) => {
    const trimmed = text.trim()
    setShowCandidates(false)
    setDraft(trimmed)
    if (trimmed === activeQuery) {
      // Same query → a new result set is not coming; keep the filters.
      setRunNonce((nonce) => nonce + 1)
    } else {
      // A new query is a new result set, so the filters go with the old one.
      //
      // This has to happen **in the handler**, not in `useEffect(..., [query])`:
      // an effect's setState lands in the *next* commit, so the fetch effect in
      // this commit would first fire a full (~10s) request with the new query and
      // the old filters, and only then the corrected one. A handler's setState is
      // batched into this same commit — one request.
      resetFilters()
      setQuery(trimmed)
    }
  }

  /** Search-box submit: leaving the BLAST session falls back to keyword mode. */
  const submitKeywordSearch = (text: string) => {
    if (blastSession) {
      onExitBlast()
      submitSearch(text)
      return
    }
    submitSearch(text)
  }

  const toggleOrganism = (organism: string) => {
    setSelectedOrganisms((current) => (current.includes(organism) ? current.filter((item) => item !== organism) : [...current, organism]))
  }

  const hasQuery = activeQuery.length > 0
  const showBatchBar = batchSelection.size > 0 || (total > 1 && !loading && !blastLoading && !error)
  const activeFilters = [
    ...selectedSources.map(source => ({
      key: 'source:' + source,
      label: t(sourceLabel(source)),
      remove: () => setSelectedSources(current => current.filter(item => item !== source)),
    })),
    ...selectedOrganisms.map(name => ({
      key: 'organism:' + name,
      label: t('Organism') + ' · ' + (name === UNKNOWN_ORGANISM_LABEL ? t(name) : organismLabel(name, lang)),
      remove: () => toggleOrganism(name),
    })),
    ...(ecText.trim() ? [{
      key: 'ec',
      label: (ecFilter.invalid ? (lang === 'zh' ? '无效 EC' : 'Invalid EC') : 'EC') + ' · ' + ecText.trim(),
      remove: () => { setEcText(''); setEcCommitted('') },
    }] : []),
  ]

  // One result card, shared by the keyword and BLAST branches. A BLAST row adds
  // its E-value (and rank / isoform / alignment stats) so the hit is traceable.
  const renderRowCard = (row: DisplayRow) => {
    const queued = isQueued(row.enzymeId)
    const ecs = presentEcNumbers(row)
    const hit = row.blastHit
    const resultKey = displayRowKey(row)
    const selected = selectedResultKey === resultKey
    return (
      <article
        key={resultKey}
        className={`search-table-card ${hit ? 'has-blast-hit' : ''} ${selected ? 'selected' : ''}`}
        onClick={event => {
          if ((event.target as Element).closest('button, a, input, label')) return
          highlightRow(row)
        }}
        onDoubleClick={event => {
          if ((event.target as Element).closest('button, a, input, label')) return
          onOpenEnzyme(row.enzymeId)
        }}
        aria-current={selected ? 'true' : undefined}
      >
        <div className="search-table-card-head">
          <div className="search-table-card-titles">
            <h3>
              <button
                type="button"
                className="search-table-card-title-link"
                onClick={() => onOpenEnzyme(row.enzymeId)}
                title={row.primaryName}
              >
                {row.primaryName}
              </button>
            </h3>
            <p title={row.organismName || undefined}>{row.organismName ? <OrganismName name={row.organismName} lang={lang} /> : t('Unknown organism')}</p>
          </div>
          <button
            type="button"
            className={`search-table-card-check ${queued ? 'checked' : ''}`}
            onClick={() => queueRow(row)}
            aria-pressed={queued}
            title={t(queued ? 'Remove from download list' : 'Add to download list')}
          >
            {queued ? <Check size={16} /> : <ListPlus size={16} />}
            <span>{t(queued ? 'Queued' : 'Add to list')}</span>
          </button>
        </div>

        {hit && (
          <div className="blast-table-hit">
            <span className="blast-table-rank">#{hit.rank}</span>
            <span className={`blast-subject-tag ${hit.subjectType}`}>
              {hit.subjectType === 'isoform' ? `isoform ${hit.isoformId} · ${hit.subjectLength} aa` : 'canonical'}
            </span>
            <span className="blast-table-evalue" title={t("BLAST E-value")}>E-value {formatEValue(hit.eValue)}</span>
            <span className="blast-table-align">
              {hit.identity.toFixed(1)}% identity · {hit.queryCover.toFixed(0)}% query cover · score {hit.bitscore.toFixed(1)}
            </span>
          </div>
        )}

        <div className="search-table-card-id">
          <div>
            <small>{t("UniProt entry")}</small>
            <strong>{row.uniprotId || row.enzymeId}</strong>
          </div>
        </div>

        <div className="search-table-ec-panel">
          <div className="search-table-ec-caption">{t("Catalyses (EC)")}</div>
          {ecs.length > 0 ? (
            <div className="search-table-ec-chips" title={ecs.join(', ')}>
              {ecs.slice(0, 3).map((ec) => (
                <span key={ec} className="search-table-ec-chip">{ec}</span>
              ))}
              {ecs.length > 3 && <span className="search-table-ec-more">+{ecs.length - 3}</span>}
            </div>
          ) : (
            <span className="search-table-ec-na">{t("Not annotated")}</span>
          )}
        </div>

        <div className="search-table-card-foot">
          <span className="search-table-card-meta">
            {row.sourceTypes.length > 0 && row.sourceTypes.map((source) => <span key={source} className={`search-table-source-tag ${source}`}>{t(sourceLabel(source))}</span>)}
            {row.reactionCount > 0 && <span className="search-table-reaction-count">{t(row.reactionCount === 1 ? '1 reaction' : '{count} reactions', { count: row.reactionCount })}</span>}
          </span>
          <div className="search-table-card-actions">
            <button type="button" className="record-compare-toggle"
              aria-pressed={batchSelection.has(resultKey)}
              onClick={() => toggleBatchRow(row)}>
              {batchSelection.has(resultKey) ? t('Selected for comparison') : t('Add to comparison')}
            </button>
            <button type="button" className="search-table-open-link" onClick={() => onOpenEnzyme(row.enzymeId)}>
              {t('Open detail')} <ArrowUpRight size={13} />
            </button>
          </div>
        </div>
      </article>
    )
  }

  const pageStyle = { ['--graph-band-bottom' as string]: `${searchBandHeight}px` } as CSSProperties

  return (
    <div className={`home-map-page search-table-page${hidden ? ' map-hidden' : ''}`} style={pageStyle}>
      <section className="search-table-stage">
        <header className="graph-top-nav page-toolbar home-search-header">
          <div ref={searchBandRef} className="home-search-band">
            <SearchConsole mode="enzyme" onOpenTool={onOpenTool}
              onModeChange={mode => { if (mode === 'pathway') onOpenPathwaySearch() }}
              views={<>
                <ResultViewSwitch view={resultView} onGraph={() => {
                  if (blastSession) onOpenBlastMap()
                  else onOpenGraph(query.trim())
                }} />
                {!hidden && <AssistantTrigger onOpen={onOpenAssistant} />}
              </>}>
              <div className="home-search-field search-table-search-bar"
                onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setShowCandidates(false) }}>
                <input
                  className="home-search-input"
                  onFocus={() => setShowCandidates(true)}
                  value={draft}
                  onChange={(event) => { setDraft(event.target.value); setShowCandidates(true) }}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing || event.keyCode === 229) return
                    if (event.key === 'Escape') setShowCandidates(false)
                    if (event.key === 'Enter') submitKeywordSearch(draft)
                  }}
                  placeholder={lang === 'zh' ? '酶名、化合物、物种或编号' : 'Name or ID'}
                  aria-label={t("Search the enzyme library")}
                />
                {showCandidates && candidates.length > 0 && (
                  <div className="home-search-suggestions">
                    <div className="home-search-result-list">
                      {candidates.map(item => <button key={item.compoundId} type="button"
                        onClick={() => submitKeywordSearch(item.compoundId)}>
                        <span><strong>{displayName(item.name, 'zh', false, item.compoundId)}</strong><small>{item.compoundId}</small></span>
                      </button>)}
                    </div>
                  </div>
                )}
                <button className="search-filter-trigger" type="button" popoverTarget="table-filters"
                  title={t('Filters')} aria-label={anyFilterActive ? `${t('Filters')} (${filterCount})` : t('Filters')}>
                  <SlidersHorizontal size={16} />
                  <span>{t('Filters')}</span>
                  {anyFilterActive && <strong>{ecFilter.invalid ? '!' : filterCount}</strong>}
                </button>
                <button className="home-search-go" type="button" onClick={() => submitKeywordSearch(draft)} title={t("Search")} aria-label={t("Search")}>
                  <Search size={17} />
                  <span>{t("Search")}</span>
                </button>
              </div>
            </SearchConsole>
          </div>
        </header>

        <div className="search-table-body">
          <section id="table-filters" popover="auto" className="search-table-filter" aria-label={t("Result filters")}>
            <details name="table-filters" className="search-table-filter-dropdown">
              <summary>
                <span>{t("Result source")}</span>
                <small>{selectedSources.map((source) => t(sourceLabel(source))).join(', ') || t('All')}</small>
              </summary>
              <div className="search-table-filter-popover">
              <div className="search-table-source-row">
                {sourceFilterOptions.map((value) => {
                  const label = t(sourceLabel(value))
                  const active = selectedSources.includes(value)
                  // Prevent a combination that cannot return anything: with a search
                  // set in force, a source outside it intersects to zero rows. An
                  // already-active chip stays clickable so it can be removed.
                  const disabled = !active && searchSetSet.size > 0 && !searchSetSet.has(value)
                  return (
                    <button
                      key={value}
                      type="button"
                      disabled={disabled}
                      aria-pressed={active}
                      className={`search-table-chip ${active ? 'on' : ''}`}
                      onClick={() => setSelectedSources((current) => (current.includes(value) ? current.filter((item) => item !== value) : [...current, value]))}
                      title={disabled
                        ? `${t('Outside search scope')} (${searchSet.map((source) => t(sourceLabel(source))).join(', ')})`
                        : t(active ? 'Remove {name}' : 'Filter by {name}', { name: label })}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>
              {sourcesOutsideSearchSet.length > 0 && (
                // Reachable by changing the search set after picking a source. Say why
                // the list is empty and offer the fix — do not silently edit a filter
                // the user set on a different control.
                <p className="search-table-filter-conflict">
                  <span>
                    {t('Outside search scope')} · {sourcesOutsideSearchSet.map(sourceLabel).join(', ')}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedSources((current) => current.filter((source) => searchSetSet.has(source)))}
                  >
                    {t("Clear source filter")}
                  </button>
                </p>
              )}
              </div>
            </details>

            <details name="table-filters" className="search-table-filter-dropdown" onToggle={(event) => {
              setOrganismsOpen(event.currentTarget.open)
              if (!event.currentTarget.open) setOrganismError(false)
            }}>
              <summary>
                <span>{t("Organism")}</span>
                <small>{selectedOrganisms.length ? lang === 'zh' ? `已选 ${selectedOrganisms.length} 项` : `${selectedOrganisms.length} selected` : t('All')}</small>
              </summary>
              <div className="search-table-filter-popover">
              <div className="search-table-org-search">
                <Search size={13} />
                <input aria-label={t("Search organisms…")} value={organismQuery} onChange={(event) => setOrganismQuery(event.target.value)} placeholder={t("Search organisms…")} />
                {organismQuery && (
                  <button type="button" onClick={() => setOrganismQuery('')} title={t("Clear organism search")}>
                    <X size={12} />
                  </button>
                )}
              </div>
              {organismsOpen && needOrganisms && <div className="search-table-org-status" role="status">
                {organismError ? t('Showing available counts. Reopen to retry.') : t('Loading organism counts…')}
              </div>}
              <div className="search-table-org-list">
                {visibleOrganisms.length > 0 ? (
                  visibleOrganisms.slice(0, organismLimit).map(([organism, count]) => {
                    const checked = selectedOrganisms.includes(organism)
                    return (
                      <button key={organism} type="button" aria-pressed={checked} className={`search-table-org-item ${checked ? 'is-checked' : ''}`} onClick={() => toggleOrganism(organism)} title={t(checked ? 'Remove {name}' : 'Filter by {name}', { name: organism })}>
                        <span className={`search-table-check ${checked ? 'checked' : ''}`}>{checked && <Check size={11} />}</span>
                        <span className="search-table-org-name">{organism === UNKNOWN_ORGANISM_LABEL ? t(organism) : organismLabel(organism, lang)}</span>
                        <span className="search-table-org-count">{count ?? '—'}</span>
                      </button>
                    )
                  })
                ) : (
                  !needOrganisms && !error && <div className="search-table-filter-empty">{t('No matching organisms.')}</div>
                )}
                {visibleOrganisms.length > organismLimit && (
                  <button type="button" className="search-table-chip" onClick={() => setOrganismLimit((n) => n + ORGANISM_BATCH)}>
                    {t('Show more organisms')} ({visibleOrganisms.length - organismLimit})
                  </button>
                )}
              </div>
              </div>
            </details>

            <details name="table-filters" className="search-table-filter-dropdown search-table-ec-group">
              <summary>
                <span>{t("EC number")}</span>
                <small>{ecFilter.invalid ? t('Invalid EC number') : ecFilter.prefixes.length === 0 ? t('All') : ecFilter.prefixes.map((parts) => parts.join('.')).join(', ')}</small>
              </summary>
              <div className="search-table-filter-popover">
              <input
                className={`search-table-ec-input ${ecFilter.invalid ? 'invalid' : ''}`}
                aria-invalid={!!ecFilter.invalid}
                value={ecText}
                onChange={(event) => setEcText(event.target.value)}
                placeholder={t("e.g. 4.2.3, 1.14.13.100")}
                aria-label={t("EC number prefix filter")}
              />
              <p className="search-table-ec-hint">{t('Enter an EC number or prefix, such as 4.2.3. Separate multiple values with commas.')}</p>
              {ecFilter.invalid && <p className="search-table-ec-error" role="alert">“{ecFilter.invalid}” · {t('Use one to four groups of digits separated by dots. EC filtering is paused.')}</p>}
              </div>
            </details>

            <button className="search-table-reset" type="button" onClick={resetFilters} disabled={!anyFilterActive}>
              <X size={13} />
              {t("Reset filters")}
            </button>
          </section>

          <div className="search-table-main">
            {(blastMode || hasQuery) && (
              <div className="search-table-summary">
                {blastMode ? (
                  <>
                    <div className="search-table-summary-query">
                      <span>{t("BLAST hits")}</span>
                    </div>
                    <div className="search-table-summary-tools">
                      <div className="search-table-result-count" role="status">
                        {blastLoading && blastRows === null ? (
                          <>
                            <NodeLinkSpin size="xs" />
                            {t('Enriching BLAST hits with reaction rows…')}
                          </>
                        ) : (
                          <>
                            <strong>{shownCount}</strong>
                            {blastHitTotal > 0 && shownCount < blastHitTotal ? ` of ${blastHitTotal}` : ''} hit{shownCount === 1 ? '' : 's'}
                          </>
                        )}
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="search-table-summary-query">
                      <span>{t("Results for")}</span>
                      <strong>“{activeQuery}”</strong>
                    </div>
                    <div className="search-table-summary-tools">
                      <div className="search-table-result-count" role="status">
                        {loading ? (
                          <><NodeLinkSpin size="xs" />{t('Searching the library…')}</>
                        ) : payload && (
                          <>
                            <strong>{total}</strong> {lang === 'zh' ? '条酶记录' : total === 1 ? 'enzyme result' : 'enzyme results'}
                          </>
                        )}
                      </div>
                    </div>
                  </>
                )}
                {activeFilters.length > 0 && (
                  <div className="search-active-filters" role="group" aria-label={lang === 'zh' ? '已选筛选条件' : 'Active filters'}>
                    {activeFilters.map(({ key, label, remove }) => (
                      <button key={key} type="button" onClick={remove} title={label}
                        aria-label={t('Remove {name}', { name: label })}>
                        <span>{label}</span><X size={14} aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {comparing && !hidden && batchSelection.size >= 2 && (
              <RecordComparison rows={[...batchSelection.values()]} onClose={() => setComparing(false)} />
            )}
            {showBatchBar && resultView === 'cards' && (
              <div className="search-table-batch-slot is-cards">
                {batchSelection.size > 0 ? (
                  <div className="record-compare-bar search-table-batch-actions">
                    <span>{t('Selected {count}', { count: batchSelection.size })}</span>
                    <button type="button" onClick={clearBatchSelection}>{t('Clear selection')}</button>
                    <button type="button" className="search-table-batch-add" disabled={batchSelection.size < 2}
                      onClick={() => setComparing(true)}>{t('Compare records')}</button>
                  </div>
                ) : (
                  <span className="search-table-batch-hint">{t('Use Add to comparison on cards to select records for a side-by-side comparison.')}</span>
                )}
              </div>
            )}
            {showBatchBar && resultView === 'table' && (
              <div className="search-table-batch-slot">
                {batchSelection.size > 0 ? (
                  <BatchSelectionBar
                    onCompare={() => setComparing(true)}
                    count={batchSelection.size}
                    allPageSelected={allPageSelected}
                    pageEmpty={renderedRows.length === 0}
                    onTogglePage={togglePageSelection}
                    onClear={clearBatchSelection}
                    onAdd={handleBatchAdd}
                    feedback={batchFeedback}
                    onUndo={batchFeedback && queueAction && queueAction === batchUndo ? () => {
                      setBatchFeedback(null)
                      queueAction.onClick()
                    } : undefined}
                  />
                ) : (
                  <span className="search-table-batch-hint">{t('Tick rows to compare them or add them to the download list in one go.')}</span>
                )}
              </div>
            )}

            <div className="search-table-scroll" ref={resultsRef}>
              {blastMode ? (
                <>
                  {blastPayload && (
                    <div className="blast-results-context">
                      <div className="blast-results-context-copy">
                        <strong>{t('BLAST results — {hits} hits from a {length} aa query', { hits: blastHitTotal, length: blastPayload.queryLength })}</strong>
                        <span>{t('Threshold E-value ≤ {threshold} · {subjects} subjects searched · ranked by E-value', { threshold: blastThresholdLabel(blastPayload.threshold), subjects: blastPayload.searchedSubjects })}</span>
                      </div>
                      <div className="blast-results-context-actions">
                        <button className="blast-results-context-map" type="button" onClick={onOpenBlastMap} title={t("Show the hit enzymes as a scope subgraph on the map")}>
                          {t("View on map")} <ArrowUpRight size={14} />
                        </button>
                        <button className="blast-results-context-exit" type="button" onClick={onExitBlast} title={t("Back to plain keyword library results")}>
                          <X size={13} />
                          {t("Exit BLAST results")}
                        </button>
                      </div>
                    </div>
                  )}

                  {blastRowsError && (
                    <div className="search-table-feedback blast-enrich-note">
                      <X size={15} />
                      {t(blastRowsError)} {t('Showing per-hit cards.')}
                    </div>
                  )}

                  {blastRows && blastRows.length === 0 && (
                    <div className="search-table-no-results">
                      <h3>{t("No BLAST hits")}</h3>
                      <p>{t("The alignment returned no significant hits above the chosen threshold.")}</p>
                    </div>
                  )}

                  {blastRows && blastRows.length > 0 && shownCount === 0 && (
                    <div className="search-table-no-results">
                      <h3>{t("No enzymes match the current filters")}</h3>
                      <button type="button" onClick={resetFilters}>{t("Reset filters")}</button>
                    </div>
                  )}

                </>
              ) : !hasQuery ? (
                <div className="search-table-empty-state">
                  <div className="search-table-empty-icon">
                    <Search size={26} />
                  </div>
                  <h2>{t("Search the enzyme library")}</h2>
                  <p>{t('Enter a compound name, enzyme name, UniProt accession or EC number and press Enter.')}</p>
                </div>
              ) : (
                <>
                  {error && !loading && (
                    <div className="search-table-feedback error-state">
                      <X size={18} />
                      {t(error)}
                    </div>
                  )}

                  {!loading && payload && shownCount === 0 && (
                    <div className="search-table-no-results">
                      {anyFilterActive ? (
                        // With server-side filtering a zero-row reply means the filters
                        // excluded everything. We cannot tell that apart from "the term
                        // itself matches nothing" without a second query, and "no rows
                        // match the current filters" is true either way — so say the
                        // actionable thing and offer the undo.
                        <>
                          <h3>{t("No enzymes match the current filters")}</h3>
                          <p>{sourcesOutsideSearchSet.length
                            ? `${t('Outside search scope')} · ${sourcesOutsideSearchSet.map(sourceLabel).join(', ')}`
                            : t('Try removing a filter.')}</p>
                          <button type="button" onClick={resetFilters}>{t("Reset filters")}</button>
                        </>
                      ) : (
                        <>
                          <h3>{t("No matching enzymes")}</h3>
                          <p>“{activeQuery}” · {t('Try a different name, UniProt accession or EC number.')}</p>
                        </>
                      )}
                    </div>
                  )}

                </>
              )}
              {renderedRows.length > 0 && (blastMode || hasQuery) && (
                resultView === 'table' ? (
                  <SearchResultsTable
                    rows={renderedRows}
                    blastMode={blastMode}
                    loading={loading}
                    highlightedKey={selectedResultKey}
                    onHighlightRow={highlightRow}
                    batchSelection={batchSelection}
                    onToggleBatchRow={toggleBatchRow}
                    onTogglePageSelection={togglePageSelection}
                    onOpenEnzyme={onOpenEnzyme}
                    onQueueRow={queueRow}
                    isQueued={isQueued}
                  />
                ) : (
                  <div className={`search-table-card-grid ${loading ? 'is-stale' : ''}`} inert={loading}>
                    {renderedRows.map(renderRowCard)}
                  </div>
                )
              )}
            </div>
          </div>
          {total > 1 && (blastMode ? !!blastRows : hasQuery && !!payload) && (
            <ResultPagination
              page={page} pageSize={pageSize} total={total} busy={loading || blastLoading}
              onPage={setPage} onSize={setPageSize}
            />
          )}
        </div>
      </section>

    </div>
  )
}
