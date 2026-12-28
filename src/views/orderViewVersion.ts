// 已打开的标签页不会重新请求入口 HTML。仅探测当前详情模块的带哈希静态资源，
// 不携带身份或订单信息，不因网络抖动、代理不支持 HEAD 等情况判定版本已下线。
export async function orderViewRetired(moduleUrl: string, signal: AbortSignal): Promise<boolean> {
  try {
    const url = new URL(moduleUrl)
    if (url.origin !== location.origin || !url.pathname.startsWith('/assets/')) return false
    const response = await fetch(url, {
      method: 'HEAD', credentials: 'omit', cache: 'no-store', redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(1500)]),
    })
    return response.status === 404 || response.status === 410
  } catch {
    return false
  }
}
