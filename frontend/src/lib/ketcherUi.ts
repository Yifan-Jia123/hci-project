import type { Lang } from './i18n'

const labels: Record<string, string> = {
  'Molecules': '小分子', 'Macromolecules': '大分子',
  'Clear Canvas': '清空画布', 'Open...': '打开…', 'Save as...': '另存为…',
  'Undo': '撤销', 'Redo': '重做', 'Copy': '复制', 'Paste': '粘贴', 'Cut': '剪切',
  'Aromatize': '芳香化', 'Dearomatize': '去芳香化', 'Layout': '自动布局', 'Clean Up': '整理结构',
  'Calculate CIP': '计算 CIP 构型', 'Check Structure': '检查结构', 'Calculated Values': '计算属性',
  'Calculate properties': '计算属性', 'Add/Remove explicit hydrogens': '添加／移除显式氢',
  '3D Viewer': '三维查看器', 'Settings': '设置', 'Help': '帮助', 'About': '关于', 'Fullscreen mode': '全屏模式',
  'Hand Tool': '拖动画布', 'Hand tool': '拖动画布', 'Select Rectangle': '矩形选择',
  'Rectangle Selection': '矩形选择', 'Lasso Selection': '套索选择', 'Fragment Selection': '片段选择',
  'Erase': '擦除', 'Single Bond': '单键', 'Double Bond': '双键', 'Triple Bond': '三键',
  'Aromatic Bond': '芳香键', 'Any Bond': '任意键', 'Single/Double Bond': '单键／双键',
  'Single/Aromatic Bond': '单键／芳香键', 'Double/Aromatic Bond': '双键／芳香键',
  'Single Up Bond': '实楔键', 'Single Down Bond': '虚楔键', 'Single Up/Down Bond': '波浪键',
  'Chain': '碳链', 'Stereochemistry': '立体化学', 'Charge Plus': '增加电荷', 'Charge Minus': '减少电荷',
  'S-Group': '结构组', 'R-Group Label Tool': 'R 基团标记', 'Create a monomer': '创建单体',
  'Reaction Plus Tool': '反应加号', 'Arrow Open Angle Tool': '反应箭头', 'Reaction Mapping Tool': '反应映射',
  'Shape Ellipse': '椭圆', 'Add text': '添加文字', 'Add Image': '添加图片',
  'Benzene': '苯环', 'Cyclopentadiene': '环戊二烯', 'Cyclohexane': '环己烷',
  'Cyclopentane': '环戊烷', 'Cyclopropane': '环丙烷', 'Cyclobutane': '环丁烷',
  'Cycloheptane': '环庚烷', 'Cyclooctane': '环辛烷', 'Structure Library': '结构库',
  'Hydrogen': '氢', 'Carbon': '碳', 'Nitrogen': '氮', 'Oxygen': '氧', 'Sulfur': '硫',
  'Phosphorus': '磷', 'Fluorine': '氟', 'Chlorine': '氯', 'Bromine': '溴', 'Iodine': '碘',
  'Periodic Table': '元素周期表', 'Any atom': '任意原子', 'Extended Table': '扩展元素表',
  'Switch to Macromolecule mode': '切换到大分子模式', 'Switch to Molecule mode': '切换到小分子模式',
  'Switch to sequence layout mode': '切换到序列布局', 'Create Antisense Strand': '创建反义链',
  'Search by name...': '按名称搜索…', 'Hide library': '隐藏结构库', 'Show library': '显示结构库',
  'Favorites': '收藏', 'Presets': '预设', 'Sugars': '糖', 'Bases': '碱基', 'Phosphates': '磷酸基团',
  'Nucleotides': '核苷酸', 'Peptides': '肽', 'Number of monomers in a line': '每行单体数',
  'Filter presets by phosphate position': '按磷酸基团位置筛选预设',
  'Open': '打开', 'Save': '保存', 'Cancel': '取消', 'Close': '关闭', 'Apply': '应用',
  'OK': '确定', 'Reset': '重置', 'Reset to Defaults': '恢复默认设置',
  'File': '文件', 'Format': '格式', 'File format': '文件格式', 'Filename': '文件名',
  'File name': '文件名', 'Select file': '选择文件', 'Open file': '打开文件',
  'Paste from clipboard': '从剪贴板粘贴', 'Copy to clipboard': '复制到剪贴板',
  'Paste your structure here': '在此粘贴分子结构', 'Input': '输入', 'Output': '输出',
  'Options': '选项', 'General': '常规', 'Atoms': '原子', 'Bonds': '化学键',
  'Atom Properties': '原子属性', 'Bond Properties': '化学键属性', 'Label': '标签',
  'Charge': '电荷', 'Isotope': '同位素', 'Valence': '化合价', 'Radical': '自由基',
  'None': '无', 'Name': '名称', 'Value': '值', 'Error': '错误', 'Warning': '提示',
  'Loading...': '正在加载…', 'No results found': '未找到结果',
  'Open structure': '打开分子结构', 'Save Structure': '保存分子结构',
  'or drag file here': '或将文件拖到此处', 'OPEN FROM FILE': '从文件打开',
  'Image Recognition service is not available': '图像识别服务不可用',
  'File name:': '文件名：', 'File format:': '文件格式：', 'Preview': '预览',
  'Save to Templates': '保存为模板', 'Reset to Select Tool': '返回选择工具',
  'After Paste': '粘贴后', 'Rotation Step, º': '旋转步长（度）',
  'Show valence warnings': '显示化合价警告', 'Atom coloring': '原子着色',
  'Font': '字体', 'Font size': '字号', 'Sub font size': '下标字号',
  'Reaction component margin size': '反应组分间距', 'Image resolution': '图像分辨率',
  'low': '低', 'high': '高', 'Show the Stereo flags': '显示立体化学标记',
  'Label display at stereogenic centers': '立体中心标签显示', 'IUPAC style': 'IUPAC 样式',
  'Absolute Center color': '绝对构型中心颜色', 'AND Centers color': 'AND 立体中心颜色',
  'OR Centers color': 'OR 立体中心颜色', 'Color stereogenic centers': '立体中心着色',
  'Labels Only': '仅标签', 'Auto fade And/Or center labels': '自动淡化 AND／OR 中心标签',
  'Text of Absolute flag': '绝对构型标记文字', 'Text of AND flag': 'AND 标记文字',
  'Text of OR flag': 'OR 标记文字', 'Text of Mixed flag': '混合构型标记文字',
  'Ignore the chiral flag': '忽略手性标记', 'Display carbon explicitly': '显式显示碳原子',
  'Display charge': '显示电荷', 'Display valence': '显示化合价', 'Show hydrogen labels': '显示氢原子标签',
  'Terminal and Hetero': '末端及杂原子', 'Aromatic Bonds as circle': '用圆圈表示芳香键',
  'Bond length': '键长', 'Bond spacing': '键间距', 'Bond thickness': '键线宽度',
  'Stereo (Wedge) bond width': '立体楔形键宽度', 'Hash spacing': '虚楔线间距',
  '% of length': '占键长百分比', 'Server': '服务设置', 'Smart-layout': '智能布局',
  'Ignore stereochemistry errors': '忽略立体化学错误', 'Ignore pseudoatoms at mass': '计算质量时忽略伪原子',
  'Add Rsites at mass calculation': '计算质量时包含 R 位点',
  'Add Isotopes at mass calculation': '计算质量时包含同位素',
  'Valence mode': '化合价模式', 'Default': '默认', 'Display mode': '显示模式',
  'Lines': '线条', 'Background color': '背景颜色', 'Light': '浅色', 'Dark': '深色',
  'Label coloring': '标签着色', 'Bright': '明亮', 'Options for Debugging': '调试选项',
  'Show atom Ids': '显示原子编号', 'Show bonds Ids': '显示化学键编号',
  'Show half bonds Ids': '显示半键编号', 'Show loop Ids': '显示环编号',
  'Set ACS Settings': '应用 ACS 设置', 'Feedback': '反馈', 'Ok': '确定',
}

