export type LibraryFilters = { sources: string[]; organisms: string[]; ec: string[] }
export type SearchPlan = Partial<LibraryFilters> & { query?: string; reset?: boolean; append?: boolean; invalid?: boolean }
type Name = { english: string; zh: string; aliases: string[] }

const sources: [RegExp, string][] = [
  [/swiss[-_ ]?prot/i, 'swiss_prot'],
  [/tr[-_ ]?embl/i, 'trembl'],
  [/ai[_ ]?(?:literature|文献)|人工智能文献/i, 'ai_literature'],
  [/manual[_ ]?literature|人工文献|手工文献/i, 'manual_literature'],
]

// Keep ordinary record questions, pathway searches and queue commands on their existing handlers.
export function parseSearch(input: string, catalog: Name[] = []): SearchPlan | undefined {
  const q = input.trim().replace(/[。！？?!]+$/, '')
  if (/通路|清单|队列|不要|如何|怎么|为什么|什么是|解释|介绍|概括|总结|来自哪|来自什么|物种是(?:什么|哪)|\b(?:queue|pathway|why|how|explain|summarize|what species)\b/i.test(q)) return
  if (/这个酶|这条记录|当前酶|它|this enzyme/i.test(q) && !/筛选|过滤|检索库|filter/i.test(q)) return
  const reset = /重置|清除|清空|取消|移除|去掉|不限|\b(?:clear|remove|reset)\b/i.test(q)
  if (reset && /筛选|过滤|条件|来源|物种|EC\b|filters?|source|organism|species/i.test(q)) {
    if (/来源|source/i.test(q)) return { sources: [] }
    if (/物种|organism|species/i.test(q)) return { organisms: [] }
    if (/EC/i.test(q)) return { ec: [] }
    return { reset: true }
  }
  const library = /检索库|结果列表|in (?:the )?library/i.test(q)
  const filtering = /筛选|过滤|只看|只显示|仅显示|仅保留|只保留|限定|再加|追加|同时保留|也包括|当前.*结果|来自|物种[为是:：]|来源[为是:：]|\b(?:only|filter|restrict|include)\b/i.test(q)
  const search = /(?:搜索|查找|检索(?!库)|查询|搜一下|\bsearch(?: for)?\b|\bfind\b)(?!结果|词|范围|条件)\s*[:：]?\s*(.+)/i.exec(q)
  if (!library && !filtering && !search) return
  const plan: SearchPlan = {}
  const selected = sources.filter(([rx]) => rx.test(q)).map(([, value]) => value)
  if (selected.length) plan.sources = selected
  const ec = q.match(/EC\s*(?:编号|前缀)?\s*(?:为|是|[:：=])?\s*([\d.]+(?:\s*[,，、]\s*[\d.]+)*)(?![\w.-])/i)
  if (ec && (filtering || library || selected.length)) {
    plan.ec = ec[1].split(/\s*[,，、]\s*/).map(prefix => prefix.replace(/\.$/, ''))
    if (plan.ec.some(prefix => !/^\d+(?:\.\d+){0,3}$/.test(prefix))) return { invalid: true }
  } else if (filtering && /EC(?:\s|编号|前缀|为|是|[:：=])/i.test(q)) return { invalid: true }

  const named = q.match(/(?:来自|物种\s*(?:为|是|[:：=])?|organism\s*[:=]?|species\s*[:=]?|\bfrom\s+)\s*([^，,。；;]+?)(?=的|中|相关|记录|来源|，|,|。|；|;|$)/i)?.[1]?.trim()
  const alias = catalog.flatMap(entry => [entry.english, entry.zh, ...entry.aliases].map(name => ({ name, english: entry.english })))
    .filter(({ name }) => name.length > 1 && q.toLowerCase().includes(name.toLowerCase()))
    .sort((a, b) => b.name.length - a.name.length)[0]
  if (named && !sources.some(([rx]) => rx.test(named))) {
    plan.organisms = [alias && named.toLowerCase() === alias.name.toLowerCase() ? alias.english : named]
  } else if (alias && (filtering || library || q.includes(alias.name + '的'))) {
    plan.organisms = [alias.english]
  }

  const quoted = q.match(/[“"「]([^”"」]+)[”"」]/)?.[1]
  const term = search?.[1].split(/[，,；;]|只显示|只看|仅显示|筛选|过滤|\s+from\s+|\s+in the library|\s+only\b/i)[0].trim()
  if (quoted && (search || library)) plan.query = quoted
  else if (term) {
    let value = term.replace(/^(?:在)?检索库中?\s*/, '')
    if (plan.organisms) {
      value = value.replace(/^(?:来自)?/, '').replace(named || alias?.name || '', '').replace(/^的/, '')
    }
    for (const [rx] of sources) value = value.replace(rx, '')
    if (plan.ec && ec) value = value.replace(ec[0], '')
    value = value.replace(/^(?:来源的?|的)|(?:的记录|的结果|来源)$/g, '').trim()
    if (value && !/^(记录|结果|酶|当前结果)$/.test(value)) plan.query = value
  }
  if (!library && !filtering && !plan.sources && !plan.organisms && !plan.ec) return
  if (!plan.query && !plan.sources && !plan.organisms && !plan.ec)
    return filtering && /筛选|过滤|只看|只显示|filter|only/i.test(q) ? { invalid: true } : undefined
  if (/追加|也包括|同时保留|also include/i.test(q)) plan.append = true
  return plan
}

export function mergeFilters(current: LibraryFilters | undefined, plan: SearchPlan): LibraryFilters {
  const next = (key: keyof LibraryFilters) => {
    const previous = plan.reset ? [] : current?.[key] ?? []
    const values = plan[key]
    return !values ? previous : plan.append ? [...new Set([...previous, ...values])] : values
  }
  return { sources: next('sources'), organisms: next('organisms'), ec: next('ec') }
}

export function matchingOrganisms(names: string[], term: string) {
  const needle = term.trim().toLowerCase()
  const exact = names.find(name => name.toLowerCase() === needle)
  if (exact) return [exact]
  return names.filter(name => name.toLowerCase().startsWith(needle + ' '))
}
