import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { commitQueue, prepareQueue, queueNumber, queuePlan, type QueueControls, type QueueResult } from '../lib/assistantQueue'
import { createPortal } from 'react-dom'
import { ArrowRight, Bot, ChevronRight, CircleCheck, CircleHelp, CircleAlert, Info, ListPlus, PanelRightOpen, PanelsTopLeft, Pencil, Route, Send, X } from 'lucide-react'
import { NodeLinkSpin } from './GraphLoader'
import { useCachedState } from '../lib/browserCache'
import { assistantShortcuts } from '../lib/assistantShortcuts'
import { proteinInput, structureInput } from '../lib/assistantStructure'
import { combinedRequest, completeRoute, excludedTerms, routeFollowup, type RouteDraft } from '../lib/assistantIntent'
import { articleFor, helpRequest, topicKeys, type HelpDestination, type Topic, type TourTarget } from '../lib/assistantHelp'
import { askDatabaseAssistant, interpretIntent, loadTableOrganisms, suggestCompounds } from '../api'
import catalog from '../../../backend/app/data/chinese_names.json'
import { matchingOrganisms, mergeFilters, parseSearch, type LibraryFilters, type SearchPlan } from '../lib/assistantSearch'
import { displayName, organismLabel } from '../lib/chineseNames'
import { sourceLabel } from '../lib/sourceLabels'
import { locateCommand, matchPathway, mayRequestPathway, pathCommand, type PathChoice, type PathCommand, type PathResult } from '../lib/assistantPathway'
import type { AssistantContext, AssistantReply } from '../api'
import { useLang, translate } from '../lib/i18n'

type Message = {
  route?: RouteDraft
  waiting?: boolean
  located?: string
  help?: Topic | 'index'
  search?: { query?: string; note: string }
  path?: PathResult
  choices?: PathChoice[]
  queueResult?: QueueResult
  question: string
  reply?: AssistantReply
  error?: string
}

function OperationTitle({ title, state }: {
  title: string
  state: 'done' | 'pending' | 'info' | 'expired' | 'error' | 'cancelled'
}) {
  const { lang } = useLang()
  const Icon = state === 'done' ? CircleCheck : state === 'pending' ? CircleHelp : state === 'error' ? CircleAlert : Info
  const labels = lang === 'zh'
    ? { done: '已完成', pending: '待确认', info: '提示', expired: '已失效', error: '未完成', cancelled: '已取消' }
    : { done: 'Completed', pending: 'Confirm', info: 'Info', expired: 'Expired', error: 'Failed', cancelled: 'Cancelled' }
  return <div className="assistant-operation-title" data-state={state}>
    <Icon size={16} aria-hidden="true" /><strong>{title}</strong><span>{labels[state]}</span>
  </div>
}

export function AssistantTrigger({ onOpen }: { onOpen: () => void }) {
  const { lang } = useLang()
  const label = lang === 'zh' ? '打开数据库助手' : 'Open database assistant'
  return (
    <button className="database-assistant-trigger" type="button" onClick={onOpen} aria-label={label} title={label} aria-haspopup="dialog">
      <Bot size={23} />
      <span>{lang === 'zh' ? '问数据库' : 'Ask Atlas'}</span>
    </button>
  )
}

