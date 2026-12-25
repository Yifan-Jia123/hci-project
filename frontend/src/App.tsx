import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { entities, filterOptions, graphEdges, graphNodes } from './data'
import type { AssistantGraph, AssistantLibrary, BlastPayload, BlastSession } from './api'
import { SearchToolPanel, type SearchToolRequest } from './components/SearchConsole'
import { BlastDrawer } from './components/BlastDrawer'
import { GlobalNav } from './components/GlobalNav'
import { AtlasTour, DrawerGuide } from './components/AtlasTour'
import type { HelpDestination, ToolGuide, TourTarget } from './lib/assistantHelp'
import { useFeedback, type FeedbackNotice } from './components/OperationFeedback'
import { StructureSearchDrawer } from './components/StructureSearchDrawer'
import { DatabaseAssistant } from './components/DatabaseAssistant'
import type { PathCommand, PathResult, PathTask } from './lib/assistantPathway'
import type { LibraryFilters } from './lib/assistantSearch'
import { useLang, useT } from './lib/i18n'
import { GraphLoaderFallback } from './components/GraphLoader'
import { DownloadsPage } from './pages/DownloadsPage'
import { rowToEntity, SearchResultsPage } from './pages/SearchResultsPage'
import { searchTableEnzymesByIds } from './api'
import { getExternalRecordUrl, isExportableKind, looksLikeProteinSequence, matchesFilters } from './lib/entities'
import type { FilterState, SearchKind, View } from './lib/entities'
import type { Entity } from './types'
import { isBlastSession, isEntity, isRecord, isString, isStringArray, useCachedState } from './lib/browserCache'
import { routeUrl, useAppRoute } from './lib/routes'
import { useTheme } from './lib/theme'
import { useWorkspace } from './lib/workspace'
import type { AppRoute, MapSearchRoute } from './lib/routes'

const HomePage = lazy(() => import('./pages/HomePage').then(({ HomePage }) => ({ default: HomePage })))
const EnzymeDetailView = lazy(() => import('./graphExperience').then(({ EnzymeDetailView }) => ({ default: EnzymeDetailView })))

const fallbackEntities = new Map(entities.map(entry => [entry.id, entry]))
const getEntity = (id: string) => fallbackEntities.get(id)
type QueueEntry = string | Entity
type QueueSnapshot = { ids: string[]; entities: Record<string, Entity> }

