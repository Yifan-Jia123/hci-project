export const inchikeyPattern = /^[A-Z]{14}-[A-Z]{10}-[A-Z]$/i

/** Recognize notation only in the user's input. Ketcher validates the molecule. */
export function structureInput(question: string): string | undefined {
  if (/不要|不用|取消|解释|什么意思|怎么用|如何使用|don't|do not|explain/i.test(question)) return
  const text = question.trim().replace(/[。？！!?]+$/, '')
    .replace(/^(?:请|帮我|给我|用|搜索|检索|查找|查一下|查|找|这个结构|这个|\s)+/, '')
    .replace(/(?:对应|相关)?的?(?:相关)?酶(?:有哪些|是什么)?$/, '').trim()
    .replace(/^[「“"'`]|[」”"'`]$/g, '')
  const key = text.replace(/^InChIKey\s*[:：=]?\s*/i, '')
  if (inchikeyPattern.test(key)) return key.toUpperCase()
  const value = text.replace(/^SMILES(?:\s*[:：=]\s*|\s+)/i, '')
  if (!value || /\s/.test(value)) return
  if (value !== text) return value
  // Require chemical syntax for unlabelled input so names and IDs stay keywords.
  if (!/[=#()[\]@\\/]|[1-9].*[1-9]/.test(value)) return
  if (/^(?:Cl|Br|[BCNOPSFIbcnops]|\[[A-Za-z0-9@+\-:]+\]|[0-9()=#%+.\-\\/@])+$/.test(value)
      && /[BCNOPSFIbcnops]/.test(value)) return value
}
