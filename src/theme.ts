import { ref } from 'vue'
export const theme = ref(localStorage.getItem('rg-mall-theme') === 'tech' ? 'tech' : 'lilac')
export function setTheme(value: string) {
  theme.value = value === 'tech' ? 'tech' : 'lilac'
  document.body.dataset.theme = theme.value
  localStorage.setItem('rg-mall-theme', theme.value)
}
setTheme(theme.value)
