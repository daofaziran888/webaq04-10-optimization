/**
 * 故障定位工作台 —— 工单/回执/经办流转的纯领域逻辑。
 *
 * 与光时域测试数据的关系：
 * - 工单（F-xx）冻结「当时实际领用的测试编号」在领取回执里，永不被后续更正改写；
 * - 工单当前要核查的读数，始终回源到 OT 表按测试编号解析；
 * - OT 记录被撤回后，原测试编号不得再新增核查；必须对补入的同区段同波长
 *   新异常读数执行「查证新异常 / 查证补测」，核查通过后才更新 activeTestNo；
 * - 1310 nm 的 0.35 正常读数永远不能替代 1550 nm 0.41 异常读数受理。
 */

import type { EntryRow } from '@/data/types'
import {
  ATTENUATION_THRESHOLD,
  findReadingByTestNo,
  projectReadings,
  type OtReading,
} from './attenuation'

export type TicketStatus =
  | '待领取'
  | '核查中'
  | '已核查'
  | '派工中'
  | '已交回案头'
  | '新接手核查中'
  | '已接续'

export type ReceiptKind =
  | '建单'
  | '领取'
  | '核查'
  | '查证新异常'
  | '继续派工'
  | '交回案头'
  | '接手'
  | '查证补测'
  | '接续操作'
  | '重开回执'

export interface ReceiptRecord {
  id: string
  at: string
  kind: ReceiptKind
  /** 该笔回执的经办人 / 接手人 */
  handler: string
  /** 当时实际领用 / 核查的测试编号（冻结历史） */
  testNo?: string
  wavelength?: string
  reading?: number
  note?: string
}

export interface FaultTicket {
  ticketNo: string
  segment: string
  /** 最初领取时实际领用的测试编号（与领取回执一致，只读历史） */
  initialTestNo: string
  /** 当前核查绑定的有效测试编号（查证新异常后才更新） */
  activeTestNo: string
  wavelengthRaw: string
  reading: number
  threshold: number
  status: TicketStatus
  currentHandler?: string
  createdAt: string
  receipts: ReceiptRecord[]
  spliceRegistered?: boolean
  dispatchNote?: string
}

export interface FaultDeskState {
  version: 1
  /** 当前操作的经办人姓名（可在工作台修改） */
  operatorName: string
  selectedTicketNo: string
  tickets: FaultTicket[]
}

export interface DeskResult {
  ok: boolean
  message: string
  state: FaultDeskState
}

let receiptSeq = 0
export function newReceiptId(ticketNo: string): string {
  receiptSeq += 1
  return `R-${ticketNo}-${Date.now().toString(36)}-${receiptSeq}`
}

export function nowIso(): string {
  return new Date().toISOString()
}

function cloneState(state: FaultDeskState): FaultDeskState {
  return JSON.parse(JSON.stringify(state)) as FaultDeskState
}

function findTicket(state: FaultDeskState, ticketNo: string): FaultTicket | undefined {
  return state.tickets.find((ticket) => ticket.ticketNo === ticketNo)
}

function fail(state: FaultDeskState, message: string): DeskResult {
  return { ok: false, message, state }
}

function succeed(state: FaultDeskState, message: string): DeskResult {
  return { ok: true, message, state }
}

function pushReceipt(ticket: FaultTicket, record: Omit<ReceiptRecord, 'id' | 'at'> & { at?: string }): ReceiptRecord {
  const receipt: ReceiptRecord = {
    id: newReceiptId(ticket.ticketNo),
    at: record.at ?? nowIso(),
    ...record,
  }
  ticket.receipts.push(receipt)
  return receipt
}

// ============================================================
// 回源解析：工单绑定的检测面板读数
// ============================================================

export interface BindingInfo {
  ticket: FaultTicket
  /** 本区段检测面板上报的全部读数（按 OT 顺序） */
  panel: OtReading[]
  initialReading?: OtReading
  activeReading?: OtReading
  initialWithdrawn: boolean
  activeWithdrawn: boolean
  /** 同区段同波长、当前有效且异常的候选（含原读数与补测读数） */
  candidates: OtReading[]
  /** 下一步核查应使用的目标读数；没有合法目标时为 null */
  target: OtReading | null
  /** 目标是否为更正后补入的新读数（区别于最初领用的那笔） */
  targetIsReplacement: boolean
  /** 同区段是否存在 1310 nm 正常读数（用于提示不能顶替受理） */
  normalOtherBand: OtReading[]
}

