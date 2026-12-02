import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import { useTranslate } from '../../i18n/index.js'
import type { AssistantMessage } from '../../services/chat/types.js'
import { useIsMobile } from '../../app/viewport.js'
import { IconCoinsOutline16 } from '../base/icons.js'
import { PEAK_PRICE, costOf, formatCost, formatTokens } from '../../services/usage/pricing.js'
import styles from './UsagePanel.module.css'

/**
 * 本轮消耗：桌面为消息操作按钮上方的悬浮卡片，移动端为底部弹层。
 * 展示峰谷单价、输入（缓存命中 / 未命中）、输出与合计。
 */
export const UsagePanel = ({
  message,
  anchor,
  onClose,
}: {
  message: AssistantMessage
  /** 触发按钮；桌面时卡片对齐到它上方 */
  anchor: HTMLElement
  onClose: () => void
}) => {
  const t = useTranslate()
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const isMobile = useIsMobile()
  const usage = message.usage
  const cost = usage ? costOf(usage, message.createdAt) : null

  useEffect(() => {
    const el = ref.current
    if (!el || isMobile) {
      return
    }
    const update = () => {
      const rect = anchor.getBoundingClientRect()
      const width = el.offsetWidth
      const height = el.offsetHeight
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))
      const top = rect.top - height - 8
      setPosition({
        left,
        top: top < 8 ? rect.bottom + 8 : top,
      })
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    window.addEventListener('resize', update)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [anchor, isMobile])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose()
      }
    }
    const onPointerDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node) && !anchor.contains(event.target as Node)) {
        onClose()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [anchor, onClose])

  const body = (
    <div className={styles.card} ref={ref} style={position ? { left: position.left, top: position.top } : undefined}>
      <div className={styles.header}>
        <span className={styles.title}>
          <span className={styles.titleIcon}><IconCoinsOutline16 /></span>
          {t('usageTitle')}
          <span className={clsx(styles.badge, cost?.peak ? styles.badgePeak : styles.badgeOff)}>
            {cost?.peak ? t('usagePeak') : t('usageOffPeak')}
          </span>
        </span>
        <span className={styles.total}>{cost ? formatCost(cost.total) : '0'} 元</span>
      </div>
      <div className={styles.subtitle}>{t('usagePricingNote')}</div>
      {usage ? (
        <div className={styles.table}>
          <Section
            label={t('usageInput')}
            rows={[
              [t('usageCacheMiss'), PEAK_PRICE.cacheMiss, usage.input_tokens, cost?.input],
              [t('usageCacheHit'), PEAK_PRICE.cacheHit, usage.cache_read_input_tokens, cost?.cacheHit],
            ]}
          />
          <div className={styles.divider} />
          <Section
            label={t('usageOutput')}
            rows={[[t('usageOutput'), PEAK_PRICE.output, usage.output_tokens, cost?.output]]}
          />
        </div>
      ) : (
        <div className={styles.subtitle}>{t('usageUnavailable')}</div>
      )}
    </div>
  )

  if (isMobile) {
    return createPortal(
      <div className={styles.overlay} onClick={onClose}>
        {body}
      </div>,
      document.body
    )
  }
  return createPortal(body, document.body)
}

const Section = ({
  label,
  rows,
}: {
  label: string
  rows: [string, number, number, number | undefined][]
}) => {
  const t = useTranslate()
  return (
    <div className={styles.section}>
      <div className={styles.sectionLabel}>{label}</div>
      {rows.map(([name, price, tokens, cost]) => (
        <div key={name} className={styles.row}>
          <span className={styles.rowName}>{name}</span>
          <span className={styles.cell}>
            <span className={styles.cellLabel}>{t('usageUnitPrice')}</span>
            <span>
              {price} 元 / 百万 tokens
            </span>
          </span>
          <span className={styles.cell}>
            <span className={styles.cellLabel}>{t('usageAmount')}</span>
            <span>{formatTokens(tokens)}</span>
          </span>
          <span className={styles.cell}>
            <span className={styles.cellLabel}>{t('usageCost')}</span>
            <span>{cost !== undefined ? formatCost(cost) + ' 元' : '-'}</span>
          </span>
        </div>
      ))}
    </div>
  )
}

