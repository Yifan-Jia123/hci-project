import test from 'node:test'
import assert from 'node:assert/strict'
import { helpRequest, topicKeys, articleFor } from '../src/lib/assistantHelp.ts'

test('project guidance uses the right topic and application entry', () => {
  for (const [question, expected] of [
    ['怎么使用结构检索？', 'structure'], ['我找不到 BLAST 检索在哪里', 'blast'],
    ['怎么把通路下载下来？', 'downloads'], ['图谱上的不同颜色是什么意思？', 'map'],
    ['如何查看快捷键', 'shortcuts'], ['如何在检索库中比较记录？', 'comparison'],
    ['如何筛选检索结果？', 'filters'], ['Where is the personal workspace?', 'workspace'],
    ['怎么打开侧边栏', 'assistant'], ['How do I search for a pathway?', 'pathway'],
  ]) assert.deepEqual(helpRequest(question), { topic: expected }, question)
  assert.deepEqual(helpRequest('打开结构检索'), { topic: 'structure', open: true })
  assert.deepEqual(helpRequest('带我操作一遍', 'structure'), { topic: 'structure', guide: true })
  assert.deepEqual(helpRequest('开始新手引导'), { topic: 'tour', guide: true })
  for (const key of topicKeys) {
    const article = articleFor(key)
    assert.ok(article.steps.length && article.steps.every(pair => pair[0] && pair[1]))
  }
})

test('help never takes over ordinary application commands', () => {
  for (const q of ['查找 limonene synthase', '把它加入清单', '取消追踪', '换到第二条通路',
    '从 A 到 B 的通路', '重置筛选', '打开通路详情', '不要打开结构检索', '这个酶的反应是什么？']) {
    assert.equal(helpRequest(q), undefined, q)
  }
})
