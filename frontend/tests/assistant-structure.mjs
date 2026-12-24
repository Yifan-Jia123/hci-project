import test from 'node:test'
import assert from 'node:assert/strict'
import { structureInput } from '../src/lib/assistantStructure.ts'

test('structure requests preserve notation and stereochemistry', () => {
  const smiles = 'C=C(C)[C@H]1CC=C(C)CC1'
  for (const text of [smiles, 'SMILES=' + smiles, '帮我查 ' + smiles + ' 对应的酶有哪些？']) {
    assert.equal(structureInput(text), smiles)
  }
  assert.equal(structureInput('SMILES: CCO'), 'CCO')
  assert.equal(structureInput('InChIKey=aaaaaaaaaaaaaa-bbbbbbbbbb-c'), 'AAAAAAAAAAAAAA-BBBBBBBBBB-C')
  assert.equal(structureInput('c1ccccc1'), 'c1ccccc1')
})

test('ordinary names, IDs and explanation requests stay outside structure search', () => {
  for (const text of ['CHEBI:15382', 'ENZ000030', '4R柠檬烯', '(4R)-limonene', '解释 SMILES=C=C', '从 A 到 B 的通路']) {
    assert.equal(structureInput(text), undefined)
  }
})
