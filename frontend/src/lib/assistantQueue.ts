import type { AssistantContext, AssistantReply } from '../api'
import type { Entity } from '../types'
import type { FeedbackNotice } from '../components/OperationFeedback'

export type QueueControls = {
  items: Entity[]
  resolve: (ids: string[]) => Promise<Entity[]>
  action: FeedbackNotice['action']
  add: (items: Entity[]) => FeedbackNotice['action']
  remove: (ids: string[]) => FeedbackNotice['action']
  open: () => void
}

export type QueuePlan = {
  kind: 'add' | 'remove' | 'clear' | 'list' | 'undo'
  ids: string[]
  direct?: boolean
}

export type QueueResult = {
  state?: 'done' | 'cancelled' | 'error'
  text: string
  items?: Entity[]
  pending?: 'add' | 'remove' | 'clear'
  snapshot?: Entity[]
  undo?: FeedbackNotice['action']
  added?: string[]
}

export async function prepareQueue(plan: QueuePlan, queue: QueueControls, zh: boolean): Promise<QueueResult> {
  const { kind, ids } = plan
  const existing = new Map(queue.items.map(item => [item.id, item]))
  if (kind === 'list') return {
    text: zh ? `待下载清单共 ${existing.size} 项。` : `${existing.size} items queued.`,
    items: queue.items,
  }
  if (kind === 'undo') {
    if (queue.action?.label !== 'Undo') return { text: zh ? '没有可撤销的清单操作。' : 'No queue change to undo.' }
    queue.action.onClick()
    return { state: 'done', text: zh ? '已撤销上一次清单操作。' : 'Last queue change undone.' }
  }
  if (!ids.length) return { text: kind === 'clear'
    ? (zh ? '清单中没有对应项目。' : 'No matching items in the list.')
    : (zh ? '没有确定目标。请提供酶编号，或先勾选记录再说“把勾选的酶加入清单”。' : 'Specify an enzyme ID or select records first.') }
  if (kind !== 'add') {
    const items = ids.flatMap(id => existing.get(id) ?? [])
    if (!items.length) return { text: zh ? '目标不在待下载清单中。' : 'Not in the download list.' }
    return {
      pending: kind, items, snapshot: queue.items,
      text: zh ? `确认从待下载清单移除以下 ${items.length} 项？` : `Remove these ${items.length} items from the download list?`,
    }
  }
  const fresh = ids.filter(id => !existing.has(id))
  if (!fresh.length) return { text: zh ? '已在待下载清单中，无需重复添加。' : 'Already in the download list.' }
  const items: Entity[] = []
  for (let i = 0; i < fresh.length; i += 100) {
    const batch = fresh.slice(i, i + 100)
    const resolved = new Map((await queue.resolve(batch)).map(item => [item.id, item]))
    for (const id of batch) {
      const item = resolved.get(id)
      if (!item || item.kind !== 'enzyme') return { state: 'error', text: zh ? `未查到酶 ${id}，本次未添加任何记录。` : `Enzyme ${id} not found. Nothing added.` }
      items.push(item)
    }
  }
  const skipped = ids.length - fresh.length
  return {
    pending: 'add', items, snapshot: queue.items,
    text: (zh ? `确认添加以下 ${items.length} 个酶？` : `Add these ${items.length} enzymes?`) +
      (skipped ? (zh ? ` 已跳过 ${skipped} 个重复项。` : ` Skipped ${skipped} duplicates.`) : ''),
  }
}

export function commitQueue(result: QueueResult, queue: QueueControls, zh: boolean): QueueResult {
  if (!result.pending || !result.items || result.snapshot !== queue.items)
    return { text: zh ? '清单已变化，请重新发送指令。' : 'List changed. Please repeat the command.' }
  const ids = result.items.map(item => item.id)
  const adding = result.pending === 'add'
  const undo = adding ? queue.add(result.items) : queue.remove(ids)
  if (!undo) return { text: zh ? '清单没有变化。' : 'List unchanged.' }
  const count = queue.items.length + (adding ? ids.length : -ids.length)
  return {
    text: zh ? `已${adding ? '添加' : '移除'} ${ids.length} 项，待下载清单共 ${count} 项。`
      : `${adding ? 'Added' : 'Removed'} ${ids.length}. Now ${count} queued.`,
    items: result.items, undo, added: adding ? ids : undefined,
  }
}

