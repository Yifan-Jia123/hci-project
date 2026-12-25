export const inchikeyPattern = /^[A-Z]{14}-[A-Z]{10}-[A-Z]$/i

/** Recognize notation only in the user's input. Ketcher validates the molecule. */
export function structureInput(question: string): string | undefined {
  if (/不要|不用|取消|解释|什么意思|怎么用|如何使用|don't|do not|explain/i.test(question)) return
  const embedded = question.match(/[A-Z]{14}-[A-Z]{10}-[A-Z]\b/i)
  if (embedded) return embedded[0].toUpperCase()
  const candidates = question.split(/[\s，。！？；：“”「」\u4e00-\u9fff]+/).filter(Boolean)
  if (candidates.length > 1 || /[\u4e00-\u9fff]/.test(question)) {
    const matches = candidates.filter(token => token !== question && isNotation(token))
    if (matches.length === 1) return matches[0]
  }
  const text = question.trim().replace(/[。？！!?]+$/, '')
    .replace(/^(?:请|帮我|给我|用|搜索|检索|查找|查一下|查|找|这个结构|这个|\s)+/, '')
    .replace(/(?:对应|相关)?的?(?:相关)?酶(?:有哪些|是什么)?$/, '').trim()
    .replace(/^[「“"'`]|[」”"'`]$/g, '')
  const key = text.replace(/^InChIKey\s*[:：=]?\s*/i, '')
  if (inchikeyPattern.test(key)) return key.toUpperCase()
  const value = text.replace(/^SMILES(?:\s*[:：=]\s*|\s+)/i, '')
  if (!value || /\s/.test(value)) return
  if (value !== text && /^[A-Za-z0-9()[\]@=#+%./\\:-]+$/.test(value)) return value
  return isNotation(value) ? value : undefined
}

function isNotation(value: string) {
  if (/^(?=.*C)(?:Cl|Br|[CNOSPFI]){3,12}$/.test(value)) return true
  // Require chemical syntax for unlabelled input so names and IDs stay keywords.
  if (!/[=#()[\]@\\/]|[1-9].*[1-9]/.test(value)) return
  if (/^(?:Cl|Br|[BCNOPSFIbcnops]|\[[A-Za-z0-9@+\-:]+\]|[0-9()=#%+.\-\\/@])+$/.test(value)
      && /[BCNOPSFIbcnops]/.test(value)) return true
}

export function proteinInput(question: string) {
  const raw = question.trim().replace(/^(?:请|帮我|用|搜索|检索|查找|做|跑|一下|蛋白质?序列|blast|[:：]|\s)+/i, '')
  const sequence = raw.replace(/^>[^\n]*\n/, '').replace(/\s/g, '')
  if (/^>/.test(raw) && /^[ACDEFGHIKLMNPQRSTVWYXBZUO*]+$/i.test(sequence)) return raw
  if (/^[ACDEFGHIKLMNPQRSTVWYXBZUO]{15,}\*?$/.test(sequence)) return raw
}
