import { useEffect, useRef, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { frameToFile } from '../../services/camera.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { IconRefreshOutline16 } from '../base/icons.js'
import { Modal } from '../base/Modal.js'
import styles from './CameraDialog.module.css'

/** 实时预览拍照：桌面与浏览器用 getUserMedia，快门截取当前帧；可切换前后摄像头 */
export const CameraDialog = ({
  onCapture,
  onClose,
  onPickFile,
}: {
  onCapture: (file: File) => void
  onClose: () => void
  onPickFile: () => void
}) => {
  const t = useTranslate()
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState(false)
  const [facing, setFacing] = useState<'rear' | 'front'>('rear')
  const [flipping, setFlipping] = useState(false)

  useEffect(() => {
    let cancelled = false
    setReady(false)
    const start = async () => {
      try {
        // 优先用 facingMode；标签带 front/back 字样的设备只在桌面（多个摄像头时）按标签精确挑选
        const want = facing === 'front' ? 'user' : 'environment'
        const keywords = facing === 'front' ? ['front', 'face'] : ['back', 'rear']
        const devices = await navigator.mediaDevices.enumerateDevices().catch(() => [])
        const matched = devices.find(
          (device) =>
            device.kind === 'videoinput' &&
            keywords.some((keyword) => device.label.toLowerCase().includes(keyword))
        )
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            ...(matched
              ? { deviceId: { exact: matched.deviceId } }
              : { facingMode: { ideal: want } }),
            width: { ideal: 1920 },
            height: { ideal: 1440 },
          },
          audio: false,
        })
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        streamRef.current?.getTracks().forEach((track) => track.stop())
        streamRef.current = stream
        const video = videoRef.current
        if (video) {
          video.srcObject = stream
          await video.play().catch(() => {})
        }
        setReady(true)
        setError(false)
      } catch {
        if (!cancelled) {
          setError(true)
        }
      }
    }
    void start()
    return () => {
      cancelled = true
      streamRef.current?.getTracks().forEach((track) => track.stop())
      streamRef.current = null
    }
  }, [facing])

  const shoot = async () => {
    const video = videoRef.current
    if (!video || !video.videoWidth) {
      return
    }
    try {
      const file = await frameToFile(video)
      onCapture(file)
    } catch {
      setError(true)
    }
  }

  return (
    <Modal
      title={t('takePhoto')}
      closable
      className={styles.dialog}
      mainClassName={styles.main}
      onClose={onClose}
      footer={
        error ? (
          <>
            <Button variant="outlined" onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button onClick={onPickFile}>{t('cameraChooseFile')}</Button>
          </>
        ) : (
          <>
            <Button variant="outlined" onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button onClick={() => void shoot()} disabled={!ready || flipping}>
              {t('cameraShutter')}
            </Button>
          </>
        )
      }
    >
      <div className={styles.stage}>
        <video
          ref={videoRef}
          className={facing === 'front' ? styles.videoFront : styles.video}
          playsInline
          muted
        />
        {error ? <div className={styles.error}>{t('cameraUnavailable')}</div> : null}
        {!error ? (
          <IconButton
            className={styles.flip}
            size="m"
            tone="primary"
            icon={<IconRefreshOutline16 />}
            aria-label={t('cameraFlip')}
            disabled={flipping}
            onClick={() => {
              setFlipping(true)
              setFacing((value) => (value === 'rear' ? 'front' : 'rear'))
              window.setTimeout(() => setFlipping(false), 600)
            }}
          />
        ) : null}
      </div>
    </Modal>
  )
}
