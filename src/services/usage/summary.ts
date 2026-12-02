import { useChatStore } from '../chat/store.js'
import * as db from '../chat/db.js'
import type { Session } from '../chat/types.js'
import { costOf } from './pricing.js'

export type UsageSummary = {
  requests: number
  inputTokens: number
  cacheHitTokens: number
  outputTokens: number
  total: number
  peakRequests: number
}

const EMPTY: UsageSummary = { requests: 0, inputTokens: 0, cacheHitTokens: 0, outputTokens: 0, total: 0, peakRequests: 0 }

const summarize = (sessions: Session[]): UsageSummary => {
  const result: UsageSummary = { ...EMPTY }
  for (const session of sessions) {
    for (const message of session.messages) {
      if (message.role !== 'assistant' || !message.usage) {
        continue
      }
      const cost = costOf(message.usage, message.createdAt)
      result.requests += 1
      result.inputTokens += message.usage.input_tokens
      result.cacheHitTokens += message.usage.cache_read_input_tokens
      result.outputTokens += message.usage.output_tokens
      result.total += cost.total
      if (cost.peak) {
        result.peakRequests += 1
      }
    }
  }
  return result
}

/**
 * 汇总全部会话的消耗：所有分支上的回复都计入（被重新生成掉的版本同样花了钱）。
 * 已在缓存里的会话直接读取，其余按需加载；任一加载失败只跳过该会话。
 */
export const loadUsageSummary = async (): Promise<UsageSummary> => {
  const state = useChatStore.getState()
  const cached = new Map(Object.entries(state.sessionCache))
  const missing = state.sessions.filter((session) => !cached.has(session.id))
  await Promise.all(
    missing.map(async (session) => {
      try {
        const loaded = await db.loadSession(session.id)
        if (loaded) {
          cached.set(session.id, loaded)
        }
      } catch {
        // 单个会话读取失败不影响整体汇总
      }
    })
  )
  return summarize([...cached.values()])
}
