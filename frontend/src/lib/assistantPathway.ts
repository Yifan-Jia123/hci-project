export type PathCommand =
  | { kind: 'locate'; query: string }
  | { kind: 'search'; start: string; end: string; via: string[]; exclude?: string[] }
  | { kind: 'select' | 'step'; number: number }
  | { kind: 'detail' | 'clear' | 'restore' | 'trace' | 'cancelTrace' | 'back' }

export type PathResult = { text: string; routes?: string[]; active?: number; query?: string; state?: 'done' | 'error' }
export type PathTask = { command: PathCommand; finish: (result: PathResult) => void }

export type Search = Extract<PathCommand, { kind: 'search' }>
type Hit = { compoundId: string; name: string }
export type PathChoice = { hit: Hit; command: Search }

export async function matchPathway(command: Search, catalog: { id?: string; english: string; zh: string; aliases: string[] }[],
  suggest: (term: string) => Promise<Hit[]>) {
  const end = command.via.length + 1
  const tokens = [command.start, ...command.via, command.end, ...command.exclude ?? []]
  const build = (values: string[]): Search => ({
    kind: 'search', start: values[0], via: values.slice(1, end), end: values[end],
    ...(command.exclude?.length ? { exclude: values.slice(end + 1) } : {}),
  })
  const results = await Promise.all(tokens.map(async token => {
    const raw = token.normalize('NFKC').trim()
    const stereo = raw.match(/^\(?\s*(\d+)\s*([RS])\s*\)?\s*[-‐‑–]?\s*(.+)$/i)
    const base = stereo?.[3] ?? raw
    const canonicalEnglish = catalog.filter(entry => entry.english.toLowerCase() === raw.toLowerCase())
    const matches = canonicalEnglish.length ? canonicalEnglish : catalog.filter(entry =>
      entry.zh === raw || entry.aliases.some(alias => alias.toLowerCase() === raw.toLowerCase()))
    if (matches.length > 1) {
      const ids = new Set(matches.map(entry => entry.id))
      const hits = (await suggest(raw)).filter(hit => ids.has(hit.compoundId))
      return { hits, exact: undefined }
    }
    const baseTerms = catalog.filter(entry => entry.zh === base)
    const name = baseTerms.length === 1 ? baseTerms[0].english : base
    const query = matches.length === 1 && matches[0].id ? matches[0].id : stereo ? '(' + stereo[1] + stereo[2].toUpperCase() + ')-' + name : name
    const hits = await suggest(query)
    const exact = hits.filter(hit => [hit.name, hit.compoundId, hit.compoundId.replace(/^CHEBI:/i, '')]
      .some(value => value.toLowerCase() === query.toLowerCase()))
    return { hits: exact.length ? exact : hits, exact: exact.length === 1 ? exact[0] : undefined }
  }))
  const ids = results.map((result, i) => result.exact?.compoundId ?? tokens[i])
  const index = results.findIndex(result => !result.exact && result.hits.length)
  if (index >= 0) {
    const choices = results[index].hits.map(hit => ({
      hit, command: build(ids.map((id, i) => i === index ? hit.compoundId : id)),
    }))
    return { token: tokens[index], choices }
  }
  const labels = results.map((result, i) => result.exact?.name ?? tokens[i])
  return { command: build(ids), names: labels.slice(0, end + 1), excluded: labels.slice(end + 1) }
}

function ordinal(value: string) {
  if (/^\d+$/.test(value)) return Number(value)
  const digit = (s: string) => '零一二三四五六七八九'.indexOf(s)
  if (value.includes('十')) {
    const [tens, ones] = value.split('十')
    return (digit(tens) || 1) * 10 + digit(ones)
  }
  return digit(value)
}

type Lookup = { searchQuery: string; references: { kind: 'enzyme' | 'compound'; id: string }[] }

