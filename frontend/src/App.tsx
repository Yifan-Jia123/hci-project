import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import {
  ChevronRight,
  CircleHelp,
  Database,
  Download,
  Menu,
  Network,
  Search,
  Settings2,
  Sparkles,
  X,
} from 'lucide-react'
import { entities, filterOptions, graphEdges, graphNodes } from './data'
import type { BlastPayload, BlastSession } from './api'
import { BlastDrawer } from './components/BlastDrawer'
import { GlobalNav } from './components/GlobalNav'
import { AtlasTour } from './components/AtlasTour'
import { useFeedback, type FeedbackNotice } from './components/OperationFeedback'
import { StructureSearchDrawer } from './components/StructureSearchDrawer'
import { DatabaseAssistant } from './components/DatabaseAssistant'
import { useT } from './lib/i18n'
import { DownloadsPage } from './pages/DownloadsPage'
import { SearchResultsPage } from './pages/SearchResultsPage'
import { getExternalRecordUrl, isExportableKind, looksLikeProteinSequence, matchesFilters } from './lib/entities'
import type { FilterState, SearchKind, View } from './lib/entities'
import type { Entity } from './types'
import { isBlastSession, isEntity, isRecord, isString, isStringArray, useCachedState } from './lib/browserCache'
import { useAppRoute } from './lib/routes'
import type { AppRoute, MapSearchRoute } from './lib/routes'

const HomePage = lazy(() => import('./pages/HomePage').then(({ HomePage }) => ({ default: HomePage })))
const EnzymeDetailView = lazy(() => import('./graphExperience').then(({ EnzymeDetailView }) => ({ default: EnzymeDetailView })))

const fallbackEntities = new Map(entities.map(entry => [entry.id, entry]))
const getEntity = (id: string) => fallbackEntities.get(id)
type QueueEntry = string | Entity
type QueueSnapshot = { ids: string[]; entities: Record<string, Entity> }

const navigation = [
  { view: 'home', label: 'Overview', icon: Sparkles },
  { view: 'search', label: 'Search library', icon: Search },
  { view: 'downloads', label: 'Download queue', icon: Download },
] as const

