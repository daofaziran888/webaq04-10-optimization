<template>
  <section class="fw-page" data-testid="fault-workbench">
    <header class="fw-header">
      <div class="fw-titleblock">
        <h2>故障定位工作台</h2>
        <p class="fw-subtitle">两个波长共用同一异常阈值 0.35 dB/km，按各自实测值独立判定；领取、核查、派工、交回与接手全程留痕。</p>
      </div>
      <div class="fw-head-actions">
        <button class="btn" type="button" data-testid="fw-refresh" @click="reloadAll">刷新核对</button>
        <button class="btn ghost" type="button" data-testid="fw-reset" @click="resetScenario">重置场景</button>
      </div>
    </header>

    <!-- 工单/回执选择条：FT-7 即 F-07 对应区段 -->
    <nav class="fw-ticket-strip" aria-label="故障回执选择">
      <button
        v-for="item in desk.tickets"
        :key="item.ticketNo"
        type="button"
        class="fw-chip"
        :class="{ active: item.ticketNo === ticket.ticketNo }"
        :data-testid="item.ticketNo === 'F-07' ? 'select-FT-7' : `ticket-select-${item.ticketNo}`"
        :data-ticket-no="item.ticketNo"
        :data-segment="item.segment"
        :aria-pressed="item.ticketNo === ticket.ticketNo"
        @click="selectTicketNo(item.ticketNo)"
      >
        <span class="fw-chip-no">{{ item.ticketNo }}</span>
        <span class="fw-chip-seg">{{ item.segment }}</span>
        <span class="fw-chip-status">{{ item.status }}</span>
      </button>
    </nav>

    <article class="fw-detail" data-testid="fault-detail" :data-ticket="ticket.ticketNo">
      <div class="fw-detail-head">
        <h3 data-testid="ticket-title">{{ ticket.ticketNo }} · 区段 {{ ticket.segment }}</h3>
        <span class="fw-status-pill" :data-status="ticket.status" data-testid="ticket-status">{{ ticket.status }}</span>
        <label class="fw-operator">
          <span>当前经办人</span>
          <input
            v-model="desk.operatorName"
            class="fw-operator-input"
            data-testid="handler-name"
            placeholder="经办人姓名"
            @change="persistDesk"
          />
        </label>
      </div>

      <!-- 几何关键区：选择 FT-7 后，异常读数与接续操作均在页首 850px 以内 -->
      <div class="fw-key-band">
        <div class="fw-anomaly-card" data-testid="anomaly-reading">
          <span class="fw-card-label">异常读数（回源检测面板）</span>
          <template v-if="binding.target">
            <strong class="fw-reading-line" data-testid="anomaly-reading-value">
              {{ binding.target.wavelength.label }} · {{ binding.target.value ?? binding.target.rawValue }} dB/km
            </strong>
            <span class="fw-testno-line" data-testid="anomaly-test-no">
              测试编号：{{ binding.target.testNo || `OT#${binding.target.rowId}` }}
            </span>
            <span class="fw-badge-row">
              <span class="fw-badge fw-badge-abnormal">异常 · 超过阈值 {{ ticket.threshold }}（严格大于）</span>
              <span v-if="binding.targetIsReplacement" class="fw-badge fw-badge-replace" data-testid="replacement-tag">
                更正补入的新读数
              </span>
            </span>
          </template>
          <template v-else>
            <strong class="fw-reading-line fw-no-target">暂无有效异常读数</strong>
            <span class="fw-testno-line">
              原领用测试编号 {{ ticket.initialTestNo }}
              <em v-if="binding.initialWithdrawn">的读数已撤回</em>
              ，等待同区段同波长补测异常读数
            </span>
          </template>
          <p v-for="hint in normalHints" :key="hint.testNo" class="fw-normal-hint" data-testid="normal-other-hint">
            同区段 {{ hint.wavelength.label }} {{ hint.value ?? hint.rawValue }} dB/km 为正常读数，不能替 {{ ticket.ticketNo }} 受理。
          </p>
        </div>

        <div class="fw-splice-card" data-testid="splice-operation">
          <span class="fw-card-label">接续操作</span>
          <p class="fw-splice-desc">按核对一致的波长与读数，登记光缆接续与接头复核。</p>
          <button class="btn primary fw-splice-btn" type="button" data-testid="splice-btn" @click="doSplice">
            接续操作
          </button>
          <span v-if="ticket.spliceRegistered" class="fw-inline-ok" data-testid="splice-done">接续已登记</span>
        </div>
      </div>

      <!-- 流转动作 -->
      <section class="fw-flow" data-testid="flow-actions">
        <button
          v-if="ticket.status === '待领取'"
          class="btn primary"
          type="button"
          data-testid="action-claim"
          @click="doClaim"
        >
          持 {{ ticket.ticketNo }} 领取
        </button>

        <template v-if="ticket.status === '核查中'">
          <button class="btn primary" type="button" data-testid="action-verify-new" @click="doVerify">
            查证新异常
          </button>
          <button class="btn" type="button" data-testid="action-return-desk" @click="doReturn">
            交回案头
          </button>
        </template>

        <template v-if="ticket.status === '已核查'">
          <button class="btn primary" type="button" data-testid="action-continue-dispatch" @click="doContinue">
            继续当前派工
          </button>
          <button class="btn" type="button" data-testid="action-return-desk" @click="doReturn">
            交回案头
          </button>
        </template>

        <span v-if="ticket.status === '派工中'" class="fw-flow-note" data-testid="dispatch-done">
          已继续当前派工，可在上方登记接续操作
        </span>
        <span v-if="ticket.status === '已接续'" class="fw-flow-note" data-testid="splice-flow-done">
          派工与接续均已登记完成
        </span>

        <template v-if="ticket.status === '已交回案头'">
          <input
            v-model="newHandlerName"
            class="fw-new-handler"
            type="text"
            data-testid="new-handler-name"
            placeholder="新接手人姓名"
          />
          <button class="btn primary" type="button" data-testid="action-takeover" @click="doTakeover">
            新接手人接手
          </button>
        </template>

        <template v-if="ticket.status === '新接手核查中'">
          <button class="btn primary" type="button" data-testid="action-verify-supplement" @click="doVerifySupplement">
            新接手人查证补测
          </button>
        </template>

        <p v-if="message" class="fw-message" :class="message.ok ? 'is-ok' : 'is-error'" data-testid="desk-message" role="status">
          {{ message.text }}
        </p>
      </section>

      <!-- 检测面板核对 -->
      <section class="fw-panel" data-testid="panel-report">
        <div class="fw-section-head">
          <h4>检测面板核对（光时域上报的波长与读数）</h4>
          <button class="btn" type="button" data-testid="panel-check" @click="runPanelCheck">核对检测面板</button>
        </div>
        <div class="fw-panel-table-wrap">
          <table class="data-table fw-panel-table">
            <thead>
              <tr>
                <th>测试编号</th>
                <th>波长</th>
                <th>读数(dB/km)</th>
                <th>阈值判定</th>
                <th>记录状态</th>
                <th>与 {{ ticket.ticketNo }} 核对</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="reading in binding.panel"
                :key="reading.rowId"
                :data-testid="`panel-reading-${reading.testNo || reading.rowId}`"
                :class="{ 'fw-panel-abnormal': reading.abnormal, 'fw-panel-withdrawn': !reading.effective }"
              >
                <td>{{ reading.testNo || `OT#${reading.rowId}` }}</td>
                <td>{{ reading.wavelength.label }}</td>
                <td>{{ reading.rawValue }}</td>
                <td>
                  <span :class="reading.abnormal ? 'fw-text-error' : 'fw-text-ok'">
                    {{ reading.abnormal ? '异常' : '正常' }}
                  </span>
                </td>
                <td>{{ reading.status }}</td>
                <td>{{ panelMatchLabel(reading) }}</td>
              </tr>
              <tr v-if="!binding.panel.length">
                <td colspan="6" class="empty-state">检测面板暂无 {{ ticket.segment }} 的上报读数</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="panelChecked" class="fw-panel-result" :class="panelResultOk ? 'is-ok' : 'is-error'" data-testid="panel-check-result">
          {{ panelResultText }}
        </p>
      </section>

      <!-- 回执时间线：重新打开旧回执可查当时接手记录与实际领用测试编号 -->
      <section class="fw-timeline" data-testid="receipt-timeline">
        <div class="fw-section-head">
          <h4>回执与接手记录</h4>
          <button class="btn ghost" type="button" :data-testid="`reopen-${ticket.ticketNo}`" @click="reopenCurrent">
            重新打开回执
          </button>
        </div>
        <ol class="fw-receipt-list">
          <li
            v-for="receipt in ticket.receipts"
            :key="receipt.id"
            class="fw-receipt"
            :data-testid="`receipt-${receipt.id}`"
          >
            <div class="fw-receipt-top">
              <span class="fw-rec-kind">{{ receipt.kind }}</span>
              <span class="fw-rec-handler">经办人 / 接手人：{{ receipt.handler }}</span>
              <time class="fw-rec-time">{{ formatTime(receipt.at) }}</time>
            </div>
            <div v-if="receipt.testNo" class="fw-rec-testno">
              实际领用测试编号：<strong data-testid="receipt-test-no">{{ receipt.testNo }}</strong>
              <em v-if="isWithdrawnTestNo(receipt.testNo)" class="fw-withdrawn-tag">（该读数已撤回，仅作历史留存）</em>
            </div>
            <div v-if="receipt.wavelength || receipt.reading !== undefined" class="fw-rec-measure">
              {{ receipt.wavelength ?? '' }}<template v-if="receipt.reading !== undefined"> · {{ receipt.reading }} dB/km</template>
            </div>
            <p v-if="receipt.note" class="fw-rec-note">{{ receipt.note }}</p>
          </li>
        </ol>
      </section>
    </article>

    <!-- 全量异常待办队列：分批/并发到达都按实际测量逐条保留 -->
    <section class="fw-queue" data-testid="todo-queue">
      <h3>故障定位待办队列（有效异常读数 {{ candidates.length }} 条）</h3>
      <div class="fw-queue-grid">
        <button
          v-for="reading in candidates"
          :key="`${reading.rowId}-${reading.testNo}`"
          type="button"
          class="fw-todo-card"
          :data-testid="`todo-${reading.testNo || reading.rowId}`"
          @click="openLinkedTicket(reading)"
        >
          <span class="fw-todo-seg">{{ reading.segment }} · {{ reading.wavelength.label }}</span>
          <strong class="fw-todo-value">{{ reading.value ?? reading.rawValue }} dB/km · 异常</strong>
          <span class="fw-todo-no">测试编号 {{ reading.testNo || `OT#${reading.rowId}` }}</span>
          <span class="fw-todo-link">{{ linkedTicketNo(reading) ?? '待受理' }}</span>
        </button>
        <p v-if="!candidates.length" class="empty-state">当前没有有效的超阈值读数</p>
      </div>
    </section>

    <!-- 旧回执档案 -->
    <section class="fw-archive" data-testid="receipt-archive">
      <h3>旧回执档案</h3>
      <ul class="fw-archive-list">
        <li v-for="item in desk.tickets" :key="item.ticketNo">
          <button
            class="link"
            type="button"
            :data-testid="`archive-reopen-${item.ticketNo}`"
            @click="selectTicketNo(item.ticketNo)"
          >
            重新打开回执 {{ item.ticketNo }}（{{ item.segment }} · {{ item.currentHandler ?? '案头' }} · {{ item.status }}）
          </button>
        </li>
      </ul>
      <p class="fw-records-link">
        <RouterLink to="/fault-records">打开故障登记台账（通用登记记录）</RouterLink>
      </p>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'

