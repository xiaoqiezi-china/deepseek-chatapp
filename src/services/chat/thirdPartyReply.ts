import { ApiError } from '../api/client.js'
import { isWebUrl } from '../../utils/url.js'
import { toVisionImageDataUrl } from '../../utils/visionImage.js'
import {
  chatCompletionsUrl,
  isOpenCodeApiUrl,
  streamChatCompletion,
  type ChatCompletionContentPart,
  type ChatCompletionMessage,
  type ChatCompletionTool,
  type ChatCompletionToolCall,
} from '../api/thirdParty.js'
import { getFileViewType } from '../attachments.js'
import { searchWithDeepSeek } from '../api/webSearch.js'
import type {
  ServerToolUseBlock,
  WebSearchResult,
  WebSearchToolResultBlock,
} from '../api/types.js'
import type { AssistantMessage, FileAttachment, Message, UserMessage } from './types.js'
import { getContextRounds, getReplyText } from './reply.js'

const MAX_TOOL_ROUNDS = 4

/** Google Gemini 的 OpenAI 兼容接口要求回传 tool_calls 里的 thought_signature。 */
const isGoogleApiUrl = (url: string): boolean => {
  try {
    const labels = new URL(url).hostname.toLowerCase().split('.')
    return labels.length >= 2 && labels[labels.length - 2] === 'googleapis'
  } catch {
    return false
  }
}

const outboundToolCalls = (
  toolCalls: ChatCompletionToolCall[],
  googleApi: boolean
): ChatCompletionToolCall[] =>
  googleApi
    ? toolCalls
    : toolCalls.map((call) => ({
        id: call.id,
        type: call.type,
        function: call.function,
      }))

const WEB_SEARCH_TOOL: ChatCompletionTool = {
  type: 'function',
  function: {
    name: 'web_search',
    description:
      '联网搜索网页。需要实时信息时调用，由 DeepSeek 搜索服务返回网页结果；回答中引用结果时可使用 [citation:N] 标注来源编号。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '要搜索的关键词或完整问题' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
}

export type ThirdPartyReplyInput = {
  /** 本地对话 ID；作为 OpenCode Go 的稳定路由与 Prompt Cache 会话标识。 */
  sessionId: string
  reply: AssistantMessage
  history: Message[]
  question: UserMessage
  prefix?: AssistantMessage
  search: boolean
  latestReminder: string
  systemPrompt: string | null
  config: {
    url: string
    model: string
    apiKey: string
    searchApiKey: string
  }
  /** 读取附件本地原件；第三方图片以 data URL 随请求发送，不经过 DeepSeek Files API。 */
  loadImage: (file: FileAttachment) => Promise<Blob | undefined>
  signal: AbortSignal
  onUpdate: (reply: AssistantMessage) => void
}

const assistantContent = (message: AssistantMessage): string => getReplyText(message).trim()

/**
 * 把本地会话转换成 Chat Completions 上下文。
 * 图片从本地原件编码成标准 image_url；非图片附件和缺少原件的图片保留文字说明。
 */
const toMessages = async ({
  history,
  question,
  prefix,
  systemPrompt,
  latestReminder,
  loadImage,
  signal,
}: Pick<
  ThirdPartyReplyInput,
  'history' | 'question' | 'prefix' | 'systemPrompt' | 'latestReminder' | 'loadImage' | 'signal'
>): Promise<ChatCompletionMessage[]> => {
  const messages: ChatCompletionMessage[] = []
  const imageUrls = new Map<string, Promise<string | null>>()
  const imageUrl = (file: FileAttachment): Promise<string | null> => {
    const loaded = imageUrls.get(file.id)
    if (loaded) {
      return loaded
    }
    const pending = loadImage(file)
      .then((blob) =>
        blob
          ? toVisionImageDataUrl(
              blob,
              blob.type || file.mimeType || getFileViewType(file.name),
              signal
            )
          : null
      )
      .catch((error: unknown) => {
        if (signal.aborted) {
          throw error
        }
        return null
      })
    imageUrls.set(file.id, pending)
    return pending
  }
  const userContent = async (
    message: UserMessage,
    strictImages = false
  ): Promise<string | ChatCompletionContentPart[]> => {
    const parts: ChatCompletionContentPart[] = []
    const text = message.content.trim()
    if (text) {
      parts.push({ type: 'text', text })
    }
    let hasImage = false
    for (const file of message.files) {
      if (!file.isImage) {
        parts.push({
          type: 'text',
          text: `[附件：${file.name}，第三方模型仅支持图片附件]`,
        })
        continue
      }
      const url = await imageUrl(file)
      if (url) {
        parts.push({ type: 'image_url', image_url: { url, detail: 'auto' } })
        hasImage = true
      } else if (strictImages) {
        throw new ApiError('protocol', {
          key: 'thirdPartyImageUnavailable',
          params: { name: file.name },
        })
      } else {
        parts.push({
          type: 'text',
          text: `[图片附件：${file.name}，无法读取或转换本地原件]`,
        })
      }
    }
    if (parts.length === 0) {
      return '（用户发送了附件）'
    }
    return hasImage
      ? parts
      : parts.map((part) => (part.type === 'text' ? part.text : '')).join('\n\n')
  }
  if (systemPrompt) {
    messages.push({ role: 'system', content: systemPrompt })
  }
  const reminders = new Set<string>()
  for (const [, reply] of getContextRounds(history)) {
    if (reply.latestReminder) {
      reminders.add(reply.latestReminder)
    }
  }
  if (latestReminder) {
    reminders.add(latestReminder)
  }
  if (reminders.size > 0) {
    messages.push({
      role: 'system',
      content: `对话环境信息（仅用于理解时间、地点和界面语言）：\n${[...reminders].join('\n')}`,
    })
  }
  for (const [user, reply] of getContextRounds(history)) {
    const content = await userContent(user)
    const answer = assistantContent(reply)
    if (content.length === 0 && !answer) {
      continue
    }
    messages.push({ role: 'user', content })
    if (answer) {
      messages.push({ role: 'assistant', content: answer })
    }
  }
  messages.push({ role: 'user', content: await userContent(question, true) })
  if (prefix?.prefix) {
    const content = assistantContent(prefix)
    if (content) {
      messages.push({ role: 'assistant', content })
    }
  }
  return messages
}

const queryFromArguments = (argumentsText: string): string | null => {
  try {
    const parsed: unknown = JSON.parse(argumentsText)
    if (typeof parsed !== 'object' || parsed === null) {
      return null
    }
    const value = (parsed as Record<string, unknown>).query
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }
    if (Array.isArray(value)) {
      const query = value.filter((item): item is string => typeof item === 'string').join(' ')
      return query.trim() || null
    }
  } catch {
    return null
  }
  return null
}

