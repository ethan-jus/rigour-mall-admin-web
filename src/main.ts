import { createApp } from 'vue'
import 'element-plus/theme-chalk/base.css'
import 'element-plus/theme-chalk/el-button.css'
import 'element-plus/theme-chalk/el-input.css'
import './style.css'
import App from './App.vue'
import { installFieldValidation } from './fieldValidation'

import { router } from './router'

installFieldValidation()
createApp(App).use(router).mount('#app')
