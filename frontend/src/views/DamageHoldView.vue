<template>
  <section class="page hold-page" data-testid="damage-hold-view">
    <header class="page-head">
      <div>
        <h2>临时缺损占用联</h2>
        <p class="page-desc">
          弱网现场按「仓库 + 仓位 + 实物编号」开立占用联，保护仓库可发库存；装备调用先核对占用联，原签收、重复补送和补库入位均按同一台账核验。
        </p>
      </div>
      <div class="page-actions">
        <button class="btn" data-testid="rerun-scenario" type="button" @click="reloadScenario">重新运行规程核验</button>
        <button class="btn ghost" data-testid="reset-ledger" type="button" @click="resetLedger">重置题述台账</button>
      </div>
    </header>

    <div class="stat-row">
      <article class="stat-card">
        <span class="stat-label">占用联</span>
        <strong class="stat-value">{{ ledger.holds.length }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">保护可发件数</span>
        <strong class="stat-value">{{ protectedQuantity }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">拦截/失败领用</span>
        <strong class="stat-value">{{ blockedRequests }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">待修工单</span>
        <strong class="stat-value">{{ pendingRepairs }}</strong>
      </article>
    </div>

    <p v-if="message" class="hold-message" :class="message.ok ? 'ok-text' : 'bad-text'" data-testid="hold-message">
      {{ message.text }}
    </p>

    <section class="panel scenario-panel" data-testid="scenario-report">
      <div class="panel-head">
        <h3>题述场景自动核验</h3>
        <span class="muted">双签收时序 · 同单重复补送 · 两班重新领件 · 两种分配决策</span>
      </div>

      <div class="timeline-grid">
        <article class="fact-card">
          <h4>实际签收早于报修结论</h4>
          <p><code>{{ report.earlySign.receiptNo }}</code>：{{ report.earlySign.signedAt }}</p>
          <p>报修结论：{{ report.earlySign.conclusionAt }}</p>
          <p>时序：<b class="ok-text">{{ timingLabel(report.earlySign.relation) }}</b></p>
          <p>占用联 <code>{{ report.earlySign.holdNo }}</code> 占库存：{{ report.earlySign.stockOccupied }}；已按原签收认定已出库。</p>
        </article>
        <article class="fact-card">
          <h4>补库签收晚于报修结论</h4>
          <p><code>{{ report.lateReplenishment.receiptNo }}</code>：{{ report.lateReplenishment.signedAt }}</p>
          <p>报修结论：{{ report.lateReplenishment.conclusionAt }}</p>
          <p>时序：<b class="bad-text">{{ timingLabel(report.lateReplenishment.relation) }}</b></p>
          <p>补入仓位 <code>{{ report.lateReplenishment.postedPositionCode }}</code>，入库 {{ report.lateReplenishment.stockAdded }} 件；重复签收={{ report.lateReplenishment.duplicateReceipt ? '已拦截' : '未重复' }}。</p>
        </article>
        <article class="fact-card">
          <h4>重复缺损补送</h4>
          <p>首联 <code>{{ report.duplicateDamage.firstHoldNo }}</code>；第二次登记 created={{ report.duplicateDamage.secondCreated ? '是' : '否' }}，duplicate={{ report.duplicateDamage.duplicate ? '是' : '否' }}。</p>
          <p>台账占用联总数：{{ report.duplicateDamage.holdCountAfter }}（含替件预留联）。</p>
        </article>
      </div>

      <div class="branch-grid">
        <article v-for="branch in [report.branches.waitWhole, report.branches.repairAndTransfer]" :key="branch.decision" class="branch-card">
          <h4>{{ branch.title }}</h4>
          <p class="muted">决策时间：{{ branch.decidedAt }}；预留联 <code>{{ branch.reservationHoldNo }}</code>：{{ branch.reservationStatus }}；替件归属：<b>{{ branch.replacementOwner }}</b></p>
          <p>待修责任：{{ branch.repair?.repairNo }}｜{{ branch.repair?.status }}｜{{ branch.repair?.responsibleParty }}</p>
          <div class="table-scroll compact">
            <table class="data-table">
              <thead>
                <tr><th>重新领件单</th><th>班组</th><th>核对对象</th><th>核验结果</th></tr>
              </thead>
              <tbody>
                <tr v-for="item in branch.rechecks" :key="item.requisition.requestNo">
                  <td>{{ item.requisition.requestNo }}</td>
                  <td>{{ item.requisition.shiftLabel }}</td>
                  <td>{{ item.requisition.physicalNo || item.requisition.itemName }}</td>
                  <td :class="item.check.ok ? 'ok-text' : 'bad-text'">{{ item.check.status }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="branch-result">
            需要另行补领方：
            <b :class="branch.separateRequisitionParty ? 'bad-text' : 'ok-text'">
              {{ branch.separateRequisitionParty ?? '无；两班即时需求均有去向' }}
            </b>
          </p>
        </article>
      </div>

      <ul class="conclusion-list">
        <li v-for="conclusion in report.conclusions" :key="conclusion">{{ conclusion }}</li>
      </ul>
    </section>

    <section class="panel forms-panel">
      <div class="panel-head"><h3>现场办理与领用核对</h3><span class="muted">数据持久化在本机 localStorage</span></div>
      <div class="form-grid">
        <form class="hold-form" data-testid="hold-create-form" @submit.prevent="submitHold">
          <h4>1. 新开临时缺损占用联</h4>
          <label>缺损单号<input v-model="holdForm.reportNo" data-testid="hold-report-no" placeholder="DAM-..." required /></label>
          <label>仓库编号<input v-model="holdForm.warehouseCode" required /></label>
          <label>仓位编号<input v-model="holdForm.positionCode" data-testid="hold-position" required /></label>
          <label>实物编号<input v-model="holdForm.physicalNo" data-testid="hold-physical-no" list="hold-physical-options" placeholder="如 PU-..." required /></label>
          <datalist id="hold-physical-options">
            <option v-for="item in ledger.items" :key="`hold-option-${item.physicalNo}`" :value="item.physicalNo" />
          </datalist>
          <label>装备名称<input v-model="holdForm.itemName" required /></label>
          <label>占用数量<input v-model.number="holdForm.quantity" type="number" min="1" step="1" required /></label>
          <label>报修结论时间<input v-model="holdForm.conclusionAt" type="datetime-local" required /></label>
          <label>报告班组<input v-model="holdForm.reporterShift" required /></label>
          <label>班组名称<input v-model="holdForm.reporterLabel" /></label>
          <label>缺损说明<textarea v-model="holdForm.defect" rows="2"></textarea></label>
          <button class="btn primary" data-testid="submit-hold" type="submit">办理占用联</button>
        </form>

        <form class="hold-form" data-testid="requisition-check-form" @submit.prevent="submitRequest">
          <h4>2. 下一张领用单核验</h4>
          <label>领用单号<input v-model="requestForm.requestNo" required /></label>
          <label>申领班次<select v-model="requestForm.shift">
            <option value="BJ-01">BJ-01 北江大堤原班</option>
            <option value="DX-02">DX-02 西江断堤急用班</option>
            <option value="WH-001">WH-001 仓库岗</option>
          </select></label>
          <label>班组名称<input v-model="requestForm.shiftLabel" required /></label>
          <label>领用目的<input v-model="requestForm.purpose" required /></label>
          <label>申请时间<input v-model="requestForm.requestedAt" type="datetime-local" required /></label>
          <label>仓库编号<input v-model="requestForm.warehouseCode" /></label>
          <label>仓位编号<input v-model="requestForm.positionCode" /></label>
          <label>实物编号（精确核对）<input v-model="requestForm.physicalNo" list="hold-physical-options" /></label>
          <label>装备名称（品名核对）<input v-model="requestForm.itemName" required /></label>
          <label>领用数量<input v-model.number="requestForm.quantity" type="number" min="1" step="1" required /></label>
          <button class="btn primary" data-testid="submit-requisition" type="submit">核对领用单</button>
          <p v-if="lastCheck" class="check-result" :class="lastCheck.ok ? 'ok-text' : 'bad-text'" data-testid="last-check">
            {{ lastCheck.status }}：{{ lastCheck.message }}
          </p>
        </form>

        <form class="hold-form" data-testid="replenishment-form" @submit.prevent="submitReplenishment">
          <h4>3. 实际签收补库入位</h4>
          <label>占用联编号<input v-model="replenishForm.holdNo" placeholder="OCC-0001" required /></label>
          <label>签收单号<input v-model="replenishForm.receiptNo" required /></label>
          <label>签收时间<input v-model="replenishForm.signedAt" type="datetime-local" required /></label>
          <label>接收人<input v-model="replenishForm.receiver" required /></label>
          <label>补入实物编号<input v-model="replenishForm.physicalNo" required /></label>
          <label>装备名称<input v-model="replenishForm.itemName" /></label>
          <label>补库数量<input v-model.number="replenishForm.quantity" type="number" min="1" step="1" required /></label>
          <button class="btn primary" data-testid="submit-replenishment" type="submit">按联补库</button>
        </form>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <h3>占用联台账</h3>
        <div class="row-actions">
          <button class="btn" data-testid="complete-repair" type="button" @click="completeFirstRepair">标记紧固件修复完成</button>
          <button class="btn" data-testid="decide-wait" type="button" @click="decideAllocation('wait-whole')">原班等待整件替件</button>
          <button class="btn primary" data-testid="decide-transfer" type="button" @click="decideAllocation('repair-first-transfer')">修原件并改配替件</button>
        </div>
      </div>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>占用联</th><th>类型</th><th>关联单号</th><th>仓库/仓位</th><th>实物编号</th><th>数量</th>
              <th>状态</th><th>占库存</th><th>归属班</th><th>签收时序</th><th>事件</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="hold in ledger.holds" :key="hold.holdNo" :data-testid="`hold-row-${hold.holdNo}`">
              <td><code>{{ hold.holdNo }}</code></td>
              <td>{{ hold.kind === 'damage-occupancy' ? '缺损占用' : '替件预留' }}</td>
              <td>{{ hold.reservationNo || hold.reportNo }}</td>
              <td>{{ hold.warehouseCode }}/{{ hold.positionCode }}</td>
              <td>{{ hold.physicalNo }}</td>
              <td>{{ hold.quantity }}</td>
              <td :class="hold.status === '已改配急用班' ? 'ok-text' : ''">{{ hold.status }}</td>
              <td>{{ hold.occupiedQuantity }}</td>
              <td>{{ hold.allocationOwnerLabel || hold.holderLabel }}</td>
              <td>{{ timingLabel(hold.signatureTiming) }}</td>
              <td>{{ hold.events.length }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head"><h3>仓位实物与待修责任</h3></div>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr><th>仓库</th><th>仓位</th><th>实物编号</th><th>名称</th><th>总数</th><th>可发</th><th>状态</th><th>占用联</th></tr>
          </thead>
          <tbody>
            <tr v-for="item in ledger.items" :key="`${item.warehouseCode}-${item.positionCode}-${item.physicalNo}`">
              <td>{{ item.warehouseCode }}</td><td>{{ item.positionCode }}</td><td><code>{{ item.physicalNo }}</code></td>
              <td>{{ item.itemName }}</td><td>{{ item.quantity }}</td><td>{{ item.availableQuantity }}</td>
              <td>{{ itemStateLabel(item.state) }}</td>
              <td>{{ encumberedBy(item).join('、') || '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="table-scroll repair-table">
        <table class="data-table">
          <thead><tr><th>工单</th><th>实物</th><th>退仓时间</th><th>检修结论</th><th>待修责任</th><th>状态</th><th>修复说明</th></tr></thead>
          <tbody>
            <tr v-for="repair in ledger.repairs" :key="repair.repairNo">
              <td><code>{{ repair.repairNo }}</code></td><td>{{ repair.physicalNo }}</td><td>{{ repair.returnedAt }}</td>
              <td>{{ repairConclusionLabel(repair.conclusion) }}</td><td>{{ repair.responsibleParty }}（{{ repair.repairTeam }}）</td>
              <td>{{ repair.status }}</td><td>{{ repair.repairNote || repair.diagnosis }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head"><h3>最近领用单核验记录</h3></div>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>领用单</th><th>班次</th><th>目的</th><th>核对对象</th><th>数量</th><th>结果</th><th>说明</th></tr></thead>
          <tbody>
            <tr v-for="request in [...ledger.requisitions].reverse().slice(0, 12)" :key="request.requestNo">
              <td>{{ request.requestNo }}</td><td>{{ request.shiftLabel }}</td><td>{{ request.purpose }}</td>
              <td>{{ request.physicalNo || request.itemName }}</td><td>{{ request.quantity }}</td>
              <td :class="request.check.ok ? 'ok-text' : 'bad-text'">{{ request.check.status }}</td>
              <td>{{ request.check.message }}</td>
            </tr>
            <tr v-if="!ledger.requisitions.length"><td colspan="7" class="empty-state">暂无领用核验记录</td></tr>
          </tbody>
        </table>
      </div>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue'

import {
  completeRepair,
  decideReplacementAllocation,
  holdEncumbersStock,
  ITEM_STATE_LABEL,
  receiveReplenishment,
  registerDamageHold,
  REPAIR_CONCLUSION_LABEL,
  runOccupancyScenario,
  submitRequisition,
  type AllocationDecision,
  type HoldLedger,
  type ItemState,
  type RequisitionCheck,
  type TimingRelation,
} from '@/domain/damage-hold'
import {
  loadDamageHoldLedger,
  resetDamageHoldLedger,
  saveDamageHoldLedger,
} from '@/api/damage-hold-service'

function localDateTimeInput(): string {
  const date = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const ledger = ref<HoldLedger>(loadDamageHoldLedger())
const report = ref(runOccupancyScenario())
const message = ref<{ ok: boolean; text: string } | null>(null)
const lastCheck = ref<RequisitionCheck | null>(null)

const holdForm = reactive({
  reportNo: 'DAM-UI-0001',
  warehouseCode: 'WH-001',
  positionCode: 'A-03',
  physicalNo: '',
  itemName: '',
  quantity: 1,
  conclusionAt: localDateTimeInput(),
  reporterShift: 'BJ-01',
  reporterLabel: '北江大堤加固一班（原班）',
  defect: '',
})

const requestForm = reactive({
  requestNo: `REQ-UI-${Date.now()}`,
  shift: 'DX-02',
  shiftLabel: '西江断堤抢险二班（断堤急用班）',
  purpose: '',
  requestedAt: localDateTimeInput(),
  warehouseCode: 'WH-001',
  positionCode: 'A-04',
  physicalNo: 'PU-SP-012',
  itemName: '同型备用排水泵（未交付替件）',
  quantity: 1,
})

const replenishForm = reactive({
  holdNo: 'OCC-0001',
  receiptNo: `RCV-UI-${Date.now()}`,
  signedAt: localDateTimeInput(),
  receiver: '王强',
  receiverShift: 'WH-001',
  physicalNo: '',
  itemName: '',
  quantity: 1,
})

const protectedQuantity = computed(() =>
  ledger.value.holds.filter(holdEncumbersStock).reduce((sum, hold) => sum + hold.occupiedQuantity, 0),
)
const blockedRequests = computed(() => ledger.value.requisitions.filter((request) => !request.check.ok).length)
const pendingRepairs = computed(() =>
  ledger.value.repairs.filter((repair) => repair.status === '待修' || repair.status === '维修中').length,
)

function timingLabel(relation: TimingRelation): string {
  return { earlier: '签收早于结论', later: '签收晚于结论', same: '同时', missing: '缺少时间' }[relation]
}

function itemStateLabel(state: ItemState): string {
  return ITEM_STATE_LABEL[state]
}

function repairConclusionLabel(conclusion: keyof typeof REPAIR_CONCLUSION_LABEL): string {
  return REPAIR_CONCLUSION_LABEL[conclusion]
}

function encumberedBy(item: { warehouseCode: string; positionCode: string; physicalNo: string }): string[] {
  return ledger.value.holds
    .filter(
      (hold) =>
        holdEncumbersStock(hold) &&
        hold.warehouseCode === item.warehouseCode &&
        hold.positionCode === item.positionCode &&
        hold.physicalNo === item.physicalNo,
    )
    .map((hold) => hold.holdNo)
}

function flash(ok: boolean, text: string): void {
  message.value = { ok, text }
}

function persist(): void {
  saveDamageHoldLedger(ledger.value)
}

function submitHold(): void {
  const result = registerDamageHold(ledger.value, {
    reportNo: holdForm.reportNo,
    warehouseCode: holdForm.warehouseCode,
    positionCode: holdForm.positionCode,
    physicalNo: holdForm.physicalNo,
    itemName: holdForm.itemName,
    quantity: Number(holdForm.quantity),
    conclusionAt: holdForm.conclusionAt,
    reportedAt: holdForm.conclusionAt,
    reporterShift: holdForm.reporterShift,
    reporterLabel: holdForm.reporterLabel,
    defect: holdForm.defect,
  })
  if (!result.ok) {
    flash(false, result.message)
    return
  }
  persist()
  flash(true, result.message)
}

function submitRequest(): void {
  const result = submitRequisition(ledger.value, {
    requestNo: requestForm.requestNo,
    shift: requestForm.shift,
    shiftLabel: requestForm.shiftLabel,
    purpose: requestForm.purpose,
    requestedAt: requestForm.requestedAt,
    warehouseCode: requestForm.warehouseCode,
    positionCode: requestForm.positionCode,
    physicalNo: requestForm.physicalNo || undefined,
    itemName: requestForm.itemName,
    quantity: Number(requestForm.quantity),
  })
  lastCheck.value = result.check
  persist()
  flash(result.check.ok, `${result.requisition.requestNo}：${result.check.message}`)
}

function submitReplenishment(): void {
  const result = receiveReplenishment(ledger.value, {
    receiptNo: replenishForm.receiptNo,
    holdNo: replenishForm.holdNo,
    signedAt: replenishForm.signedAt,
    receiver: replenishForm.receiver,
    receiverShift: replenishForm.receiverShift,
    physicalNo: replenishForm.physicalNo,
    itemName: replenishForm.itemName || undefined,
    quantity: Number(replenishForm.quantity),
  })
  if (!result.ok) {
    flash(false, result.message)
    return
  }
  persist()
  flash(true, result.message)
}

function completeFirstRepair(): void {
  const repair = ledger.value.repairs.find(
    (item) => item.conclusion === 'loose-fastener-repairable' && item.status !== '已修复',
  )
  if (!repair) {
    flash(true, '没有需要完成的紧固件修复工单')
    return
  }
  completeRepair(ledger.value, repair.repairNo, new Date().toISOString(), '仓管复紧紧固件并试机正常')
  persist()
  flash(true, `修复工单 ${repair.repairNo} 已完成，原件转为修复待领`)
}

function decideAllocation(decision: AllocationDecision): void {
  const hold = ledger.value.holds.find(
    (item) => item.kind === 'replacement-reservation' && item.status !== '已核销',
  )
  if (!hold) {
    flash(false, '台账中没有可决策的替件预留占用联')
    return
  }
  const repair = ledger.value.repairs.find((item) => item.conclusion === 'loose-fastener-repairable')
  const result = decideReplacementAllocation(ledger.value, {
    reservationHoldNo: hold.holdNo,
    decision,
    decidedAt: new Date().toISOString(),
    decisionShift: 'BJ-01',
    decisionShiftLabel: '北江大堤加固一班（原班）',
    emergencyShift: 'DX-02',
    emergencyShiftLabel: '西江断堤抢险二班（断堤急用班）',
    repairNo: repair?.repairNo,
  })
  if (!result.ok) {
    flash(false, result.message)
    return
  }
  persist()
  flash(true, result.message)
}

function reloadScenario(): void {
  report.value = runOccupancyScenario()
  flash(true, '已按题述固定时序重新计算双班次核验报告')
}

function resetLedger(): void {
  ledger.value = resetDamageHoldLedger()
  lastCheck.value = null
  report.value = runOccupancyScenario()
  flash(true, '台账已重置为题述初始场景')
}
</script>

<style scoped>
.hold-page {
  padding-bottom: 40px;
}
.panel {
  background: #fff;
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 16px;
  margin: 16px 0;
}
.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.panel-head h3 {
  margin: 0;
  font-size: 18px;
}
.muted {
  color: var(--muted);
  font-size: 12px;
}
.hold-message {
  border-radius: 8px;
  padding: 10px 12px;
  font-size: 13px;
  background: #f8fafc;
  border: 1px solid var(--border);
}
.ok-text {
  color: #166534;
  font-weight: 600;
}
.bad-text {
  color: #b42318;
  font-weight: 600;
}
.timeline-grid,
.branch-grid,
.form-grid {
  display: grid;
  gap: 12px;
}
.timeline-grid {
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
}
.branch-grid {
  grid-template-columns: repeat(auto-fit, minmax(360px, 1fr));
  margin-top: 12px;
}
.form-grid {
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
}
.fact-card,
.branch-card,
.hold-form {
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 12px;
  background: #fbfdfc;
}
.fact-card h4,
.branch-card h4,
.hold-form h4 {
  margin: 0 0 8px;
  font-size: 15px;
}
.fact-card p,
.branch-card p {
  margin: 6px 0;
  font-size: 13px;
  line-height: 1.55;
}
.hold-form label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--muted);
  margin-bottom: 9px;
}
.hold-form input,
.hold-form select,
.hold-form textarea {
  font: inherit;
  border: 1px solid #9eafa4;
  border-radius: 6px;
  padding: 8px;
  background: #fff;
  color: #192e27;
}
.hold-form button {
  width: 100%;
}
.compact {
  margin: 8px 0;
}
.compact .data-table th,
.compact .data-table td {
  padding: 8px;
  font-size: 12px;
}
.branch-result {
  border-top: 1px dashed var(--border);
  padding-top: 8px;
}
.conclusion-list {
  margin: 12px 0 0;
  padding-left: 20px;
  font-size: 13px;
  line-height: 1.7;
}
.check-result {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 1.5;
}
.repair-table {
  margin-top: 12px;
}
code {
  font-family: 'IBM Plex Mono', ui-monospace, monospace;
  background: #eef4f0;
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 12px;
}
@media (max-width: 720px) {
  .branch-grid {
    grid-template-columns: 1fr;
  }
  .panel {
    padding: 12px;
  }
}
</style>
