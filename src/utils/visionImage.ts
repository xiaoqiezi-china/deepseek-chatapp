import { throwIfAborted } from './abort.js'

/** 直接放入请求体的常见视觉图片格式；其他格式先转成浏览器能稳定编码的格式。 */
const PASSTHROUGH_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
/** 单张图片编码后的目标上限，避免本地图片原件很大时撑爆第三方请求体。 */
const MAX_ENCODED_IMAGE_BYTES = 8 * 1024 * 1024
/** 常见视觉模型都能处理的保守长边上限。 */
const MAX_VISION_IMAGE_EDGE = 2048

const readAsDataUrl = (blob: Blob, signal?: AbortSignal): Promise<string> =>
  new Promise((resolve, reject) => {
    throwIfAborted(signal)
    const reader = new FileReader()
    const onAbort = () => reader.abort()
    const cleanup = () => signal?.removeEventListener('abort', onAbort)
    reader.onload = () => {
      cleanup()
      if (typeof reader.result === 'string') {
        resolve(reader.result)
      } else {
        reject(new Error('Cannot encode image'))
      }
    }
    reader.onerror = () => {
      cleanup()
      reject(reader.error ?? new Error('Cannot read image'))
    }
    reader.onabort = () => {
      cleanup()
      reject(new DOMException('Aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    reader.readAsDataURL(blob)
  })

const decodeImage = async (blob: Blob) => {
  const image = new Image()
  const url = URL.createObjectURL(blob)
  try {
    image.src = url
    await image.decode()
    return {
      image,
      width: Math.max(1, image.naturalWidth),
      height: Math.max(1, image.naturalHeight),
    }
  } finally {
    URL.revokeObjectURL(url)
  }
}

const encodeCanvas = (
  canvas: HTMLCanvasElement,
  type: 'image/jpeg' | 'image/png',
  quality: number
): Promise<Blob> =>
  new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Cannot encode image'))),
      type,
      quality
    )
  })

/**
 * 把本地图片原件转成视觉模型通用的 data URL。
 * 小尺寸常见格式原样发送；超大或不常见格式会按长边缩放并重新编码。
 */
export const toVisionImageDataUrl = async (
  blob: Blob,
  mimeType: string,
  signal?: AbortSignal
): Promise<string> => {
  throwIfAborted(signal)
  const type = blob.type || mimeType || 'image/png'
  const source = blob.type === type ? blob : new Blob([blob], { type })
  if (PASSTHROUGH_TYPES.has(type) && source.size <= MAX_ENCODED_IMAGE_BYTES) {
    return readAsDataUrl(source, signal)
  }

  const { image, width, height } = await decodeImage(source)
  throwIfAborted(signal)
  const scale = Math.min(1, MAX_VISION_IMAGE_EDGE / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  try {
    const context = canvas.getContext('2d')
    if (!context) {
      throw new Error('Cannot encode image')
    }
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    // PNG 保留透明背景；其余常见照片格式统一压成 JPEG，体积更稳定。
    let typeOut: 'image/jpeg' | 'image/png' = type === 'image/png' ? 'image/png' : 'image/jpeg'
    let encoded = await encodeCanvas(canvas, typeOut, typeOut === 'image/jpeg' ? 0.9 : 1)
    throwIfAborted(signal)
    if (encoded.size > MAX_ENCODED_IMAGE_BYTES && typeOut === 'image/png') {
      typeOut = 'image/jpeg'
      encoded = await encodeCanvas(canvas, typeOut, 0.9)
      throwIfAborted(signal)
    }
    return readAsDataUrl(encoded, signal)
  } finally {
    canvas.width = canvas.height = 0
  }
}
