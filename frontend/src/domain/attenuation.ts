/**
 * 光时域衰减阈值判定（光时域测试 → 故障定位 的统一判定内核）。
 *
 * 业务约定：
 * - 1310 nm 与 1550 nm 两个波长共用同一个异常阈值 0.35 dB/km；
 * - 每条测量按「各自的实测值」独立判定，波长不改变阈值；
 * - 判定为严格大于：读数 === 0.35 仍属正常，0.41 才生成异常待办；
 * - 已撤回（status === '已撤回'）的记录不再是「实际有效读数」，
 *   不能再生成故障待办，也不能作为核查/受理依据。
 *
 * 分批到达 / 正常值与高值并发到达时，都以「测试编号」为唯一身份逐条保留，
 * 后到的批次只按测试编号合并，绝不按区段或波长互相覆盖。
 */

import type { EntryRow } from '@/data/types'

/** 两个波长共用的衰减异常阈值（dB/km），严格大于该值判异常。 */
export const ATTENUATION_THRESHOLD = 0.35

export type WavelengthBand = 1310 | 1550 | number

export interface WavelengthInfo {
  /** 原始填报文本，例如 "1550nm" / "1550 nm" */
  raw: string
  /** 解析出的波长数值（nm），无法解析时为 null */
  nm: number | null
  /** 统一展示文本，例如 "1550 nm" */
  label: string
  /** 波长波段归类 */
  band: 1310 | 1550 | 'other' | 'unknown'
}

/** 归一化波长写法："1310nm"、"1310 nm"、"1310" 都识别为 1310 nm。 */
export function normalizeWavelength(raw: unknown): WavelengthInfo {
  const text = String(raw ?? '').trim()
  const matched = text.match(/(\d{3,4})\s*nm/i) ?? text.match(/(\d{3,4})/)
  const nm = matched ? Number(matched[1]) : null
  if (nm === 1310) return { raw: text, nm, label: '1310 nm', band: 1310 }
  if (nm === 1550) return { raw: text, nm, label: '1550 nm', band: 1550 }
  if (nm !== null) return { raw: text, nm, label: `${nm} nm`, band: 'other' }
  return { raw: text, nm: null, label: text || '未知波长', band: 'unknown' }
}

/** 解析衰减读数；无法解析时返回 null（区别于合法的 0）。 */
export function parseAttenuation(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null
  const direct = parseFloat(String(raw).trim())
  if (!Number.isNaN(direct)) return direct
  const cleaned = String(raw).replace(/[^\d.\-]/g, '')
  if (!cleaned) return null
  const fallback = parseFloat(cleaned)
  return Number.isNaN(fallback) ? null : fallback
}

export interface AttenuationVerdict {
  /** 解析后的数值；不可解析为 null */
  value: number | null
  threshold: number
  /** 是否异常：有效数值且严格大于阈值 */
  abnormal: boolean
  boundary: 'above' | 'equal' | 'below' | 'invalid'
  /** 人类可读的判定算式 */
  rule: string
}

/**
 * 对单条实测值执行阈值规则。两个波长共用同一阈值，
 * 调用方只需传入读数（波长仅用于展示与分组）。
 */
export function judgeAttenuation(
  rawValue: unknown,
  threshold: number = ATTENUATION_THRESHOLD,
): AttenuationVerdict {
  const value = parseAttenuation(rawValue)
  if (value === null) {
    return {
      value: null,
      threshold,
      abnormal: false,
      boundary: 'invalid',
      rule: `读数无法解析，不触发阈值规则（阈值 ${threshold} dB/km，严格大于）`,
    }
  }
  const boundary: AttenuationVerdict['boundary'] =
    value > threshold ? 'above' : value === threshold ? 'equal' : 'below'
  const comparator = value > threshold ? '>' : value === threshold ? '=' : '<'
  return {
    value,
    threshold,
    abnormal: value > threshold,
    boundary,
    rule: `${value} ${comparator} ${threshold} dB/km`,
  }
}

/** 一条光时域测量记录的领域投影（保留测试编号与全部原始信息）。 */
export interface OtReading {
  rowId: number
  /** 实际测试编号（OT 行的「登记编号」） */
  testNo: string
  segment: string
  wavelength: WavelengthInfo
  rawValue: string
  value: number | null
  verdict: AttenuationVerdict
  status: string
  /** 记录是否仍实际有效：未被撤回 */
  effective: boolean
  /** 有效且超阈值，才是可受理的异常读数 */
  abnormal: boolean
  row: EntryRow
}

export function isWithdrawnRow(row: EntryRow): boolean {
  return String(row.status ?? '') === '已撤回'
}

/** 把 OT 表的一行投影成判定读数；顺序与入参一致。 */
export function toReading(row: EntryRow): OtReading {
  const wavelength = normalizeWavelength(row['测试波长'])
  const verdict = judgeAttenuation(row['衰减值'])
  const effective = !isWithdrawnRow(row)
  const testNo = String(row['登记编号'] ?? '').trim()
  return {
    rowId: Number(row.id) || 0,
    testNo,
    segment: String(row['区段编号'] ?? '').trim(),
    wavelength,
    rawValue: String(row['衰减值'] ?? ''),
    value: verdict.value,
    verdict,
    status: String(row.status ?? ''),
    effective,
    abnormal: effective && verdict.abnormal,
    row,
  }
}

