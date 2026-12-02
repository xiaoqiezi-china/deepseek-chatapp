import clsx from 'clsx'
import { useEffect } from 'react'
import { useTranslate } from '../i18n/index.js'
import { useSettings } from '../services/settings.js'
import { useIsMobile, useMobileViewport, usePreventPageScroll } from './viewport.js'
import {
  bindChatPersistence,
  initChat,
  retrySaveSessions,
  selectSession,
  useChatStore,
} from '../services/chat/store.js'
import { bindCliCalls } from '../services/cli.js'
import { SearchPanel } from '../components/search/SearchPanel.js'
import { closeSearchPanel } from '../components/search/searchPanelState.js'
import { SessionView } from '../components/session/SessionView.js'
import { MobileHeader } from '../components/session/MobileHeader.js'
import { Welcome } from '../components/session/Welcome.js'
import { SettingsDialog } from '../components/settings/SettingsDialog.js'
import { AccountDialog } from '../components/account/AccountDialog.js'
import { Toast } from '../components/base/Toast.js'
import { showToast } from '../components/base/toastState.js'
import { AttachmentPreview } from '../components/attachments/AttachmentPreview.js'
import {
  closeAttachmentPreview,
  useAttachmentPreview,
} from '../components/attachments/attachmentPreviewState.js'
import { isUpdaterSupported } from '../services/updater.js'
import { checkUpdate, useUpdateStore } from '../services/updateStore.js'
import { onUploadNotice } from '../services/attachments.js'
import { Button } from '../components/base/Button.js'
import { stopReadAloud } from '../services/speech/readAloud.js'
import { CollapsedSider } from '../components/sider/CollapsedSider.js'
import { closeMobileSider, useMobileSider } from '../components/sider/mobileSiderState.js'
import { MobileSider, Sider } from '../components/sider/Sider.js'
import { closeTopModal } from '../components/base/Modal.js'
import styles from './App.module.css'

export const App = () => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const locale = useSettings((state) => state.locale)
  // 移动端侧边栏以独立抽屉管理开合状态
  const siderCollapsed = useSettings((state) => state.siderCollapsed) && !isMobile
  const ready = useChatStore((state) => state.ready)
  const initError = useChatStore((state) => state.initError)
  const saveError = useChatStore((state) => Object.values(state.sessionSaveErrors).some(Boolean))
  const importingHistory = useChatStore((state) => state.importingHistory)
  const session = useChatStore((state) =>
    state.activeId !== null && Object.hasOwn(state.sessionCache, state.activeId)
      ? state.sessionCache[state.activeId]
      : undefined
  )
  const sessionLoadError = useChatStore((state) =>
    state.activeId === null ? false : state.sessionLoadErrors[state.activeId] === true
  )
  const frameRef = useMobileViewport(isMobile)
  const streaming = useChatStore((state) =>
    state.activeId === null ? false : Object.hasOwn(state.streaming, state.activeId)
  )
  const activeId = useChatStore((state) => state.activeId)

  usePreventPageScroll(isMobile)

  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])

  // 文件数、存储空间达到上限时，附件上只显示「上传失败」，原因用 toast 说明
  useEffect(() => onUploadNotice(showToast), [])
  useEffect(bindChatPersistence, [])
  // 桌面端被其他应用带命令行参数唤起时，在已运行的窗口里执行
  useEffect(bindCliCalls, [])

  // 搜索结果面板只属于当前会话
  useEffect(closeSearchPanel, [activeId])
  // 切换会话时停止朗读
  useEffect(stopReadAloud, [activeId])
  // 移动端选中会话、切换布局后收起抽屉
  useEffect(closeMobileSider, [activeId, isMobile])

  // Android 返回键/屏幕边缘返回手势：抽屉打开时先关抽屉，否则沿用系统默认行为
  useEffect(() => {
    const cap = (
      window as Window & {
        Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string }
      }
    ).Capacitor
    if (!cap?.isNativePlatform?.() || cap.getPlatform?.() !== 'android') {
      return
    }
    let disposed = false
    let remove: (() => void) | undefined
    void import('@capacitor/app').then(async ({ App: CapacitorApp }) => {
      // 返回的顺序：图片预览 -> 最上层弹窗（设置、确认框、编辑器等）-> 侧边栏抽屉 -> 系统默认
      const listener = await CapacitorApp.addListener('backButton', ({ canGoBack }) => {
        if (useAttachmentPreview.getState().preview) {
          closeAttachmentPreview()
          return
        }
        if (closeTopModal()) {
          return
        }
        if (useMobileSider.getState().open) {
          closeMobileSider()
          return
        }
        if (canGoBack) {
          window.history.back()
        } else {
          void CapacitorApp.exitApp()
        }
      })
      if (disposed) {
        void listener.remove()
      } else {
        remove = () => {
          void listener.remove()
        }
      }
    })
    return () => {
      disposed = true
      remove?.()
    }
  }, [])

  // 桌面端启动后静默检查更新，有新版时提示去设置里更新
  useEffect(() => {
    if (!isUpdaterSupported()) {
      return
    }
    const timer = setTimeout(() => {
      void checkUpdate().then(() => {
        const state = useUpdateStore.getState()
        if (state.status === 'available') {
          showToast({ key: 'updateAvailable', params: { version: state.version } })
        }
      })
    }, 5000)
    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    void initChat()
  }, [])

  return (
    <>
      <div ref={frameRef} className={styles.frame}>
        {isMobile ? (
          <MobileSider />
        ) : (
          <div className={clsx(styles.siderSlot, siderCollapsed && styles.siderSlotCollapsed)}>
            <Sider />
          </div>
        )}
        <main className={styles.main}>
          {saveError ? (
            <div className={styles.saveError} role="alert">
              <span>{t('sessionSaveFailed')}</span>
              <Button
                variant="outlined"
                size="s"
                disabled={importingHistory}
                onClick={retrySaveSessions}
              >
                {t('retry')}
              </Button>
            </div>
          ) : null}
          <div className={styles.content}>
            {siderCollapsed ? <CollapsedSider /> : null}
            {!ready || (activeId !== null && !session) ? (
              <div className={styles.loadingView}>
                {isMobile ? <MobileHeader /> : null}
                <div className={styles.loadingState} role="status" aria-live="polite">
                  <span>
                    {(!ready ? initError : sessionLoadError)
                      ? t(!ready ? 'sessionListLoadFailed' : 'sessionLoadFailed')
                      : t('sessionLoading')}
                  </span>
                  {(!ready ? initError : sessionLoadError) ? (
                    <Button
                      variant="outlined"
                      size="m"
                      onClick={() => {
                        if (!ready) {
                          void initChat()
                        } else if (activeId !== null) {
                          selectSession(activeId)
                        }
                      }}
                    >
                      {t('retry')}
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : session ? (
              <SessionView
                session={session}
                streaming={streaming}
                siderCollapsed={siderCollapsed}
              />
            ) : (
              <Welcome />
            )}
          </div>
        </main>
        <SearchPanel />
      </div>
      <SettingsDialog />
      <AccountDialog />
      <AttachmentPreview />
      <Toast />
    </>
  )
}