// Keep the original query so the map can resolve Chinese aliases and compound
// families. The first reference may be an enzyme even for a compound query.
export function locateCommand(text: string, previous?: Lookup): PathCommand | undefined {
  const q = text.trim().replace(/[。！!？?]+$/, '')
  if (/不要|不用|别再|^别|取消|清除|怎么|如何|为什么|如果|通路|路径|清单|下载|don't|do not|\b(how|why|route|pathway|queue)\b/i.test(q)) return
  const request = q.replace(/^(?:请|帮我|给我|麻烦|把|将|\s)+/, '')
  const target = request.match(/^(?:在|到)?(?:图谱|地图|图)[上中里]?(?:把|将)?(?:标出来?|标注|高亮(?:显示)?|显示|定位到?)(.*)$/)?.[1]
    ?? request.match(/^(.+?)(?:在|到)(?:图谱|地图|图)[上中里]?(?:标出来?|标注|高亮(?:显示)?|显示|定位)$/)?.[1]
    ?? request.match(/^(?:标出来?|高亮(?:显示)?|标注)(.*?)(?:在图谱?上)?$/)?.[1]
    ?? request.match(/^(它|这个|它们|ENZ\d+|CHEBI:\d+)(?:标出来|高亮显示)$/i)?.[1]
    ?? request.match(/^(?:show|mark|highlight|locate)\s+(.+?)\s+on (?:the )?(?:map|graph)$/i)?.[1]
  if (target === undefined) return
  let query = target.trim().replace(/^(?:一下|搜索|查找|检索|搜一下|把|将|\s)+/, '').replace(/(?:一下|吧|好吗|可以吗|并且|并|然后|，)+$/, '').trim()
  const nth = query.match(/^第\s*([一二三四五六七八九十\d]+)\s*(?:个|条)?\s*(酶|化合物|结果)?$/)
  if (nth) {
    const kind = nth[2] === '酶' ? 'enzyme' : nth[2] === '化合物' ? 'compound' : null
    query = previous?.references.filter(r => !kind || r.kind === kind)[ordinal(nth[1]) - 1]?.id ?? ''
  } else if (/^(?:它|这个|它们|刚才的?那个|刚才的结果|上面的结果|上一个|it|this|them)?$/i.test(query)) {
    query = previous?.searchQuery.trim() || (previous?.references.length === 1 ? previous.references[0].id : '')
  }
  return { kind: 'locate', query }
}

// Use the model for conversational searches. Keep map controls, plain arrows
// and navigation/help requests local.
export function mayRequestPathway(text: string) {
  if (/不要|不用|取消|别再|不想|清单|下载|检索库|页面|详情页|教程|怎么用|如何使用|解释|介绍|什么是|为什么|第\s*[一二三四五六七八九十\d]+\s*(条|步)|don't|do not|queue|download|explain/i.test(text)) return false
  return /通路|路径|路线|转化为|转化成|变成|合成|生成|\b(pathway|route|convert)\b/i.test(text)
    && /到|至|转化|变成|合成|生成|起点|终点|途经|出发|经由|之间|为原料|为目标|\b(from|to|into|between|via)\b/i.test(text)
}

// Recognise navigation only from the user's message, never generated prose.
export function pathCommand(text: string): PathCommand | undefined {
  const q = text.trim().replace(/[。！!？?]+$/, '')
  if (/不要|不用|别再|如何|怎么|为什么|如果|不想|don't|do not|\bhow\b/i.test(q)) return
  if (/加入|清单|添加|删除|移除|queue|download/i.test(q)) return
  if (/^(?:请|帮我|请帮我)?(?:取消|关闭|停止)(?:通路|路径)?高亮$|^clear highlight$/i.test(q)) return { kind: 'clear' }
  if (/^(?:请|帮我)?(?:恢复|还原|回到)(?:刚才的?|原来的?|之前的?|初始)?(?:视野|视图|图谱)|^restore (?:the )?view$/i.test(q)) return { kind: 'restore' }
  if (/^(?:取消|结束|退出)(?:通路)?追踪$|^cancel trace$/i.test(q)) return { kind: 'cancelTrace' }
  if (/^(?:开始|进入)?(?:通路追踪|追踪通路|连星|追踪)$|^start trace$/i.test(q)) return { kind: 'trace' }
  if (/^(?:返回通路结果|返回结果|返回通路列表|back to results)$/i.test(q)) return { kind: 'back' }
  if (/^(?:打开|查看|进入|显示)(?:这条|当前)?(?:通路|路径)?详情$|^open (?:route )?details$/i.test(q)) return { kind: 'detail' }
  const step = q.match(/(?:放大|定位到?|聚焦|查看|跳到|打开)\s*第?\s*([一二三四五六七八九十\d]+)\s*步|(?:zoom to|focus|show) step (\d+)/i)
  if (step) return { kind: 'step', number: ordinal(step[1] || step[2]) }
  const route = q.match(/^(?:请|帮我|请帮我)?(?:在图上)?(?:把|将|换成|换到|换|切换至|切换到|显示|高亮|选择|标出|看看|查看|切到)?\s*第\s*([一二三四五六七八九十\d]+)\s*条(?:通路|路线|路径)?(?:看看|呢|在图上标出来|标出来|高亮显示|高亮)?$|^(?:show|highlight|switch to) (?:route|pathway) (\d+)$/i)
  if (route) return { kind: 'select', number: ordinal(route[1] || route[2]) }
  const pair = q.match(/从\s*(.+?)\s*(?:到|至|→|->)\s*(.+?)(?=(?:的?(?:所有|最短)?通路|的?路径|有(?:没有)?通路|有路径|并在图|，|。|$))/)
    ?? q.match(/^([^，。？！]+?)\s*(?:到|至|→|->|转化为|转化成|变成)\s*(.+?)\s*(?:的)?(?:最短|代谢|合成)?(?:通路|路径|路线)(?:吗|吧)?$/)
    ?? q.match(/\bfrom\s+(.+?)\s+to\s+(.+?)(?=\s+(?:on the map|and highlight|pathway)|$)/i)
    ?? q.match(/^(?:高亮|标出|查找)?\s*([A-Za-z0-9_:.-]+)\s*(?:→|->)\s*([A-Za-z0-9_:.-]+)$/)
  if (!pair || /检索库|详情页|页面|解释|介绍|什么是/.test(q) || (!/通路|路径|路线|图谱|图上|高亮|查找|寻找|pathway|route|highlight|→|->|CHEBI:/i.test(q) && !/^(从|from )/i.test(q))) return
  const [start, ...via] = pair[1].replace(/^(?:请|给我|帮我|找一下|查一下|找找|查找|搜索|找|查|来|一[个条]|\s)+/, '').split(/\s*(?:经由|经过|途经| via )\s*/i).map(s => s.trim())
  const end = pair[2].trim()
  if (!start || !end || /[，。？！]/.test(start + end)) return
  return { kind: 'search', start, end, via }
}
