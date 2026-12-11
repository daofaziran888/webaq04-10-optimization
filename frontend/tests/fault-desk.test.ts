/**
 * 光时域阈值判定 + 故障定位工作台流转 —— 场景规则测试。
 *
 * 覆盖题目中的关键约定：
 * - 两个波长共用 0.35 阈值，按各自实测值独立判定（0.35 正常 / 0.41 异常）；
 * - 80 项测量末尾是 FT-7 的 1310/1550 一对读数；
 * - 分批到达与正常/高值并发都保留实际有效读数与测试编号；
 * - 撤回读数不能再核查；0.35 的 1310 正常读数不能替 F-07 受理；
 * - 原经办可查证新异常并继续派工，或交回案头由新接手人查证补测；
 * - 旧回执保留当时接手记录与实际领用测试编号，重开回执不新增核查。
 */

import { describe, expect, it } from 'vitest'

import { SEED_ROWS } from '@/data/seed'
import type { EntryRow } from '@/data/types'
import {
  ATTENUATION_THRESHOLD,
  abnormalReadings,
  ingestMeasurementBatches,
  judgeAttenuation,
  normalizeWavelength,
  projectReadings,
  toReading,
} from '@/domain/attenuation'
import { FAULT_DESK_SEED } from '@/data/fault-desk-seed'
import {
  continueDispatch,
  reopenReceipt,
  resolveBinding,
  returnToDesk,
  takeoverTicket,
  verifyAnomaly,
  type FaultDeskState,
  type FaultTicket,
} from '@/domain/fault-desk'

function otSeed(): EntryRow[] {
  return SEED_ROWS.ot.map((row) => ({ ...row }))
}

function ticket(state: FaultDeskState, no: string): FaultTicket {
  const found = state.tickets.find((item) => item.ticketNo === no)
  if (!found) throw new Error(`missing ticket ${no}`)
  return found
}

/** 模拟测量员更正：撤回 FT-7 原 1550 读数，补入同区段另一次 1550 异常读数。 */
function correctedOtRows(): EntryRow[] {
  const rows = otSeed().map((row) =>
    row['登记编号'] === 'FT7-OT-1550-01' ? { ...row, status: '已撤回', abnormal: true } : { ...row },
  )
  rows.push({
    id: 81,
    status: '已确认',
    pending: false,
    abnormal: true,
    区段编号: 'FT-7',
    测试波长: '1550nm',
    衰减值: '0.42',
    登记编号: 'FT7-OT-1550-02',
    负责人: '林澈',
    生效版本: 'v2026.12-更正',
    附注: '撤回 FT7-OT-1550-01 后补入的同区段 1550nm 异常读数',
  })
  return rows
}

describe('统一阈值判定（1310/1550 同一阈值，各自独立）', () => {
  it('阈值常量为 0.35 dB/km，且严格大于', () => {
    expect(ATTENUATION_THRESHOLD).toBe(0.35)
    expect(judgeAttenuation('0.35').abnormal).toBe(false)
    expect(judgeAttenuation('0.350').boundary).toBe('equal')
    expect(judgeAttenuation('0.41').abnormal).toBe(true)
    expect(judgeAttenuation('0.41').boundary).toBe('above')
    expect(judgeAttenuation('0.34').abnormal).toBe(false)
  })

  it('波长归一化不改变阈值结果', () => {
    expect(normalizeWavelength('1310nm').nm).toBe(1310)
    expect(normalizeWavelength('1550 nm').label).toBe('1550 nm')
    const rows = [
      { id: 1, status: '已确认', pending: false, abnormal: false, 区段编号: 'FT-7', 测试波长: '1310nm', 衰减值: '0.35', 登记编号: 'A' },
      { id: 2, status: '已确认', pending: false, abnormal: true, 区段编号: 'FT-7', 测试波长: '1550nm', 衰减值: '0.41', 登记编号: 'B' },
    ] as EntryRow[]
    const readings = projectReadings(rows)
    expect(readings[0].wavelength.band).toBe(1310)
    expect(readings[0].abnormal).toBe(false)
    expect(readings[1].wavelength.band).toBe(1550)
    expect(readings[1].abnormal).toBe(true)
    expect(abnormalReadings(rows).map((r) => r.testNo)).toEqual(['B'])
  })

  it('非数字读数不触发', () => {
    const verdict = judgeAttenuation('abc')
    expect(verdict.abnormal).toBe(false)
    expect(verdict.value).toBeNull()
    expect(toReading({ id: 1, status: '已确认', pending: false, abnormal: false, 衰减值: 'abc' } as EntryRow).value).toBeNull()
  })
})

