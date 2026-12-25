export type TourTarget = 'map' | 'overview' | 'search' | 'filters' | 'downloads'
export type ToolGuide = 'blast' | 'structure'
export type HelpDestination = ToolGuide | 'library' | 'downloads' | 'workspace' | 'shortcuts'
type Article = {
  match: RegExp
  title: [string, string]
  steps: [string, string][]
  tour?: TourTarget | ToolGuide
  open?: HelpDestination
}

// The assistant and the drawer walkthroughs share the same application copy.
export const topics = {
  structure: {
    match: /结构检索|结构搜索|画结构|结构编辑器|ketcher|smiles|inchikey|structure search/i,
    title: ['结构检索', 'Structure search'], open: 'structure', tour: 'structure',
    steps: [
      ['SMILES 用文本表示分子结构，InChIKey 是结构标识符。这里支持这两种文本输入，不支持直接上传 PDB 文件。', 'SMILES describes a molecular structure in text. InChIKey identifies it. Both are accepted here. PDB upload is unavailable.'],
      ['在搜索栏左侧的下拉菜单选「结构检索」，输入 SMILES 或 InChIKey，也可以绘制结构或载入示例。', 'Choose Structure search from the search mode menu. Enter SMILES or an InChIKey, draw a molecule or load the example.'],
      ['按回车提交文本，或绘制完成后点击「检索数据库」。', 'Press Enter for text, or choose Search database after drawing.'],
      ['在匹配结果中查看化合物。有 ChEBI 编号时，可点击「检索相关酶」进入检索库。', 'Review matched compounds. For a ChEBI match, use Find related enzymes to open the library.'],
    ],
  },
  blast: {
    match: /blast|同源检索|同源搜索|序列检索|序列搜索|homolog search|sequence search/i,
    title: ['BLAST 同源检索', 'BLAST homolog search'], open: 'blast', tour: 'blast',
    steps: [
      ['在搜索栏左侧的下拉菜单选「BLAST 同源检索」。也可以将带标题的 FASTA 直接粘贴到关键词框。', 'Choose BLAST homolog search from the search mode menu or paste a FASTA entry with a header into the keyword field.'],
      ['输入区支持蛋白质序列或 FASTA，也可以点击「示例」。', 'The input accepts a protein sequence or FASTA. An Example button is available.'],
      ['点击「运行 BLAST」。有命中时，可以在图谱、列表或卡片中查看结果。', 'Select Run BLAST. View hits as a graph, list or cards.'],
    ],
  },
  downloads: {
    match: /下载|导出|清单|打包|\bzip\b|download|export|queue/i,
    title: ['待下载清单与导出', 'Download list and export'], open: 'downloads', tour: 'downloads',
    steps: [
      ['从检索结果或酶详情添加记录。要导出通路，可在通路结果卡片上加入清单。', 'Add records from the library or an enzyme page. Add pathways from route cards.'],
      ['打开「待下载清单」，在酶与通路之间切换，核对记录。', 'Open the download list, switch between enzymes and pathways, and review the entries.'],
      ['在导出设置中选择格式和可用字段，再点击下载。通路 ZIP 包含分步表、合并表和 Markdown 路线图。', 'Choose the format and available fields, then download. Pathway ZIP files contain step tables, a combined table and a Markdown diagram.'],
    ],
  },
  comparison: {
    match: /对比|比较|compar(?:e|ison)/i,
    title: ['并排对比记录', 'Compare records'], open: 'library',
    steps: [
      ['在检索库中勾选至少两条酶记录，再点击对比。', 'Select at least two enzyme records in the library and choose Compare.'],
      ['可以跨页勾选。更换检索词或筛选条件会清除临时选择。', 'Selections survive pagination. A new query or filter clears temporary selections.'],
    ],
  },
  filters: {
    match: /筛选|过滤|检索集|检索范围|filter|search set/i,
    title: ['检索集与筛选', 'Search set and filters'], open: 'library', tour: 'filters',
    steps: [
      ['顶部检索集决定检索范围。图谱左侧筛选栏可调整图中显示的内容。', 'The search set defines the scope. The left sidebar filters the map.'],
      ['在检索库点击「筛选」，可按数据来源、物种及 EC 编号缩小列表。', 'In the library, choose Filters to narrow results by source, organism and EC number.'],
      ['点助手条件标签的 × 可移除单项。「重置筛选」保留检索词和顶部检索集。', 'Remove a tag with ×. Reset filters keeps the keyword and search set.'],
    ],
  },
  pathway: {
    match: /通路|连星|追踪|路径检索|pathway|trace a route/i,
    title: ['通路检索与追踪', 'Pathway search and tracing'], tour: 'search',
    steps: [
      ['在搜索栏左侧的下拉菜单选「通路检索」，填写起点和终点。也可以在助手输入「从 A 到 B 的通路」，用化合物名或编号替换 A 和 B。', 'Choose pathway search on the map and enter both endpoints. Or ask for a pathway from A to B using compound names or IDs.'],
      ['第一条候选通路会自动高亮。发送「换成第二条」切换，或「放大第一步」定位。', 'The first route is highlighted automatically. Try “Show route 2” or “Focus step 1”.'],
      ['追踪模式下逐个点击相邻节点。发送「取消追踪」回到原来的选择。', 'In trace mode, click adjacent nodes. Use “Cancel trace” to restore your selection.'],
    ],
  },
  overview: {
    match: /小地图|总览图|金框|迷路|当前位置|mini.?map|gold frame/i,
    title: ['小地图定位', 'Map overview'], tour: 'overview',
    steps: [['右上角小地图的金框表示当前视野。拖动金框或点击小地图上的其他位置即可移动。', 'The gold frame marks your viewport. Drag it or click another spot on the overview to move.']],
  },
  map: {
    match: /星图|图谱|光点|连线|箭头|缩放|节点|graph|map|arrows?|zoom/i,
    title: ['读懂星图', 'Reading the map'], tour: 'map',
    steps: [
      ['光点代表化合物。拖动空白处移动星图，滚轮缩放。悬停查看名称和编号，点击查看结构式与属性，金色外圈标示选中的光点。', 'Dots represent compounds. Drag to pan and scroll to zoom. Hover for the name and ID, then click for the structure and properties. A gold ring marks the selection.'],
      ['点击连线或酶标签查看方向。→ 指向产物，↔ 表示双向均有记录，○ 表示方向未知。', 'Click a line or enzyme label for direction. → points to the product, ↔ means both directions are recorded, ○ means unknown.'],
      ['通路高亮和追踪会改变节点与连线的显示。判断反应方向时请看箭头。', 'Highlighting and tracing change the display of nodes and edges. Read arrows for reaction direction.'],
    ],
  },
  shortcuts: {
    match: /快捷键|键盘|shortcuts?|keyboard/i,
    title: ['键盘快捷键', 'Keyboard shortcuts'], open: 'shortcuts',
    steps: [['按 / 聚焦搜索，按 ? 打开快捷键列表。助手里按 Ctrl + Enter 发送。', 'Press / for search or ? for shortcuts. Send a message with Ctrl + Enter.'], ['清单支持 Ctrl / ⌘ + Z 撤销，Ctrl / ⌘ + Shift + Z 重做。', 'Use Ctrl / ⌘ + Z to undo and Ctrl / ⌘ + Shift + Z to redo a list change.']],
  },
  workspace: {
    match: /工作区|个性化|偏好设置|workspace|preferences/i,
    title: ['个性化工作区', 'Personal workspace'], open: 'workspace',
    steps: [['打开「工具」中的「个性化工作区」，调整图谱显示和检索结果偏好。', 'Open Personal workspace in Tools to adjust the map and result display preferences.']],
  },
  library: {
    match: /检索库|查找酶|检索酶|搜索酶|library|find an enzyme/i,
    title: ['检索库', 'Search library'], open: 'library', tour: 'search',
    steps: [['进入检索库，输入名称或编号后点击搜索。点击结果中的酶名称可查看详情。', 'Search the library by name or ID, then select a record to view its details.'], ['也可以对助手说「在检索库搜索」并附上关键词。', 'You can also ask the assistant to search for a keyword in the library.']],
  },
  assistant: {
    match: /小助手|数据库助手|侧边栏|悬浮窗|assistant|dock mode/i,
    title: ['助手与侧边栏', 'Assistant and sidebar'],
    steps: [
      ['点击快捷指令，或在输入框提问。带铅笔的指令可以先编辑再发送。', 'Select a shortcut or type a question. Pencil shortcuts can be edited before sending.'],
      ['窗口宽度达到 1100 像素时，点击标题栏的「侧边栏」固定助手。拖动左侧分隔线调宽，双击重置。', 'At 1100 pixels or wider, choose Dock. Drag the left divider to resize or double-click to reset.'],
      ['点击「新对话」可清除聊天历史，页面上的选择会保留。', 'New chat clears the conversation and keeps page selections.'],
    ],
  },
  tour: {
    match: /新手|引导|入门|guided tour|getting started/i,
    title: ['新手引导', 'Guided tour'], tour: 'map',
    steps: [['跟随五步引导熟悉星图、小地图、搜索、筛选和下载。可以随时跳过或按 Esc 退出。', 'Explore the map, overview, search, filters and downloads in five steps. Skip or press Esc to exit.']],
  },
} satisfies Record<string, Article>

