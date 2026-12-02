import { useRef, useState } from 'react'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import { ACCEPT } from '../../services/attachments.js'
import {
  canUseLiveCamera,
  captureWithNativeCamera,
  isNativeAndroid,
  pickFromNativeGallery,
} from '../../services/camera.js'
import { IconButton } from '../base/IconButton.js'
import {
  IconCameraOutline16,
  IconFileOutline16,
  IconImageOutline16,
  IconPlusCircleOutline16,
} from '../base/icons.js'
import { Menu, type MenuOption } from '../base/Menu.js'
import { showToast } from '../base/toastState.js'
import { CameraDialog } from './CameraDialog.js'

/**
 * 添加入口：桌面直接打开文件选择框；移动端弹出「拍照 / 相册 / 文件」菜单。
 * Android 走系统相机与相册；其余环境能开实时预览就预览，否则回退到图片文件选择。
 */
export const AddButton = ({
  disabled,
  onFiles,
  beforeOpen,
}: {
  disabled?: boolean
  onFiles: (files: File[]) => void
  /** 打开前的统一检查（例如是否已填写 API Key） */
  beforeOpen: () => boolean
}) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const [live, setLive] = useState(false)
  const [busy, setBusy] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)

  const pickFiles = () => fileInputRef.current?.click()
  const pickImage = () => imageInputRef.current?.click()

  /** 系统相机 / 相册的失败提示；用户主动取消时不报错 */
  const runNative = async (
    pick: () => Promise<File | null>,
    failureKey: 'cameraFailed' | 'galleryPickFailed'
  ) => {
    setBusy(true)
    try {
      const file = await pick()
      if (file) {
        onFiles([file])
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!/cancel/i.test(message)) {
        showToast({ key: failureKey })
      }
    } finally {
      setBusy(false)
    }
  }

  const takePhoto = () => {
    if (busy) {
      return
    }
    if (isNativeAndroid()) {
      void runNative(() => captureWithNativeCamera(), 'cameraFailed')
    } else if (canUseLiveCamera()) {
      setLive(true)
    } else {
      pickImage()
    }
  }

  const pickGallery = () => {
    if (busy) {
      return
    }
    if (isNativeAndroid()) {
      void runNative(pickFromNativeGallery, 'galleryPickFailed')
    } else {
      pickImage()
    }
  }

  const options: MenuOption[] = isNativeAndroid() || canUseLiveCamera()
    ? [
        { key: 'camera', label: t('takePhoto'), icon: <IconCameraOutline16 />, onSelect: takePhoto },
        { key: 'gallery', label: t('pickFromGallery'), icon: <IconImageOutline16 />, onSelect: pickGallery },
        { key: 'file', label: t('uploadFile'), icon: <IconFileOutline16 />, onSelect: pickFiles },
      ]
    : [{ key: 'file', label: t('uploadFile'), icon: <IconFileOutline16 />, onSelect: pickFiles }]

  const canOpen = () => !disabled && !busy && beforeOpen()

  const button = (onClick: () => void) => (
    <IconButton
      size="m"
      tone="primary"
      icon={<IconPlusCircleOutline16 />}
      tooltip={isMobile ? undefined : t('addAttachment')}
      aria-label={t('addAttachment')}
      disabled={disabled || busy}
      onClick={() => canOpen() && onClick()}
    />
  )

  return (
    <>
      {isMobile ? (
        <Menu options={options}>{({ toggle }) => button(toggle)}</Menu>
      ) : (
        button(pickFiles)
      )}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        accept={ACCEPT}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          event.target.value = ''
          if (files.length > 0) {
            onFiles(files)
          }
        }}
      />
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          event.target.value = ''
          if (files.length > 0) {
            onFiles(files)
          }
        }}
      />
      {live ? (
        <CameraDialog
          onClose={() => setLive(false)}
          onPickFile={pickImage}
          onCapture={(file) => {
            setLive(false)
            onFiles([file])
          }}
        />
      ) : null}
    </>
  )
}