import { createEntry } from '@/api/local-service'
import { reloadAllRows } from '@/data/local-store'
import { loadFaultDesk, resetFaultDesk, saveFaultDesk } from '@/data/fault-desk-store'
import type { EntryRow } from '@/data/types'
import { abnormalReadings, type OtReading } from '@/domain/attenuation'
import {
  claimTicket,
  continueDispatch,
  isTestNoWithdrawn,
  registerSplice,
  reopenReceipt,
  resolveBinding,
  returnToDesk,
  selectTicket,
  takeoverTicket,
  verifyAnomaly,
  type FaultDeskState,
  type FaultTicket,
} from '@/domain/fault-desk'

const route = useRoute()

const desk = ref<FaultDeskState>(loadFaultDesk())
const otRows = ref<EntryRow[]>(reloadAllRows()['ot'] ?? [])
const message = ref<{ ok: boolean; text: string } | null>(null)
const newHandlerName = ref('')
const panelChecked = ref(false)
const panelResultText = ref('')
const panelResultOk = ref(true)

const ticket = computed<FaultTicket>(
  () => desk.value.tickets.find((item) => item.ticketNo === desk.value.selectedTicketNo)
    ?? desk.value.tickets[0],
)

const binding = computed(() => resolveBinding(ticket.value, otRows.value))
const candidates = computed<OtReading[]>(() => abnormalReadings(otRows.value))
const normalHints = computed<OtReading[]>(() => binding.value.normalOtherBand)