export type Topic = keyof typeof topics
export const topicKeys = Object.keys(topics) as Topic[]
export const articleFor = (key: Topic): Article => topics[key]

export function helpRequest(text: string, previous?: Topic): { topic: Topic | 'index'; guide?: boolean; open?: boolean } | undefined {
  const q = text.trim().replace(/[。！？?!]+$/, '')
  if (/^(帮助|使用帮助|项目帮助|功能介绍|你能做什么|help|what can you do)$/i.test(q)) return { topic: 'index' }
  if (/不要|不用|取消|退出|关闭|don't|do not/i.test(q)) return
  const guide = /带我(?:操作|走|看|学|使用)|一步步教我|(?:启动|开始)(?:新手)?引导|walk me through|guide me/i.test(q)
  const open = /^(?:请|帮我|请帮我)?(?:直接)?(?:打开|启动|进入|open |start )/i.test(q)
  const topic = topicKeys.find(key => topics[key].match.test(q))
  if (!topic && guide) return { topic: previous ?? 'tour', guide: true }
  if (!topic) return
  const article = articleFor(topic)
  const question = /怎么|怎样|如何|在哪|哪里|找不到|不会用|什么意思|什么含义|代表什么|有什么用|有什么功能|干什么|做什么用|支持什么|支持哪些|什么格式|区别|教程|使用方法|教我|帮助手册|\b(?:how|where|help|tutorial|what does|what do|what formats)\b/i.test(q)
    || /^(?:SMILES|InChIKey|BLAST|结构检索|金框)\s*是什么|^什么是\s*(?:SMILES|InChIKey|BLAST|结构检索|金框)|^what is (?:smiles|inchikey|blast)/i.test(q)
  if (question && !guide) return { topic }
  if (guide || (topic === 'tour' && (open || q === '新手引导'))) return { topic, guide: true }
  if (open && article.open && !/详情|第[一二三四五六七八九十\d]|搜索.+|检索库.+/.test(q)) return { topic, open: true }
}