const lowercaseLabels = Object.fromEntries(Object.entries(labels).map(([key, value]) => [key.toLowerCase(), value]))

const KETCHER_PALETTE: Array<[string, string]> = [
  ['#167782', '#0b2148'],
  ['#00838f', '#1b3a66'],
  ['#005662', '#0b2148'],
  ['#2e858f', '#244a7c'],
  ['#188794', '#1b3a66'],
  ['#43b5c0', '#b89345'],
  ['#4fb3bf', '#a17e36'],
  ['#f3f8f9', '#f6f2e6'],
  ['#f8feff', '#fbf8ef'],
]

function rgbChannels(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

const KETCHER_THEME_MAP: Array<[RegExp, string]> = KETCHER_PALETTE.flatMap(([from, to]) => {
  const [r, g, b] = rgbChannels(from)
  const [tr, tg, tb] = rgbChannels(to)
  const spaced = (red: number, green: number, blue: number) => `${red},\\s*${green},\\s*${blue}`
  return [
    [new RegExp(from, 'gi'), to],
    [new RegExp(`%23${from.slice(1)}`, 'gi'), `%23${to.slice(1)}`],
    [new RegExp(`rgb\\(\\s*${spaced(r, g, b)}\\s*\\)`, 'gi'), `rgb(${tr}, ${tg}, ${tb})`],
    [new RegExp(`rgba\\(\\s*${spaced(r, g, b)}\\s*,\\s*([\\d.]+)\\s*\\)`, 'gi'), `rgba(${tr}, ${tg}, ${tb}, $1)`],
  ] as Array<[RegExp, string]>
})

function recolorKetcherCss(text: string): string {
  let next = text
  for (const [pattern, replacement] of KETCHER_THEME_MAP) next = next.replace(pattern, replacement)
  return next
}

/** Recolor Ketcher's bundled teal theme to the Atlas navy/gold palette. The
 *  editor ships as a standalone iframe with its own stylesheet, so declarations
 *  have to be rewritten inside that document's CSSOM; each touched property is
 *  recorded so unmounting can restore the original sheet. */
export function themeKetcherUi(document: Document): () => void {
  const view = document.defaultView
  const originals: Array<{ style: CSSStyleDeclaration; prop: string; value: string; priority: string }> = []
  const processed = new WeakSet<CSSRule>()
  const recolorStyle = (style: CSSStyleDeclaration) => {
    const updates: Array<[string, string, string, string]> = []
    for (let index = 0; index < style.length; index += 1) {
      const prop = style[index]
      const value = style.getPropertyValue(prop)
      const next = recolorKetcherCss(value)
      if (next !== value) updates.push([prop, value, next, style.getPropertyPriority(prop)])
    }
    for (const [prop, value, next, priority] of updates) {
      style.setProperty(prop, next, priority)
      originals.push({ style, prop, value, priority })
    }
  }
  const visit = (rules: CSSRuleList) => {
    for (const rule of Array.from(rules)) {
      if (processed.has(rule)) continue
      processed.add(rule)
      const style = (rule as CSSStyleRule).style
      if (style) recolorStyle(style)
      const nested = (rule as CSSGroupingRule).cssRules
      if (nested) visit(nested)
    }
  }
  const scan = () => {
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        if (sheet.cssRules) visit(sheet.cssRules)
      } catch {
        // Inaccessible stylesheets are left untouched.
      }
    }
  }
  scan()
  // Ketcher mounts most of its UI lazily and emotion injects its rules after the
  // iframe has loaded, so keep picking up new rules until the drawer closes.
  const observer = new MutationObserver(scan)
  observer.observe(document.head ?? document.documentElement, { childList: true, subtree: true, characterData: true })
  const timer = view?.setInterval(scan, 250)
  return () => {
    observer.disconnect()
    if (timer !== undefined) view?.clearInterval(timer)
    for (const { style, prop, value, priority } of originals.reverse()) {
      try {
        style.setProperty(prop, value, priority)
      } catch {
        // Ignore declarations that disappeared with the document.
      }
    }
    originals.length = 0
  }
}