function persistDesk(): void {
  saveFaultDesk(desk.value)
}

function showResult(result: { ok: boolean; message: string; state: FaultDeskState }): void {
  desk.value = result.state
  persistDesk()
  message.value = { ok: result.ok, text: result.message }
  if (result.ok) panelChecked.value = false
}

function reloadAll(): void {
  otRows.value = reloadAllRows()['ot'] ?? []
  desk.value = loadFaultDesk()
  message.value = { ok: true, text: '已从本地数据重新装载检测面板读数与回执状态' }
}

function resetScenario(): void {
  desk.value = resetFaultDesk()
  otRows.value = reloadAllRows()['ot'] ?? []
  newHandlerName.value = ''
  panelChecked.value = false
  message.value = { ok: true, text: '场景已重置为初始播种数据（80 项测量 + F-07 待核查）' }
}

function selectTicketNo(ticketNo: string): void {
  desk.value = selectTicket(desk.value, ticketNo)
  persistDesk()
  message.value = null
  panelChecked.value = false
}

function reopenCurrent(): void {
  showResult(reopenReceipt(desk.value, ticket.value.ticketNo))
}

function doClaim(): void {
  showResult(claimTicket(desk.value, ticket.value.ticketNo, desk.value.operatorName))
}

function doVerify(): void {
  showResult(
    verifyAnomaly(desk.value, ticket.value.ticketNo, otRows.value, {
      handler: ticket.value.currentHandler ?? desk.value.operatorName,
    }),
  )
}

