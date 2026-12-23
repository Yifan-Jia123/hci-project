import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown, type LucideIcon } from 'lucide-react'

type Choice<T> = readonly [value: T, icon: LucideIcon, label: string, description?: string]

export function SearchDropdown<T extends string>({ className, label, value, options, onSelect }: {
  className: string
  label: string
  value: T
  options: readonly Choice<T>[]
  onSelect: (value: T) => void
}) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [, Icon, current] = options.find(([key]) => key === value)!

  useLayoutEffect(() => {
    if (!open) return
    menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus({ preventScroll: true })
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !trigger.current?.parentElement?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss, true)
    return () => document.removeEventListener('pointerdown', dismiss, true)
  }, [open])

  function close() {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }

  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      event.stopPropagation()
      close()
      return
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    if (!open) {
      setOpen(true)
      return
    }
    const items = Array.from(menu.current!.querySelectorAll('button'))
    const index = items.findIndex(item => item === document.activeElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
    items[next].focus()
  }

  return (
    <div className={`search-dropdown ${className}`} onKeyDown={handleKey}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}>
      <button type="button" className="search-dropdown-trigger" ref={trigger}
        aria-label={`${label} · ${current}`} title={label} aria-haspopup="menu"
        aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
        <Icon size={16} aria-hidden="true" />
        <span>{current}</span>
        <ChevronDown size={15} aria-hidden="true" />
      </button>
      {open && (
        <div className="search-dropdown-menu" id={id} role="menu" aria-label={label} ref={menu}>
          {options.map(([key, ItemIcon, text, description]) => (
            <button type="button" key={key} role="menuitemradio" aria-checked={key === value}
              tabIndex={-1} onClick={() => { close(); onSelect(key) }}>
              <ItemIcon size={16} aria-hidden="true" />
              <span>{description ?? text}</span>
              {key === value && <Check size={16} aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
