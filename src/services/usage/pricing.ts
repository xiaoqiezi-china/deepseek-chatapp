import type { MessageUsage } from '../api/types.js'

/**
 * deepseek-flash 按峰谷计价（元 / 百万 tokens）。空闲价为高峰价的一半。
 * 高峰：北京时间周一至周五（不含中国法定节假日）09:00-12:00、14:00-18:00；
 * 其余时段、周末与法定节假日全天为空闲。来源：api-docs.deepseek.com/zh-cn/quick_start/pricing
 */
export const PEAK_PRICE = {
  cacheHit: 0.04,
  cacheMiss: 2,
  output: 8,
} as const

/** 中国法定节假日（含调休上班日之外的双休）；只列到 2027 年，之后按工作日处理 */
const HOLIDAYS = new Set([
  // 2026
  '2026-01-01', '2026-01-02', '2026-01-03',
  '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19', '2026-02-20', '2026-02-21', '2026-02-22', '2026-02-23',
  '2026-04-04', '2026-04-05', '2026-04-06',
  '2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05',
  '2026-06-19', '2026-06-20', '2026-06-21',
  '2026-09-25', '2026-09-26', '2026-09-27',
  '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05', '2026-10-06', '2026-10-07',
  // 2027
  '2027-01-01', '2027-01-02', '2027-01-03',
  '2027-02-05', '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09', '2027-02-10', '2027-02-11',
  '2027-04-03', '2027-04-04', '2027-04-05',
  '2027-05-01', '2027-05-02', '2027-05-03', '2027-05-04',
  '2027-06-09', '2027-06-10', '2027-06-11',
  '2027-09-15', '2027-09-16', '2027-09-17',
  '2027-10-01', '2027-10-02', '2027-10-03', '2027-10-04', '2027-10-05', '2027-10-06', '2027-10-07',
])

/** 调休上班的周末（按工作日计高峰） */
const WORKDAY_WEEKENDS = new Set([
  '2026-02-14', '2026-02-15', '2026-02-28',
  '2026-05-09',
  '2026-09-19', '2026-09-20', '2026-10-10',
  '2027-02-20', '2027-02-21',
])

/** 北京时间 YYYY-MM-DD */
const beijingDate = (time: number) => {
  const shifted = new Date(time + 8 * 3600_000)
  return shifted.toISOString().slice(0, 10)
}

/** 北京时间的小时与分钟（小数） */
const beijingHour = (time: number) => {
  const shifted = new Date(time + 8 * 3600_000)
  return shifted.getUTCHours() + shifted.getUTCMinutes() / 60
}

/** 该时刻是否处于高峰时段 */
export const isPeakTime = (time: number): boolean => {
  const date = beijingDate(time)
  const day = new Date(date + 'T00:00:00Z').getUTCDay()
  const holiday = HOLIDAYS.has(date)
  const workday = (day >= 1 && day <= 5 && !holiday) || WORKDAY_WEEKENDS.has(date)
  if (!workday) {
    return false
  }
  const hour = beijingHour(time)
  return (hour >= 9 && hour < 12) || (hour >= 14 && hour < 18)
}

export type UsageCost = {
  /** 输入（缓存未命中）费用 */
  input: number
  /** 输入（缓存命中）费用 */
  cacheHit: number
  /** 输出费用 */
  output: number
  total: number
  /** 本条消息按高峰价还是空闲价计费 */
  peak: boolean
}

/** 按回复创建时刻的峰谷计算一条回复的费用（元） */
export const costOf = (usage: MessageUsage, createdAt: number): UsageCost => {
  const peak = isPeakTime(createdAt)
  const rate = peak ? 1 : 0.5
  const per = (tokens: number, price: number) => (tokens / 1_000_000) * price * rate
  const input = per(usage.input_tokens, PEAK_PRICE.cacheMiss)
  const cacheHit = per(usage.cache_read_input_tokens, PEAK_PRICE.cacheHit)
  const output = per(usage.output_tokens, PEAK_PRICE.output)
  return { input, cacheHit, output, total: input + cacheHit + output, peak }
}

/** 费用格式化：保留 6 位有效小数，去掉尾部 0 */
export const formatCost = (value: number): string => {
  if (!Number.isFinite(value) || value <= 0) {
    return '0'
  }
  return value.toFixed(value < 0.0001 ? 8 : 6).replace(/\.?0+$/, '')
}

/** 用量格式化：千分位 */
export const formatTokens = (value: number): string => value.toLocaleString('en-US')
