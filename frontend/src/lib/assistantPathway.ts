export type PathCommand =
  | { kind: 'search'; start: string; end: string; via: string[] }
  | { kind: 'select' | 'step'; number: number }
  | { kind: 'detail' | 'clear' | 'restore' | 'trace' | 'cancelTrace' | 'back' }

export type PathResult = { text: string; routes?: string[]; active?: number; query?: string; state?: 'done' | 'error' }
export type PathTask = { command: PathCommand; finish: (result: PathResult) => void }

function ordinal(value: string) {
  if (/^\d+$/.test(value)) return Number(value)
  const digit = (s: string) => '零一二三四五六七八九'.indexOf(s)
  if (value.includes('十')) {
    const [tens, ones] = value.split('十')
    return (digit(tens) || 1) * 10 + digit(ones)
  }
  return digit(value)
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
    ?? q.match(/\bfrom\s+(.+?)\s+to\s+(.+?)(?=\s+(?:on the map|and highlight|pathway)|$)/i)
    ?? q.match(/^(?:高亮|标出|查找)?\s*([A-Za-z0-9_:.-]+)\s*(?:→|->)\s*([A-Za-z0-9_:.-]+)$/)
  if (!pair || /检索库|详情页|页面/.test(q) || (!/通路|路径|图谱|图上|高亮|查找|寻找|pathway|route|highlight|→|->|CHEBI:/i.test(q) && !/^(从|from )/i.test(q))) return
  const [start, ...via] = pair[1].split(/\s*(?:经由|经过|途经| via )\s*/i).map(s => s.trim())
  const end = pair[2].trim()
  if (!start || !end || /[，。？！]/.test(start + end)) return
  return { kind: 'search', start, end, via }
}