/** 批量投影，保持测量列表原有顺序。 */
export function projectReadings(rows: EntryRow[]): OtReading[] {
  return rows.map(toReading)
}

/** 仍实际有效的全部读数（含正常与异常）。 */
export function effectiveReadings(rows: EntryRow[]): OtReading[] {
  return projectReadings(rows).filter((reading) => reading.effective)
}

/** 实际有效且超过统一阈值的异常读数 —— 故障定位待办的唯一来源。 */
export function abnormalReadings(rows: EntryRow[]): OtReading[] {
  return projectReadings(rows).filter((reading) => reading.abnormal)
}

export function readingsForSegment(rows: EntryRow[], segment: string): OtReading[] {
  return projectReadings(rows).filter((reading) => reading.segment === segment)
}

export function findReadingByTestNo(rows: EntryRow[], testNo: string): OtReading | undefined {
  const target = String(testNo ?? '').trim()
  if (!target) return undefined
  return projectReadings(rows).find((reading) => reading.testNo === target)
}

// ============================================================
// 分批到达 / 并发到达的合并接收
// ============================================================

/** 一「批」检测面板上报的测量（1310/1550 可分多批，也可同批并发）。 */
export interface MeasurementBatch {
  batchId?: string
  arrivedAt?: string
  readings: Array<Record<string, string | number | boolean>>
}

export interface IngestResult {
  /** 合并后的全部读数（按测试编号稳定去重，保留首次出现顺序） */
  readings: OtReading[]
  /** 本批新接收的测试编号 */
  acceptedTestNos: string[]
  /** 本批中按实际测量判为异常的读数 */
  candidates: OtReading[]
  /** 合并后全部有效异常读数（故障待办） */
  faultCandidates: OtReading[]
  warnings: string[]
}

function readingKey(payload: Record<string, string | number | boolean>, index: number): string {
  const testNo = String(payload['登记编号'] ?? payload['测试编号'] ?? '').trim()
  if (testNo) return `test:${testNo}`
  const segment = String(payload['区段编号'] ?? '').trim()
  const wave = String(payload['测试波长'] ?? '').trim()
  const value = String(payload['衰减值'] ?? '').trim()
  // 没有测试编号的上报用「区段+波长+读数+批次内序号」兜底，仍保证逐条独立。
  return `raw:${segment}|${wave}|${value}|${index}`
}

/**
 * 把若干批测量上报合并进既有 OT 行集合。
 *
 * 关键规则：
 * - 以测试编号为主键，同一测试编号的后到记录覆盖同键内容（更正场景）；
 * - 不同波长、不同测试编号的读数互不覆盖，分批与并发结果一致；
 * - 每条读数当场执行同一阈值规则，正常值与高值各按各的实测值判定；
 * - 撤回状态的记录保留在历史里，但不进入 faultCandidates。
 */
export function ingestMeasurementBatches(
  existingRows: EntryRow[],
  batches: MeasurementBatch[],
): IngestResult {
  const merged = new Map<string, EntryRow>()
  const order: string[] = []

  const ensure = (key: string, row: EntryRow) => {
    if (!merged.has(key)) order.push(key)
    merged.set(key, row)
  }

  for (const row of existingRows) {
    const key = readingKey(row as unknown as Record<string, string | number | boolean>, Number(row.id))
    ensure(key, row)
  }

  const acceptedTestNos: string[] = []
  const warnings: string[] = []
  let syntheticId = Math.max(0, ...existingRows.map((row) => Number(row.id) || 0))

  for (const batch of batches) {
    batch.readings.forEach((payload, index) => {
      const key = readingKey(payload, index)
      const testNo = String(payload['登记编号'] ?? '').trim()
      const already = merged.has(key)
      if (!already) {
        syntheticId += 1
        const row: EntryRow = {
          status: String(payload.status ?? '已确认'),
          pending: false,
          abnormal: false,
          ...(payload as Record<string, string | number | boolean>),
          id: syntheticId,
        } as EntryRow
        ensure(key, row)
        if (testNo) acceptedTestNos.push(testNo)
      } else {
        const current = merged.get(key)!
        const updated: EntryRow = {
          ...current,
          ...(payload as Record<string, string | number | boolean>),
          id: current.id,
        } as EntryRow
        ensure(key, updated)
        if (testNo && !acceptedTestNos.includes(testNo)) acceptedTestNos.push(testNo)
      }
      const projected = toReading(merged.get(key)!)
      if (projected.value === null) {
        warnings.push(`测试编号 ${projected.testNo || key} 的衰减读数「${projected.rawValue}」无法解析，未参与阈值判定`)
      }
    })
  }

  const rows = order.map((key) => merged.get(key)!)
  const readings = projectReadings(rows)
  const candidates = readings.filter((reading) =>
    acceptedTestNos.includes(reading.testNo) && reading.abnormal,
  )
  return {
    readings,
    acceptedTestNos,
    candidates,
    faultCandidates: readings.filter((reading) => reading.abnormal),
    warnings,
  }
}