function translatedLabel(value: string): string {
  const trimmed = value.trim().replace(/\s+/g, ' ')
  const shortcut = trimmed.match(/^(.*?)( \([^()]+\))$/)
  const translated = lowercaseLabels[trimmed.toLowerCase()] ?? (shortcut && lowercaseLabels[shortcut[1].toLowerCase()] ? lowercaseLabels[shortcut[1].toLowerCase()] + shortcut[2] : undefined)
  return translated ? value.replace(value.trim(), translated) : value
}

export function localizeKetcherUi(document: Document, lang: Lang): () => void {
  const previousLang = document.documentElement.lang
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en'
  const changes: Array<() => void> = []
  const observer = new MutationObserver(update)

  function update() {
    if (lang !== 'zh') return
    observer.disconnect()
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    let node = walker.nextNode()
    while (node) {
      const text = node as Text
      if (!text.parentElement?.closest('svg, script, style, textarea, [contenteditable="true"]')) {
        const original = text.data
        const translated = translatedLabel(original)
        if (original !== translated) {
          text.data = translated
          changes.push(() => { if (text.data === translated) text.data = original })
        }
      }
      node = walker.nextNode()
    }
    for (const element of document.querySelectorAll('[title], [aria-label], [placeholder]')) {
      for (const attribute of ['title', 'aria-label', 'placeholder']) {
        const original = element.getAttribute(attribute)
        if (!original) continue
        const translated = translatedLabel(original)
        if (original !== translated) {
          element.setAttribute(attribute, translated)
          changes.push(() => { if (element.getAttribute(attribute) === translated) element.setAttribute(attribute, original) })
        }
      }
    }
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['title', 'aria-label', 'placeholder'] })
  }

  update()
  return () => {
    observer.disconnect()
    for (const restore of changes.reverse()) restore()
    document.documentElement.lang = previousLang
  }
}