function doVerifySupplement(): void {
  showResult(
    verifyAnomaly(desk.value, ticket.value.ticketNo, otRows.value, {
      handler: ticket.value.currentHandler ?? newHandlerName.value,
      kind: '查证补测',
    }),
  )
}

function doContinue(): void {
  showResult(continueDispatch(desk.value, ticket.value.ticketNo, ticket.value.currentHandler))
}

function doReturn(): void {
  showResult(returnToDesk(desk.value, ticket.value.ticketNo, ticket.value.currentHandler))
}

function doTakeover(): void {
  const result = takeoverTicket(desk.value, ticket.value.ticketNo, newHandlerName.value)
  showResult(result)
  if (result.ok) newHandlerName.value = ''
}

function doSplice(): void {
  const targetTestNo = binding.value.target?.testNo ?? ticket.value.activeTestNo
  const result = registerSplice(desk.value, ticket.value.ticketNo, otRows.value, ticket.value.currentHandler)
  showResult(result)
  if (result.ok) {
    // 跨模块联动：在接头记录台账补一笔接续记录（失败不影响回执）。
    try {
      createEntry('splice', {
        接头编号: `SPLI-${ticket.value.ticketNo}-${String(Date.now()).slice(-5)}`,
        接头位置: `${ticket.value.segment} 接续点`,
        熔接损耗: '0.08',
        登记编号: `SPLI-${ticket.value.ticketNo}`,
        负责人: ticket.value.currentHandler ?? desk.value.operatorName ?? '现场接续组',
        生效版本: 'v2026.12',
        附注: `由 ${ticket.value.ticketNo} 接续操作登记，源测试编号 ${targetTestNo}`,
      })
    } catch {
      // 台账联动为附加动作，忽略写入异常
    }
  }
}

