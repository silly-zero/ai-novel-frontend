import { createApp } from 'vue'
import './style.css'
import App from './App.vue'
import router from './router'
import { useTheme } from '@/composables/useTheme'

// 启动时立即应用主题（读取 localStorage / 系统偏好），避免首屏闪烁。
useTheme()

// 创建Vue应用实例
const app = createApp(App)

// 使用路由
app.use(router)

// 挂载应用
app.mount('#app')
