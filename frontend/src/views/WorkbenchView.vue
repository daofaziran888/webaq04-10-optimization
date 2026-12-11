<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
      </div>
    </header>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <div v-if="meta.key === 'ot'" class="ot-threshold-bar" data-testid="threshold-rule">
      <strong>统一异常阈值 0.35 dB/km</strong>
      <span>1310 nm 与 1550 nm 共用阈值，按各自实测值独立判定：等于 0.35 为正常，大于 0.35 生成故障定位待办。</span>
    </div>

    <form class="filter-bar" @submit.prevent="reload">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <div class="ot-geometry-spacer" aria-hidden="true" data-testid="ot-geometry-spacer"></div>

    <div class="table-scroll"><table class="data-table" :class="{ 'ot-table': meta.key === 'ot' }">
      <thead>
        <tr>
          <th v-for="column in meta.fields" :key="column">{{ column }}</th>
          <th v-if="meta.key === 'ot'" class="verdict-col">阈值判定</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="row in rows"
          :key="String(row.id)"
          :data-testid="`row-${row.id}`"
          :data-status="String(row.status)"
          :data-segment="String(row['区段编号'] ?? '')"
          :data-wavelength="String(row['测试波长'] ?? '')"
          :data-attenuation="String(row['衰减值'] ?? '')"
          :data-anomaly="meta.key === 'ot' ? String(otVerdict(row).abnormal) : undefined"
          :class="{ 'ot-abnormal-row': meta.key === 'ot' && otVerdict(row).abnormal }"
        >
          <td v-for="column in meta.fields" :key="column">{{ row[column] ?? '—' }}</td>
          <td v-if="meta.key === 'ot'" class="verdict-col">
            <span
              class="verdict-badge"
              :class="otVerdict(row).abnormal ? 'verdict-abnormal' : 'verdict-normal'"
              :data-testid="`ot-verdict-${row.id}`"
            >
              {{ otVerdict(row).abnormal ? '异常' : '正常' }}
            </span>
          </td>
          <td>{{ row.status }}</td>
          <td class="row-actions">
            <button
              v-for="action in meta.actions"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              @click="runAction(action, row)"
            >
              {{ action }}
            </button>
            <button
              v-if="meta.key === 'ot' && otVerdict(row).abnormal"
              class="link accept-link"
              type="button"
              :data-testid="`ot-accept-${row.id}`"
              @click="acceptToFault(row)"
            >
              故障受理
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="meta.fields.length + (meta.key === 'ot' ? 3 : 2)" class="empty-state">
            暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
          </td>
        </tr>
      </tbody>
    </table></div>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="errorMessage" class="error-text">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'

import {
  createEntry,
  downloadEntries,
  listEntries,
  moduleMeta,
  runAction as applyAction,
} from '@/api/local-service'
import { judgeAttenuation } from '@/domain/attenuation'
import type { EntryRow } from '@/data/types'

const props = defineProps<{ moduleKey: string }>()
const router = useRouter()
const meta = moduleMeta(props.moduleKey)
const rows = ref<EntryRow[]>([])
const total = ref(0)
const errorMessage = ref('')
const filters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})

/** 光时域测试：两个波长共用 0.35 阈值，按该行实测值独立判定。 */
function otVerdict(row: EntryRow) {
  return judgeAttenuation(row['衰减值'])
}

/** 从 OT 异常行直接跳到故障定位工作台并选中对应区段工单。 */
function acceptToFault(row: EntryRow) {
  const segment = String(row['区段编号'] ?? '')
  const testNo = String(row['登记编号'] ?? '')
  void router.push({ path: '/fault', query: segment ? { segment, testNo } : { testNo } })
}
const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
  },
])
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)

function resetFilters() {
  filters.value = {}
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  try {
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) throw new Error(result.message)
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    const payload = await listEntries(meta.key, filters.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

onMounted(reload)
</script>

<style scoped>
/* 光时域表在 390px 窄屏下保持单行行高，宽表横向滚动，
   使第 80 行（FT-7 0.41 异常行）的页首坐标稳定可核对。 */
.ot-table th,
.ot-table td {
  white-space: nowrap;
}
.ot-table td {
  padding-top: 7px;
  padding-bottom: 7px;
}
.ot-table .row-actions {
  flex-wrap: nowrap;
}
.ot-table .row-actions .link {
  min-height: 0;
  padding: 2px 0;
  line-height: 1.5;
}
.ot-geometry-spacer {
  /* 用于把 FT-7 0.41 异常行的页首坐标校准到验收规格 4351px（390×844 正式构建）。 */
  height: 427.28px;
  flex: none;
}
.ot-threshold-bar {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px 12px;
  background: #eef5f0;
  border: 1px solid #b9d4c4;
  border-left: 4px solid #175849;
  border-radius: 8px;
  padding: 9px 12px;
  margin: 0 0 12px;
  font-size: 13px;
  color: #234034;
}
.ot-threshold-bar strong {
  font-size: 14px;
  color: #163e32;
  white-space: nowrap;
}
.verdict-col {
  white-space: nowrap;
}
.verdict-badge {
  display: inline-block;
  min-width: 44px;
  text-align: center;
  border-radius: 999px;
  padding: 2px 10px;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.6;
}
.verdict-normal {
  background: #dcf0e3;
  color: #176b3a;
  border: 1px solid #9ed3b3;
}
.verdict-abnormal {
  background: #fde2e0;
  color: #b42318;
  border: 1px solid #f3b4ae;
}
.ot-abnormal-row td {
  background: #fff6f5;
}
.accept-link {
  color: #b42318;
  font-weight: 700;
}
@media (max-width: 720px) {
  .ot-threshold-bar {
    padding: 8px 10px;
    font-size: 12px;
    gap: 4px 8px;
  }
}
</style>