function isWithdrawnTestNo(testNo: string): boolean {
  return isTestNoWithdrawn(otRows.value, testNo)
}

function formatTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 队列读数 → 对应工单编号（先按测试编号，再按区段+波长波段）。 */
function linkedTicketNo(reading: OtReading): string | undefined {
  const byTestNo = desk.value.tickets.find(
    (item) => item.initialTestNo === reading.testNo || item.activeTestNo === reading.testNo,
  )
  if (byTestNo) return byTestNo.ticketNo
  const band = reading.wavelength.nm
  const bySegment = desk.value.tickets.find((item) => {
    if (item.segment !== reading.segment) return false
    const ticketBand = item.wavelengthRaw.match(/\d{3,4}/)
    return ticketBand ? Number(ticketBand[0]) === band : true
  })
  return bySegment?.ticketNo
}

function openLinkedTicket(reading: OtReading): void {
  const ticketNo = linkedTicketNo(reading)
  if (ticketNo) selectTicketNo(ticketNo)
  else message.value = { ok: false, text: `测试编号 ${reading.testNo} 尚未关联工单，可在故障定位中受理` }
  document.querySelector('[data-testid="fault-detail"]')?.scrollIntoView({ block: 'start' })
}

/** 检测面板逐行核对结论。 */
function panelMatchLabel(reading: OtReading): string {
  const current = ticket.value
  if (reading.segment !== current.segment) return '区段不一致'
  const boundTestNos = [current.initialTestNo, current.activeTestNo]
  if (boundTestNos.includes(reading.testNo)) {
    if (!reading.effective) return '领用读数已撤回（历史回执保留）'
    if (reading.abnormal) return '与工单绑定读数一致'
    return '绑定读数为正常，不能受理'
  }
  if (!reading.effective) return '已撤回，不计入有效读数'
  if (reading.abnormal && reading.wavelength.nm === Number(current.wavelengthRaw.match(/\d{3,4}/)?.[0] ?? -1)) {
    return '同区段同波长有效异常（可查证新异常）'
  }
  if (!reading.abnormal) return '正常读数，不触发工单'
  return '其他波长异常，需另行受理'
}

