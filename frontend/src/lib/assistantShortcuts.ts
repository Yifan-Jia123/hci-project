import type { AssistantContext } from '../api'

type Shortcut = {
  label: string
  prompt: string
  kind: 'ask' | 'draft' | 'return' | 'queue' | 'path'
}

export function assistantShortcuts(
  context: AssistantContext, zh: boolean, enzymeId: string | undefined, queued: boolean, canUndo: boolean,
) {
  const { graph, library, page, queueCount, savedRoute } = context
  const actions: Shortcut[] = []
  const add = (kind: Shortcut['kind'], cn: string, en: string, question = cn, english = en) =>
    actions.push({ kind, label: zh ? cn : en, prompt: zh ? question : english })
  const list = () => add('queue', '查看清单', 'Show list', '查看待下载清单', 'Show my download list')
  const checked = library?.checkedCount ?? graph?.checkedCount
  if (checked) add('queue', `添加勾选项 (${checked})`, `Add selected (${checked})`, '把勾选的酶加入清单', 'Add checked enzymes to the queue')
  if (graph?.tracing) {
    add('path', '取消追踪', 'Cancel trace')
    return actions
  } else if (graph?.routeCount) {
    if (graph.zoomedStep) add('path', '恢复视野', 'Restore view')
    if (!graph.route) add('path', '高亮第一条', 'Show route 1')
    if (graph.route && graph.steps && (graph.step ?? 0) < graph.steps) {
      const n = (graph.step ?? 0) + 1
      add('path', `放大第 ${n} 步`, `Focus step ${n}`)
    }
    if (graph.pickerOpen) {
      add('ask', '解释当前步骤', 'Explain step', '请根据当前通路解释我选中的这一步。', 'Explain the selected step in the current route.')
    } else if (graph.detailOpen) {
      add('path', '返回结果', 'Back to results')
    } else {
      if (graph.route) add('path', '查看详情', 'Open details')
      if (graph.routeNumber && graph.routeCount > 1) {
        const n = graph.routeNumber % graph.routeCount + 1
        add('path', `切换到第 ${n} 条`, `Show route ${n}`)
      }
      add('path', '追踪通路', 'Start trace')
      if (graph.route) add('path', '取消高亮', 'Clear highlight')
    }
  } else if (enzymeId) {
    if (queued) list()
    else add('queue', '加入清单', 'Add to list', '把这个酶加入待下载清单', 'Add this enzyme to the download list')
    add('ask', '总结当前酶', 'Summarize', '请总结这个酶的物种、基因和反应。', 'Summarize this enzyme’s organism, gene and reactions.')
    add('ask', '查看文献', 'Evidence', '这个酶有哪些文献？', 'What evidence is available for this enzyme?')
  } else if (page === 'downloads') {
    if (queueCount) list()
    if (canUndo) add('queue', '撤销上次操作', 'Undo change', '撤销清单操作', 'Undo last change')
    if (queueCount) add('queue', '清空清单', 'Clear list', '清空待下载清单', 'Clear download list')
  } else if (page === 'search') {
    if (context.query) {
      add('draft', '按物种筛选', 'Filter by species', '只显示来自拟南芥的记录', 'Filter by species Arabidopsis thaliana')
      add('draft', '按来源筛选', 'Filter by source', '只显示 Swiss-Prot 来源的记录', 'Only Swiss-Prot')
      if (library?.total) add('ask', '概括检索结果', 'Summarize results', '请概括当前检索词、筛选条件和结果数量。', 'Summarize the current search query, filters and result count.')
      if (library?.visibleIds.length) add('ask', '了解第一条', 'First record', '当前页第一条的物种是什么？', 'What is the species of the first record on this page?')
    } else add('draft', '检索酶记录', 'Search library', '在检索库搜索 limonene synthase', 'Search for limonene synthase in the library')
  } else if (graph?.node) {
    add('ask', '了解选中节点', 'Selected node', `查找 ${graph.node.split(' · ')[0]}`, `Find ${graph.node.split(' · ')[0]}`)
  }
  if (savedRoute) add('return', '返回原通路', 'Return to route')
  if (!graph?.routeCount && page !== 'downloads') add('draft', '查找通路', 'Find pathway', '从 CHEBI:58057 到 CHEBI:15384 的通路', 'Find a pathway from CHEBI:58057 to CHEBI:15384')
  if (!actions.length || (!graph?.routeCount && page === 'home')) {
    add('draft', '查找酶', 'Find enzyme', '查找 limonene synthase', 'Find limonene synthase')
    add('draft', '查找化合物', 'Find compound', '查找 CHEBI:15384', 'Find CHEBI:15384')
  }
  if (queueCount && page !== 'downloads' && !(enzymeId && queued) && !graph?.tracing) list()
  return actions
}