// Only the user's own command can propose a change. Never parse model output.
export function queuePlan(
  text: string, context: AssistantContext, current: string | undefined,
  replies: AssistantReply[], items: Entity[], lastAdded: string[],
): QueuePlan | undefined {
  const q = text.trim().replace(/[。！!]+$/, '')
  const list = /清单|下载列表|下载队列|download list|queue/i.test(q)
  if (/化合物|CHEBI:|compound/i.test(q) && /加入|添加|加到|放入|加进|放进|移除|删除|remove|add/i.test(q)) return
  if (/^(?:请|帮我|请帮我)?(?:撤销|撤回|undo)(?:刚才的?|上一次的?|上一步的?|上次的?|清单|操作|添加|删除| last change| last action)*$/i.test(q))
    return { kind: 'undo', ids: [] }
  if (list && !/清空|删除|移除|加入|添加|remove|clear|add/i.test(q) &&
      /看看|查看|列出|显示|展示|有什么|有哪些|有多少|show|list my|what.s in/i.test(q))
    return { kind: 'list', ids: [] }
  if (/不要|别|不用|不想|暂不|如何|怎么|如果|是否|为什么|吗|[?？]|do not|don't|\bhow\b|\bif\b/i.test(q)) return
  if (list && /清空|全部清除|全删|clear|empty/i.test(q)) {
    const category = /通路|pathway/i.test(q) ? 'pathway' : /酶|enzyme/i.test(q) ? 'enzyme' : undefined
    return { kind: 'clear', ids: items.filter(item => !category || item.kind === category).map(item => item.id) }
  }
  const remove = /移除|移出|删掉|删除|去掉|remove|delete/i.test(q)
  const add = /加入|添加|加到|放入|加进|存入|放进|\badd\b|^queue /i.test(q)
  if (!remove && !add) return
  const explicit = q.match(/ENZ\d+(?![a-z0-9])/gi)?.map(id => id.toUpperCase()) ?? []
  const checked = /勾选|选中|已选|checked|selected/i.test(q)
  const ordinals = [...q.matchAll(/第\s*([一二三四五六七八九十两]|\d+)\s*[个条项种]|\b(first|second|third|fourth|fifth)\b/gi)]
  const ordinal = ordinals[0]
  const first = q.match(/前\s*([一二三四五六七八九十两]|\d+)\s*[个条项种]?|(?:刚才的?|这)\s*([两二三四五六七八九十\d])个|\bfirst (\d+)/i)
  const batch = first || /这些|全部|所有|都加|all (?:these|enzymes)/i.test(q)
  const prior = /刚才|之前|上次|回答|previous|last result/i.test(q)
  const pronoun = /这个酶|当前酶|当前的酶|这条记录|它|this enzyme|current enzyme|\bit\b/i.test(q)
  if (!list && !explicit.length && !checked && !ordinal && !batch && !prior && !pronoun) return
  if (remove && add && !/刚才添加|刚加入|last added/i.test(q)) return
  const kind = remove ? 'remove' : 'add'
  let ids = explicit
  const latest = replies.at(-1)?.references ?? []
  if (!ids.length) {
    if (remove && /刚才添加|刚加入|last added/i.test(q)) ids = lastAdded
    else if (checked) ids = context.library?.checked ?? context.graph?.checked ?? []
    else if (remove && (ordinal || first) && !prior) ids = items.map(item => item.id)
    else if ((ordinal || batch) && context.library && (!latest.length || /当前页|页面|检索库|表格|on this page/i.test(q))) ids = context.library.visibleIds
    else if (ordinal || batch) {
      ids = latest.filter(r => r.kind === 'enzyme').map(r => r.id)
    } else if (pronoun && current && !prior) ids = [current]
    else if ((pronoun || prior) && latest.length === 1 && latest[0].kind === 'enzyme') ids = [latest[0].id]
    if (first) {
      const n = queueNumber(first[1] || first[2] || first[3])
      ids = n > ids.length ? [] : ids.slice(0, n)
    } else if (ordinal) {
      const picks = ordinals.map(m => ids[queueNumber(m[1] || m[2]) - 1])
      ids = picks.every(Boolean) ? picks : []
    }
  }
  // Only an unambiguous single add can bypass the preview.
  const compact = q.replace(/\s+/g, '')
  const singleZh = /^(?:请)?(?:帮我)?(?:把|将)?(?:ENZ\d+|这个酶|当前酶|这条记录|它)(?:加入|添加到|加到|加进|放入)(?:我的)?(?:待下载清单|清单|下载列表|去)?$/i
  const singleEn = /^add (?:ENZ\d+|this enzyme|it)(?: to (?:the |my )?(?:download list|queue))?$/i
  const ambiguous = /它|\bit\b/i.test(q) && current && latest.some(r => r.id !== current)
  const direct = kind === 'add' && ids.length === 1 && !checked && !ordinal && !ambiguous &&
    (singleZh.test(compact) || /^(?:添加|加入)ENZ\d+$/i.test(compact) || singleEn.test(q))
  return { kind, ids: [...new Set(ids)], direct }
}

export function queueNumber(value: string) {
  if (/^\d+$/.test(value)) return Number(value)
  if (value === '两') return 2
  return '一二三四五六七八九十'.indexOf(value) + 1 ||
    ['first','second','third','fourth','fifth'].indexOf(value.toLowerCase()) + 1
}
