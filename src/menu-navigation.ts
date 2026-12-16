// 旧标签页可能仍引用发布前的哈希文件。首次加载已取过入口，再失败就交给重试页，避免刷新循环。
export function shouldReloadMenu(error: unknown, path: string, current: string, initial: boolean) {
  if (initial || !(error instanceof Error) || !path.startsWith('/')) return false
  const assetFailure = /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|unable to preload css/i
  return assetFailure.test(error.message) && new URL(path, current).origin === new URL(current).origin
}