export function resolveBinding(ticket: FaultTicket, otRows: EntryRow[]): BindingInfo {
  const panel = projectReadings(otRows).filter((reading) => reading.segment === ticket.segment)
  const initialReading = findReadingByTestNo(otRows, ticket.initialTestNo)
  const activeReading = findReadingByTestNo(otRows, ticket.activeTestNo)
  const bandNm = ticket.wavelengthRaw.match(/\d{3,4}/)
  const targetBand = bandNm ? Number(bandNm[0]) : null

  const sameBand = panel.filter(
    (reading) => targetBand === null || reading.wavelength.nm === targetBand,
  )
  const candidates = sameBand.filter((reading) => reading.effective && reading.abnormal)
  const initialWithdrawn = !!initialReading && !initialReading.effective
  const activeWithdrawn = !!activeReading && !activeReading.effective

  // 目标解析优先级：当前 active 绑定仍有效且异常 → 用它；
  // 否则在同区段同波长的有效异常候选里，优先取不是最初领用编号的补测读数，
  // 再退而取最新一条（OT 顺序靠后）。
  let target: OtReading | null = null
  let targetIsReplacement = false
  if (activeReading && activeReading.effective && activeReading.abnormal) {
    target = activeReading
    targetIsReplacement = activeReading.testNo !== ticket.initialTestNo
  } else {
    const replacements = candidates.filter((reading) => reading.testNo !== ticket.initialTestNo)
    const pool = replacements.length ? replacements : candidates
    if (pool.length) {
      target = pool[pool.length - 1]
      targetIsReplacement = target.testNo !== ticket.initialTestNo
    }
  }

  const normalOtherBand = panel.filter(
    (reading) =>
      reading.effective &&
      !reading.abnormal &&
      (targetBand === null || reading.wavelength.nm !== targetBand),
  )

  return {
    ticket,
    panel,
    initialReading,
    activeReading,
    initialWithdrawn,
    activeWithdrawn,
    candidates,
    target,
    targetIsReplacement,
    normalOtherBand,
  }
}

/** 判断某个回执里的测试编号当前是否已撤回（用于历史记录标注）。 */
export function isTestNoWithdrawn(otRows: EntryRow[], testNo?: string): boolean {
  if (!testNo) return false
  const reading = findReadingByTestNo(otRows, testNo)
  return !!reading && !reading.effective
}

// ============================================================
// 选择 / 重开回执（纯视图动作，不新增任何核查记录）
// ============================================================

export function selectTicket(state: FaultDeskState, ticketNo: string): FaultDeskState {
  const next = cloneState(state)
  if (findTicket(next, ticketNo)) next.selectedTicketNo = ticketNo
  return next
}

/**
 * 重新打开回执：只切换当前工单并返回状态，绝不写核查记录。
 * 历史接手记录与实际领用测试编号由时间线直接呈现。
 */
export function reopenReceipt(state: FaultDeskState, ticketNo: string): DeskResult {
  if (!findTicket(state, ticketNo)) return fail(state, `没有找到回执 ${ticketNo}`)
  return succeed(selectTicket(state, ticketNo), `已重新打开回执 ${ticketNo}，可查看当时的接手记录与实际领用测试编号`)
}

// ============================================================
// 领取（用于待领取工单；F-07 初始数据已处于领取后状态）
// ============================================================

export function claimTicket(state: FaultDeskState, ticketNo: string, handlerName?: string): DeskResult {
  const next = cloneState(state)
  const ticket = findTicket(next, ticketNo)
  if (!ticket) return fail(state, `没有找到工单 ${ticketNo}`)
  if (ticket.status !== '待领取') {
    return fail(state, `${ticketNo} 当前状态为「${ticket.status}」，不能重复领取`)
  }
  const handler = (handlerName ?? next.operatorName ?? '').trim()
  if (!handler) return fail(state, '请先填写经办人姓名再领取')
  ticket.status = '核查中'
  ticket.currentHandler = handler
  next.operatorName = handler
  pushReceipt(ticket, {
    kind: '领取',
    handler,
    testNo: ticket.initialTestNo,
    wavelength: ticket.wavelengthRaw,
    reading: ticket.reading,
    note: `经办人持 ${ticket.ticketNo} 到故障定位领取 ${ticket.segment} 的 ${ticket.wavelengthRaw} 异常读数`,
  })
  return succeed(next, `${handler} 已持 ${ticketNo} 领取测试编号 ${ticket.initialTestNo}`)
}

// ============================================================
// 核查 / 查证新异常 / 查证补测 —— 核心防错规则
// ============================================================

