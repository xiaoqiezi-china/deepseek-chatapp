import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type MutableRefObject, type PointerEvent, type SyntheticEvent, type TouchEvent } from 'react'
import clsx from 'clsx'
import { useTranslate } from '../../i18n/index.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { Modal } from '../base/Modal.js'
import { IconDrawOutline16, IconRotateOutline16, IconUndoOutline16 } from '../base/icons.js'
import styles from './ImageEditor.module.css'

type Tab = 'crop' | 'draw' | 'rotate'

/** 比例预设；value 为宽/高，null 为自由裁剪 */
type Ratio = { key: string; value: number | null }

const RATIOS: Ratio[] = [
  { key: '自由', value: null },
  { key: '1:1', value: 1 },
  { key: '4:3', value: 4 / 3 },
  { key: '3:4', value: 3 / 4 },
  { key: '16:9', value: 16 / 9 },
  { key: '9:16', value: 9 / 16 },
]

const COLORS = ['#ffffff', '#4d6bfe', '#ff3b30', '#34c759', '#ffcc00', '#000000']
const WIDTHS = [4, 10, 20]

/** 旋转（90° 的倍数）与翻转，作用于整张图 */
type Transform = { rotation: 0 | 90 | 180 | 270; flipX: boolean; flipY: boolean }

/** 一笔涂鸦；坐标是旋转后图片的像素 */
type Stroke = { color: string; width: number; points: [number, number][] }

/** 裁剪框，坐标是旋转后图片的像素 */
type Crop = { x: number; y: number; w: number; h: number }

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

/** 图像旋转后的原始尺寸 */
const transformedSize = (w: number, h: number, t: Transform) =>
  t.rotation === 90 || t.rotation === 270 ? { w: h, h: w } : { w, h }

const rotateBy = (current: 0 | 90 | 180 | 270, delta: 90 | -90): 0 | 90 | 180 | 270 =>
  (((current + delta) % 360 + 360) % 360) as 0 | 90 | 180 | 270

/** 把 SVG polyline 的一笔搬到画布上 */
const paintStroke = (context: CanvasRenderingContext2D, stroke: Stroke) => {
  context.strokeStyle = stroke.color
  context.lineWidth = stroke.width
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.beginPath()
  stroke.points.forEach(([x, y], index) => (index === 0 ? context.moveTo(x, y) : context.lineTo(x, y)))
  if (stroke.points.length === 1) {
    const [x, y] = stroke.points[0]
    context.lineTo(x + 0.1, y)
  }
  context.stroke()
}

/**
 * 图片编辑器：裁剪 / 涂鸦 / 旋转三个页签，确认时按「旋转翻转 -> 涂鸦 -> 裁剪」合成导出。
 * 裁剪采用手机相册的交互：图片在固定的裁剪框下拖动与双指缩放，而不是拖动裁剪框。
 */
