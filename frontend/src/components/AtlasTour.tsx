import { useEffect, useState } from 'react'
import { Compass } from 'lucide-react'
import { readCache, writeCache } from '../lib/browserCache'
import { useLang } from '../lib/i18n'
import { articleFor, type ToolGuide, type TourTarget } from '../lib/assistantHelp'
import '../styles/atlas-tour.css'

const steps = [
  {
    target: 'map',
    zh: ['探索星图', '拖动空白处移动星图，滚轮缩放。悬停光点看名称和编号，点击查看结构式与属性。点击连线可查看参与反应的酶。'],
    en: ['Explore the map', 'Drag to pan and scroll to zoom. Hover over a dot for its name and ID. Click it for the structure and properties, or click a line to see the enzymes.'],
  },
  {
    target: 'overview',
    zh: ['找到当前位置', '右上角的金框代表当前视野。试试拖动金框，或点击总览图的其他位置快速跳转。'],
    en: ['Find your position', 'The gold frame shows your current view. Drag it or click another spot on the overview to jump there.'],
  },
  {
    target: 'search',
    zh: ['选择检索方式', '在左侧展开的菜单里切换检索方式。点击「关键词」可再次展开，选择通路、BLAST 或结构检索。右侧菜单可切换图谱、列表和卡片。'],
    en: ['Choose a search mode', 'Switch search modes in the open menu on the left. Click Text to reopen it and choose Pathway, BLAST or Structure. The right menu switches between Graph, List and Cards.'],
  },
  {
    target: 'filters',
    zh: ['缩小查看范围', '打开左侧筛选栏，按需要调整筛选条件。收起侧栏可以腾出更多空间查看星图。'],
    en: ['Narrow the view', 'Use the filters on the left to narrow the results. Collapse the panel for more room to explore.'],
  },
  {
    target: 'downloads',
    zh: ['收集并下载记录', '将需要的酶或通路加入待下载清单，再从顶部导航打开清单，选择格式并下载。以后可从「帮助」重新打开引导。'],
    en: ['Collect and download records', 'Add enzymes or pathways to your download list. Open it from the navigation bar to choose a format and download. Replay this tour from Help.'],
  },
]

export function AtlasTour({ replay, auto, onExit, startAt }: { replay: boolean; auto: boolean; onExit: () => void; startAt?: TourTarget }) {
  const { lang } = useLang()
  const zh = lang === 'zh'
  const [step, setStep] = useState(() => {
    if (replay) return Math.max(0, steps.findIndex(item => item.target === startAt))
    const seen = readCache<boolean>('atlasTourSeen', false, (value): value is boolean => typeof value === 'boolean')
    return auto && !seen ? -1 : null
  })
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (step === null || ready) return
    const observer = new MutationObserver(check)
    function check() {
      if (!document.querySelector('.home-map-page:not(.map-hidden) .home-live-map')) return
      observer.disconnect()
      setReady(true)
    }
    observer.observe(document.querySelector('.main-area') ?? document.body, { childList: true, subtree: true })
    check()
    // Keep a manual walkthrough dismissible even if the graph request fails.
    const timer = replay ? window.setTimeout(() => setReady(true), 1500) : undefined
    return () => { observer.disconnect(); window.clearTimeout(timer) }
  }, [step, ready])

  const visible = ready && step !== null && (step >= 0 || auto)
  const showModes = visible && steps[step]?.target === 'search'
  useEffect(() => {
    if (!showModes) return
    const trigger = document.querySelector<HTMLButtonElement>(
      '.home-map-page:not(.map-hidden) .home-search-modes .search-dropdown-trigger',
    )
    if (!trigger || trigger.ariaExpanded === 'true') return
    trigger.click()
    return () => {
      if (trigger.ariaExpanded === 'true') trigger.click()
    }
  }, [showModes])

  function close() {
    setStep(null)
    onExit()
  }
  useEffect(() => {
    if (!visible) return
    writeCache('atlasTourSeen', true)
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
      if (event.target instanceof Element && event.target.closest('input, textarea, [contenteditable]')) return
      close()
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [visible, onExit])

  if (!visible) return null
  const welcome = step === -1
  const last = step === steps.length - 1
  const [title, description] = welcome
    ? zh ? ['初次探索星图？', '点光点看化合物，点连线看酶。也可以直接搜索名称或编号。']
      : ['New to the atlas?', 'Select a dot for a compound or a line for enzymes. You can also search by name or ID.']
    : steps[step][zh ? 'zh' : 'en']
  return (
    <section className="atlas-tour" data-target={steps[step]?.target} aria-labelledby="atlas-tour-title">
      <div aria-live="polite" aria-atomic="true">
        <div className="atlas-tour-label">
          <Compass size={16} aria-hidden="true" />{zh ? '新手引导' : 'Guided tour'}
          {!welcome && <span>{step + 1} / {steps.length}</span>}
        </div>
        <h2 id="atlas-tour-title">{title}</h2>
        <p>{description}</p>
      </div>
      <div className="atlas-tour-actions">
        {!last && <button type="button" onClick={close}>{zh ? '跳过' : 'Skip'}</button>}
        {step > 0 && <button type="button" onClick={() => setStep(step - 1)}>{zh ? '上一步' : 'Back'}</button>}
        <button type="button" onClick={last ? close : () => setStep(step + 1)}>
          {welcome ? (zh ? '开始 5 步引导' : 'Start 5-step tour') : last ? (zh ? '完成' : 'Finish') : (zh ? '下一步' : 'Next')}
        </button>
      </div>
    </section>
  )
}

export function DrawerGuide({ tool, onExit }: { tool: ToolGuide; onExit: () => void }) {
  const { lang } = useLang()
  const zh = lang === 'zh'
  const [index, setIndex] = useState(0)
  const article = articleFor(tool)
  const last = index === article.steps.length - 1
  return <section className="drawer-guide" data-step={index} aria-label={zh ? '操作引导' : 'Walkthrough'}>
    <div aria-live="polite">
      <strong><Compass size={16} />{article.title[zh ? 0 : 1]} · {index + 1} / {article.steps.length}</strong>
      <p>{article.steps[index][zh ? 0 : 1]}</p>
    </div>
    <div className="atlas-tour-actions">
      {!last && <button type="button" onClick={onExit}>{zh ? '退出引导' : 'Exit guide'}</button>}
      {index > 0 && <button type="button" onClick={() => setIndex(index - 1)}>{zh ? '上一步' : 'Back'}</button>}
      <button type="button" onClick={last ? onExit : () => setIndex(index + 1)}>
        {last ? (zh ? '完成' : 'Finish') : (zh ? '下一步' : 'Next')}
      </button>
    </div>
  </section>
}
