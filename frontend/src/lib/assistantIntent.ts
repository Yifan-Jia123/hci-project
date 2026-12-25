import type { Search } from './assistantPathway'

export type RouteDraft = { start?: string; end?: string; via?: string[]; exclude?: string[] }

export function routeFollowup(text: string, last?: RouteDraft, waiting = false): RouteDraft | undefined {
  const q = text.trim().replace(/[。！？?!]+$/, '')
  if (/^(?:请|帮我|把|将|再|重新|起点和终点|起终点|\s)*(?:反过来|反向|反着|倒过来|反一下|交换|对调|互换|调换|reverse|swap)/i.test(q)
    || /^(?:请|帮我)?(?:交换|对调|互换)(?:一下)?起点/.test(q)) {
    return { start: last?.end, end: last?.start, via: last?.via?.slice().reverse(), exclude: last?.exclude }
  }
  const field = q.match(/^(?:请|帮我|把|将|\s)*(起点|终点|起始物|目标物|途经点|经过|途经|排除|不要经过|避开|start|end|via)\s*(?:改为|换成|改成|设为|是|为|[:：=])?\s*([^，。；]+)$/i)
  if (field && !/通路|路径|起点|终点|到|有哪|什么|怎么/.test(field[2])) {
    const token = field[2].trim()
    if (/排除|不要经过|避开/.test(field[1])) return { ...last, exclude: [token] }
    if (/经|via/i.test(field[1])) return { ...last, via: [token] }
    return { ...last, [/起|start/i.test(field[1]) ? 'start' : 'end']: token }
  }
  if (waiting && last && !!last.start !== !!last.end && q.length <= 100 &&
      !/清单|图谱|搜索|检索|高亮|通路|帮助|取消|不要|怎么|如何|是什么|[，。？！]/.test(q)) {
    return { ...last, [last.start ? 'end' : 'start']: q }
  }
}

export function completeRoute(draft: RouteDraft): Search | undefined {
  if (!draft.start || !draft.end) return
  return { kind: 'search', start: draft.start, end: draft.end, via: draft.via ?? [], exclude: draft.exclude }
}

export function excludedTerms(text: string) {
  const match = text.match(/(?:不要经过|不经过|排除|避开|绕过|avoid(?:ing)?|excluding)\s*([^，。？！?]+?)(?:的通路|的路径|[，。？！?]|$)/i)
  return match?.[1].split(/、|以及|\s+and\s+/).map(v => v.trim()).filter(Boolean)
}

// Subsequent operations must target the results produced by this very request.
export function combinedRequest(question: string) {
  if (/不要|不用|取消|不想|怎么|如何|为什么|解释|通路|路径|don't|do not/i.test(question)) return
  const match = question.match(/^(?:请|给我|帮我|先|\s)*(?:搜索|查找|检索|搜一下|查询|search for|find)\s*(.+?)(?:[，,；;]|并且|然后|并|再|\s+and\s+)\s*(.+)$/i)
  if (!match) return
  const [, term, rest] = match
  const map = /高亮|标出|标注|在图谱?上|highlight|on the map/i.test(rest)
  const add = /加入|加到|放入|加进|添加到|\badd\b/i.test(rest) && /清单|下载|queue|list/i.test(rest)
  if (!map && !add) return
  return { term: term.trim(), map, add, rest }
}