describe('80 项测量种子与 FT-7 末尾两项', () => {
  it('OT 恰好 80 行，最后两行是 FT-7 的 1310(0.35 正常) 与 1550(0.41 异常)', () => {
    const rows = otSeed()
    expect(rows).toHaveLength(80)
    expect(rows[78]['区段编号']).toBe('FT-7')
    expect(rows[78]['测试波长']).toBe('1310nm')
    expect(rows[78]['衰减值']).toBe('0.35')
    expect(rows[78]['登记编号']).toBe('FT7-OT-1310-01')
    expect(judgeAttenuation(rows[78]['衰减值']).abnormal).toBe(false)

    expect(rows[79]['区段编号']).toBe('FT-7')
    expect(rows[79]['测试波长']).toBe('1550nm')
    expect(rows[79]['衰减值']).toBe('0.41')
    expect(rows[79]['登记编号']).toBe('FT7-OT-1550-01')
    expect(judgeAttenuation(rows[79]['衰减值']).abnormal).toBe(true)

    // 80 行中有效异常读数包含 F-01~F-06 源读数与 F-07 的 1550 读数
    const highs = abnormalReadings(rows).map((r) => r.testNo)
    expect(highs).toContain('FT7-OT-1550-01')
    for (const code of ['OT-0008', 'OT-0017', 'OT-0026', 'OT-0039', 'OT-0052', 'OT-0067']) {
      expect(highs).toContain(code)
    }
    expect(highs).not.toContain('FT7-OT-1310-01')
  })
})

describe('分批到达 / 并发到达的接收语义', () => {
  it('两种波长分批到达：保留各自读数与测试编号，只有高值生成候选', () => {
    const first = ingestMeasurementBatches([], [
      {
        batchId: 'b1',
        readings: [
          { 区段编号: 'FT-7', 测试波长: '1310nm', 衰减值: '0.35', 登记编号: 'FT7-OT-1310-01' },
        ],
      },
    ])
    expect(first.faultCandidates).toHaveLength(0)
    expect(first.readings[0].testNo).toBe('FT7-OT-1310-01')

    const second = ingestMeasurementBatches(
      first.readings.map((r) => r.row),
      [
        {
          batchId: 'b2',
          readings: [
            { 区段编号: 'FT-7', 测试波长: '1550nm', 衰减值: '0.41', 登记编号: 'FT7-OT-1550-01' },
          ],
        },
      ],
    )
    expect(second.readings).toHaveLength(2)
    expect(second.faultCandidates.map((r) => r.testNo)).toEqual(['FT7-OT-1550-01'])
  })

  it('正常值与高值并发到达：各按实际测量执行阈值规则', () => {
    const result = ingestMeasurementBatches([], [
      {
        batchId: 'concurrent',
        readings: [
          { 区段编号: 'FT-7', 测试波长: '1310nm', 衰减值: '0.35', 登记编号: 'FT7-OT-1310-01' },
          { 区段编号: 'FT-7', 测试波长: '1550nm', 衰减值: '0.41', 登记编号: 'FT7-OT-1550-01' },
        ],
      },
    ])
    expect(result.readings).toHaveLength(2)
    expect(result.faultCandidates).toHaveLength(1)
    expect(result.faultCandidates[0].testNo).toBe('FT7-OT-1550-01')
    expect(result.acceptedTestNos.sort()).toEqual(['FT7-OT-1310-01', 'FT7-OT-1550-01'])
  })

  it('撤回读数不进入故障候选，补入的新测试编号独立保留', () => {
    const rows = correctedOtRows()
    const highs = abnormalReadings(rows).map((r) => r.testNo)
    expect(highs).not.toContain('FT7-OT-1550-01')
    expect(highs).toContain('FT7-OT-1550-02')
    const withdrawn = projectReadings(rows).find((r) => r.testNo === 'FT7-OT-1550-01')!
    expect(withdrawn.effective).toBe(false)
    expect(withdrawn.abnormal).toBe(false)
  })
})

