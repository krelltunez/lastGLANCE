import { useCallback, useSyncExternalStore } from 'react'

/** Whether a media query matches, kept current: a fold or a rotation changes
 *  the answer with the component mounted. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback((onChange: () => void) => {
    const mq = window.matchMedia(query)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [query])
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches)
}
