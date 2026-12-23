import test from 'node:test'
import assert from 'node:assert/strict'
import { locateCommand, pathCommand } from '../src/lib/assistantPathway.ts'

test('map follow-up reuses the query even when enzymes precede compound hits', () => {
  const reply = { searchQuery: '柠檬烯', references: [
    { kind: 'enzyme', id: 'ENZ000030' },
    { kind: 'compound', id: 'CHEBI:15384' },
    { kind: 'compound', id: 'CHEBI:17219' },
  ] }
  for (const text of ['给我在图谱上标出来', '把它在图上标出来', '帮我在图谱上标出柠檬烯', 'Show it on the map']) {
    assert.equal(pathCommand(text), undefined)
    assert.deepEqual(locateCommand(text, reply), { kind: 'locate', query: '柠檬烯' })
  }
  assert.equal(locateCommand('高亮第二个化合物', reply).query, 'CHEBI:17219')
  assert.equal(locateCommand('在图上标出第一个酶', reply).query, 'ENZ000030')
  assert.equal(locateCommand('标出CHEBI:15384', reply).query, 'CHEBI:15384')
  assert.equal(locateCommand('高亮第三个化合物', reply).query, '')
  assert.equal(locateCommand('给我在图谱上标出来').query, '')
  for (const text of ['如何在图上标出来', '不要高亮', '高亮第二条通路', '取消高亮', '加入清单']) {
    assert.equal(locateCommand(text, reply), undefined)
  }
})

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