describe('F-07 回执初始状态与回源绑定', () => {
  it('种子中 F-07 已由罗砚持单领取 FT7-OT-1550-01，核查未完成', () => {
    const f07 = ticket(FAULT_DESK_SEED, 'F-07')
    expect(f07.status).toBe('核查中')
    expect(f07.currentHandler).toBe('罗砚')
    expect(f07.initialTestNo).toBe('FT7-OT-1550-01')
    expect(f07.activeTestNo).toBe('FT7-OT-1550-01')
    expect(f07.receipts).toHaveLength(1)
    expect(f07.receipts[0].kind).toBe('领取')
    expect(f07.receipts[0].handler).toBe('罗砚')
    expect(f07.receipts[0].testNo).toBe('FT7-OT-1550-01')
  })

  it('绑定解析指向 1550 的 0.41；1310 的 0.35 作为正常旁证提示', () => {
    const binding = resolveBinding(ticket(FAULT_DESK_SEED, 'F-07'), otSeed())
    expect(binding.target?.testNo).toBe('FT7-OT-1550-01')
    expect(binding.target?.value).toBe(0.41)
    expect(binding.targetIsReplacement).toBe(false)
    expect(binding.normalOtherBand.map((r) => r.testNo)).toContain('FT7-OT-1310-01')
  })

  it('旧回执 F-03 保留原经办交回与新接手记录及实际领用编号 OT-0026', () => {
    const f03 = ticket(FAULT_DESK_SEED, 'F-03')
    const kinds = f03.receipts.map((r) => `${r.kind}:${r.handler}:${r.testNo}`)
    expect(kinds).toContain('领取:韩青:OT-0026')
    expect(kinds).toContain('交回案头:韩青:OT-0026')
    expect(kinds).toContain('接手:魏来:OT-0026')
    expect(kinds).toContain('查证补测:魏来:OT-0026')
    expect(otSeed().some((r) => r['登记编号'] === 'OT-0026' && r['衰减值'] === '0.42')).toBe(true)
  })
})