export const ImageEditor = ({
  file,
  onCancel,
  onConfirm,
}: {
  file: File
  onCancel: () => void
  onConfirm: (file: File) => void
}) => {
  const t = useTranslate()
  const [url, setUrl] = useState('')
  const [tab, setTab] = useState<Tab>('crop')
  const [busy, setBusy] = useState(false)
  const imageRef = useRef<HTMLImageElement | null>(null)
  const [natural, setNatural] = useState({ w: 0, h: 0 })
  const [transform, setTransform] = useState<Transform>({ rotation: 0, flipX: false, flipY: false })
  const [ratioKey, setRatioKey] = useState(RATIOS[0].key)
  const [strokes, setStrokes] = useState<Stroke[]>([])
  const [brush, setBrush] = useState({ color: COLORS[0], width: WIDTHS[1] })
  const cropRef = useRef<Crop>({ x: 0, y: 0, w: 0, h: 0 })

  useEffect(() => {
    const objectUrl = URL.createObjectURL(file)
    setUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [file])

  const onLoad = (event: SyntheticEvent<HTMLImageElement>) => {
    imageRef.current = event.currentTarget
    setNatural({ w: event.currentTarget.naturalWidth, h: event.currentTarget.naturalHeight })
  }

  const rotated = useMemo(() => transformedSize(natural.w, natural.h, transform), [natural, transform])

  const confirm = async () => {
    const image = imageRef.current
    const crop = cropRef.current
    if (!image || !natural.w || crop.w <= 0) {
      return
    }
    setBusy(true)
    try {
      const canvas = document.createElement('canvas')
      canvas.width = rotated.w
      canvas.height = rotated.h
      const context = canvas.getContext('2d')
      if (!context) {
        return
      }
      context.save()
      context.translate(rotated.w / 2, rotated.h / 2)
      context.rotate((transform.rotation * Math.PI) / 180)
      context.scale(transform.flipX ? -1 : 1, transform.flipY ? -1 : 1)
      context.drawImage(image, -natural.w / 2, -natural.h / 2)
      context.restore()
      for (const stroke of strokes) {
        paintStroke(context, stroke)
      }
      const out = document.createElement('canvas')
      out.width = Math.max(1, Math.round(crop.w))
      out.height = Math.max(1, Math.round(crop.h))
      const outContext = out.getContext('2d')
      if (!outContext) {
        return
      }
      outContext.drawImage(canvas, crop.x, crop.y, crop.w, crop.h, 0, 0, out.width, out.height)
      const png = file.type === 'image/png'
      const blob = await new Promise<Blob | null>((resolve) => {
        out.toBlob(resolve, png ? 'image/png' : 'image/jpeg', png ? undefined : 0.92)
      })
      if (!blob) {
        return
      }
      const base = file.name.replace(/\.[^.]+$/, '') || 'image'
      onConfirm(new File([blob], `${base}-edit.${png ? 'png' : 'jpg'}`, { type: blob.type }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={t('imageEditTitle')}
      className={styles.dialog}
      mainClassName={styles.main}
      onClose={onCancel}
      footer={
        <>
          <Button variant="outlined" onClick={onCancel} disabled={busy}>
            {t('cancel')}
          </Button>
          <Button onClick={() => void confirm()} disabled={busy || !natural.w}>
            {t('imageEditUse')}
          </Button>
        </>
      }
    >
      <div className={styles.tabs} role="tablist">
        <TabButton id="crop" current={tab} label={t('imageEditCrop')} onClick={setTab} />
        <TabButton id="draw" current={tab} label={t('imageEditDraw')} icon={<IconDrawOutline16 />} onClick={setTab} />
        <TabButton id="rotate" current={tab} label={t('imageEditRotate')} icon={<IconRotateOutline16 />} onClick={setTab} />
      </div>
      {url ? (
        <Stage
          url={url}
          rotated={rotated}
          transform={transform}
          tab={tab}
          ratioKey={ratioKey}
          brush={brush}
          strokes={strokes}
          setStrokes={setStrokes}
          onLoad={onLoad}
          cropRef={cropRef}
        />
      ) : null}
      {tab === 'crop' ? (
        <div className={styles.presets}>
          {RATIOS.map((ratio) => (
            <button
              key={ratio.key}
              type="button"
              className={clsx(styles.preset, ratioKey === ratio.key && styles.presetActive)}
              onClick={() => setRatioKey(ratio.key)}
            >
              {ratio.key}
            </button>
          ))}
        </div>
      ) : tab === 'draw' ? (
        <div className={styles.drawBar}>
          <div className={styles.colors}>
            {COLORS.map((color) => (
              <button
                key={color}
                type="button"
                className={clsx(styles.swatch, brush.color === color && styles.swatchActive)}
                style={{ backgroundColor: color }}
                aria-label={color}
                onClick={() => setBrush((value) => ({ ...value, color }))}
              />
            ))}
          </div>
          <div className={styles.widths}>
            {WIDTHS.map((width) => (
              <button
                key={width}
                type="button"
                className={clsx(styles.width, brush.width === width && styles.widthActive)}
                aria-label={String(width)}
                onClick={() => setBrush((value) => ({ ...value, width }))}
              >
                <span style={{ width: width + 3, height: width + 3 }} />
              </button>
            ))}
          </div>
          <IconButton
            size="xs"
            icon={<IconUndoOutline16 />}
            aria-label={t('imageEditUndo')}
            disabled={strokes.length === 0}
            onClick={() => setStrokes((value) => value.slice(0, -1))}
          />
          <Button variant="outlined" size="s" disabled={strokes.length === 0} onClick={() => setStrokes([])}>
            {t('imageEditClear')}
          </Button>
        </div>
      ) : (
        <div className={styles.rotateBar}>
          <Button variant="outlined" size="s" onClick={() => setTransform((value) => ({ ...value, rotation: rotateBy(value.rotation, -90) }))}>
            ↺ 90°
          </Button>
          <Button variant="outlined" size="s" onClick={() => setTransform((value) => ({ ...value, rotation: rotateBy(value.rotation, 90) }))}>
            ↻ 90°
          </Button>
          <Button variant="outlined" size="s" onClick={() => setTransform((value) => ({ ...value, flipX: !value.flipX }))}>
            {t('imageEditFlipH')}
          </Button>
          <Button variant="outlined" size="s" onClick={() => setTransform((value) => ({ ...value, flipY: !value.flipY }))}>
            {t('imageEditFlipV')}
          </Button>
        </div>
      )}
    </Modal>
  )
}

const TabButton = ({
  id,
  current,
  label,
  icon,
  onClick,
}: {
  id: Tab
  current: Tab
  label: string
  icon?: React.ReactNode
  onClick: (tab: Tab) => void
}) => (
  <button
    type="button"
    role="tab"
    aria-selected={current === id}
    className={clsx(styles.tab, current === id && styles.tabActive)}
    onClick={() => onClick(id)}
  >
    {icon}
    {label}
  </button>
)

type Gesture = {
  mode: 'pan' | 'pinch'
  startX: number
  startY: number
  startDist: number
  startZoom: number
  startOffset: { x: number; y: number }
}

/**
 * 画布区：图片以舞台中心为锚点做位移 / 缩放 / 旋转，涂鸦用同一变换的 SVG 叠在上面。
 * 裁剪页签下可拖动与双指缩放，涂鸦页签下在图片上绘制；所有坐标都以「旋转后图片的像素」记录。
 */
const Stage = ({
  url,
  rotated,
  transform,
  tab,
  ratioKey,
  brush,
  strokes,
  setStrokes,
  onLoad,
  cropRef,
}: {
  url: string
  rotated: { w: number; h: number }
  transform: Transform
  tab: Tab
  ratioKey: string
  brush: { color: string; width: number }
  strokes: Stroke[]
  setStrokes: Dispatch<React.SetStateAction<Stroke[]>>
  onLoad: (event: SyntheticEvent<HTMLImageElement>) => void
  cropRef: MutableRefObject<Crop>
}) => {
  const stageRef = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ w: 0, h: 0 })
  const [zoom, setZoom] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const gesture = useRef<Gesture | null>(null)
  const drawing = useRef<Stroke | null>(null)

  useEffect(() => {
    const el = stageRef.current
    if (!el) {
      return
    }
    const update = () => setView({ w: el.clientWidth, h: el.clientHeight })
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // 图片尺寸变化时重置视图：整图 contain 适配并居中
  useEffect(() => {
    if (!view.w || !rotated.w) {
      return
    }
    setZoom(Math.min(view.w / rotated.w, view.h / rotated.h))
    setOffset({ x: 0, y: 0 })
  }, [view.w, view.h, rotated.w, rotated.h])

  /** 当前比例对应的裁剪框（显示像素），居中且留边 */
  const frame = useMemo(() => {
    if (!view.w) {
      return { x: 0, y: 0, w: 0, h: 0 }
    }
    const ratio = RATIOS.find((item) => item.key === ratioKey)?.value
    const padding = 16
    const maxW = view.w - padding * 2
    const maxH = view.h - padding * 2
    let w = maxW
    let h = maxH
    if (ratio) {
      if (maxW / maxH > ratio) {
        w = maxH * ratio
      } else {
        h = maxW / ratio
      }
    }
    return { x: (view.w - w) / 2, y: (view.h - h) / 2, w, h }
  }, [view, ratioKey])

  // 裁剪框换算回图片像素，供导出使用
  useEffect(() => {
    if (!zoom || !rotated.w) {
      return
    }
    const sx = (frame.x - (view.w / 2 + offset.x)) / zoom + rotated.w / 2
    const sy = (frame.y - (view.h / 2 + offset.y)) / zoom + rotated.h / 2
    cropRef.current = { x: sx, y: sy, w: frame.w / zoom, h: frame.h / zoom }
  }, [frame, offset, zoom, view.w, view.h, rotated.w, rotated.h, cropRef])

  /** 舞台内的显示坐标 -> 旋转后图片像素（不考虑旋转，因为图层整体一起转） */
  const toImage = useCallback(
    (clientX: number, clientY: number) => {
      const rect = stageRef.current?.getBoundingClientRect()
      const x = clientX - (rect?.left ?? 0) - (view.w / 2 + offset.x)
      const y = clientY - (rect?.top ?? 0) - (view.h / 2 + offset.y)
      return { x: x / zoom + rotated.w / 2, y: y / zoom + rotated.h / 2 }
    },
    [offset.x, offset.y, rotated.w, rotated.h, view.h, view.w, zoom]
  )

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    if (tab === 'draw') {
      const point = toImage(event.clientX, event.clientY)
      const stroke: Stroke = { color: brush.color, width: brush.width, points: [[point.x, point.y]] }
      drawing.current = stroke
      setStrokes((value) => [...value, stroke])
      event.currentTarget.setPointerCapture(event.pointerId)
      return
    }
    if (tab !== 'crop') {
      return
    }
    gesture.current = { mode: 'pan', startX: event.clientX, startY: event.clientY, startDist: 0, startZoom: zoom, startOffset: offset }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (drawing.current) {
      const point = toImage(event.clientX, event.clientY)
      const current = drawing.current
      const next: Stroke = { ...current, points: [...current.points, [point.x, point.y]] }
      drawing.current = next
      setStrokes((value) => [...value.slice(0, -1), next])
      return
    }
    const g = gesture.current
    if (!g || g.mode !== 'pan') {
      return
    }
    setOffset({ x: g.startOffset.x + event.clientX - g.startX, y: g.startOffset.y + event.clientY - g.startY })
  }

  const onPointerUp = () => {
    gesture.current = null
    drawing.current = null
  }

  const onTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    if (tab !== 'crop' || event.touches.length !== 2) {
      return
    }
    const [a, b] = [event.touches[0], event.touches[1]]
    gesture.current = {
      mode: 'pinch',
      startX: (a.clientX + b.clientX) / 2,
      startY: (a.clientY + b.clientY) / 2,
      startDist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
      startZoom: zoom,
      startOffset: offset,
    }
  }

  const onTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    const g = gesture.current
    if (!g || g.mode !== 'pinch' || event.touches.length !== 2) {
      return
    }
    event.preventDefault()
    const [a, b] = [event.touches[0], event.touches[1]]
    const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
    setZoom(clamp(g.startZoom * (dist / Math.max(1, g.startDist)), 0.2, 8))
  }

  const layerStyle = {
    transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom}) rotate(${transform.rotation}deg)`,
  }
  const flipStyle = { transform: `scale(${transform.flipX ? -1 : 1}, ${transform.flipY ? -1 : 1})` }

  return (
    <div
      ref={stageRef}
      className={clsx(styles.stage, tab === 'crop' && styles.stageCrop)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
    >
      <div className={styles.layer} style={layerStyle}>
        <img
          src={url}
          alt=""
          className={styles.image}
          style={{ ...flipStyle, width: rotated.w, height: rotated.h, marginLeft: -rotated.w / 2, marginTop: -rotated.h / 2 }}
          onLoad={onLoad}
          draggable={false}
        />
        <svg
          className={styles.strokes}
          style={{ width: rotated.w, height: rotated.h, marginLeft: -rotated.w / 2, marginTop: -rotated.h / 2 }}
          viewBox={`0 0 ${rotated.w} ${rotated.h}`}
        >
          {strokes.map((stroke, index) => (
            <polyline
              key={index}
              points={stroke.points.map(([x, y]) => `${x},${y}`).join(' ')}
              fill="none"
              stroke={stroke.color}
              strokeWidth={stroke.width}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}
        </svg>
      </div>
      {tab === 'crop' ? (
        <>
          <div
            className={styles.mask}
            style={{
              clipPath: `polygon(evenodd, 0 0, ${view.w}px 0, ${view.w}px ${view.h}px, 0 ${view.h}px, 0 0, ${frame.x}px ${frame.y}px, ${frame.x + frame.w}px ${frame.y}px, ${frame.x + frame.w}px ${frame.y + frame.h}px, ${frame.x}px ${frame.y + frame.h}px, ${frame.x}px ${frame.y}px)`,
            }}
          />
          <div className={styles.frame} style={{ left: frame.x, top: frame.y, width: frame.w, height: frame.h }}>
            <div className={styles.grid} />
          </div>
        </>
      ) : null}
    </div>
  )
}
