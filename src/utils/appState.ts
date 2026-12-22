/**
 * 应用前后台状态：浏览器用 visibilitychange；Android WebView 进入后台时
 * visibilitychange 不一定触发，由原生 appStateChange 通过 setNativeActive 补充。
 * 同时记录最近一次回到前台的时刻，供后台断流后的自动恢复判断。
 */
let nativeInactive = false
let nativeKnown = false
let background = typeof document !== 'undefined' && document.visibilityState === 'hidden'
let lastForegroundAt = 0
const listeners = new Set<() => void>()

const documentHidden = (): boolean =>
  typeof document !== 'undefined' && document.visibilityState === 'hidden'

/** 原生环境以 appStateChange 为准：WebView 的 visibilitychange 在部分机型上不可靠 */
const sync = () => {
  const next = nativeKnown ? nativeInactive : documentHidden()
  if (next === background) {
    return
  }
  background = next
  if (!next) {
    lastForegroundAt = Date.now()
  }
  for (const listener of [...listeners]) {
    listener()
  }
}

export const setNativeActive = (active: boolean): void => {
  nativeKnown = true
  nativeInactive = !active
  sync()
}

export const isAppBackground = (): boolean => background

/** 距最近一次从后台回到前台是否不超过 windowMs */
export const wasRecentlyForeground = (windowMs: number): boolean =>
  lastForegroundAt > 0 && Date.now() - lastForegroundAt <= windowMs

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', sync)
}

/** 等应用回到前台；signal 中止时返回 false，应用已在前台时立即返回 true */
export const waitForAppActive = (signal: AbortSignal): Promise<boolean> => {
  if (!background) {
    return Promise.resolve(true)
  }
  if (signal.aborted) {
    return Promise.resolve(false)
  }
  return new Promise((resolve) => {
    let settled = false
    let unsubscribe: (() => void) | undefined
    const finish = (active: boolean) => {
      if (settled) {
        return
      }
      settled = true
      unsubscribe?.()
      signal.removeEventListener('abort', onAbort)
      resolve(active)
    }
    const check = () => {
      if (!background) {
        finish(true)
      }
    }
    const onAbort = () => finish(false)
    unsubscribe = subscribe(check)
    signal.addEventListener('abort', onAbort, { once: true })
    check()
  })
}
