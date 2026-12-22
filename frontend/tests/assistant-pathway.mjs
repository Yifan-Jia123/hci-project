import test from 'node:test'
import assert from 'node:assert/strict'
import { pathCommand } from '../src/lib/assistantPathway.ts'

test('pathway endpoints come from explicit user input', () => {
  assert.deepEqual(pathCommand('帮我从 A 经过 B 到 C 的通路在图上标出来'), {
    kind: 'search', start: 'A', via: ['B'], end: 'C',
  })
  assert.deepEqual(pathCommand('从 CHEBI:58057 到 CHEBI:15384 有通路吗？'), {
    kind: 'search', start: 'CHEBI:58057', via: [], end: 'CHEBI:15384',
  })
  assert.deepEqual(pathCommand('Show the pathway from compound A to compound B'), {
    kind: 'search', start: 'compound A', via: [], end: 'compound B',
  })
})

test('distinguish a route number from a step number', () => {
  assert.deepEqual(pathCommand('换成第二条看看'), { kind: 'select', number: 2 })
  assert.deepEqual(pathCommand('把第二十一条通路在图上标出来'), { kind: 'select', number: 21 })
  assert.deepEqual(pathCommand('放大第三步'), { kind: 'step', number: 3 })
  assert.equal(pathCommand('恢复刚才的视野').kind, 'restore')
  assert.equal(pathCommand('取消高亮').kind, 'clear')
})

test('navigation does not override queue requests or explanations', () => {
  for (const q of ['把第二条加入清单', '从检索库到详情页', '如何放大第二步？', '不要高亮第二条', '当前通路有多少步？']) {
    assert.equal(pathCommand(q), undefined)
  }
})