function runPanelCheck(): void {
  panelChecked.value = true
  const rows = binding.value.panel
  const abnormalRows = rows.filter((reading) => reading.abnormal && reading.effective)
  const normalRows = rows.filter((reading) => !reading.abnormal && reading.effective)
  const withdrawnRows = rows.filter((reading) => !reading.effective)
  const parts: string[] = []
  parts.push(`检测面板上报 ${ticket.value.segment} 共 ${rows.length} 笔：`)
  for (const reading of rows) {
    parts.push(
      `${reading.wavelength.label} ${reading.rawValue} dB/km（测试编号 ${reading.testNo || `OT#${reading.rowId}`}，${reading.abnormal ? '异常' : '正常'}${reading.effective ? '' : '、已撤回'}）`,
    )
  }
  parts.push(`其中有效异常 ${abnormalRows.length} 笔、正常 ${normalRows.length} 笔、已撤回 ${withdrawnRows.length} 笔。`)
  const target = binding.value.target
  if (target) {
    parts.push(`F-07 当前可核查目标：${target.wavelength.label} ${target.value ?? target.rawValue} dB/km（${target.testNo || `OT#${target.rowId}`}），波长与读数和检测面板一致。`)
    panelResultOk.value = true
  } else if (binding.value.initialWithdrawn) {
    parts.push(`原领用读数 ${ticket.value.initialTestNo} 已撤回，暂无可核查的新异常；不得凭已撤回读数新增核查。`)
    panelResultOk.value = false
  } else {
    parts.push('未找到与工单波长匹配的有效异常读数。')
    panelResultOk.value = false
  }
  panelResultText.value = parts.join('')
}

onMounted(() => {
  // 从 OT 页「故障受理」跳入时，按 query 选中对应工单/区段。
  const queryTicket = String(route.query.ticket ?? '')
  const querySegment = String(route.query.segment ?? '')
  const queryTestNo = String(route.query.testNo ?? '')
  if (queryTicket && desk.value.tickets.some((item) => item.ticketNo === queryTicket)) {
    desk.value = selectTicket(desk.value, queryTicket)
    persistDesk()
  } else if (querySegment) {
    const match = desk.value.tickets.find((item) => item.segment === querySegment)
    if (match) {
      desk.value = selectTicket(desk.value, match.ticketNo)
      persistDesk()
    }
  } else if (queryTestNo) {
    const match = desk.value.tickets.find(
      (item) => item.initialTestNo === queryTestNo || item.activeTestNo === queryTestNo,
    )
    if (match) {
      desk.value = selectTicket(desk.value, match.ticketNo)
      persistDesk()
    }
  }
})
</script>

<style scoped>
.fw-page {
  display: block;
}
.fw-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin: 4px 0 12px;
}
.fw-titleblock {
  min-width: 0;
  flex: 1 1 220px;
}
.fw-header h2 {
  font-size: 21px;
  margin: 0 0 4px;
  letter-spacing: 0;
}
.fw-subtitle {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--muted);
}
.fw-head-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.fw-head-actions .btn {
  min-height: 34px;
  padding: 5px 12px;
  font-size: 13px;
}

/* 工单选择条：单行横向滚动，保证详情区位置稳定且靠上 */
.fw-ticket-strip {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  padding: 2px 2px 10px;
  margin: 0 -2px;
  -webkit-overflow-scrolling: touch;
}
.fw-chip {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--border);
  background: #fff;
  border-radius: 999px;
  padding: 7px 12px;
  font-size: 12.5px;
  color: #344e40;
  cursor: pointer;
  min-height: 38px;
}
.fw-chip.active {
  background: #175849;
  border-color: #175849;
  color: #fff;
  font-weight: 700;
}
.fw-chip-no {
  font-family: 'IBM Plex Mono', ui-monospace, monospace;
  font-weight: 700;
}
.fw-chip-seg {
  opacity: 0.85;
}
.fw-chip-status {
  font-size: 11px;
  background: rgba(0, 0, 0, 0.08);
  border-radius: 999px;
  padding: 1px 8px;
}
.fw-chip.active .fw-chip-status {
  background: rgba(255, 255, 255, 0.22);
}