export interface VerifyOptions {
  /** 显式指定要核查的测试编号；缺省回源解析当前目标 */
  testNo?: string
  /** 执行核查的经办人；缺省用工单当前经办人 */
  handler?: string
  /** 界面上下文决定回执种类 */
  kind?: '核查' | '查证新异常' | '查证补测'
}

export function verifyAnomaly(
  state: FaultDeskState,
  ticketNo: string,
  otRows: EntryRow[],
  options: VerifyOptions = {},
): DeskResult {
  const ticket = findTicket(state, ticketNo)
  if (!ticket) return fail(state, `没有找到工单 ${ticketNo}`)
  if (ticket.status !== '核查中' && ticket.status !== '新接手核查中') {
    return fail(state, `${ticketNo} 当前为「${ticket.status}」，不在待核查状态`)
  }

  const handler = (options.handler ?? ticket.currentHandler ?? state.operatorName ?? '').trim()
  if (!handler) return fail(state, '缺少核查经办人，无法登记核查')

  const binding = resolveBinding(ticket, otRows)
  let target: OtReading | null = null
  if (options.testNo) {
    target = findReadingByTestNo(otRows, options.testNo) ?? null
    if (!target) {
      return fail(state, `检测面板中找不到测试编号 ${options.testNo} 的读数，不能新增核查`)
    }
  } else {
    target = binding.target
  }

  if (!target) {
    if (binding.initialWithdrawn) {
      return fail(
        state,
        `原领用测试编号 ${ticket.initialTestNo} 的读数已撤回，不能凭已撤回读数新增核查；请先补入同区段 ${ticket.wavelengthRaw} 的有效异常读数`,
      )
    }
    return fail(state, `${ticket.segment} 尚无可核查的有效异常读数`)
  }

  // 规则 1：已撤回读数一律不得核查。
  if (!target.effective) {
    return fail(
      state,
      `测试编号 ${target.testNo || `OT#${target.rowId}`} 的读数已撤回，不能凭已撤回的读数新增一次核查`,
    )
  }
  // 规则 2：必须是同一区段。
  if (target.segment !== ticket.segment) {
    return fail(state, `测试编号 ${target.testNo} 属于区段 ${target.segment}，与工单区段 ${ticket.segment} 不一致`)
  }
  // 规则 3：必须实际超过两个波长共用的阈值；0.35 的 1310 正常读数不能顶替受理。
  if (!target.abnormal) {
    return fail(
      state,
      `测试编号 ${target.testNo} 的 ${target.wavelength.label} 读数 ${target.value ?? target.rawValue} dB/km 未超过统一阈值 ${ticket.threshold}（判为正常），不能作为 ${ticketNo} 的受理依据`,
    )
  }
  // 规则 4：异常读数还必须与工单绑定的波长波段一致（1310/1550 各自独立成单）。
  const bandNm = ticket.wavelengthRaw.match(/\d{3,4}/)
  if (bandNm && target.wavelength.nm !== Number(bandNm[0])) {
    return fail(
      state,
      `工单 ${ticketNo} 对应 ${ticket.wavelengthRaw}，而测试编号 ${target.testNo} 是 ${target.wavelength.label} 异常读数；波长不一致，不能替查`,
    )
  }

  const next = cloneState(state)
  const nextTicket = findTicket(next, ticketNo)!
  const isSupplement = nextTicket.status === '新接手核查中'
  const isNewReading = target.testNo !== nextTicket.initialTestNo
  const kind: ReceiptKind = options.kind
    ?? (isSupplement ? '查证补测' : isNewReading ? '查证新异常' : '核查')

  nextTicket.activeTestNo = target.testNo || `OT#${target.rowId}`
  nextTicket.status = '已核查'
  nextTicket.currentHandler = handler
  pushReceipt(nextTicket, {
    kind,
    handler,
    testNo: target.testNo || `OT#${target.rowId}`,
    wavelength: target.wavelength.label,
    reading: target.value ?? undefined,
    note: `核对检测面板所报波长与读数一致：${target.wavelength.label} ${target.value} dB/km，超过阈值 ${ticket.threshold}`,
  })

  const label = kind === '查证补测' ? '补测异常' : kind === '查证新异常' ? '新异常' : '异常读数'
  return succeed(
    next,
    `${handler} 已${kind === '核查' ? '核查' : kind === '查证补测' ? '查证补测' : '查证新异常'}：${label} ${target.wavelength.label} ${target.value} dB/km（测试编号 ${target.testNo || `OT#${target.rowId}`}），可继续当前派工`,
  )
}

