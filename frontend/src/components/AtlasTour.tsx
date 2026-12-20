import { useEffect, useState } from 'react'
import { Compass } from 'lucide-react'
import { readCache, writeCache } from '../lib/browserCache'
import { useLang } from '../lib/i18n'
import '../styles/atlas-tour.css'

const steps = [
  {
    target: 'map',
    zh: ['探索星图', '拖动空白处移动星图，滚动鼠标滚轮缩放。点击光点查看化合物，点击连线查看参与反应的酶。'],
    en: ['Explore the map', 'Drag empty space to pan and scroll to zoom. Click a dot to inspect a compound or a line to see its enzymes.'],
  },
  {
    target: 'overview',
    zh: ['找到当前位置', '右上角的金框代表当前视野。试试拖动金框，或点击总览图的其他位置快速跳转。'],
    en: ['Find your position', 'The gold frame shows your current view. Drag it or click another spot on the overview to jump there.'],
  },
  {
    target: 'search',
    zh: ['检索酶和通路', '在顶部搜索栏输入名称或编号查找记录。想找两个化合物之间的通路？切换到通路检索，填写起点和终点。'],
    en: ['Search enzymes and pathways', 'Search by name or ID at the top. To find a pathway, switch to pathway search and enter the start and end compounds.'],
  },
  {
    target: 'filters',
    zh: ['缩小查看范围', '打开左侧筛选栏，按需要调整筛选条件。收起侧栏可以腾出更多空间查看星图。'],
    en: ['Narrow the view', 'Use the filters on the left to narrow the results. Collapse the panel for more room to explore.'],
  },
  {
    target: 'downloads',
    zh: ['收集并下载记录', '将需要的酶或通路加入待下载清单，再从顶部导航打开清单，选择格式并下载。以后可从「工具」重新打开引导。'],
    en: ['Collect and download records', 'Add enzymes or pathways to your download list. Open it from the navigation bar to choose a format and download. Replay this tour from Tools.'],
  },
]

export function AtlasTour({ replay, auto, onExit }: { replay: boolean; auto: boolean; onExit: () => void }) {
  const { lang } = useLang()
  const zh = lang === 'zh'
  const [step, setStep] = useState(() => {
    if (replay) return 0
    const seen = readCache<boolean>('atlasTourSeen', false, (value): value is boolean => typeof value === 'boolean')
    return auto && !seen ? -1 : null
  })
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (step === null || ready) return
    const observer = new MutationObserver(check)
    function check() {
      if (!document.querySelector('.home-live-map')) return
      observer.disconnect()
      setReady(true)
    }
    observer.observe(document.querySelector('.main-area') ?? document.body, { childList: true, subtree: true })
    check()
    return () => observer.disconnect()
  }, [step, ready])

  const visible = ready && step !== null && (step >= 0 || auto)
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
    ? zh ? ['初次探索星图？', '用 5 步熟悉星图、检索和下载。你可以边看边试，也可以随时跳过。']
      : ['New to the atlas?', 'Explore the map, search and downloads in five steps. Try the controls as you go or skip at any time.']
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
          {welcome ? (zh ? '开始引导' : 'Start tour') : last ? (zh ? '完成' : 'Finish') : (zh ? '下一步' : 'Next')}
        </button>
      </div>
    </section>
  )
}