.fw-detail {
  background: #fff;
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 14px;
  margin-bottom: 14px;
}
.fw-detail-head {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.fw-detail-head h3 {
  margin: 0;
  font-size: 17px;
}
.fw-status-pill {
  font-size: 12px;
  font-weight: 700;
  border-radius: 999px;
  padding: 2px 10px;
  background: #eef2f7;
  color: #334155;
  border: 1px solid var(--border);
}
.fw-status-pill[data-status='核查中'] {
  background: #fff3cd;
  color: #8a6100;
  border-color: #e6cf86;
}
.fw-status-pill[data-status='新接手核查中'] {
  background: #e0edff;
  color: #1d4ed8;
  border-color: #a9c6f5;
}
.fw-status-pill[data-status='已核查'] {
  background: #e6f4ea;
  color: #176b3a;
  border-color: #a9d8bb;
}
.fw-status-pill[data-status='派工中'] {
  background: #e0edff;
  color: #1d4ed8;
  border-color: #a9c6f5;
}
.fw-status-pill[data-status='已交回案头'] {
  background: #f1f5f9;
  color: #475569;
}
.fw-status-pill[data-status='已接续'] {
  background: #dcf0e3;
  color: #176b3a;
  border-color: #9ed3b3;
}
.fw-operator {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  font-size: 12px;
  color: var(--muted);
}
.fw-operator-input {
  width: 96px;
  border: 1px solid #9eafa4;
  border-radius: 6px;
  padding: 5px 8px;
  font: inherit;
  font-size: 13px;
  min-height: 32px;
}

/* 几何关键带：异常读数 + 接续操作并排、顶部对齐、整体靠页首 */
.fw-key-band {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
  gap: 10px;
  margin-bottom: 12px;
}
.fw-anomaly-card,
.fw-splice-card {
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.fw-anomaly-card {
  background: linear-gradient(180deg, #fff7f6 0%, #fff 70%);
  border-color: #f0c4c0;
}
.fw-splice-card {
  background: #f6f9f7;
}
.fw-card-label {
  font-size: 11.5px;
  color: var(--muted);
  letter-spacing: 0.02em;
}
.fw-reading-line {
  font-size: 16px;
  line-height: 1.35;
  color: #b42318;
  word-break: break-word;
}
.fw-reading-line.fw-no-target {
  color: #8a6100;
  font-size: 14px;
}
.fw-testno-line {
  font-size: 12.5px;
  color: #344e40;
  word-break: break-all;
}
.fw-badge-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 2px;
}
.fw-badge {
  display: inline-block;
  font-size: 11.5px;
  font-weight: 700;
  border-radius: 999px;
  padding: 2px 9px;
}
.fw-badge-abnormal {
  background: #fde2e0;
  color: #b42318;
  border: 1px solid #f3b4ae;
}
.fw-badge-replace {
  background: #fff3cd;
  color: #8a6100;
  border: 1px solid #e6cf86;
}
.fw-normal-hint {
  margin: 2px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: #176b3a;
  background: #e6f4ea;
  border-radius: 6px;
  padding: 6px 8px;
}
.fw-splice-desc {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--muted);
}
.fw-splice-btn {
  margin-top: auto;
  align-self: flex-start;
  min-height: 40px;
  white-space: nowrap;
}
.fw-inline-ok {
  font-size: 12px;
  color: #176b3a;
  font-weight: 700;
}

.fw-flow {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 10px 0 4px;
  border-top: 1px dashed var(--border);
  margin-bottom: 12px;
}
.fw-flow .btn {
  min-height: 40px;
}
.fw-new-handler {
  flex: 1 1 140px;
  min-width: 120px;
  border: 1px solid #9eafa4;
  border-radius: 6px;
  padding: 8px 10px;
  font: inherit;
  font-size: 13px;
  min-height: 40px;
}
.fw-flow-note {
  font-size: 13px;
  color: #176b3a;
  font-weight: 600;
}
.fw-message {
  flex: 1 1 100%;
  margin: 4px 0 0;
  font-size: 13px;
  line-height: 1.55;
  border-radius: 8px;
  padding: 8px 10px;
}
.fw-message.is-ok {
  background: #e6f4ea;
  color: #176b3a;
  border: 1px solid #a9d8bb;
}
.fw-message.is-error {
  background: #fde2e0;
  color: #b42318;
  border: 1px solid #f3b4ae;
}

.fw-panel,
.fw-timeline {
  border-top: 1px solid var(--border);
  padding-top: 12px;
  margin-top: 4px;
  margin-bottom: 14px;
}
.fw-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 8px;
}
.fw-section-head h4 {
  margin: 0;
  font-size: 14.5px;
}
.fw-section-head .btn {
  min-height: 36px;
  padding: 5px 12px;
  font-size: 13px;
}
.fw-panel-table-wrap {
  overflow-x: auto;
  border: 1px solid var(--border);
  border-radius: 8px;
}
.fw-panel-table {
  margin: 0;
  min-width: 640px;
}
.fw-panel-abnormal td {
  background: #fff6f5;
}
.fw-panel-withdrawn td {
  color: var(--muted);
  text-decoration: line-through;
}
.fw-text-error {
  color: #b42318;
  font-weight: 700;
}
.fw-text-ok {
  color: #176b3a;
  font-weight: 700;
}
.fw-panel-result {
  margin: 8px 0 0;
  font-size: 12.5px;
  line-height: 1.6;
  border-radius: 8px;
  padding: 8px 10px;
}
.fw-panel-result.is-ok {
  background: #eef5f0;
  color: #234034;
  border: 1px solid #b9d4c4;
}
.fw-panel-result.is-error {
  background: #fde2e0;
  color: #b42318;
  border: 1px solid #f3b4ae;
}