/** 原经办查证新异常后，继续当前派工。 */
export function continueDispatch(state: FaultDeskState, ticketNo: string, handlerName?: string): DeskResult {
  const next = cloneState(state)
  const ticket = findTicket(next, ticketNo)
  if (!ticket) return fail(state, `没有找到工单 ${ticketNo}`)
  if (ticket.status !== '已核查') {
    return fail(state, `${ticketNo} 尚未完成有效异常核查，不能继续当前派工`)
  }
  const handler = (handlerName ?? ticket.currentHandler ?? next.operatorName ?? '').trim()
  ticket.status = '派工中'
  ticket.dispatchNote = '原经办核查有效异常后继续当前派工'
  pushReceipt(ticket, {
    kind: '继续派工',
    handler,
    testNo: ticket.activeTestNo,
    wavelength: ticket.wavelengthRaw,
    note: '查证结果与检测面板一致，继续当前派工并安排现场接续',
  })
  return succeed(next, `${ticketNo} 已由 ${handler || ticket.currentHandler} 继续当前派工`)
}

/** 原经办把工单交回案头（不完成核查），随后可由新接手人接手。 */
export function returnToDesk(state: FaultDeskState, ticketNo: string, handlerName?: string): DeskResult {
  const next = cloneState(state)
  const ticket = findTicket(next, ticketNo)
  if (!ticket) return fail(state, `没有找到工单 ${ticketNo}`)
  if (ticket.status !== '核查中' && ticket.status !== '已核查') {
    return fail(state, `${ticketNo} 当前为「${ticket.status}」，不能交回案头`)
  }
  const handler = (handlerName ?? ticket.currentHandler ?? next.operatorName ?? '').trim()
  ticket.status = '已交回案头'
  ticket.currentHandler = undefined
  pushReceipt(ticket, {
    kind: '交回案头',
    handler,
    testNo: ticket.activeTestNo || ticket.initialTestNo,
    note: '原经办将工单交回案头，等待新接手人查证补测',
  })
  return succeed(next, `${ticketNo} 已交回案头，原经办 ${handler} 的领取记录与实际领用测试编号仍保留在回执中`)
}

/** 新接手人从案头接手工单。 */
export function takeoverTicket(state: FaultDeskState, ticketNo: string, newHandlerName: string): DeskResult {
  const next = cloneState(state)
  const ticket = findTicket(next, ticketNo)
  if (!ticket) return fail(state, `没有找到工单 ${ticketNo}`)
  if (ticket.status !== '已交回案头') {
    return fail(state, `${ticketNo} 当前为「${ticket.status}」，只有交回案头的工单才能由新接手人接手`)
  }
  const handler = newHandlerName.trim()
  if (!handler) return fail(state, '请填写新接手人姓名')
  ticket.status = '新接手核查中'
  ticket.currentHandler = handler
  next.operatorName = handler
  pushReceipt(ticket, {
    kind: '接手',
    handler,
    testNo: ticket.activeTestNo || ticket.initialTestNo,
    note: '新接手人从案头接手，负责查证同区段补测的 1550 nm 异常读数',
  })
  return succeed(next, `${handler} 已接手 ${ticketNo}，请查证补测异常读数`)
}

/** 登记接续操作（异常读数核查/派工后可发起），写入回执时间线。 */
export function registerSplice(
  state: FaultDeskState,
  ticketNo: string,
  otRows: EntryRow[],
  handlerName?: string,
): DeskResult {
  const next = cloneState(state)
  const ticket = findTicket(next, ticketNo)
  if (!ticket) return fail(state, `没有找到工单 ${ticketNo}`)
  const binding = resolveBinding(ticket, otRows)
  const handler = (handlerName ?? ticket.currentHandler ?? next.operatorName ?? '').trim()
  const target = binding.target
  ticket.spliceRegistered = true
  if (ticket.status === '派工中' || ticket.status === '已核查') {
    ticket.status = '已接续'
  }
  pushReceipt(ticket, {
    kind: '接续操作',
    handler: handler || '现场接续组',
    testNo: target?.testNo || ticket.activeTestNo,
    wavelength: target?.wavelength.label ?? ticket.wavelengthRaw,
    reading: target?.value ?? ticket.reading,
    note: '依据核对一致的异常读数登记光缆接续与接头复核',
  })
  return succeed(next, `${ticketNo} 接续操作已登记${target ? `（测试编号 ${target.testNo || `OT#${target.rowId}`}）` : ''}`)
}

/** 统一阈值常量再导出，方便视图层引用。 */
export { ATTENUATION_THRESHOLD }
