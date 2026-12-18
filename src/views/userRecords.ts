import type { UserAfterSaleItem, UserItem } from '../api/users.ts'

import type { ClubItem } from '../api/clubs.ts'

export type RecordTab = 'browse' | 'paid' | 'account' | 'after' | 'invoice'

// 列表数量入口和档案页签在原型中使用不同的列与标题。
export function recordLayout(tab: RecordTab, user: UserItem | ClubItem, embedded: boolean) {
  const isClub = 'clubCode' in user
  const name = (isClub ? user.name : user.displayName) || '—'
  const owner = isClub ? '俱乐部' : '用户'
  const orderHeaders = ['订单编号', '商品明细', '商品金额', '签收时间', '收货地址', '订单明细']
  const settings = {
    browse: {
      title: '浏览商品记录', eyebrow: 'BROWSE LOG', total: isClub ? 0 : user.browseCount,
      heading: embedded ? '小程序界面停留时长' : '明细记录',
      headers: ['小程序界面', '停留时长', '访问时间'], tip: '',
    },
    paid: {
      title: '已购订单', eyebrow: 'PAID ORDERS · USER SCOPE', total: user.paidOrderCount,
      heading: embedded ? '已购订单明细' : '已下单购买订单（含已签收 / 未签收）',
      headers: embedded ? orderHeaders : ['订单编号', '商品明细', '订单金额', '支付状态', '签收状态', '订单明细'],
      tip: '仅展示该用户已下单并支付的订单；已签收与未签收订单均在范围内，点击「查看明细」进入电商级订单详情。',
    },
    account: {
      title: '账期订单', eyebrow: 'ACCOUNT ORDERS · USER SCOPE', total: user.accountOrderCount,
      heading: embedded ? '账期订单明细' : '账期订单数据',
      headers: embedded ? orderHeaders : ['订单编号', '商品明细', '挂账金额', '签收状态', '订单明细', '电子合同'],
      tip: '账期订单不叠加现金折扣；每单独立生成电子合同。点击「电子合同」查看该用户账期合同数量与清单，点击「查看明细」进入仅含账期口径的订单详情。',
    },
    after: {
      title: '售后商品记录', eyebrow: 'AFTER-SALES · USER SCOPE', total: user.afterSaleCount,
      heading: embedded ? '售后申请' : '已申请售后的商品信息',
      headers: embedded ? ['售后单号', '商品', '类型', '原因', '处理结果', '订单明细']
        : ['售后单号', '售后商品', '类型 / 状态', '售后阶段', '处理结果', '售后快递', '申请时间', '订单明细'],
      tip: '仅展示该用户已提交售后申请的商品；「待售后」由销售确认处理，「已售后」为重新补发商品（换货）或商品已退货（退货）。点击「订单明细」进入订单详情，可核对售后商品置顶、售后快递与操作日志。',
    },
    invoice: {
      title: '申请开票记录', eyebrow: 'INVOICE RECORDS · USER SCOPE', total: user.invoiceCount,
      heading: embedded ? '开票信息记录 / 已开票订单' : '开票明细记录',
      headers: ['申请单号', '发票抬头', '开票金额', '发票类型', '状态', '发票文件', '订单明细'],
      tip: '点击「发票查看」放大查看发票图片，图片下方提供下载按钮；点击「订单明细」可核对已签收订单的已开 / 未开状态。',
    },
  }[tab]
  const title = tab === 'browse' ? '浏览商品记录 · ' + name : `${settings.title} · ${owner} ${name}（共 ${settings.total} 单）`
  return { ...settings, title, tip: settings.tip.replaceAll('该用户', '该' + owner) }
}

export function duration(seconds: number | null) {
  if (seconds == null || seconds < 0) return '—'
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':')
}

export function afterProgress(row: Pick<UserAfterSaleItem, 'status' | 'aftersaleType'>) {
  if (row.status === 'COMPLETED') {
    const result = { EXCHANGE: '重新补发商品', RETURN_REFUND: '商品已退货' }[row.aftersaleType]
    return { phase: '已售后', result: result ?? '—', tone: 'success' }
  }
  if (row.status === 'REJECTED') return { phase: '已驳回', result: '售后申请已驳回', tone: 'danger' }
  if (row.status === 'CANCELLED') return { phase: '已取消', result: '售后申请已取消', tone: 'muted' }
  if (['PENDING_REVIEW', 'APPROVED', 'RETURNING', 'INSPECTING', 'PROCESSING', 'IN_PROGRESS'].includes(row.status))
    return { phase: '待售后', result: '销售确认处理', tone: 'warn' }
  return { phase: '—', result: '—', tone: 'muted' }
}