const isSearchResult = (
  item: WebSearchToolResultBlock['content'][number]
): item is WebSearchResult => item.type === 'web_search_result'

const toolResultText = (
  content: WebSearchToolResultBlock['content'],
  citationFor: (url: string) => number
): string => {
  const results = content.filter(isSearchResult).filter((item) => isWebUrl(item.url))
  if (results.length === 0) {
    return content.some((item) => item.type === 'web_search_tool_result_error')
      ? '联网搜索暂不可用，请基于已有信息回答。'
      : '未搜索到相关网页。'
  }
  return [
    '联网搜索结果（引用网页时使用对应的 [citation:N]）：',
    ...results.map(
      (item) =>
        `[citation:${citationFor(item.url)}] ${item.title}\n${item.url}\n${item.snippet ?? ''}`
    ),
  ].join('\n\n')
}

/**
 * 第三方模型的 tool-call 轮询：模型要求搜索 -> 调 DeepSeek 搜索 -> 结果回填 -> 再请求，
 * 直到模型不再调用工具。搜索块会同步写入回复，UI 的「搜索中」和结果列表直接复用现有渲染。
 */
export const streamThirdPartyReply = async ({
  sessionId,
  reply,
  history,
  question,
  prefix,
  search,
  latestReminder,
  systemPrompt,
  config,
  loadImage,
  signal,
  onUpdate,
}: ThirdPartyReplyInput): Promise<AssistantMessage> => {
  const url = chatCompletionsUrl(config.url)
  if (!url) {
    throw new ApiError('protocol', { key: 'thirdPartyApiUrlRequired' })
  }
  const openCodeApi = isOpenCodeApiUrl(url)
  const googleApi = isGoogleApiUrl(url)
  if (!config.model.trim()) {
    throw new ApiError('protocol', { key: 'thirdPartyModelRequired' })
  }
  if (!config.apiKey.trim()) {
    throw new ApiError('protocol', { key: 'thirdPartyApiKeyRequired' })
  }
  if (search && !config.searchApiKey.trim()) {
    throw new ApiError('protocol', { key: 'thirdPartySearchKeyRequired' })
  }

  const messages = await toMessages({
    history,
    question,
    prefix,
    systemPrompt,
    latestReminder,
    loadImage,
    signal,
  })
  const tools = search ? [WEB_SEARCH_TOOL] : []
  const citationIndexes = new Map<string, number>()
  let nextCitation = 0
  const citationFor = (url: string): number => {
    const existing = citationIndexes.get(url)
    if (existing !== undefined) {
      return existing
    }
    nextCitation += 1
    citationIndexes.set(url, nextCitation)
    return nextCitation
  }

  const update = (next: AssistantMessage) => {
    reply = next
    onUpdate(next)
  }

  for (let round = 0; ; round += 1) {
    const allowTools = search && round < MAX_TOOL_ROUNDS
    let thinkingBlockIndex: number | null = null
    let textBlockIndex: number | null = null
    let reasoning = ''
    let content = ''
    let toolCalls: ChatCompletionToolCall[] = []

    const closeThinking = () => {
      if (thinkingBlockIndex === null) {
        return
      }
      const blocks = [...reply.blocks]
      const index = thinkingBlockIndex
      const block = blocks[index]
      thinkingBlockIndex = null
      if (block?.type === 'thinking' && block.endedAt === undefined) {
        blocks[index] = {
          ...block,
          endedAt: Date.now(),
        }
        update({ ...reply, status: 'streaming', blocks })
      }
    }

    for await (const event of streamChatCompletion({
      url,
      apiKey: config.apiKey.trim(),
      model: config.model.trim(),
      messages,
      tools: allowTools ? tools : [],
      sessionId,
      reasoningEffort: reply.thinking ? 'high' : 'none',
      signal,
    })) {
      if (event.type === 'reasoning') {
        reasoning += event.text
        // 部分兼容服务即使忽略关闭参数也会返回推理字段；界面仍须遵守本轮思考开关。
        if (!reply.thinking) {
          continue
        }
        const blocks = [...reply.blocks]
        const index = thinkingBlockIndex
        const block = index === null ? undefined : blocks[index]
        if (index !== null && block?.type === 'thinking') {
          blocks[index] = {
            ...block,
            thinking: block.thinking + event.text,
            endedAt: undefined,
          }
        } else {
          thinkingBlockIndex = blocks.length
          blocks.push({
            type: 'thinking',
            thinking: event.text,
            startedAt: Date.now(),
          })
        }
        update({ ...reply, status: 'streaming', blocks })
      } else if (event.type === 'text') {
        closeThinking()
        content += event.text
        const blocks = [...reply.blocks]
        if (textBlockIndex !== null && blocks[textBlockIndex]?.type === 'text') {
          const block = blocks[textBlockIndex]
          if (block.type === 'text') {
            blocks[textBlockIndex] = { ...block, text: block.text + event.text }
          }
        } else {
          textBlockIndex = blocks.length
          blocks.push({ type: 'text', text: event.text })
        }
        update({ ...reply, status: 'streaming', blocks })
      } else if (event.type === 'tool-calls') {
        toolCalls = event.calls
      }
    }
    closeThinking()

    if (!allowTools || toolCalls.length === 0) {
      break
    }

    messages.push({
      role: 'assistant',
      content: content || null,
      ...(openCodeApi && reasoning ? { reasoning_content: reasoning } : {}),
      tool_calls: outboundToolCalls(toolCalls, googleApi),
    })

    for (const call of toolCalls) {
      const query = queryFromArguments(call.function.arguments)
      if (call.function.name !== 'web_search' || !query) {
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content:
            call.function.name !== 'web_search'
              ? `未知工具：${call.function.name}`
              : '搜索参数无效，请使用 {"query":"..."} 格式。',
        })
        continue
      }

      const toolBlock: ServerToolUseBlock = {
        type: 'server_tool_use',
        id: call.id,
        name: 'deepseek_web_search',
        input: { action: 'search', queries: [query] },
        caller: { type: 'direct' },
        kind: 'search',
      }
      update({ ...reply, status: 'streaming', blocks: [...reply.blocks, toolBlock] })

      let toolResult: WebSearchToolResultBlock['content']
      try {
        toolResult = await searchWithDeepSeek(config.searchApiKey, query, signal)
      } catch (error) {
        if (signal.aborted) {
          throw error
        }
        toolResult = [{ type: 'web_search_tool_result_error', error_code: 'unavailable' }]
      }
      const resultBlock: WebSearchToolResultBlock = {
        type: 'web_search_tool_result',
        tool_use_id: call.id,
        kind: 'search',
        content: toolResult,
      }
      update({ ...reply, status: 'streaming', blocks: [...reply.blocks, resultBlock] })

      const resultText = toolResultText(toolResult, citationFor)
      messages.push({ role: 'tool', tool_call_id: call.id, content: resultText })
    }
  }

  return reply
}
