import { FAULT_DESK_SEED } from './fault-desk-seed'
import type { FaultDeskState } from '@/domain/fault-desk'

/**
 * 故障定位工作台状态持久化：与通用 entries 分开存放，
 * 刷新 / 重开浏览器后工单、回执、接手记录仍在。
 */
const FAULT_DESK_KEY = 'fiber-patrol-desk:fault-desk:v1'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function loadFaultDesk(): FaultDeskState {
  const fallback = clone(FAULT_DESK_SEED)
  if (typeof window === 'undefined' || !window.localStorage) {
    return fallback
  }
  const raw = window.localStorage.getItem(FAULT_DESK_KEY)
  if (!raw) {
    window.localStorage.setItem(FAULT_DESK_KEY, JSON.stringify(fallback))
    return fallback
  }
  try {
    const parsed = JSON.parse(raw) as FaultDeskState
    if (!parsed || !Array.isArray(parsed.tickets) || parsed.version !== 1) {
      window.localStorage.setItem(FAULT_DESK_KEY, JSON.stringify(fallback))
      return fallback
    }
    return parsed
  } catch {
    window.localStorage.setItem(FAULT_DESK_KEY, JSON.stringify(fallback))
    return fallback
  }
}

export function saveFaultDesk(state: FaultDeskState): void {
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(FAULT_DESK_KEY, JSON.stringify(state))
  }
}

export function resetFaultDesk(): FaultDeskState {
  const state = clone(FAULT_DESK_SEED)
  saveFaultDesk(state)
  return state
}

export function faultDeskStorageKey(): string {
  return FAULT_DESK_KEY
}