.fw-receipt-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.fw-receipt {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 9px 11px;
  background: #fafbfc;
}
.fw-receipt-top {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.fw-rec-kind {
  font-size: 12px;
  font-weight: 700;
  background: #173c32;
  color: #eaf3ec;
  border-radius: 6px;
  padding: 2px 8px;
}
.fw-rec-handler {
  font-size: 13px;
  font-weight: 600;
}
.fw-rec-time {
  margin-left: auto;
  font-size: 11.5px;
  color: var(--muted);
  font-family: 'IBM Plex Mono', ui-monospace, monospace;
}
.fw-rec-testno,
.fw-rec-measure {
  margin-top: 5px;
  font-size: 12.5px;
  color: #344e40;
}
.fw-withdrawn-tag {
  color: #b42318;
  font-style: normal;
  font-weight: 700;
}
.fw-rec-note {
  margin: 5px 0 0;
  font-size: 12.5px;
  line-height: 1.55;
  color: #50665e;
}

.fw-queue h3,
.fw-archive h3 {
  font-size: 15px;
  margin: 0 0 10px;
}
.fw-queue-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 10px;
}
.fw-todo-card {
  text-align: left;
  border: 1px solid var(--border);
  background: #fff;
  border-radius: 10px;
  padding: 11px 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  cursor: pointer;
  font: inherit;
}
.fw-todo-card:hover {
  border-color: #175849;
  box-shadow: 0 2px 10px rgba(23, 88, 73, 0.12);
}
.fw-todo-seg {
  font-size: 12.5px;
  color: var(--muted);
}
.fw-todo-value {
  font-size: 15px;
  color: #b42318;
}
.fw-todo-no {
  font-size: 12px;
  color: #344e40;
  word-break: break-all;
}
.fw-todo-link {
  margin-top: 2px;
  font-size: 12px;
  font-weight: 700;
  color: #175849;
}
.fw-archive {
  background: #fff;
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 14px;
  margin-top: 14px;
}
.fw-archive-list {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
}
.fw-records-link {
  margin: 10px 0 0;
  font-size: 12.5px;
}

@media (max-width: 720px) {
  .fw-detail,
  .fw-archive {
    padding: 12px;
  }
  .fw-key-band {
    grid-template-columns: 1fr;
  }
  .fw-operator {
    margin-left: 0;
    width: 100%;
  }
  .fw-operator-input {
    flex: 1;
    width: auto;
  }
  .fw-rec-time {
    margin-left: 0;
  }
  .fw-head-actions .btn {
    min-height: 32px;
  }
}
</style>