function App() {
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
  // Skip the graph on direct table/detail visits. After first use keep it mounted
  // across navigation so Back restores the camera, selections and active scope.
  const [visitedMap, setVisitedMap] = useState(view === 'home')
  useEffect(() => {
    if (view === 'home') setVisitedMap(true)
  }, [view])
  // Keep the result DOM (including both scroll axes and cross-page selections)
  // only while inspecting a record. A direct detail visit needs no library.
  const [lastLibrary, setLastLibrary] = useState<AppRoute | null>(null)
  const library = view === 'search' ? route : view === 'enzyme' ? lastLibrary : null
  useEffect(() => {
    if (route.view !== 'enzyme') setLastLibrary(route.view === 'search' ? route : null)
  }, [route])
  const [cachedQuery, setQuery] = useCachedState('query', '', isString)
  const query = view === 'search' ? route.query ?? '' : cachedQuery
  const [searchKind, setSearchKind] = useCachedState<SearchKind>('searchKind', 'all', (value): value is SearchKind => isString(value) && ['all', 'compound', 'enzyme', 'reaction', 'pathway'].includes(value))
  const selectedId = route.enzymeId ?? null
  const [selectedSpecies, setSelectedSpecies] = useCachedState('species', filterOptions.species[0], isString)
  const [selectedClass, setSelectedClass] = useCachedState('compoundClass', filterOptions.classes[0], isString)
  const [selectedFamily, setSelectedFamily] = useCachedState('enzymeFamily', filterOptions.families[0], isString)
  const [sidebarOpen, setSidebarOpen] = useState(false)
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
  const [blastOpen, setBlastOpen] = useState(false)
  /**
   * 结构检索抽屉提到这一层 —— 它原来是四个页面各开一份实例，
   * 全局导航栏只有一个「结构检索」入口，所以只能有一个抽屉。
   */
  const [structureOpen, setStructureOpen] = useState(false)
  const [structureVisited, setStructureVisited] = useState(false)
  const [assistantOpen, setAssistantOpen] = useState(false)
  const [tourRequest, setTourRequest] = useState(0)
  useEffect(() => {
    if (view !== 'home' || blastOpen || structureOpen || assistantOpen) setTourRequest(0)
  }, [view, blastOpen, structureOpen, assistantOpen])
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
    setSidebarOpen(false)
    setBlastOpen(false)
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

  const routeCount = new Set(graphEdges.map((edge) => edge.edgeGroupId || edge.reactionId)).size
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
      changeQueue(next, { message: 'Removed {count} from the download list', params: { count: ids.size } }, { message: 'Added {count} to the download list', params: { count: ids.size } })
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

  const clearCategory = (kind: 'enzyme' | 'pathway') => {
    removeFromQueue(downloadedItems.filter(item => item.kind === kind).map(item => item.id), kind)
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
      blast: nextView === 'search' ? options?.blast ?? Boolean(blastSession) : undefined,
    })
    setSidebarOpen(false)
  }

  const openBlast = () => {
    setBlastOpen(true)
  }

  const closeBlast = () => {
    setBlastOpen(false)
  }

  /** Leave the BLAST drawer and jump elsewhere (close it first). */
  const goFromBlast = (nextView: View, id?: string) => {
    setBlastOpen(false)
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
    setBlastOpen(false)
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
    goTo('search')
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
    navigate({ view: 'home', mapSearch: spec })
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
    setSidebarOpen(false)
    navigate({ view: 'home' }, true)
  }

  // The workspace sidebar only renders on views that keep the workspace chrome,
  // which narrows `view` at the point of use — but its nav compares against
  // every destination, so it needs the unnarrowed value.
  const currentView: View = view

  return (
    <div className={`app-shell ${view === 'home' || view === 'search' ? 'home-shell' : ''}`}>
      {/* 全局导航：所有页面共用这一条，页面自己的顶栏只剩「这一页做什么」。 */}
      <GlobalNav
        view={view}
        onNavigate={(next) => goTo(next)}
        searchSet={searchSet}
        onSearchSetChange={handleSearchSetChange}
        queueCount={queueCount}
        onOpenBlast={openBlast}
        onOpenStructure={() => {
          setStructureVisited(true)
          setStructureOpen(true)
        }}
        onOpenTour={view === 'home' ? () => setTourRequest(n => n + 1) : undefined}
      />
      {view === 'home' && !blastOpen && !structureOpen && !assistantOpen && (
        <AtlasTour key={tourRequest} replay={tourRequest > 0} onExit={() => setTourRequest(0)}
          auto={!mapSearch && !autoBlastScope} />
      )}

      {/* The enzyme detail and downloads pages bring their own chrome (a
          home-style top nav, plus a module rail on the detail page), so the
          workspace sidebar/topbar stay out of their way. On the downloads page
          the topbar's "N queued" button was the worst of both: it rendered
          there but only navigated to the page it was already on. */}
      {view !== 'home' && view !== 'search' && view !== 'enzyme' && view !== 'downloads' && <aside className={`sidebar ${sidebarOpen ? 'sidebar-open' : ''}`}>
        <div className="brand-lockup">
          <div className="brand-mark">
            <Network size={19} strokeWidth={2.4} />
          </div>
          <div>
            <div className="brand-name">Terpene Atlas</div>
            <div className="brand-subtitle">NJU-CHINA 2026</div>
          </div>
          <button className="icon-button sidebar-close" onClick={() => setSidebarOpen(false)} title={t('Close navigation')}>
            <X size={17} />
          </button>
        </div>

        <div className="sidebar-section-label">{t('Workspace')}</div>
        <nav className="primary-nav">
          {navigation.map(({ view: itemView, label, icon: Icon }) => (
            <button key={itemView} className={`nav-item ${currentView === itemView ? 'active' : ''}`} onClick={() => goTo(itemView)}>
              <Icon size={18} />
              <span>{t(label)}</span>
              {itemView === 'downloads' && queueCount > 0 && <span className="nav-count accent">{queueCount}</span>}
            </button>
          ))}
        </nav>

        <div className="sidebar-section-label sidebar-data-label">{t('Dataset')}</div>
        <div className="dataset-card">
          <div className="dataset-icon">
            <Database size={16} />
          </div>
          <div className="dataset-copy">
            <strong>{t('Curated terpene reference set')}</strong>
            <span>{entities.length} {t('records')} · {routeCount} {t('routes')}</span>
          </div>
          <span className="status-dot" title={t('Dataset ready')} />
        </div>
        <div className="dataset-meta">
          <span>{t('Last sync')}</span>
          <strong>2026.07.22</strong>
        </div>

        <div className="sidebar-footer">
          <button className="footer-link">
            <CircleHelp size={16} />
            {t('Data dictionary')}
          </button>
          <button className="footer-link">
            <Settings2 size={16} />
            {t('Workspace settings')}
          </button>
          <div className="version-chip">
            {entities.length} {t('entries')} · {graphNodes.length} {t('nodes')}
          </div>
        </div>
      </aside>}

      <main className="main-area">
        {view !== 'home' && view !== 'search' && view !== 'enzyme' && view !== 'downloads' && <header className="topbar">
          <button className="icon-button mobile-menu" onClick={() => setSidebarOpen(true)} title={t('Open navigation')}>
            <Menu size={20} />
          </button>
          <div className="crumbs">
            <span>Terpene Atlas</span>
            <ChevronRight size={14} />
            <strong>{t(viewLabel(view))}</strong>
          </div>
          <div className="topbar-actions">
            <div className="sync-state">
              <span className="status-dot" />
              {t('Live dataset')}
            </div>
            <button className="topbar-download" onClick={() => goTo('downloads')}>
              <Download size={16} />
              {queueCount > 0 ? `${queueCount} ${t('queued')}` : t('Queue empty')}
            </button>
          </div>
        </header>}

        {/* Loading detail must not suspend the resident graph and restart its fetch. */}
        <Suspense fallback={<p role="status">{t('Loading graph…')}</p>}>
          {(view === 'home' || visitedMap) && (
            <HomePage
              hidden={view !== 'home'}
              resetNonce={mapResetNonce}
              queueCount={queueCount}
              entityCount={entities.length}
              nodeCount={visibleNodeCount}
              edgeCount={visibleEdgeCount}
              downloadedItems={downloadedItems}
              onOpenSearch={(nextQuery) => openLibrarySearch(nextQuery || '')}
              onOpenDownloads={() => goTo('downloads')}
              onOpenEnzyme={(id) => goTo('enzyme', id)}
              onOpenBlast={openBlast}
              onOpenBlastTable={openBlastTable}
              onToggleQueue={toggleQueue}
              onQueueMany={queueEntities}
              openRecord={openRecord}
              isQueued={(id) => queuedIds.has(id)}
              mapSearch={mapSearch}
              mapSearchNonce={mapSearchNonce}
              onMapSearch={runMapSearch}
              blastSession={blastSession}
              autoBlastScope={autoBlastScope}
              onAutoBlastScopeConsumed={consumeBlastScope}
              onResetHome={resetHome}
              searchSet={searchSet}
              onSearchSetChange={handleSearchSetChange}
            />
          )}

        </Suspense>

        {view === 'enzyme' && (
          <Suspense fallback={<p role="status">{t('Loading enzyme detail...')}</p>}>
            <EnzymeDetailView
              key={selectedId}
              enzymeId={selectedId}
              showReferences={route.references}
              onBack={goHomeFromBack}
              onOpenLibrary={() => openLibrarySearch('')}
              onToggleQueue={toggleQueue}
              isQueued={(id) => queuedIds.has(id)}
            />
          </Suspense>
        )}

        {library && (
          <SearchResultsPage
            hidden={view !== 'search'}
            onOpenAssistant={() => setAssistantOpen(true)}
            query={library.query ?? ''}
            setQuery={openLibrarySearch}
            onOpenMap={(nextQuery) => openMapSearch(nextQuery)}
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
            onOpenBlastMap={openBlastMap}
            onResetHome={resetHome}
            searchSet={searchSet}
            onSearchSetChange={handleSearchSetChange}
          />
        )}

        {view === 'downloads' && (
          <DownloadsPage
            downloadedItems={downloadedItems}
            removeFromQueue={removeFromQueue}
            clearCategory={clearCategory}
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

      <BlastDrawer
        open={blastOpen}
        onClose={closeBlast}
        onOpenDownloads={() => goFromBlast('downloads')}
        onOpenEnzyme={(id) => goFromBlast('enzyme', id)}
        onToggleQueue={toggleQueue}
        isQueued={(id) => queuedIds.has(id)}
        queueCount={queueCount}
        onOpenResults={enterBlastResults}
        // BLAST 算搜索，所以搜索集对它**真的**生效（后端按搜索集另建序列库）。
        searchSet={searchSet}
      />

      {/* 结构检索抽屉：原来四个页面各开一份，现在全局一份。 */}
      {structureVisited && <StructureSearchDrawer
        open={structureOpen}
        onClose={() => setStructureOpen(false)}
        onTransferChebi={(chebiId) => {
          setStructureOpen(false)
          openLibrarySearch(chebiId)
        }}
      />}
      <DatabaseAssistant
        enzymeId={view === 'enzyme' ? selectedId ?? undefined : undefined}
        hidden={view === 'downloads' || blastOpen || structureOpen}
        floating={view !== 'search'}
        open={assistantOpen}
        setOpen={setAssistantOpen}
        searchSet={searchSet}
        onOpenEnzyme={(id) => goTo('enzyme', id)}
        onOpenCompound={(id) => openMapSearch(id)}
        onSearch={openLibrarySearch}
        onOpenPathway={(start, end) => runMapSearch({ mode: 'pathway', query: '', start, end, via: [] })}
      />
    </div>
  )
}

function viewLabel(view: View): string {
  switch (view) {
    case 'home':
      return 'Overview'

    case 'search':
      return 'Search library'
    case 'downloads':
      return 'Download queue'
    case 'enzyme':
      return 'Enzyme detail'
    default:
      return 'Overview'
  }
}

export default App














