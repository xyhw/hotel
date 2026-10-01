// frontend-h5/src/utils/clipboard.ts
// 兼容非安全上下文(HTTP/内网IP/旧微信内置浏览器)与现代环境的剪贴板复制工具

export async function copyToClipboard(text: string): Promise<boolean> {
  if (!text) return false

  // 1. 优先尝试现代 Clipboard API (需 HTTPS 或 localhost)
  if (navigator?.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // 权限受限或非安全环境降级到 DOM 方法
    }
  }

  // 2. 降级方案: document.execCommand('copy')
  try {
    const textArea = document.createElement('textarea')
    textArea.value = text

    // 避免页面跳动与键盘弹出
    textArea.style.position = 'fixed'
    textArea.style.top = '0'
    textArea.style.left = '-9999px'
    textArea.style.opacity = '0'
    textArea.style.fontSize = '16px' // 避免 iOS 缩放
    textArea.setAttribute('readonly', '')

    document.body.append(textArea)

    // iOS 选区处理
    if (navigator.userAgent.match(/ipad|ipod|iphone/i)) {
      const range = document.createRange()
      range.selectNodeContents(textArea)
      const sel = window.getSelection()
      if (sel) {
        sel.removeAllRanges()
        sel.addRange(range)
      }
      textArea.setSelectionRange(0, 999999)
    } else {
      textArea.select()
    }

    const successful = document.execCommand('copy')
    textArea.remove()
    return successful
  } catch {
    return false
  }
}