describe('F-07 更正后的两条处理路径', () => {
  it('路径 A：原经办不能凭撤回读数/正常 1310 核查；查证新异常后继续派工', () => {
    const rows = correctedOtRows()
    let state: FaultDeskState = JSON.parse(JSON.stringify(FAULT_DESK_SEED))

    // 显式拿已撤回的旧编号核查 → 拒绝，且不新增回执
    const stale = verifyAnomaly(state, 'F-07', rows, { testNo: 'FT7-OT-1550-01' })
    expect(stale.ok).toBe(false)
    expect(stale.message).toContain('撤回')
    expect(ticket(stale.state, 'F-07').receipts).toHaveLength(1)
    expect(ticket(stale.state, 'F-07').status).toBe('核查中')

    // 拿 1310 的 0.35 正常读数顶替 → 拒绝
    const normal = verifyAnomaly(state, 'F-07', rows, { testNo: 'FT7-OT-1310-01' })
    expect(normal.ok).toBe(false)
    expect(normal.message).toContain('正常')
    expect(ticket(normal.state, 'F-07').receipts).toHaveLength(1)

    // 回源解析自动指向补入的新异常
    const binding = resolveBinding(ticket(state, 'F-07'), rows)
    expect(binding.target?.testNo).toBe('FT7-OT-1550-02')
    expect(binding.targetIsReplacement).toBe(true)

    // 原经办查证新异常
    const verified = verifyAnomaly(state, 'F-07', rows, { handler: '罗砚' })
    expect(verified.ok).toBe(true)
    state = verified.state
    const f07 = ticket(state, 'F-07')
    expect(f07.status).toBe('已核查')
    expect(f07.activeTestNo).toBe('FT7-OT-1550-02')
    const newest = f07.receipts[f07.receipts.length - 1]
    expect(newest.kind).toBe('查证新异常')
    expect(newest.handler).toBe('罗砚')
    expect(newest.testNo).toBe('FT7-OT-1550-02')
    // 最初领取回执原封不动，仍记录实际领用的旧编号与原经办
    expect(f07.receipts[0].kind).toBe('领取')
    expect(f07.receipts[0].handler).toBe('罗砚')
    expect(f07.receipts[0].testNo).toBe('FT7-OT-1550-01')

    // 继续当前派工
    const dispatched = continueDispatch(state, 'F-07', '罗砚')
    expect(dispatched.ok).toBe(true)
    expect(ticket(dispatched.state, 'F-07').status).toBe('派工中')
    expect(ticket(dispatched.state, 'F-07').receipts.at(-1)?.kind).toBe('继续派工')
  })

  it('路径 B：原经办交回案头 → 新接手人接手并查证补测', () => {
    const rows = correctedOtRows()
    let state: FaultDeskState = JSON.parse(JSON.stringify(FAULT_DESK_SEED))

    const returned = returnToDesk(state, 'F-07', '罗砚')
    expect(returned.ok).toBe(true)
    state = returned.state
    const f07AfterReturn = ticket(state, 'F-07')
    expect(f07AfterReturn.status).toBe('已交回案头')
    expect(f07AfterReturn.currentHandler).toBeUndefined()
    expect(f07AfterReturn.receipts.at(-1)?.kind).toBe('交回案头')
    // 原领取记录仍可查
    expect(f07AfterReturn.receipts[0]).toMatchObject({ handler: '罗砚', testNo: 'FT7-OT-1550-01' })

    // 未填新接手人 → 拒绝
    expect(takeoverTicket(state, 'F-07', '  ').ok).toBe(false)

    const taken = takeoverTicket(state, 'F-07', '高敏')
    expect(taken.ok).toBe(true)
    state = taken.state
    expect(ticket(state, 'F-07').status).toBe('新接手核查中')
    expect(ticket(state, 'F-07').currentHandler).toBe('高敏')

    const supplemented = verifyAnomaly(state, 'F-07', rows, { handler: '高敏', kind: '查证补测' })
    expect(supplemented.ok).toBe(true)
    state = supplemented.state
    const f07 = ticket(state, 'F-07')
    expect(f07.status).toBe('已核查')
    expect(f07.activeTestNo).toBe('FT7-OT-1550-02')
    expect(f07.receipts.map((r) => r.kind)).toContain('接手')
    const supplementReceipt = f07.receipts.at(-1)
    expect(supplementReceipt?.kind).toBe('查证补测')
    expect(supplementReceipt?.handler).toBe('高敏')
    expect(supplementReceipt?.testNo).toBe('FT7-OT-1550-02')
  })

  it('未核查不能继续派工；重开回执不新增核查记录', () => {
    const rows = correctedOtRows()
    const state = JSON.parse(JSON.stringify(FAULT_DESK_SEED)) as FaultDeskState
    const before = ticket(state, 'F-07').receipts.length
    expect(continueDispatch(state, 'F-07').ok).toBe(false)

    const reopened = reopenReceipt(state, 'F-07')
    expect(reopened.ok).toBe(true)
    expect(ticket(reopened.state, 'F-07').receipts).toHaveLength(before)
    expect(reopened.state.selectedTicketNo).toBe('F-07')

    // 在没有补测读数（仅原 0.41 已撤回的极端情形）时核查应被阻断
    const withdrawnOnly = otSeed().map((row) =>
      row['登记编号'] === 'FT7-OT-1550-01' ? { ...row, status: '已撤回' } : { ...row },
    )
    const blocked = verifyAnomaly(state, 'F-07', withdrawnOnly)
    expect(blocked.ok).toBe(false)
    expect(blocked.message).toContain('已撤回')
  })
})
