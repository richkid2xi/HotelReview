import { useEffect, useSyncExternalStore } from 'react'

export const phoneQuery = '(max-width: 767px), (orientation: landscape) and (max-height: 500px) and (max-width: 1000px)'

const subscribe = (change: () => void) => {
  const media = window.matchMedia(phoneQuery)
  media.addEventListener('change', change)
  return () => media.removeEventListener('change', change)
}

export const usePhone = () => useSyncExternalStore(subscribe, () => window.matchMedia(phoneQuery).matches)

export function useViewportChrome(light: boolean) {
  useEffect(() => {
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', light ? '#eeeee7' : '#151614')
  }, [light])
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const style = document.documentElement.style
    const clear = () => {
      style.removeProperty('--visible-height')
      style.removeProperty('--visible-top')
    }
    const sync = () => {
      if (viewport.scale === 1 && window.innerHeight - viewport.height > 80) {
        style.setProperty('--visible-height', `${viewport.height}px`)
        style.setProperty('--visible-top', `${viewport.offsetTop}px`)
      } else clear()
    }
    viewport.addEventListener('resize', sync)
    viewport.addEventListener('scroll', sync)
    sync()
    return () => {
      viewport.removeEventListener('resize', sync)
      viewport.removeEventListener('scroll', sync)
      clear()
    }
  }, [])
}
