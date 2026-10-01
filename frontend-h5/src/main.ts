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

bootstrapThemePreset()
  .catch(() => undefined)
  .finally(() => {
    mountApp()
  })