export function DatabaseAssistant({
  onHelp,
  onFilter,
  docked,
  dockLimit,
  onDockChange,
  onReturnPathway,
  runPath,
  queue,
  context,
  enzymeId,
  searchSet,
  hidden = false,
  floating,
  open,
  setOpen,
  onOpenEnzyme,
  onOpenCompound,
  onSearch,
  onStructure,
  onBlast,
  onOpenPathway,
}: {
  onHelp: (target: HelpDestination | TourTarget, guided: boolean) => void
  onFilter: (query: string, filters: LibraryFilters) => void
  docked: boolean
  dockLimit: number
  onDockChange: (docked: boolean) => void
  onReturnPathway: () => void
  runPath: (command: PathCommand) => Promise<PathResult>
  queue: QueueControls
  context: AssistantContext
  enzymeId?: string
  searchSet: string[]
  /** Hide the launcher (and any open panel) on pages where the assistant is not offered. */
  hidden?: boolean
  floating: boolean
  open: boolean
  setOpen: (open: boolean) => void
  onOpenEnzyme: (id: string) => void
  onOpenCompound: (id: string) => void
  onSearch: (query: string) => void
  onStructure: (notation: string) => void
  onBlast: (sequence: string) => void
  onOpenPathway: (start: string, end: string) => void
}) {
  const { lang } = useLang()
  const [draft, setDraft] = useState('')
  const [savedWidth, setSavedWidth] = useCachedState('assistant.width', 390,
    (v): v is number => typeof v === 'number' && v >= 320 && v <= 560)
  const [dragWidth, setDragWidth] = useState<number | null>(null)
  const clampWidth = (width: number) => Math.max(320, Math.min(dockLimit, Math.round(width)))
  const width = clampWidth(dragWidth ?? savedWidth)
  const gripOffset = useRef(0)
  useLayoutEffect(() => {
    if (!docked) {
      setDragWidth(null)
      return
    }
    // Both the app shell and the portal on body must use exactly the same width.
    document.body.style.setProperty('--assistant-dock-width', width + 'px')
    return () => { document.body.style.removeProperty('--assistant-dock-width') }
  }, [docked, width])
  const zh = lang === 'zh'
  const liveQueue = useRef<QueueControls | null>(queue)
  useLayoutEffect(() => {
    liveQueue.current = queue
    return () => { liveQueue.current = null }
  }, [queue])
  const [messages, setMessages] = useState<Message[]>([])
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const messagesRef = useRef<HTMLDivElement | null>(null)
  const speciesLookup = useRef<AbortController | null>(null)
  const library = context.library
  const filterKey = JSON.stringify([context.page, context.query, library?.applied, searchSet])
  useLayoutEffect(() => () => speciesLookup.current?.abort(), [filterKey])

  const applySearch = async (plan: SearchPlan): Promise<NonNullable<Message['search']>> => {
    const current = context.page === 'search' ? context.query : undefined
    const previous = messages.slice().reverse().find(m => m.reply?.searchQuery)?.reply?.searchQuery
    const query = plan.query || current || previous
    if (plan.invalid) return { note: zh ? '未修改筛选。可按数据来源、物种或 EC 编号筛选，例如“只显示 Swiss-Prot”。' : 'No change. Filter by source, species or EC number.' }
    if (!query) return { note: zh ? '请先提供检索词，例如“在检索库搜索 limonene，只显示 Swiss-Prot”。' : 'Start with a keyword, e.g. “Search for limonene, only Swiss-Prot”.' }
    if (current && !library && !plan.query) return { note: zh ? '当前结果还在加载，请稍后再筛选。' : 'Wait for the current results to load.' }
    const filters = mergeFilters(query === current ? library?.applied : undefined, plan)
    const outside = plan.sources?.filter(s => searchSet.length && !searchSet.includes(s))
    if (outside?.length) return { note: zh ? `${outside.map(sourceLabel).join('、')} 不在当前检索范围内。请先调整顶部检索集。` : 'Requested source is outside the current search set.' }
    if (plan.organisms?.length) {
      const controller = new AbortController()
      speciesLookup.current = controller
      const names = query === current && library?.blastOrganisms
        ? library.blastOrganisms
        : Object.keys(await loadTableOrganisms(query, searchSet, filters.sources, filters.ec, controller.signal))
      if (controller.signal.aborted) return { note: zh ? '检索范围已变化，请重新筛选。' : 'Search changed. Please retry.' }
      const term = plan.organisms[0]
      const matches = matchingOrganisms(names, term)
      if (!matches.length) return { note: zh ? `当前条件下未找到物种“${term}”，没有更改筛选。请核对物种名称或放宽其他条件。` : `No match for “${term}”. Filters unchanged.` }
      if (matches.length > 1) return { note: zh ? `匹配到多个物种名称，请指定完整名称或在物种栏勾选。\n${matches.slice(0, 5).join('\n')}` : `Specify a full organism name.\n${matches.slice(0, 5).join('\n')}` }
      filters.organisms = mergeFilters(query === current ? library?.applied : undefined, { ...plan, organisms: matches }).organisms
    }
    onFilter(query, filters)
    const labels = [...filters.sources.map(sourceLabel), ...filters.organisms, ...filters.ec.map(value => 'EC ' + value)]
    return { query, note: [query, ...labels].join(' · ') }
  }

  useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open])

  useEffect(() => {
    const list = messagesRef.current
    const latest = list?.querySelectorAll<HTMLElement>('.database-assistant-exchange')[messages.length - 1]
    if (list && latest) list.scrollTop = latest.offsetTop - 16
  }, [messages, open])

  useEffect(() => {
    if (hidden) setOpen(false)
  }, [hidden, setOpen])

  const ask = async (text: string, action?: PathCommand, topic?: Topic) => {
    const question = text.trim()
    if (busy || !question || (question.length < 2 && !messages.at(-1)?.waiting)) return
    setBusy(true)
    setMessages((current) => [...current, { question }])
    const respond = (data: Omit<Message, 'question'>) =>
      setMessages(current => [...current.slice(0, -1), { question, ...data }])
    try {
      const free = !topic && !action
      const last = messages.at(-1)
      const replies = messages.flatMap(m => m.reply ?? []).slice(-6)
      const lookup = replies.at(-1)
      const source = messages.slice().reverse().find(m => m.located || m.reply || m.search?.query)
      const localHelp = free ? helpRequest(question, last?.help === 'index' ? undefined : last?.help) : undefined
      const notation = free && !localHelp && structureInput(question)
      const protein = free && !localHelp && proteinInput(question)
      if (protein) {
        respond({ search: { note: zh ? '已识别序列，打开 BLAST 同源检索。' : 'Opened BLAST for your sequence.' } })
        onBlast(protein)
        return
      }
      if (notation) {
        const search = { note: zh ? '已打开结构检索，唯一匹配时自动查看相关酶。' : 'Opened structure search. A unique match opens related enzymes.' }
        setMessages(current => [...current.slice(0, -1), { question, search }])
        onStructure(notation)
        return
      }
      if (free && question.length > 500) {
        respond({ error: zh ? '文字问题限 500 字。请检查序列或结构格式。' : 'Limit text to 500 characters or check the input format.' })
        return
      }
      const pending = last?.queueResult
      if (free && pending?.pending && /^(取消|算了|确认|确认添加|确认移除|确认清空|confirm|cancel)$/i.test(question)) {
        respond({ queueResult: /取消|算了|cancel/i.test(question)
          ? { state: 'cancelled', text: zh ? '已取消，清单未更改。' : 'Cancelled.' }
          : commitQueue(pending, queue, zh) })
        return
      }
      const change = question.match(/^第([一二三四五六七八九十\d]+)个(?:酶)?(?:不要了)?[，, ]*换成第([一二三四五六七八九十\d]+)个/)
      if (free && change && pending?.pending === 'add') {
        const ids = pending.items?.map(i => i.id) ?? []
        const index = queueNumber(change[1]) - 1
        const replacement = lookup?.references.filter(r => r.kind === 'enzyme')[queueNumber(change[2]) - 1]
        if (!ids[index] || !replacement || pending.snapshot !== queue.items) {
          respond({ error: zh ? '没有匹配的序号或清单已变化，请重新选择。' : 'Check the index or select again.' })
          return
        }
        ids[index] = replacement.id
        respond({ queueResult: await prepareQueue({ kind: 'add', ids: [...new Set(ids)] }, queue, zh) })
        return
      }
      const compoundQueue = /化合物|CHEBI:|compound/i.test(question) && /加入|加到|添加|放入|加进|放进|移除|删除|\b(add|remove)\b/i.test(question)
      if (free && compoundQueue && !localHelp && !/相关酶|对应的酶/.test(question)) {
        respond({ queueResult: { text: zh ? '化合物不能直接加入酶清单。请指定要添加的酶或先查找相关酶。' : 'Choose an enzyme, not a compound, for this list.' } })
        return
      }
      const multi = free && combinedRequest(question)
      if (multi) {
        const reply = await askDatabaseAssistant({ question: multi.term, enzymeId: undefined, sourceTypes: searchSet, language: lang, context, history: [] })
        respond({ reply })
        const path = multi.map ? await runPath({ kind: 'locate', query: multi.term }) : undefined
        const plan = multi.add && queuePlan(multi.rest, { ...context, library: undefined }, undefined, [reply], [], [])
        const queueResult = multi.add ? await prepareQueue({ kind: 'add', ids: plan && plan.kind === 'add' ? plan.ids : [] }, queue, zh) : undefined
        respond({ reply, path, queueResult, located: path?.state === 'done' ? multi.term : undefined })
        return
      }
      const lastRoute = messages.slice().reverse().find(m => m.route)?.route
      const follow = free ? routeFollowup(question, lastRoute, last?.waiting) : undefined
      const exclude = excludedTerms(question)
      const routeText = exclude ? question.replace(/[，, ]*(?:不要经过|不经过|排除|避开|绕过|avoid(?:ing)?|excluding).*/i, '') : question
      let command = action ?? pathCommand(question)
      const askMissing = (route: RouteDraft) => {
        const text = route.start && !route.end ? (zh ? '起点为 ' + route.start + '，终点是哪个化合物？' : 'Starting at ' + route.start + '. Which destination?')
          : route.end && !route.start ? (zh ? '终点为 ' + route.end + '，从哪个化合物出发？' : 'Destination ' + route.end + '. Which starting point?')
          : (zh ? '请按“从 A 到 B”说明通路方向。' : 'Specify the direction as “from A to B”.')
        respond({ route, waiting: true, path: { text } })
      }
      if (follow) {
        command = completeRoute(follow)
        if (!command) return askMissing(follow)
      }
      const pathway = mayRequestPathway(routeText) || /^(?:请|帮我|搜索|查找|给我|一条|一个)*[^，。]+(?:到|至)[^，。]+$/.test(routeText) && /柠檬烯|CHEBI:|通路|路径/i.test(routeText)
      let help = topic ? { topic } : localHelp
      let term = question
      const lastAdded = messages.find(m => m.queueResult?.undo && m.queueResult.undo === queue.action)?.queueResult?.added ?? []
      let plan = queuePlan(question, context, enzymeId, replies, queue.items, lastAdded)
      const previous = { searchQuery: source?.located || source?.search?.query || lookup?.searchQuery || '', references: lookup?.references ?? [] }
      const locate = locateCommand(question, previous)
      const conversational = /帮我|能否|能不能|可不可以|想要|我想|能把|有没有|支持|功能|哪里|标注|定位|显示|找出|来一|查一下|could you|can you/i.test(question)
      if (free && !follow && (!command || command.kind === 'search') &&
          (pathway || (!localHelp && !locate && !plan && conversational && !parseSearch(question, catalog.organisms)))) {
        const intent = await interpretIntent(question).catch(() => ({ status: 'unavailable' as const }))
        if (intent.status === 'search') {
          command = { kind: 'search', start: intent.start, end: intent.end, via: intent.via, exclude: intent.exclude?.length ? intent.exclude : exclude }
          help = undefined
        } else if (intent.status === 'help') {
          help = { topic: intent.topic }
        } else if (intent.status === 'clarify') {
          return askMissing({ start: intent.start, end: intent.end, exclude })
        } else if (intent.status === 'preview' && !compoundQueue && !/不要|取消|不想|不用/.test(question)) {
          const hits = previous.references.filter(r => r.kind === 'enzyme')
          const ids = intent.indices.map(i => hits[i - 1]?.id)
          plan = { kind: 'add', ids: ids.every(Boolean) ? [...new Set(ids)] : [] }
        } else if (intent.status === 'lookup' && !pathway) {
          term = intent.query
          if (intent.map) command = { kind: 'locate', query: term }
        } else if (pathway && !localHelp) {
          const offline = pathCommand(routeText)
          if (offline?.kind === 'search') command = { ...offline, exclude }
          else return askMissing({ end: routeText.match(/到\s*(.+?)(?:的)?通路/)?.[1], exclude })
        }
      }
      if (help) {
        setMessages(current => [...current.slice(0, -1), { question, help: help.topic }])
        if (help.topic !== 'index') {
          const article = articleFor(help.topic)
          if (help.guide && article.tour) onHelp(article.tour, true)
          else if (help.open && article.open) onHelp(article.open, false)
        }
        return
      }
      command ??= locate
      if (command?.kind === 'search') {
        const match = await matchPathway(command, catalog.compounds, suggestCompounds).catch(() => null)
        if (match?.choices) {
          const path = { text: zh ? '「' + match.token + '」有相近记录，请选择后继续检索。' : 'Select a match for ' + match.token + ' to continue.' }
          setMessages(current => [...current.slice(0, -1), { question, path, choices: match.choices }])
          return
        }
        if (match?.command) {
          const path = await runPath(match.command)
          const text = match.names.join(' → ') + (match.excluded.length ? (zh ? ' · 排除 ' : ' · excluding ') + match.excluded.join(', ') : '') + '\n' + path.text
          respond({ route: match.command, path: { ...path, text } })
          return
        }
      }
      if (command) {
        const path = command.kind === 'locate' && !command.query
          ? { text: zh ? '请告诉我要标出的名称或编号，也可以点击检索结果下方的图谱按钮。' : 'Specify a name or ID, or use the map button below a search result.' }
          : command.kind !== 'locate' && command.kind !== 'search' && context.page !== 'home' && !context.savedRoute
          ? { text: zh ? '请先提供通路起点和终点。' : 'Specify a start and end compound first.' }
          : await runPath(command)
        respond({ path, route: command.kind === 'search' ? command : undefined,
          located: command.kind === 'locate' && 'state' in path && path.state === 'done' ? command.query : undefined })
        return
      }
      const searchPlan = parseSearch(question, catalog.organisms)
      if (searchPlan) {
        const search = await applySearch(searchPlan)
        setMessages(current => [...current.slice(0, -1), { question, search }])
        return
      }
      if (plan) {
        const prepared = await prepareQueue(plan, queue, zh)
        if (!liveQueue.current) return
        const queueResult = plan.direct && prepared.pending ? commitQueue(prepared, liveQueue.current, zh) : prepared
        setMessages(current => [...current.slice(0, -1), { question, queueResult }])
        return
      }
      const history = messages.flatMap(({ question, reply, queueResult, path, search }) => {
        if (search) return [{ question, answer: search.note.slice(0, 800), references: [] }]
        if (path) return [{ question, answer: path.text.slice(0, 800), references: [] }]
        if (reply) return [{
          question, answer: reply.answer.slice(0, 800),
          references: reply.references.slice(0, 10).map(({ kind, id }) => ({ kind, id })),
        }]
        if (!queueResult?.undo) return []
        const references = (queueResult.items ?? []).filter(item => item.kind === 'enzyme')
          .slice(0, 10).map(({ id }) => ({ kind: 'enzyme' as const, id }))
        return [{ question, answer: queueResult.text, references }]
      }).slice(-6)
      const reply = await askDatabaseAssistant({ question: term, enzymeId, sourceTypes: searchSet, language: lang, context, history })
      setMessages((current) => current.map((message, index) => index === current.length - 1 ? { ...message, reply } : message))
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Request failed'
      setMessages((current) => current.map((message, index) => index === current.length - 1 ? { ...message, error: detail } : message))
    } finally {
      setBusy(false)
    }
  }

  if (hidden || (!open && !floating)) return null

  const submit = () => {
    if (busy || draft.trim().length < (messages.at(-1)?.waiting ? 1 : 2)) return
    void ask(draft)
    setDraft('')
  }

  const finish = (result: QueueResult) => {
    setMessages(current => [...current.slice(0, -1), { ...current[current.length - 1], queueResult: result }])
  }
  const page = (zh
    ? { home: '图谱总览', search: '检索库', enzyme: '酶详情', downloads: '待下载清单' }
    : { home: 'Graph', search: 'Search', enzyme: 'Enzyme', downloads: 'Download list' })[context.page]
  const graph = context.graph
  const applied = library?.applied
  const tags = applied ? (['sources', 'organisms', 'ec'] as const).flatMap(key =>
    applied[key].map(value => ({ key, value, label: key === 'sources' ? sourceLabel(value) : key === 'organisms' ? organismLabel(value, lang) : 'EC ' + value }))) : []
  const checked = context.library?.checkedCount ?? graph?.checkedCount
  const latest = messages.at(-1)
  const confirming = latest?.queueResult?.pending && latest.queueResult.snapshot === queue.items
  const shortcuts = assistantShortcuts(context, zh, enzymeId, queue.items.some(item => item.id === enzymeId), queue.action?.label === 'Undo')
  const renderShortcut = ({ label, prompt, kind }: typeof shortcuts[number]) => {
    const Icon = { queue: ListPlus, ask: Bot, path: Route, return: ArrowRight, draft: Pencil }[kind]
    const fill = kind === 'draft'
    const click = () => {
      if (kind === 'return') return onReturnPathway()
      if (!fill) return void ask(prompt)
      setDraft(prompt)
      requestAnimationFrame(() => {
        const input = inputRef.current
        if (!input) return
        input.focus()
        const field = prompt.match(/limonene synthase|CHEBI:\d+|拟南芥|Arabidopsis thaliana|Swiss-Prot/)
        if (field?.index != null) input.setSelectionRange(field.index, field.index + field[0].length)
      })
    }
    return <button key={label} type="button" title={prompt} disabled={busy || (fill && !!draft)} onClick={click}>
      <Icon size={15} aria-hidden="true" /><span>{label}</span>
      {!messages.length && <ArrowRight size={14} aria-hidden="true" />}
    </button>
  }
  const summary = [
    page, enzymeId, context.query, graph?.node, graph?.route,
    library && !library.failed && (zh ? `${library.total} 条结果` : `${library.total} results`),
    checked && (zh ? `已勾选 ${checked} 项` : `${checked} selected`),
    graph?.step && (zh ? `第 ${graph.step} 步` : `Step ${graph.step}`),
    !graph?.route && graph?.total && (zh ? `${graph.total} 条通路` : `${graph.total} routes`),
    context.savedRoute && (zh ? '已保留原通路' : 'Saved pathway'),
    zh ? `待下载 ${context.queueCount} 项` : `${context.queueCount} queued`,
  ].filter(Boolean).join(' · ')

  return createPortal(
    <div className={`database-assistant${docked ? ' is-docked' : ''}`}>
      {open && (
        <section className="database-assistant-panel" role={docked ? 'complementary' : 'dialog'} aria-label={lang === 'zh' ? '数据库助手' : 'Database assistant'}>
          {docked && dockLimit > 320 && <div
            className="assistant-resizer" role="separator" aria-orientation="vertical" tabIndex={0}
            aria-label={zh ? '调整助手宽度' : 'Resize assistant'}
            title={zh ? '拖动或按左右键调整宽度，双击重置' : 'Drag or use arrow keys to resize. Double-click to reset.'}
            aria-valuenow={width} aria-valuemin={320} aria-valuemax={dockLimit}
            onPointerDown={event => {
              if (event.button !== 0) return
              gripOffset.current = width - (window.innerWidth - event.clientX)
              event.currentTarget.setPointerCapture(event.pointerId)
            }}
            onPointerMove={event => {
              if (event.currentTarget.hasPointerCapture(event.pointerId))
                setDragWidth(clampWidth(window.innerWidth - event.clientX + gripOffset.current))
            }}
            onPointerUp={event => {
              if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
              setSavedWidth(clampWidth(window.innerWidth - event.clientX + gripOffset.current))
              setDragWidth(null)
            }}
            onLostPointerCapture={() => setDragWidth(null)}
            onDoubleClick={() => setSavedWidth(390)}
            onKeyDown={event => {
              const sizes: Record<string, number> = { ArrowLeft: width + 16, ArrowRight: width - 16, Home: 320, End: dockLimit }
              if (!(event.key in sizes)) return
              event.preventDefault()
              event.stopPropagation()
              setSavedWidth(clampWidth(sizes[event.key]))
            }}
          />}
          <header className="database-assistant-header">
            <span className="database-assistant-title"><Bot size={18} />{lang === 'zh' ? '数据库助手' : 'Database assistant'}</span>
            <button type="button" className="assistant-help-toggle" title={zh ? '项目帮助' : 'Project help'}
              aria-label={zh ? '项目帮助' : 'Project help'} disabled={busy || !!confirming}
              onClick={() => void ask(zh ? '项目帮助' : 'Help')}><CircleHelp size={18} /></button>
            {dockLimit >= 320 && <button type="button" className="assistant-mode-switch"
              title={docked ? (zh ? '切换到悬浮窗' : 'Switch to floating window') : (zh ? '固定到右侧' : 'Dock on the right')}
              onClick={() => onDockChange(!docked)}>
              {docked ? <PanelsTopLeft size={16} /> : <PanelRightOpen size={16} />}
              {docked ? (zh ? '悬浮窗' : 'Float') : (zh ? '侧边栏' : 'Dock')}
            </button>}
            <button type="button" onClick={() => setOpen(false)} aria-label={lang === 'zh' ? '关闭助手' : 'Close assistant'}><X size={18} /></button>
          </header>
          <div className="database-assistant-context">
            <span title={summary}>{summary}</span>
            {messages.length > 0 && <button type="button" disabled={busy} onClick={() => {
              setMessages([])
              setDraft('')
              inputRef.current?.focus()
            }}>{zh ? '新对话' : 'New chat'}</button>}
          </div>
          {applied && tags.length > 0 && <div className="assistant-filter-tags" aria-label={zh ? '当前筛选' : 'Active filters'}>
            {tags.map(({ key, value, label }) => <button type="button" key={key + value}
              aria-label={(zh ? '移除筛选 ' : 'Remove filter ') + label} disabled={busy}
              onClick={() => onFilter(context.query ?? '', { ...applied, [key]: applied[key].filter(v => v !== value) })}>
              {label}<X size={13} />
            </button>)}
            <button type="button" disabled={busy} onClick={() => onFilter(context.query ?? '', mergeFilters(undefined, {}))}>
              {zh ? '重置筛选' : 'Reset filters'}
            </button>
          </div>}
          <div className="database-assistant-messages" ref={messagesRef} aria-live="polite">
            {messages.length === 0 && (
              <div className="database-assistant-welcome">
                <h2>{zh ? '接下来想做什么？' : 'What would you like to do?'}</h2>
                <p>{zh ? '以下操作会随页面和选择变化。铅笔图标表示可以先编辑再发送。' : 'Actions follow your page and selection. Edit pencil suggestions before sending.'}</p>
                <div className="database-assistant-examples">
                  {shortcuts.map(renderShortcut)}
                </div>
              </div>
            )}
            {messages.map((message, index) => (
              <div className="database-assistant-exchange" key={index}>
                <p className="database-assistant-question">{message.question}</p>
                {message.help && <div className="database-assistant-answer assistant-help-card">
                  <span className="database-assistant-mode">{zh ? '项目帮助 · 本地说明' : 'Project help · Local guide'}</span>
                  {message.help === 'index' ? (
                    <div className="assistant-help-topics">
                      {topicKeys.map(key => {
                        const label = articleFor(key).title[zh ? 0 : 1]
                        return <button key={key} type="button" disabled={busy || !!confirming}
                          onClick={() => void ask(label, undefined, key)}>{label}</button>
                      })}
                    </div>
                  ) : (() => {
                    const article = articleFor(message.help)
                    const { open: destination, tour } = article
                    const labels = zh
                      ? { library: '打开检索库', downloads: '打开待下载清单', blast: '打开 BLAST', structure: '打开结构检索', shortcuts: '查看快捷键', workspace: '打开工作区' }
                      : { library: 'Open library', downloads: 'Open download list', blast: 'Open BLAST', structure: 'Open structure search', shortcuts: 'Show shortcuts', workspace: 'Open workspace' }
                    return <>
                      <strong>{article.title[zh ? 0 : 1]}</strong>
                      <ol>{article.steps.map((step, i) => <li key={i}>{step[zh ? 0 : 1]}</li>)}</ol>
                      {destination && <button className="database-assistant-search" disabled={busy || !!confirming}
                        onClick={() => onHelp(destination, false)}>{labels[destination]}<ArrowRight size={14} /></button>}
                      {tour && <button className="database-assistant-search" disabled={busy || !!confirming}
                        onClick={() => onHelp(tour, true)}>{zh ? '带我操作一遍' : 'Guide me'}<ChevronRight size={14} /></button>}
                    </>
                  })()}
                </div>}
                {message.search && <div className="database-assistant-answer assistant-search-result" role="status">
                  <OperationTitle title={zh ? '检索库' : 'Search library'} state="info" />
                  <p>{message.search.query && index === messages.length - 1 && context.page === 'search' && context.query === message.search.query
                    ? [message.search.query, ...tags.map(tag => tag.label)].join(' · ') : message.search.note}</p>
                  {message.search.query && index === messages.length - 1 && context.page === 'search' && context.query === message.search.query &&
                    <strong>{!library ? (zh ? '正在更新结果…' : 'Updating results…')
                      : library.failed ? (zh ? '检索未完成，请在检索库重试。' : 'Search failed. Retry in the library.')
                      : (zh ? '当前列表共 ' + library.total + ' 条记录' : library.total + ' records in the current list')}</strong>}
                </div>}
                {message.path && <div className="database-assistant-answer assistant-path" role="status">
                  <OperationTitle title={zh ? '图谱操作' : 'Map action'} state={message.path.state ?? (message.path.active ? 'done' : 'info')} />
                  <p>{message.path.text}</p>
                  {message.choices && <div className="database-assistant-references">
                    {message.choices.map(({ hit, command }) => (
                      <button key={hit.compoundId} type="button" disabled={busy}
                        onClick={() => void ask(hit.name, command)}>
                        <span>{displayName(hit.name, zh ? 'zh' : 'en', false, hit.compoundId)}<small>{hit.compoundId}</small></span><ChevronRight size={16} />
                      </button>
                    ))}
                  </div>}
                  {message.path.routes && graph && graph.routeQuery === message.path.query && index === messages.length - 1 && (
                    <>
                      <div className="assistant-routes">
                        {message.path.routes.map((route, i) => (
                          <button key={i} type="button" aria-pressed={graph.routeNumber === i+1}
                            onClick={() => void ask(zh ? `高亮第 ${i+1} 条通路` : `Highlight route ${i+1}`, { kind: 'select', number: i+1 })}>
                            <b>{i+1}</b><span>{route}</span>
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>}
                {message.queueResult && (() => {
                  const result = message.queueResult
                  const latest = index === messages.length - 1
                  const expired = result.pending && (!latest || result.snapshot !== queue.items)
                  return <div className="database-assistant-answer assistant-queue" role="status">
                    <OperationTitle title={zh ? '待下载清单' : 'Download list'}
                      state={expired ? 'expired' : result.pending ? 'pending' : result.undo ? 'done' : result.state ?? 'info'} />
                    <p>{expired ? (zh ? '未执行，预览已失效。' : 'Preview expired. No change.') : result.text}</p>
                    {!!result.items?.length && <ul>{result.items.map(item =>
                      <li key={item.id}>{item.id} · {item.name}</li>)}</ul>}
                    {!expired && result.pending && <>
                      <button type="button" className="database-assistant-search assistant-confirm" data-destructive={result.pending !== 'add'} onClick={() => finish(commitQueue(result, queue, zh))}>
                        {result.pending === 'add' ? (zh ? '确认添加' : 'Confirm addition') : result.pending === 'clear' ? (zh ? '确认清空' : 'Confirm clear') : (zh ? '确认移除' : 'Confirm removal')}
                      </button>
                      <button type="button" className="database-assistant-search" onClick={() => finish({ state: 'cancelled', text: zh ? '已取消，清单未更改。' : 'Cancelled. List unchanged.' })}>{zh ? '取消' : 'Cancel'}</button>
                    </>}
                    {result.undo && result.undo === queue.action &&
                      <button type="button" className="database-assistant-search" disabled={busy} onClick={() => void ask(zh ? '撤销清单操作' : 'Undo last change')}>{zh ? '撤销操作' : 'Undo'}</button>}
                    {latest && !result.pending && context.page !== 'downloads' &&
                      <button type="button" className="database-assistant-search" onClick={queue.open}>{zh ? '查看清单' : 'View list'}</button>}
                  </div>
                })()}
                {message.reply && (
                  <div className="database-assistant-answer">
                    <span className={`database-assistant-mode${message.reply.mode === 'ai' && message.reply.grounded === false ? ' is-knowledge' : ''}`}>{message.reply.mode === 'ai'
                      ? (message.reply.grounded === false
                        ? (lang === 'zh' ? 'AI 回答 · 数据库未收录' : 'AI answer · not in database')
                        : (lang === 'zh' ? 'AI 整理 · 基于数据库' : 'AI summary · database grounded'))
                      : (lang === 'zh' ? '数据库记录' : 'Database records')}</span>
                    <p>{message.reply.answer.split(/\*\*([^*]+)\*\*/g).map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part))}</p>
                    {message.reply.references.length > 0 && (
                      <div className="database-assistant-references">
                        {message.reply.references.map((reference) => (
                          <button
                            type="button"
                            key={reference.kind + reference.id}
                            onClick={() => reference.kind === 'enzyme' ? onOpenEnzyme(reference.id) : onOpenCompound(reference.id)}
                          >
                            <span>{reference.kind === 'compound' ? displayName(reference.label, zh ? 'zh' : 'en', false, reference.id) : reference.label}<small>
                              {reference.kind === 'enzyme' ? (lang === 'zh' ? '酶' : 'Enzyme') : (lang === 'zh' ? '化合物' : 'Compound')} · {reference.id}
                            </small></span>
                            <ChevronRight size={16} />
                          </button>
                        ))}
                      </div>
                    )}
                    {message.reply.searchQuery && (
                      <button className="database-assistant-search" type="button" onClick={() => {
                        const notation = structureInput(message.question)
                        if (notation) onStructure(notation)
                        else onSearch(message.reply!.searchQuery)
                      }}>
                        {lang === 'zh' ? '在检索页查看完整结果' : 'View full search results'} <ArrowRight size={14} />
                      </button>
                    )}
                    {message.reply.searchQuery && message.reply.references.length > 0 && (
                      <button className="database-assistant-search" type="button" disabled={busy}
                        onClick={() => void ask(zh ? '在图谱上标出' + message.reply!.searchQuery : 'Show ' + message.reply!.searchQuery + ' on the map',
                          { kind: 'locate', query: message.reply!.searchQuery })}>
                        {zh ? '在图谱上标出' : 'Show on map'} <ArrowRight size={14} />
                      </button>
                    )}
                    {message.reply.pathway && (
                      <button className="database-assistant-search" type="button" onClick={() => onOpenPathway(message.reply!.pathway!.start, message.reply!.pathway!.end)}>
                        {lang === 'zh' ? '在图谱中查看通路' : 'View pathway in graph'} <ArrowRight size={14} />
                      </button>
                    )}
                  </div>
                )}
                {message.error && <div className="database-assistant-answer" role="alert">
                  <OperationTitle title={zh ? '请求失败' : 'Request failed'} state="error" />
                  <p>{translate(lang, message.error)}</p>
                  {index === messages.length - 1 && <button className="database-assistant-search" onClick={() => setDraft(message.question)} disabled={!!draft}>{zh ? '重新编辑' : 'Edit request'}</button>}
                </div>}
              </div>
            ))}
            {busy && <p className="database-assistant-loading"><NodeLinkSpin size="xs" />{lang === 'zh' ? '正在查询数据库…' : 'Searching database…'}</p>}
          </div>
          {!!messages.length && !confirming && <div className="assistant-shortcuts" role="group" aria-label={zh ? '快捷指令' : 'Quick actions'}>
            {shortcuts.map(renderShortcut)}
          </div>}
          <form className="database-assistant-form" onSubmit={(event) => { event.preventDefault(); submit() }}>
            <textarea
              ref={inputRef}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || !event.ctrlKey || event.nativeEvent.isComposing || event.keyCode === 229) return
                event.preventDefault()
                if (!event.repeat) submit()
              }}
              placeholder={lang === 'zh' ? '询问酶、反应或化合物…' : 'Ask about enzymes, reactions or compounds…'}
              aria-label={lang === 'zh' ? '输入数据库问题' : 'Enter a database question'}
              rows={2}
              maxLength={10000}
            />
            <small>Ctrl + Enter</small>
            <button type="submit" disabled={busy || draft.trim().length < (latest?.waiting ? 1 : 2)} title="Ctrl+Enter" aria-keyshortcuts="Control+Enter">
              <Send size={16} aria-hidden="true" />{lang === 'zh' ? '发送' : 'Send'}
            </button>
          </form>
        </section>
      )}
      {/* 下载页不放悬浮入口：清单页的操作都在页内，入口只会挡内容。
          已打开的面板仍跟着用户跨页保留，只是这里不再提供打开它的按钮。 */}
      {!open && (context.page === 'enzyme' || context.page === 'home') && <AssistantTrigger onOpen={() => setOpen(true)} />}
    </div>,
    document.body,
  )
}
