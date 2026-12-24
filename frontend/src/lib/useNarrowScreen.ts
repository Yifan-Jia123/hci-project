import { useSyncExternalStore } from 'react'

const narrow = window.matchMedia('(max-width: 760px)')

function subscribe(listener: () => void) {
  narrow.addEventListener('change', listener)
  return () => narrow.removeEventListener('change', listener)
}

export function useNarrowScreen() {
  return useSyncExternalStore(subscribe, () => narrow.matches)
}