function App() {
  const { lang } = useLang()
  const t = useT()
  const notify = useFeedback()
  const [queueAction, setQueueAction] = useState<FeedbackNotice['action']>()
  useEffect(() => {
    const handleQueueHistoryShortcut = (event: KeyboardEvent) => {
      if (!queueAction || event.defaultPrevented || event.isComposing || event.repeat || event.altKey) return
      if (!event.ctrlKey && !event.metaKey) return
      const key = event.key.toLowerCase()
      const undo = key === 'z' && !event.shiftKey
      const redo = (key === 'z' && event.shiftKey) || (key === 'y' && event.ctrlKey && !event.shiftKey)
      if (queueAction.label === 'Undo' ? !undo : !redo) return
      const target = event.target
      if (
        (target instanceof HTMLInputElement && !['checkbox', 'radio', 'button'].includes(target.type))
        || target instanceof HTMLTextAreaElement
        || target instanceof HTMLSelectElement
        || (target instanceof HTMLElement && target.isContentEditable)
        || (target instanceof Element && target.closest('[role="textbox"], .ketcher-root'))
      ) return
      event.preventDefault()
      queueAction.onClick()
    }
    document.addEventListener('keydown', handleQueueHistoryShortcut)
    return () => document.removeEventListener('keydown', handleQueueHistoryShortcut)
  }, [queueAction])
  const { route, navigate, goBack } = useAppRoute()
  const view = route.view
  const { theme, setTheme } = useTheme()
  // Skip the graph on direct table/detail visits. After first use keep it mounted
  // across navigation so Back restores the camera, selections and active scope.
  const [visitedMap, setVisitedMap] = useState(view === 'home')
  useEffect(() => {
    if (view === 'home') setVisitedMap(true)
  }, [view])
  const [tourOrigin, setTourOrigin] = useState<AppRoute | null>(null)
  const [lastLibrary, setLastLibrary] = useState<AppRoute | null>(null)
  // Keep pagination, filters and checked rows when inspecting the same search on the map.
  const sameResults = view === 'home' && lastLibrary && (lastLibrary.blast
    ? !route.mapSearch
    : route.mapSearch?.mode !== 'pathway' && (route.mapSearch?.query ?? '') === (lastLibrary.query ?? ''))
  const library = view === 'search' ? route : view === 'enzyme' || sameResults || tourOrigin?.view === 'enzyme' ? lastLibrary
    : view === 'home' && tourOrigin?.view === 'search' ? tourOrigin : null
  useEffect(() => {
    if (route.view !== 'enzyme' && !sameResults && !tourOrigin) setLastLibrary(route.view === 'search' ? route : null)
  }, [route, sameResults, tourOrigin])
  const [cachedQuery, setQuery] = useCachedState('query', '', isString)
  const query = view === 'search' ? route.query ?? '' : cachedQuery
  const [searchKind, setSearchKind] = useCachedState<SearchKind>('searchKind', 'all', (value): value is SearchKind => isString(value) && ['all', 'compound', 'enzyme', 'reaction', 'pathway'].includes(value))
  const selectedId = route.enzymeId ?? null
  const enzymeRoute = view === 'enzyme' ? route : view === 'home' && tourOrigin?.view === 'enzyme' ? tourOrigin : null
  const [selectedSpecies, setSelectedSpecies] = useCachedState('species', filterOptions.species[0], isString)
  const [selectedClass, setSelectedClass] = useCachedState('compoundClass', filterOptions.classes[0], isString)
  const [selectedFamily, setSelectedFamily] = useCachedState('enzymeFamily', filterOptions.families[0], isString)
  const [downloadedIds, setDownloadedIds] = useCachedState<string[]>('downloadedIds', [], isStringArray)
  const [queuedEntitiesById, setQueuedEntitiesById] = useCachedState<Record<string, Entity>>('queuedEntities', {}, (value): value is Record<string, Entity> => isRecord(value) && Object.entries(value).every(([id, entity]) => isEntity(entity) && entity.id === id))
  /**
   * 首页地图现在是**常驻**的（离开首页只隐藏、不卸载），所以它内部的 scope/通路
   * 现场不会自己消失 —— `resetHome` 想清干净就必须显式通知它一次。
   * 递增值；地图侧靠比对 nonce 只执行一次。
   */
  const [mapResetNonce, setMapResetNonce] = useState(0)
  /**
   * 地图检索的「再来一次」计数器。URL 决定**跑什么**，它决定**何时再跑一遍**：
   * 同一个词连按两次回车时目标 URL 与当前地址一模一样，`navigate` 会提前 return，
   * 光比对规格发现不了第二次提交。
   */
  const [mapSearchNonce, setMapSearchNonce] = useState(0)
  const [savedPathway, setSavedPathway] = useState<{ spec: MapSearchRoute; nonce: number } | null>(null)
  const [searchTool, setSearchTool] = useState<SearchToolRequest | null>(null)
  const blastOpen = searchTool?.tool === 'blast'
  const structureOpen = searchTool?.tool === 'structure'
  const [structureVisited, setStructureVisited] = useState(false)
  const [assistantOpen, setAssistantOpen] = useState(false)
  const [preferDock, setPreferDock] = useCachedState('assistant.docked', false, (v): v is boolean => typeof v === 'boolean')
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth)
  useEffect(() => {
    const resize = () => setViewportWidth(window.innerWidth)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  const dockLimit = Math.min(560, viewportWidth - 780)
  const docked = preferDock && dockLimit >= 320 && assistantOpen && !blastOpen && !structureOpen
  const [pathTask, setPathTask] = useState<PathTask | null>(null)
  const [mainGraph, setMainGraph] = useState<AssistantGraph>({})
  const [assistantLibrary, setAssistantLibrary] = useState<AssistantLibrary>()
  const [requestedFilters, setRequestedFilters] = useState<LibraryFilters>()
  const [temporaryGraph, setTemporaryGraph] = useState<AssistantGraph>({})
  const [tourRequest, setTourRequest] = useState(0)
  const [tourStart, setTourStart] = useState<TourTarget>()
  const [assistantTool, setAssistantTool] = useState<{ tool: ToolGuide; guided: boolean }>()
  const [dialogRequest, setDialogRequest] = useState<{ name: 'workspace' | 'shortcuts' }>()
  useEffect(() => {
    if (!blastOpen && !structureOpen && assistantTool) {
      setAssistantTool(undefined)
      setAssistantOpen(true)
    }
  }, [blastOpen, structureOpen, assistantTool])
  useEffect(() => {
    if (view !== 'home' || blastOpen || structureOpen || assistantOpen) {
      if (tourStart && view === tourOrigin?.view && !blastOpen && !structureOpen) setAssistantOpen(true)
      setTourStart(undefined)
      setTourRequest(0)
      setTourOrigin(null)
    }
  }, [view, blastOpen, structureOpen, assistantOpen, tourStart, tourOrigin])

  const startTour = (target?: TourTarget) => {
    setTourStart(target)
    setAssistantOpen(false)
    if (view !== 'home') {
      setTourOrigin(route)
      navigate({ view: 'home' })
    }
    setTourRequest(current => current + 1)
  }

  const exitTour = () => {
    if (tourOrigin) {
      if (!goBack()) navigate(tourOrigin, true)
    } else {
      setTourRequest(0)
      if (tourStart) setAssistantOpen(true)
    }
  }

  // Ctrl/⌘ + 1/2/3 switch result view from anywhere, mirroring the view menu.
  const { update: updateWorkspace } = useWorkspace()
  /** Last completed BLAST run, shown through the keyword-search table/map result views. */
  const [blastSession, setBlastSession] = useCachedState<BlastSession | null>('blastSession', null, isBlastSession)
  /** One-shot hand-off telling the home map to scope itself to the active BLAST session. */
  const [autoBlastScope, setAutoBlastScope] = useState<{ sessionId: number; nonce: number } | null>(null)
  /**
   * 搜索集（search set）：**检索范围**，不是显示筛选。空数组 = 全部 ——
   * 沿用全仓库「空数组即不过滤」的约定（没有 `all` 哨兵值）。
   *
   * 它管的是取数，不管下载 —— 下载路径一行都不看这个值。
   */
  const [searchSet, setSearchSet] = useCachedState<string[]>('searchSet', [], isStringArray)

  useEffect(() => {
    setSearchTool(null)
    if (route.view === 'search') setQuery(route.query ?? '')
  }, [route, setQuery])

  // Only toolbar menus float above the page. Leave inline record details open.
  useEffect(() => {
    const menuSelector = 'details.global-nav-menu[open], details[name="table-filters"][open]'
    const dismissOutside = (event: Event) => {
      const target = event.target
      if (!(target instanceof Node)) return
      document.querySelectorAll<HTMLDetailsElement>(menuSelector).forEach(menu => {
        // Named details switch on click. Closing a sibling on pointerdown or
        // focusin moves the next summary out from under the pointer.
        const group = menu.closest('#table-filters') ?? menu
        if (!group.contains(target)) menu.open = false
      })
    }
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return
      const menu = document.querySelector<HTMLDetailsElement>(menuSelector)
      if (!menu) return
      menu.open = false
      menu.querySelector('summary')?.focus()
    }
    document.addEventListener('pointerdown', dismissOutside)
    document.addEventListener('focusin', dismissOutside)
    document.addEventListener('keydown', dismissOnEscape)
    return () => {
      document.removeEventListener('pointerdown', dismissOutside)
      document.removeEventListener('focusin', dismissOutside)
      document.removeEventListener('keydown', dismissOnEscape)
    }
  }, [])

  // HomePage requests the actual graph. The old 60-node sample was unused by
  // the map, search and detail views. Queue entries carry their own data.
  const filters = { query, searchKind, species: selectedSpecies, compoundClass: selectedClass, enzymeFamily: selectedFamily }
  const selected = selectedId ? getEntity(selectedId) : undefined
  const downloadedItems = useMemo(
    () => downloadedIds.map((id) => queuedEntitiesById[id] || getEntity(id)).filter((entity): entity is Entity => Boolean(entity)),
    [downloadedIds, queuedEntitiesById],
  )
  const queuedIds = useMemo(() => new Set(downloadedIds), [downloadedIds])

  // Keep just the last change. Both snapshots share unchanged entity objects.
  const changeQueue = (after: QueueSnapshot, notice: FeedbackNotice, inverseNotice: FeedbackNotice, inline = false) => {
    const before = { ids: downloadedIds, entities: queuedEntitiesById }
    const apply = (snapshot: QueueSnapshot) => {
      setDownloadedIds(snapshot.ids)
      setQueuedEntitiesById(snapshot.entities)
    }
    const undo = {
      label: 'Undo',
      onClick: () => {
        apply(before)
        setQueueAction(redo)
        notify({ ...inverseNotice, action: redo })
      },
    }
    const redo = {
      label: 'Redo',
      onClick: () => {
        apply(after)
        setQueueAction(undo)
        notify({ ...notice, action: undo })
      },
    }
    apply(after)
    setQueueAction(undo)
    notify(inline ? null : { ...notice, action: undo })
    return undo
  }

  const visibleNodeIds = useMemo(
    () =>
      new Set(
        graphNodes
          .filter((node) => matchesFilters(getEntity(node.id), filters, filterOptions))
          .map((node) => node.id),
      ),
    [filters],
  )

  const queueCount = downloadedItems.length
  const visibleNodeCount = visibleNodeIds.size
  const visibleEdgeCount = graphEdges.filter((edge) => visibleNodeIds.has(edge.source) && visibleNodeIds.has(edge.target)).length

  const removeFromQueue = (target: string | string[], category?: 'enzyme' | 'pathway') => {
    const ids = new Set((typeof target === 'string' ? [target] : target).filter(id => queuedIds.has(id)))
    if (!ids.size) return
    const entities = { ...queuedEntitiesById }
    ids.forEach(id => { delete entities[id] })
    const next = { ids: downloadedIds.filter(id => !ids.has(id)), entities }
    if (category) {
      const cleared = { message: category === 'enzyme' ? 'Cleared enzyme list ({count})' : 'Cleared pathway list ({count})', params: { count: ids.size } }
      changeQueue(next, cleared, { message: 'Added {count} to the download list', params: { count: ids.size } })
    } else if (typeof target === 'string') {
      const name = queuedEntitiesById[target]?.name || getEntity(target)?.name || target
      changeQueue(next, { message: 'Removed from download list: {name}', params: { name } }, { message: 'Added to download list: {name}', params: { name } })
    } else {
      return changeQueue(next, { message: 'Removed {count} from the download list', params: { count: ids.size } }, { message: 'Added {count} to the download list', params: { count: ids.size } })
    }
  }

  const toggleQueue = (entry: QueueEntry) => {
    const id = typeof entry === 'string' ? entry : entry.id
    if (queuedIds.has(id)) return removeFromQueue(id)

    // Guard at the queue itself: a compound or bare reaction has no exportable
    // payload, so nothing may put one in front of the download pages. Removal is
    // never gated — an id the dataset cannot resolve any more must still leave.
    const entity = typeof entry === 'string' ? getEntity(entry) : entry
    if (!entity || !isExportableKind(entity.kind)) {
      notify({ message: 'This record cannot be downloaded', info: true })
      return
    }
    changeQueue(
      { ids: [...downloadedIds, id], entities: { ...queuedEntitiesById, [id]: entity } },
      { message: 'Added to download list: {name}', params: { name: entity.name || id } },
      { message: 'Removed from download list: {name}', params: { name: entity.name || id } },
    )
  }

  // A batch is a single undo step, even when some entries were already queued.
  const queueEntities = (entries: Entity[], inlineFeedback = false) => {
    if (entries.length === 0) return
    const incoming = new Map<string, Entity>()
    entries.forEach((entry) => {
      if (!isExportableKind(entry.kind)) return
      if (!incoming.has(entry.id)) incoming.set(entry.id, entry)
    })
    if (incoming.size === 0) return

    const existing = [...incoming.keys()].filter(id => queuedIds.has(id)).length
    const count = incoming.size - existing
    if (!count) {
      if (!inlineFeedback) notify({ message: 'All {count} selected items are already in the download list', params: { count: existing }, info: true })
      return
    }
    const entities = { ...queuedEntitiesById }
    incoming.forEach((entry, id) => {
      if (!entities[id]) entities[id] = entry
    })
    return changeQueue(
      { ids: [...new Set([...downloadedIds, ...incoming.keys()])], entities },
      {
        message: existing ? 'Added {count} to the download list ({existing} already in the list)' : 'Added {count} to the download list',
        params: { count, existing },
      },
      { message: 'Removed {count} from the download list', params: { count } },
      inlineFeedback,
    )
  }

  const restoreQueue = (entries: Entity[], mode: 'replace' | 'add') => {
    if (mode === 'add') return queueEntities(entries)
    const ids = entries.map(entry => entry.id)
    changeQueue(
      { ids, entities: Object.fromEntries(entries.map(entry => [entry.id, entry])) },
      { message: 'Replaced the download queue with {count} items from history', params: { count: ids.length } },
      { message: 'Restored the previous download queue' },
    )
  }

  const clearCategory = (kind: 'enzyme' | 'pathway') => {
    removeFromQueue(downloadedItems.filter(item => item.kind === kind).map(item => item.id), kind)
  }

  /** What an export just wrote leaves the list. The history entry for that export
   *  holds the same ids, so both this notice's undo and history restore put them
   *  back — the list only ever loses what the user can get back. */
  const clearExported = (ids: string[]) => {
    const exported = new Set(ids.filter(id => queuedIds.has(id)))
    if (!exported.size) return
    const entities = { ...queuedEntitiesById }
    exported.forEach(id => { delete entities[id] })
    changeQueue(
      { ids: downloadedIds.filter(id => !exported.has(id)), entities },
      { message: 'Exported {count} removed from the download list', params: { count: exported.size } },
      { message: 'Added {count} to the download list', params: { count: exported.size } },
    )
  }

  const openRecord = (entity: Entity) => {
    const url = getExternalRecordUrl(entity)
    // A pathway queued from the map is a search artifact with no external record.
    if (!url) return
    window.open(url, '_blank', 'noopener,noreferrer')
  }


  const goTo = (nextView: View, id?: string, options?: { query?: string; blast?: boolean }) => {
    navigate({
      view: nextView === 'structure' ? 'home' : nextView,
      enzymeId: nextView === 'enzyme' ? id : undefined,
      query: nextView === 'search' ? options?.query ?? query : undefined,
      // 只有显式要求才进 BLAST 结果视图。持久化的 blastSession 不能替用户
      // 决定导航意图 —— 否则隔天点「检索库」会落进上次的 BLAST 现场。
      blast: nextView === 'search' ? options?.blast ?? false : undefined,
    })
  }

  const openSearchTool = (request: SearchToolRequest) => {
    if (request.tool === 'structure') setStructureVisited(true)
    setSearchTool(request)
  }
  const closeSearchTool = () => setSearchTool(null)
  const openBlast = () => openSearchTool({ tool: 'blast' })
  const openStructure = () => openSearchTool({ tool: 'structure' })

  const openHelp = (target: HelpDestination | TourTarget, guided: boolean) => {
    if (target === 'blast' || target === 'structure') {
      setAssistantTool({ tool: target, guided })
      setAssistantOpen(false)
      if (target === 'blast') openBlast()
      else openStructure()
    } else if (target === 'workspace' || target === 'shortcuts') {
      setDialogRequest({ name: target })
    } else if (target === 'library' || (target === 'downloads' && !guided)) {
      const next = target === 'library' ? 'search' : 'downloads'
      if (!docked) setAssistantOpen(false)
      if (next !== view) goTo(next)
    } else {
      startTour(target)
    }
  }

  /** Leave the BLAST drawer and jump elsewhere (close it first). */
  const goFromBlast = (nextView: View, id?: string) => {
    setSearchTool(null)
    goTo(nextView, id)
  }

  /**
   * Drawer CTA: close the drawer and open this BLAST run inside the shared
   * keyword-search result views — the table form, or the map scoped to the
   * hit enzymes. ``payload`` is only echoed here (never applied) because the
   * drawer keeps drawing its own hit list; the shared session is ``blastSession``.
   */
  const enterBlastResults = (payload: BlastPayload, mode: 'table' | 'map') => {
    const session: BlastSession = { id: Date.now(), payload }
    setBlastSession(session)
    setSearchTool(null)
    if (mode === 'map') {
      setAutoBlastScope({ sessionId: session.id, nonce: Date.now() })
      goTo('home')
    } else {
      goTo('search', undefined, { blast: true })
    }
  }

  /** Drop the BLAST session (back to plain keyword library results). */
  const exitBlastSession = () => {
    setBlastSession(null)
    setAutoBlastScope(null)
  }

  /** Table-results banner -> map: scope the home map to the active BLAST hits. */
  const openBlastMap = () => {
    if (!blastSession) return
    setAutoBlastScope({ sessionId: blastSession.id, nonce: Date.now() })
    goTo('home')
  }

  /** Map scope banner -> table: keep the session, jump to its table form. */
  const openBlastTable = () => {
    goTo('search', undefined, { blast: true })
  }

  const consumeBlastScope = () => {
    setAutoBlastScope(null)
  }

  /** Detail-page search box / "Data Browser": straight to the library results
   *  table, mirroring the home map's own submit behaviour. */
  const openLibrarySearch = (nextQuery: string) => {
    exitBlastSession()
    setQuery(nextQuery || '')
    setSearchKind(looksLikeProteinSequence(nextQuery || '') ? 'enzyme' : 'all')
    goTo('search', undefined, { query: nextQuery || '', blast: false })
  }

  /** The home map's search, as handed to it: `undefined` while another view is
   *  up (no signal — the resident map must keep whatever it was showing),
   *  `null` on a plain home, and the spec itself when a search is addressed. */
  const mapSearch = view === 'home' ? route.mapSearch ?? null : undefined
  useEffect(() => {
    const handleViewShortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.repeat || event.isComposing) return
      if (event.key !== '1' && event.key !== '2' && event.key !== '3') return
      if (document.querySelector('dialog[open], :popover-open, [aria-modal="true"]:not([aria-hidden="true"] *)')) return
      event.preventDefault()
      if (event.key === '1') {
        goTo('home')
        return
      }
      updateWorkspace({ resultView: event.key === '2' ? 'table' : 'cards' })
      if (view !== 'search') {
        const homeQuery = document.querySelector<HTMLInputElement>('.home-map-page:not(.map-hidden) .home-search-input')?.value ?? ''
        openLibrarySearch(mapSearch?.query ?? homeQuery)
      }
    }
    document.addEventListener('keydown', handleViewShortcut)
    return () => document.removeEventListener('keydown', handleViewShortcut)
  }, [view, mapSearch, goTo, openLibrarySearch, updateWorkspace])
  const showingPathway = mapSearch?.mode === 'pathway' && Boolean(mapSearch.start && mapSearch.end)
  const temporaryMap = Boolean(savedPathway && !showingPathway && view === 'home')
  const returnToPathway = () => {
    if (!savedPathway) return
    setAutoBlastScope(null)
    if (!docked) setAssistantOpen(false)
    setMapSearchNonce(savedPathway.nonce)
    navigate({ view: 'home', mapSearch: savedPathway.spec })
  }

  /**
   * The one place a map search reaches the address bar. The map is a consumer,
   * not a second writer: it asks for a spec, this navigates, and the route comes
   * back down as `mapSearch`.
   *
   * `null`撤掉检索。撤掉时用 replace 还是 push 取决于当前在哪: 已经在首页时这是
   * 一次原地更正, 不该留一条能退回旧检索的记录; 从别的页面回来则是一次真正的
   * 导航, 用 replace 会把那条记录本身抹掉(后退就跳过它了)。
   */
  const runMapSearch = (spec: MapSearchRoute | null) => {
    if (!spec) {
      navigate({ view: 'home', mapSearch: null }, view === 'home')
      return
    }
    setMapSearchNonce((nonce) => nonce + 1)
    navigate({ view: 'home', mapSearch: spec }, Boolean(tourOrigin))
  }

  /** Hand a query to the home map — the Map half of every page's Map|Table
   *  toggle, and the destination of their Pathway half.
   *
   * `mode` selects what the map should do with it: an enzyme search run on
   * arrival, or the pathway composer opened for a chain that no single keyword
   * could express. Pathway mode therefore carries an empty query without being
   * a no-op, which is why the "nothing to search for" guard only applies to the
   * enzyme half. */
  const openMapSearch = (nextQuery: string, mode: 'enzyme' | 'pathway' = 'enzyme') => {
    exitBlastSession()
    const trimmed = (nextQuery || '').trim()
    if (!trimmed && mode === 'enzyme') {
      runMapSearch(null)
      return
    }
    runMapSearch({ mode: trimmed ? 'enzyme' : 'pathway', query: trimmed, start: '', end: '', via: [] })
  }

  const runAssistantPath = (command: PathCommand) => new Promise<PathResult>(resolve => {
    const task: PathTask = { command, finish: result => {
      setPathTask(current => current === task ? null : current)
      resolve(result)
    } }
    setPathTask(task)
    if (command.kind === 'locate') {
      openMapSearch(command.query)
    } else if (command.kind === 'search') {
      if (mainGraph.step && mainGraph.checkedCount) {
        task.finish({ text: lang === 'zh' ? '请先保存通路中勾选的酶，再开始新检索。' : 'Save your pathway selections before a new search.' })
        return
      }
      exitBlastSession()
      runMapSearch({ mode: 'pathway', query: '', start: command.start, end: command.end, via: command.via, exclude: command.exclude })
    } else if (savedPathway && !showingPathway) {
      setMapSearchNonce(savedPathway.nonce)
      navigate({ view: 'home', mapSearch: savedPathway.spec })
    }
  })
  useEffect(() => {
    if (!pathTask) return
    const cancel = () => pathTask.finish({ state: 'error', text: lang === 'zh' ? '图谱操作中断，请重试。' : 'Map action interrupted. Please try again.' })
    if (view !== 'home') { cancel(); return }
    const timer = window.setTimeout(cancel, 45000)
    return () => window.clearTimeout(timer)
  }, [pathTask, view, lang])

  const clearFilters = () => {
    setQuery('')
    setSearchKind('all')
    setSelectedSpecies(filterOptions.species[0])
    setSelectedClass(filterOptions.classes[0])
    setSelectedFamily(filterOptions.families[0])
  }

  /** Brand click: land on the plain browse home map with every piece of search
   *  state — keyword query, filters, BLAST session and pending auto-scopes —
   *  dropped. The map's own compound-scope/edge selection is cleared by the
   *  map component itself (it owns that state) — but since the map stays
   *  mounted now, that no longer happens by itself on remount, so we hand it
   *  an explicit reset signal. See `mapResetNonce`. */
  const resetHome = () => {
    setSavedPathway(null)
    exitBlastSession()
    clearFilters()
    setMapResetNonce((nonce) => nonce + 1)
    goTo('home')
  }

  /**
   * Changing the search set changes what every scope/pathway result *means*, so
   * the map drops its whole search现场。URL 上那条 `?q=` 必须跟着退掉, 否则刷新
   * 会复活一次范围已经对不上的检索。
   * `replace`, not push: 换集不是一次可后悔的导航, 不该留一条能退回旧 URL 的记录。
   * (On an enzyme page `route.mapSearch` is `undefined`, so nothing happens there
   * — the map is not the surface being looked at.)
   */
  const handleSearchSetChange = (next: string[]) => {
    setSavedPathway(null)
    setSearchSet(next)
    if (route.mapSearch) navigate({ view: 'home', mapSearch: null }, true)
  }

  /**
   * The enzyme page's Back. Popping the real history entry is the whole point:
   * `goTo` pushes, which left the stack as ['/', '/enzymes/X', '/'] — pressing
   * Back put a second '/' on top and the browser's own Back then walked straight
   * into the enzyme page again. When there is nothing in-app behind us (the URL
   * was opened directly), replace instead, so no stale entry is left over.
   */
  const goHomeFromBack = () => {
    if (goBack()) return
    navigate({ view: 'home' }, true)
  }

  return (
    <div className={`app-shell ${view === 'home' || view === 'search' ? 'home-shell' : ''}`}>
      {/* 全局导航：所有页面共用这一条，页面自己的顶栏只剩「这一页做什么」。 */}
      <GlobalNav
        pageUrl={routeUrl(route)}
        dialogRequest={dialogRequest}
        view={view}
        onReturnPathway={view === 'home' && savedPathway && !showingPathway ? returnToPathway : undefined}
        onNavigate={(next) => goTo(next)}
        searchSet={searchSet}
        onSearchSetChange={handleSearchSetChange}
        queueCount={queueCount}
        onOpenTour={view === 'home' || view === 'search' || view === 'downloads' ? startTour : undefined}
        theme={theme}
        onToggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
      />
      {view === 'home' && !blastOpen && !structureOpen && !assistantOpen && (
        <AtlasTour key={tourRequest} replay={tourRequest > 0} startAt={tourStart} onExit={exitTour}
          auto={!mapSearch && !autoBlastScope} />
      )}

      <main className="main-area">
        {/* Loading detail must not suspend the resident graph and restart its fetch. */}
        <Suspense fallback={<GraphLoaderFallback />}>
          {(view === 'home' || visitedMap) && (temporaryMap ? ['main', 'temporary'] : ['main']).map(slot => {
            const parked = temporaryMap && slot === 'main'
            return (
            <HomePage
              key={slot}
              hidden={view !== 'home' || parked}
              resetNonce={mapResetNonce}
              queueCount={queueCount}
              entityCount={entities.length}
              nodeCount={visibleNodeCount}
              edgeCount={visibleEdgeCount}
              downloadedItems={downloadedItems}
              onOpenSearch={(nextQuery) => openLibrarySearch(nextQuery || '')}
              onOpenDownloads={() => goTo('downloads')}
              onOpenEnzyme={(id) => goTo('enzyme', id)}
              onOpenTool={openSearchTool}
              onOpenBlastTable={openBlastTable}
              onOpenAssistant={view === 'home' && !parked && !assistantOpen ? () => setAssistantOpen(true) : undefined}
              onToggleQueue={toggleQueue}
              onQueueMany={queueEntities}
              openRecord={openRecord}
              isQueued={(id) => queuedIds.has(id)}
              mapSearch={parked ? undefined : mapSearch}
              mapSearchNonce={parked ? savedPathway?.nonce : mapSearchNonce}
              onPathwayReady={setSavedPathway}
              onAssistantGraph={slot === 'main' ? setMainGraph : setTemporaryGraph}
              pathTask={parked ? null : pathTask}
              onMapSearch={runMapSearch}
              blastSession={blastSession}
              autoBlastScope={parked ? null : autoBlastScope}
              onAutoBlastScopeConsumed={consumeBlastScope}
              onResetHome={resetHome}
              searchSet={searchSet}
              onSearchSetChange={handleSearchSetChange}
            />
            )
          })}

        </Suspense>

        {enzymeRoute && (
          <div style={{ display: view === 'enzyme' ? 'contents' : 'none' }}>
          <Suspense fallback={<p role="status">{t('Loading enzyme detail...')}</p>}>
            <EnzymeDetailView
              key={enzymeRoute.enzymeId}
              enzymeId={enzymeRoute.enzymeId ?? null}
              showReferences={enzymeRoute.references}
              onBack={goHomeFromBack}
              onOpenLibrary={() => openLibrarySearch('')}
              onToggleQueue={toggleQueue}
              isQueued={(id) => queuedIds.has(id)}
            />
          </Suspense>
          </div>
        )}

        {library && (
          <SearchResultsPage
            hidden={view !== 'search'}
            onOpenAssistant={() => setAssistantOpen(true)}
            onAssistantLibrary={setAssistantLibrary}
            requestedFilters={requestedFilters}
            onFiltersApplied={setRequestedFilters}
            query={library.query ?? ''}
            setQuery={openLibrarySearch}
            onOpenGraph={openMapSearch}
            onOpenPathwaySearch={() => openMapSearch('', 'pathway')}
            onOpenEnzyme={(enzymeId, references) => navigate({ view: 'enzyme', enzymeId, references })}
            onToggleQueue={toggleQueue}
            onQueueMany={entries => queueEntities(entries, true)}
            queueAction={queueAction}
            isQueued={(id) => queuedIds.has(id)}
            blastSession={library.blast ? blastSession : null}
            onExitBlast={() => {
              exitBlastSession()
              navigate({ view: 'search', query }, true)
            }}
            onOpenTool={openSearchTool}
            onOpenBlastMap={openBlastMap}
            onResetHome={resetHome}
            searchSet={searchSet}
            onSearchSetChange={handleSearchSetChange}
          />
        )}

        {(view === 'downloads' || (view === 'home' && tourOrigin?.view === 'downloads')) && (
          <DownloadsPage
            hidden={view !== 'downloads'}
            downloadedItems={downloadedItems}
            removeFromQueue={removeFromQueue}
            clearCategory={clearCategory}
            clearExported={clearExported}
            restoreQueue={restoreQueue}
            queueAction={queueAction}
            onOpenEntity={(entity) => goTo('enzyme', entity.id)}
            queueCount={queueCount}
            onResetHome={resetHome}
            onOpenSearch={openLibrarySearch}
            onOpenBlast={openBlast}
            onOpenMap={(nextQuery) => openMapSearch(nextQuery)}
            onOpenPathwaySearch={() => openMapSearch('', 'pathway')}
          />
        )}
      </main>

      <SearchToolPanel request={searchTool} onOpenTool={openSearchTool} onClose={closeSearchTool}>
        <BlastDrawer
          guide={blastOpen && assistantTool?.tool === 'blast' && assistantTool.guided && <DrawerGuide tool="blast" onExit={closeSearchTool} />}
          open={blastOpen}
          initialText={blastOpen ? searchTool.text : undefined}
          autoSearch={blastOpen && searchTool.autoSearch}
          onOpenDownloads={() => goFromBlast('downloads')}
          onOpenEnzyme={(id) => goFromBlast('enzyme', id)}
          onToggleQueue={toggleQueue}
          isQueued={(id) => queuedIds.has(id)}
          queueCount={queueCount}
          onOpenResults={enterBlastResults}
          searchSet={searchSet}
        />
        {structureVisited && <StructureSearchDrawer
          guide={structureOpen && assistantTool?.tool === 'structure' && assistantTool.guided && <DrawerGuide tool="structure" onExit={closeSearchTool} />}
          open={structureOpen}
          initialText={structureOpen ? searchTool.text : undefined}
          autoSearch={structureOpen && searchTool.autoSearch}
          onTransferChebi={(chebiId) => {
            closeSearchTool()
            openLibrarySearch(chebiId)
          }}
        />}
      </SearchToolPanel>
      <DatabaseAssistant
        onHelp={openHelp}
        onFilter={(term, filters) => {
          setRequestedFilters(filters)
          if (view !== 'search' || term !== (route.blast ? 'BLAST' : query)) openLibrarySearch(term)
        }}
        docked={docked}
        dockLimit={dockLimit}
        onDockChange={setPreferDock}
        onReturnPathway={returnToPathway}
        runPath={runAssistantPath}
        key={JSON.stringify(searchSet)}
        queue={{
          items: downloadedItems,
          resolve: async ids => (await searchTableEnzymesByIds(ids)).items.map(rowToEntity),
          action: queueAction,
          add: queueEntities,
          remove: removeFromQueue,
          open: () => goTo('downloads'),
        }}
        context={{
          page: view,
          library: view === 'search' ? assistantLibrary : undefined,
          query: (view === 'search' ? (route.blast ? 'BLAST' : query) : mapSearch?.query)?.slice(0, 160),
          graph: view === 'home' ? (temporaryMap ? temporaryGraph : mainGraph) : undefined,
          savedRoute: savedPathway && !showingPathway
            ? mainGraph.route || [savedPathway.spec.start, ...savedPathway.spec.via, savedPathway.spec.end].join(' → ').slice(0, 500)
            : undefined,
          queueCount,
          queue: downloadedItems.slice(0, 20).map(item => (item.id + ' · ' + item.name).slice(0, 160)),
        }}
        enzymeId={view === 'enzyme' ? selectedId ?? undefined : undefined}
        hidden={blastOpen || structureOpen}
        floating={view === 'enzyme'}
        open={assistantOpen}
        setOpen={setAssistantOpen}
        searchSet={searchSet}
        onOpenEnzyme={(id) => goTo('enzyme', id)}
        onOpenCompound={(id) => openMapSearch(id)}
        onSearch={openLibrarySearch}
        onBlast={text => {
          setAssistantOpen(false)
          openSearchTool({ tool: 'blast', text, autoSearch: true })
        }}
        onStructure={text => {
          setAssistantOpen(false)
          openSearchTool({ tool: 'structure', text, autoSearch: true })
        }}
        onOpenPathway={(start, end) => runMapSearch({ mode: 'pathway', query: '', start, end, via: [] })}
      />
    </div>
  )
}

export default App














