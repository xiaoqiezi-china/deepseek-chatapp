# Deepseek CE 1.1.12

## 兼容性

- **兼容 OpenCode Go**：为 `opencode.ai` 请求补充稳定的 `x-opencode-session` 会话标识和应用自身的 `User-Agent`，修复 OpenCode Go 提示缺少会话头、无法优化路由与 Prompt Cache 的问题。
- **多端请求链路保持一致**：桌面端直连会直接发送所需请求头；Web 端同源代理会安全转发会话标识与客户端标识，工具调用续轮也会继续使用同一个对话 ID。其他第三方服务不会收到这些附加请求头。
