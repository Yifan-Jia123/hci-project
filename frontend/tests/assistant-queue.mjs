import test from 'node:test'
import assert from 'node:assert/strict'
import { queuePlan, prepareQueue, commitQueue } from '../src/lib/assistantQueue.ts'

const enzyme = id => ({ id, kind: 'enzyme', name: id })
const context = { page: 'search', library: { checked: ['ENZ003', 'ENZ004'], visibleIds: ['ENZ005','ENZ006'] } }
const replies = [{ references: [enzyme('ENZ001'), enzyme('ENZ002')] }]
const plan = text => queuePlan(text, context, 'ENZ007', replies, [enzyme('ENZ009')], ['ENZ008'])

test('only explicit single additions bypass confirmation', () => {
  assert.equal(plan('把 ENZ000982 加入待下载清单').direct, true)
  assert.equal(plan('把这个酶加入待下载清单').direct, true)
  assert.equal(plan('把它加进去').direct, false)
  assert.equal(plan('不要把 ENZ007 加入清单'), undefined)
  assert.equal(plan('如何清空待下载清单？'), undefined)
  assert.equal(plan('清空待下载清单').kind, 'clear')
  assert.equal(plan('撤销刚才的操作').kind, 'undo')
})

test('resolve visible rows, previous replies, checked rows and recent additions separately', () => {
  assert.deepEqual(plan('把刚才找到的第二个酶加进去').ids, ['ENZ002'])
  assert.deepEqual(plan('把当前页第二条加入清单').ids, ['ENZ006'])
  assert.deepEqual(plan('把勾选的酶都加入清单').ids, ['ENZ003', 'ENZ004'])
  assert.deepEqual(plan('把刚才添加的酶移除').ids, ['ENZ008'])
  assert.deepEqual(plan('把第八条加入清单').ids, [])
  assert.deepEqual(plan('查看待下载清单').kind, 'list')
})

test('validate entire selection, skip duplicates and reject stale confirmations', async () => {
  const queue = { items: [enzyme('ENZ003')], resolve: async ids => ids.map(enzyme), add: () => assert.fail() }
  const command = plan('把勾选的酶都加入清单')
  const preview = await prepareQueue(command, queue, true)
  assert.deepEqual(preview.items, [enzyme('ENZ004')])
  assert.equal(preview.pending, 'add')
  queue.items = []
  assert.match(commitQueue(preview, queue, true).text, /已变化/)
  queue.resolve = async () => [enzyme('ENZ003')]
  assert.equal((await prepareQueue(command, queue, true)).pending, undefined)
})
