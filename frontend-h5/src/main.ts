import { createApp } from 'vue'
import { createPinia } from 'pinia'
import router from './router'
import App from './App.vue'
import {
  Button,
  Cell,
  CellGroup,
  Field,
  Empty,
  Skeleton,
  Tag,
  Divider,
  Loading,
  Tab,
  Tabs,
  Tabbar,
  TabbarItem,
  Popup,
  ActionSheet,
  Badge,
  Radio,
  RadioGroup,
  Switch,
} from 'vant'
import 'vant/lib/index.css'
import './styles/base.css'
import { bootstrapThemePreset } from './services/theme'
import { tryFeishuSsoLogin } from './services/feishuSso'
import { getStoredAuthToken } from '../../shared/authToken.mjs'

function mountApp() {
  const app = createApp(App)
  app.use(createPinia())
  app.use(router)
  app.use(Button)
  app.use(Cell)
  app.use(CellGroup)
  app.use(Field)
  app.use(Empty)
  app.use(Skeleton)
  app.use(Tag)
  app.use(Divider)
  app.use(Loading)
  app.use(Tab)
  app.use(Tabs)
  app.use(Tabbar)
  app.use(TabbarItem)
  app.use(Popup)
  app.use(ActionSheet)
  app.use(Badge)
  app.use(Radio)
  app.use(RadioGroup)
  app.use(Switch)
  app.mount('#app')
}

// 启动流程（2026-10-27）：
// 【重要】JSSDK 免登默认关闭。
// 原因：requestAccess 只认可「从工作台打开的网页应用」上下文；从机器人消息/菜单
// 链接打开的页面调它会失败，且飞书客户端会自己弹一个「授权失败」toast，反而干扰用户。
// 已实测：机器人菜单配「跳转链接」时点击即触发该 toast。
// 因此改为显式开关：仅当 URL 带 ?sso=1 时才尝试（供将来网页应用配好后验证）。
function shouldTrySso(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return new URLSearchParams(window.location.search).get('sso') === '1'
  } catch {
    return false
  }
}

async function boot() {
  const hadToken = Boolean(getStoredAuthToken())
  mountApp()

  if (!hadToken && shouldTrySso()) {
    // 不 await：免登可能涉及 script 加载 + 客户端 ready，绝不能阻塞渲染
    void tryFeishuSsoLogin().then((ok) => {
      if (!ok || typeof window === 'undefined') return
      // 免登成功：跳往目标页（而非刷新当前页）——
      // 否则会被踢到 /login 后原地刷新，仍然停在登录页。
      // redirect 仅允许站内相对路径（防 open redirect）。
      let target = '/'
      try {
        const raw = new URLSearchParams(window.location.search).get('redirect') || '/'
        if (raw.startsWith('/') && !raw.startsWith('//') && !raw.startsWith('/\\')) target = raw
      } catch {
        target = '/'
      }
      window.location.replace(target)
    })
  }

  try {
    await bootstrapThemePreset()
  } catch {
    // 主题预置失败不影响启动
  }
}

boot()
