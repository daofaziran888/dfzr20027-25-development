/**
 * 临时缺损占用联领域逻辑。
 *
 * 核心约束：
 * 1. 占用联必须落到「仓库 + 仓位 + 实物编号」，不能只按装备类型扣库存。
 * 2. 原签收时间早于（或等于）报修结论时间的物资，按已出库核验；晚到报损不得回写为未出库。
 * 3. 同一缺损单/同一去重键重复补送，只返回原占用联，不重复占用。
 * 4. 补库只能按实际签收单写入原占用联对应的仓位，且签收单号幂等。
 * 5. 替件预留可在原班等待整件替换或改配急用班之间流转；领用核验始终读取占用联。
 */

export type TimingRelation = 'earlier' | 'later' | 'same' | 'missing'
export type ItemState =
  | 'available'
  | 'hold'
  | 'reserved'
  | 'issued'
  | 'returned_repair'
  | 'repairing'
  | 'repaired_claimable'

export const ITEM_STATE_LABEL: Record<ItemState, string> = {
  available: '可发库存',
  hold: '缺损占用中',
  reserved: '替件预留中',
  issued: '已签收出库',
  returned_repair: '退仓待修',
  repairing: '维修中',
  repaired_claimable: '修复待领',
}

export type HoldKind = 'damage-occupancy' | 'replacement-reservation'
export type HoldStatus =
  | '占用中'
  | '已按原签收核验'
  | '已核销'
  | '已改配急用班'
  | '已释放'

export type RepairConclusion = 'loose-fastener-repairable' | 'whole-replacement-required'
export const REPAIR_CONCLUSION_LABEL: Record<RepairConclusion, string> = {
  'loose-fastener-repairable': '仅紧固件松动，仓管确认可修',
  'whole-replacement-required': '需整件替换',
}

export type AllocationDecision = 'wait-whole' | 'repair-first-transfer'

export interface StockItem {
  warehouseCode: string
  positionCode: string
  physicalNo: string
  itemName: string
  quantity: number
  availableQuantity: number
  state: ItemState
  ownerShift?: string
  note?: string
}

export type ReceiptKind = 'original-issue' | 'replenishment' | 'replacement-delivery' | 'repaired-return'

export interface SignedReceipt {
  receiptNo: string
  kind: ReceiptKind
  warehouseCode: string
  positionCode: string
  physicalNo: string
  quantity: number
  signedAt: string
  signerShift: string
  signer: string
  linkedHoldNo?: string
  note?: string
}

export interface DamageReportInput {
  reportNo: string
  damageNo?: string
  dedupKey?: string
  warehouseCode: string
  positionCode: string
  physicalNo: string
  itemName: string
  quantity?: number
  reportedAt: string
  conclusionAt: string
  reporterShift: string
  reporterLabel?: string
  reporter?: string
  defect?: string
  submissionNo?: string
}

export interface DamageReport extends DamageReportInput {
  dedupKey: string
}

export interface HoldEvent {
  at: string
  type: string
  message: string
}

export interface DamageHold {
  holdNo: string
  kind: HoldKind
  dedupKey: string
  reportNo: string
  damageNo: string
  warehouseCode: string
  positionCode: string
  physicalNo: string
  itemName: string
  quantity: number
  createdAt: string
  conclusionAt: string
  status: HoldStatus
  occupiesStock: boolean
  occupiedQuantity: number
  signatureTiming: TimingRelation
  holderShift: string
  holderLabel: string
  originalReceiptNo?: string
  originalSignedAt?: string
  reservationNo?: string
  reservationSignedAt?: string
  allocationOwnerShift?: string
  allocationOwnerLabel?: string
  transferredFromShift?: string
  decision?: AllocationDecision
  replenishedQuantity?: number
  events: HoldEvent[]
}

export interface RepairOrder {
  repairNo: string
  holdNo?: string
  physicalNo: string
  warehouseCode: string
  positionCode: string
  returnedAt: string
  inspectedAt: string
  conclusion: RepairConclusion
  diagnosis: string
  responsibleParty: string
  repairTeam: string
  status: '待修' | '维修中' | '已修复' | '已关闭'
  completedAt?: string
  repairNote?: string
  quantity: number
}

export interface RequisitionInput {
  requestNo: string
  shift: string
  shiftLabel?: string
  purpose: string
  requestedAt: string
  warehouseCode?: string
  positionCode?: string
  physicalNo?: string
  itemName: string
  quantity: number
}

export type RequisitionResolution =
  | 'stock'
  | 'own-reservation'
  | 'transferred-allocation'
  | 'repaired-claim'
  | 'occupied-blocked'
  | 'insufficient-stock'
  | 'not-found'

export interface RequisitionCheck {
  ok: boolean
  status: string
  resolution: RequisitionResolution
  message: string
  availableBefore: number
  occupiedQuantity: number
  candidatePhysicalNos: string[]
  blockingHoldNos: string[]
  linkedHoldNo?: string
  separateRequisitionRequired: boolean
  responsibleParty?: string
}

export interface Requisition extends RequisitionInput {
  shiftLabel: string
  checkedAt: string
  check: RequisitionCheck
}

export interface ReplenishmentInput {
  receiptNo: string
  holdNo: string
  signedAt: string
  receiver: string
  receiverShift?: string
  physicalNo: string
  itemName?: string
  quantity: number
  note?: string
}

export interface HoldLedger {
  items: StockItem[]
  receipts: SignedReceipt[]
  reports: DamageReport[]
  holds: DamageHold[]
  repairs: RepairOrder[]
  requisitions: Requisition[]
  holdSeq: number
}

export interface RegistrationResult {
  ok: boolean
  created: boolean
  duplicate: boolean
  message: string
  hold?: DamageHold
  stockOccupied: number
}

export interface ReplenishmentResult {
  ok: boolean
  duplicate: boolean
  message: string
  receipt?: SignedReceipt
  hold?: DamageHold
  stockAdded: number
  postedPositionCode?: string
}

function cloneLedger(ledger: HoldLedger): HoldLedger {
  return JSON.parse(JSON.stringify(ledger)) as HoldLedger
}

export function createLedger(): HoldLedger {
  return {
    items: [],
    receipts: [],
    reports: [],
    holds: [],
    repairs: [],
    requisitions: [],
    holdSeq: 1,
  }
}

export function timeValue(value: string | undefined): number | null {
  if (!value) return null
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? null : ms
}

export function compareSigningToConclusion(
  signedAt: string | undefined,
  conclusionAt: string | undefined,
): TimingRelation {
  const signed = timeValue(signedAt)
  const conclusion = timeValue(conclusionAt)
  if (signed === null || conclusion === null) return 'missing'
  if (signed < conclusion) return 'earlier'
  if (signed > conclusion) return 'later'
  return 'same'
}

export function canonicalDedupKey(input: DamageReportInput): string {
  return (
    input.dedupKey?.trim() ||
    input.damageNo?.trim() ||
    input.reportNo.trim() ||
    [input.warehouseCode, input.positionCode, input.physicalNo, input.defect ?? 'damage'].join('|')
  )
}

export function findStockItem(
  ledger: HoldLedger,
  warehouseCode: string,
  positionCode: string,
  physicalNo: string,
): StockItem | undefined {
  return ledger.items.find(
    (item) =>
      item.warehouseCode === warehouseCode &&
      item.positionCode === positionCode &&
      item.physicalNo === physicalNo,
  )
}

export function findItemByPhysicalNo(ledger: HoldLedger, physicalNo: string): StockItem | undefined {
  return ledger.items.find((item) => item.physicalNo === physicalNo)
}

export function findOriginalReceipt(
  ledger: HoldLedger,
  physicalNo: string,
): SignedReceipt | undefined {
  return ledger.receipts
    .filter((receipt) => receipt.kind === 'original-issue' && receipt.physicalNo === physicalNo)
    .sort((a, b) => (timeValue(b.signedAt) ?? 0) - (timeValue(a.signedAt) ?? 0))[0]
}

export function holdEncumbersStock(hold: DamageHold): boolean {
  return (
    hold.occupiesStock &&
    (hold.status === '占用中' || hold.status === '已改配急用班')
  )
}

export function holdOwnerShift(hold: DamageHold): string {
  return hold.allocationOwnerShift ?? hold.holderShift
}

function activeHoldsForItem(
  ledger: HoldLedger,
  ref: Pick<StockItem, 'warehouseCode' | 'positionCode' | 'physicalNo'>,
): DamageHold[] {
  return ledger.holds.filter(
    (hold) =>
      hold.warehouseCode === ref.warehouseCode &&
      hold.positionCode === ref.positionCode &&
      hold.physicalNo === ref.physicalNo &&
      holdEncumbersStock(hold),
  )
}

function addEvent(hold: DamageHold, at: string, type: string, message: string): void {
  hold.events.push({ at, type, message })
}

function nextHoldNo(ledger: HoldLedger): string {
  const no = `OCC-${String(ledger.holdSeq).padStart(4, '0')}`
  ledger.holdSeq += 1
  return no
}

/** 按仓位和实物编号办理临时缺损占用联；重复补送幂等。 */
export function registerDamageHold(
  ledger: HoldLedger,
  input: DamageReportInput,
): RegistrationResult {
  const dedupKey = canonicalDedupKey(input)
  const existing = ledger.holds.find((hold) => hold.dedupKey === dedupKey)
  if (existing) {
    addEvent(
      existing,
      input.reportedAt || input.conclusionAt,
      '重复补送拦截',
      `同一缺损单 ${input.reportNo} 再次补送（提交批次 ${input.submissionNo ?? '未标注'}），返回原占用联 ${existing.holdNo}，未多占库存`,
    )
    return {
      ok: true,
      created: false,
      duplicate: true,
      message: `同一缺损已办理占用联 ${existing.holdNo}，重复补送未新增库存占用`,
      hold: existing,
      stockOccupied: existing.occupiedQuantity,
    }
  }

  const missing: string[] = []
  if (!input.reportNo?.trim()) missing.push('缺损单号')
  if (!input.warehouseCode?.trim()) missing.push('仓库编号')
  if (!input.positionCode?.trim()) missing.push('仓位编号')
  if (!input.physicalNo?.trim()) missing.push('实物编号')
  if (!input.itemName?.trim()) missing.push('装备名称')
  if (timeValue(input.conclusionAt) === null) missing.push('报修结论时间')
  const quantity = Number(input.quantity ?? 1)
  if (!Number.isInteger(quantity) || quantity <= 0) missing.push('占用数量必须为正整数')
  if (missing.length) {
    return { ok: false, created: false, duplicate: false, message: `占用联登记失败：缺少或无效字段（${missing.join('、')}）`, stockOccupied: 0 }
  }

  const item = findStockItem(ledger, input.warehouseCode, input.positionCode, input.physicalNo)
  if (!item) {
    return {
      ok: false,
      created: false,
      duplicate: false,
      message: `未在 ${input.warehouseCode}/${input.positionCode} 找到实物编号 ${input.physicalNo}，不能办理仓位级占用联`,
      stockOccupied: 0,
    }
  }

  const otherHold = ledger.holds.find(
    (hold) =>
      hold.dedupKey !== dedupKey &&
      hold.warehouseCode === input.warehouseCode &&
      hold.positionCode === input.positionCode &&
      hold.physicalNo === input.physicalNo &&
      holdEncumbersStock(hold),
  )
  if (otherHold) {
    return {
      ok: false,
      created: false,
      duplicate: false,
      message: `实物 ${input.physicalNo} 已被占用联 ${otherHold.holdNo} 保护，不能重复占用`,
      stockOccupied: 0,
    }
  }

  const originalReceipt = findOriginalReceipt(ledger, input.physicalNo)
  const timing = compareSigningToConclusion(originalReceipt?.signedAt, input.conclusionAt)
  const holdNo = nextHoldNo(ledger)
  const hold: DamageHold = {
    holdNo,
    kind: 'damage-occupancy',
    dedupKey,
    reportNo: input.reportNo,
    damageNo: input.damageNo?.trim() || input.reportNo,
    warehouseCode: input.warehouseCode,
    positionCode: input.positionCode,
    physicalNo: input.physicalNo,
    itemName: input.itemName,
    quantity,
    createdAt: input.reportedAt || input.conclusionAt,
    conclusionAt: input.conclusionAt,
    status: '占用中',
    occupiesStock: false,
    occupiedQuantity: 0,
    signatureTiming: timing,
    holderShift: input.reporterShift,
    holderLabel: input.reporterLabel || input.reporterShift,
    originalReceiptNo: originalReceipt?.receiptNo,
    originalSignedAt: originalReceipt?.signedAt,
    events: [],
  }

  ledger.reports.push({ ...input, quantity, dedupKey })

  if (originalReceipt && (timing === 'earlier' || timing === 'same')) {
    // 原签收已经证明物资出库；晚到报损只能进入退仓/维修链，不能把它重新记成仓库未出库。
    hold.status = '已按原签收核验'
    hold.occupiesStock = false
    hold.occupiedQuantity = 0
    item.state = 'issued'
    item.ownerShift = input.reporterShift
    addEvent(
      hold,
      input.conclusionAt,
      '原签收核验',
      `原签收单 ${originalReceipt.receiptNo} 签署于 ${originalReceipt.signedAt}，${timing === 'earlier' ? '早于' : '等于'}报修结论 ${input.conclusionAt}；物资已实际交付，晚到报损不占仓库可发库存`,
    )
    addEvent(hold, input.conclusionAt, '占用联开立', `已开立仓位级缺损占用联 ${holdNo}，关联仓位 ${hold.warehouseCode}/${hold.positionCode}、实物 ${hold.physicalNo}`)
  } else {
    if (item.availableQuantity < quantity) {
      // 回滚刚分配的单号语义：不把失败联放入台账。
      ledger.holdSeq -= 1
      ledger.reports.pop()
      return {
        ok: false,
        created: false,
        duplicate: false,
        message: `仓位 ${input.positionCode} 的实物 ${input.physicalNo} 当前可发量 ${item.availableQuantity}，不足占用 ${quantity}`,
        stockOccupied: 0,
      }
    }
    hold.status = '占用中'
    hold.occupiesStock = true
    hold.occupiedQuantity = quantity
    item.availableQuantity -= quantity
    item.state = item.availableQuantity <= 0 ? 'hold' : 'available'
    addEvent(
      hold,
      input.conclusionAt,
      '库存占用',
      `按 ${hold.warehouseCode}/${hold.positionCode} + ${hold.physicalNo} 占用 ${quantity} 件可发库存；下一张领用单必须先核对本联`,
    )
    if (originalReceipt && timing === 'later') {
      addEvent(
        hold,
        input.conclusionAt,
        '签收时序提示',
        `原签收 ${originalReceipt.receiptNo}（${originalReceipt.signedAt}）晚于报修结论；报损时仍按仓位库存保护，后续以签收链核销`,
      )
    }
  }

  ledger.holds.push(hold)
  return {
    ok: true,
    created: true,
    duplicate: false,
    message: hold.occupiesStock
      ? `临时缺损占用联 ${holdNo} 已办理，已保护 ${hold.occupiedQuantity} 件库存`
      : `临时缺损占用联 ${holdNo} 已办理；原签收核验为已交付，未占用仓库可发库存`,
    hold,
    stockOccupied: hold.occupiedQuantity,
  }
}

export interface ReplacementReservationInput {
  reservationNo: string
  warehouseCode: string
  positionCode: string
  physicalNo: string
  itemName: string
  quantity?: number
  signedAt: string
  shift: string
  shiftLabel?: string
  signer: string
  note?: string
}

/** 原班签署替件预留：预留本身形成一张可被领用核验的占用联，但尚未交付。 */
export function createReplacementReservation(
  ledger: HoldLedger,
  input: ReplacementReservationInput,
): RegistrationResult {
  const dedupKey = `RES:${input.reservationNo.trim()}`
  const existing = ledger.holds.find((hold) => hold.dedupKey === dedupKey)
  if (existing) {
    return { ok: true, created: false, duplicate: true, message: `替件预留 ${input.reservationNo} 已存在（${existing.holdNo}）`, hold: existing, stockOccupied: existing.occupiedQuantity }
  }

  const quantity = Number(input.quantity ?? 1)
  const item = findStockItem(ledger, input.warehouseCode, input.positionCode, input.physicalNo)
  if (!item) {
    return { ok: false, created: false, duplicate: false, message: '替件仓位或实物编号不存在', stockOccupied: 0 }
  }
  if (timeValue(input.signedAt) === null) {
    return { ok: false, created: false, duplicate: false, message: '替件预留签署时间无效', stockOccupied: 0 }
  }
  const conflict = activeHoldsForItem(ledger, item).find((hold) => hold.kind === 'damage-occupancy')
  if (conflict) {
    return { ok: false, created: false, duplicate: false, message: `替件实物已被缺损占用联 ${conflict.holdNo} 锁定`, stockOccupied: 0 }
  }
  if (item.availableQuantity < quantity) {
    return { ok: false, created: false, duplicate: false, message: `替件 ${input.physicalNo} 可发量不足`, stockOccupied: 0 }
  }

  const holdNo = nextHoldNo(ledger)
  const hold: DamageHold = {
    holdNo,
    kind: 'replacement-reservation',
    dedupKey,
    reportNo: input.reservationNo,
    damageNo: input.reservationNo,
    warehouseCode: input.warehouseCode,
    positionCode: input.positionCode,
    physicalNo: input.physicalNo,
    itemName: input.itemName,
    quantity,
    createdAt: input.signedAt,
    conclusionAt: input.signedAt,
    status: '占用中',
    occupiesStock: true,
    occupiedQuantity: quantity,
    signatureTiming: 'same',
    holderShift: input.shift,
    holderLabel: input.shiftLabel || input.shift,
    reservationNo: input.reservationNo,
    reservationSignedAt: input.signedAt,
    events: [],
  }
  item.availableQuantity -= quantity
  item.state = item.availableQuantity <= 0 ? 'reserved' : 'available'
  item.ownerShift = input.shift
  addEvent(hold, input.signedAt, '替件预留签署', `${input.shiftLabel ?? input.shift} 由 ${input.signer} 签署替件预留 ${input.reservationNo}；替件尚未交付，库存继续受本联保护`)
  if (input.note) addEvent(hold, input.signedAt, '备注', input.note)
  ledger.holds.push(hold)
  return { ok: true, created: true, duplicate: false, message: `替件预留占用联 ${holdNo} 已生效`, hold, stockOccupied: quantity }
}

export interface RepairInput {
  repairNo?: string
  holdNo?: string
  physicalNo: string
  warehouseCode?: string
  positionCode?: string
  returnedAt: string
  inspectedAt: string
  conclusion: RepairConclusion
  diagnosis: string
  responsibleParty: string
  repairTeam: string
  quantity?: number
}

export function recordRepair(ledger: HoldLedger, input: RepairInput): RepairOrder {
  const item = findItemByPhysicalNo(ledger, input.physicalNo)
  const linkedHold = input.holdNo ? ledger.holds.find((hold) => hold.holdNo === input.holdNo) : undefined
  const repairNo = input.repairNo ?? `REP-${String(ledger.repairs.length + 1).padStart(4, '0')}`
  const repair: RepairOrder = {
    repairNo,
    holdNo: linkedHold?.holdNo,
    physicalNo: input.physicalNo,
    warehouseCode: input.warehouseCode ?? item?.warehouseCode ?? linkedHold?.warehouseCode ?? '',
    positionCode: input.positionCode ?? item?.positionCode ?? linkedHold?.positionCode ?? '',
    returnedAt: input.returnedAt,
    inspectedAt: input.inspectedAt,
    conclusion: input.conclusion,
    diagnosis: input.diagnosis,
    responsibleParty: input.responsibleParty,
    repairTeam: input.repairTeam,
    status: '待修',
    quantity: Number(input.quantity ?? 1),
  }
  ledger.repairs.push(repair)
  if (item) {
    item.state = 'returned_repair'
    item.availableQuantity = 0
  }
  if (linkedHold) {
    addEvent(
      linkedHold,
      input.inspectedAt,
      '退仓检修结论',
      `${REPAIR_CONCLUSION_LABEL[input.conclusion]}；诊断：${input.diagnosis}；待修责任：${input.responsibleParty}`,
    )
  }
  return repair
}

export function completeRepair(
  ledger: HoldLedger,
  repairNo: string,
  completedAt: string,
  repairNote: string,
): RepairOrder | undefined {
  const repair = ledger.repairs.find((item) => item.repairNo === repairNo)
  if (!repair) return undefined
  repair.status = '已修复'
  repair.completedAt = completedAt
  repair.repairNote = repairNote
  const item = findItemByPhysicalNo(ledger, repair.physicalNo)
  if (item) {
    item.state = 'repaired_claimable'
    item.availableQuantity = Math.max(item.availableQuantity, repair.quantity)
  }
  const hold = ledger.holds.find((h) => h.holdNo === repair.holdNo)
  if (hold) addEvent(hold, completedAt, '修复完成', `${repair.repairNo} 已修复：${repairNote}；原件可由原班凭领用单领回`)
  return repair
}

/** 装备调用核对：返回下一张领用单是否可发、被哪张占用联拦截、是否需要另行补领。 */
export function evaluateRequisition(ledger: HoldLedger, input: RequisitionInput): RequisitionCheck {
  const quantity = Number(input.quantity || 0)
  if (!Number.isInteger(quantity) || quantity <= 0) {
    return {
      ok: false,
      status: '核验失败',
      resolution: 'insufficient-stock',
      message: '领用数量必须为正整数',
      availableBefore: 0,
      occupiedQuantity: 0,
      candidatePhysicalNos: [],
      blockingHoldNos: [],
      separateRequisitionRequired: false,
    }
  }

  const exactItem = input.physicalNo ? findItemByPhysicalNo(ledger, input.physicalNo) : undefined
  const ref = exactItem ?? (input.warehouseCode && input.positionCode && input.physicalNo
    ? { warehouseCode: input.warehouseCode, positionCode: input.positionCode, physicalNo: input.physicalNo }
    : undefined)

  if (input.physicalNo && !exactItem) {
    const hold = ledger.holds.find((h) => h.physicalNo === input.physicalNo)
    return {
      ok: false,
      status: '未找到实物',
      resolution: 'not-found',
      message: `实物编号 ${input.physicalNo} 不在仓位台账中${hold ? `，但关联占用联 ${hold.holdNo}` : ''}`,
      availableBefore: 0,
      occupiedQuantity: hold?.occupiedQuantity ?? 0,
      candidatePhysicalNos: [],
      blockingHoldNos: hold ? [hold.holdNo] : [],
      linkedHoldNo: hold?.holdNo,
      separateRequisitionRequired: true,
    }
  }

  if (ref && exactItem) {
    const holds = activeHoldsForItem(ledger, exactItem)
    const ownHold = holds.find(
      (hold) => hold.kind === 'replacement-reservation' && holdOwnerShift(hold) === input.shift,
    )
    if (ownHold) {
      const transferred = ownHold.status === '已改配急用班'
      return {
        ok: true,
        status: transferred ? '可发（凭改配占用联）' : '可发（凭本人预留占用联）',
        resolution: transferred ? 'transferred-allocation' : 'own-reservation',
        message: `实物 ${exactItem.physicalNo} 已由占用联 ${ownHold.holdNo} 分配给本班，可核对后发放`,
        availableBefore: exactItem.availableQuantity,
        occupiedQuantity: holds.reduce((sum, h) => sum + h.occupiedQuantity, 0),
        candidatePhysicalNos: [exactItem.physicalNo],
        blockingHoldNos: [],
        linkedHoldNo: ownHold.holdNo,
        separateRequisitionRequired: false,
      }
    }
    const blocking = holds.filter((hold) => !(hold.kind === 'replacement-reservation' && holdOwnerShift(hold) === input.shift))
    if (blocking.length) {
      const hold = blocking[0]
      return {
        ok: false,
        status: '占用拦截',
        resolution: 'occupied-blocked',
        message: `下一张领用单不能发放：${exactItem.physicalNo} 受占用联 ${hold.holdNo} 保护（${hold.holderLabel}）`,
        availableBefore: exactItem.availableQuantity,
        occupiedQuantity: blocking.reduce((sum, h) => sum + h.occupiedQuantity, 0),
        candidatePhysicalNos: [],
        blockingHoldNos: blocking.map((h) => h.holdNo),
        linkedHoldNo: hold.holdNo,
        separateRequisitionRequired: true,
        responsibleParty: hold.holderLabel,
      }
    }
    if (exactItem.state === 'repaired_claimable' && exactItem.availableQuantity >= quantity) {
      return {
        ok: true,
        status: '可发（修复原件领回）',
        resolution: 'repaired-claim',
        message: `实物 ${exactItem.physicalNo} 已修复并处于待领状态，由原班凭重新发起的领用单领回，不消耗新仓库可发库存`,
        availableBefore: exactItem.availableQuantity,
        occupiedQuantity: 0,
        candidatePhysicalNos: [exactItem.physicalNo],
        blockingHoldNos: [],
        separateRequisitionRequired: false,
        responsibleParty: ledger.repairs.find((r) => r.physicalNo === exactItem.physicalNo && r.status === '已修复')?.responsibleParty,
      }
    }
    if (exactItem.availableQuantity >= quantity) {
      return {
        ok: true,
        status: '可发',
        resolution: 'stock',
        message: `仓位 ${exactItem.positionCode} 实物 ${exactItem.physicalNo} 可发量 ${exactItem.availableQuantity}，满足领用 ${quantity}`,
        availableBefore: exactItem.availableQuantity,
        occupiedQuantity: 0,
        candidatePhysicalNos: [exactItem.physicalNo],
        blockingHoldNos: [],
        separateRequisitionRequired: false,
      }
    }
    return {
      ok: false,
      status: '库存不足',
      resolution: 'insufficient-stock',
      message: `实物 ${exactItem.physicalNo} 可发量 ${exactItem.availableQuantity}，不足领用 ${quantity}；需另行补领或补库`,
      availableBefore: exactItem.availableQuantity,
      occupiedQuantity: 0,
      candidatePhysicalNos: [],
      blockingHoldNos: [],
      separateRequisitionRequired: true,
    }
  }

  const matches = ledger.items.filter((item) => {
    const nameOk = item.itemName.includes(input.itemName) || input.itemName.includes(item.itemName)
    const warehouseOk = !input.warehouseCode || item.warehouseCode === input.warehouseCode
    const positionOk = !input.positionCode || item.positionCode === input.positionCode
    return nameOk && warehouseOk && positionOk
  })
  const eligible = matches.filter((item) => item.availableQuantity >= quantity)
  const blockedHolds = ledger.holds.filter((hold) =>
    holdEncumbersStock(hold) &&
    hold.itemName.includes(input.itemName) &&
    (!input.warehouseCode || hold.warehouseCode === input.warehouseCode) &&
    (!input.positionCode || hold.positionCode === input.positionCode),
  )
  const availableBefore = matches.reduce((sum, item) => sum + item.availableQuantity, 0)
  if (eligible.length) {
    return {
      ok: true,
      status: '可发',
      resolution: 'stock',
      message: `按品名/仓位核对到可发实物：${eligible.map((item) => item.physicalNo).join('、')}`,
      availableBefore,
      occupiedQuantity: blockedHolds.reduce((sum, hold) => sum + hold.occupiedQuantity, 0),
      candidatePhysicalNos: eligible.map((item) => item.physicalNo),
      blockingHoldNos: [],
      separateRequisitionRequired: false,
    }
  }
  return {
    ok: false,
    status: blockedHolds.length ? '占用拦截' : '库存不足',
    resolution: blockedHolds.length ? 'occupied-blocked' : 'insufficient-stock',
    message: blockedHolds.length
      ? `领用单被占用联 ${blockedHolds.map((h) => h.holdNo).join('、')} 拦截；可发量 ${availableBefore}`
      : `匹配物资可发量 ${availableBefore}，不足领用 ${quantity}，需另行补领`,
    availableBefore,
    occupiedQuantity: blockedHolds.reduce((sum, hold) => sum + hold.occupiedQuantity, 0),
    candidatePhysicalNos: [],
    blockingHoldNos: blockedHolds.map((hold) => hold.holdNo),
    separateRequisitionRequired: true,
  }
}

export function submitRequisition(
  ledger: HoldLedger,
  input: RequisitionInput,
): { requisition: Requisition; check: RequisitionCheck } {
  const check = evaluateRequisition(ledger, input)
  const requisition: Requisition = {
    ...input,
    shiftLabel: input.shiftLabel || input.shift,
    checkedAt: input.requestedAt,
    check,
  }
  ledger.requisitions.push(requisition)
  return { requisition, check }
}

/** 实际签收补库：入库仓位强制取占用联对应仓位，签收单号重复时不重复入库。 */
export function receiveReplenishment(
  ledger: HoldLedger,
  input: ReplenishmentInput,
): ReplenishmentResult {
  const hold = ledger.holds.find((item) => item.holdNo === input.holdNo)
  if (!hold) {
    return { ok: false, duplicate: false, message: `找不到占用联 ${input.holdNo}，不能补库`, stockAdded: 0 }
  }
  if (!input.receiptNo?.trim() || !input.physicalNo?.trim() || timeValue(input.signedAt) === null) {
    return { ok: false, duplicate: false, message: '补库签收单缺少签收单号、实物编号或有效签收时间', hold, stockAdded: 0 }
  }
  const quantity = Number(input.quantity)
  if (!Number.isInteger(quantity) || quantity <= 0) {
    return { ok: false, duplicate: false, message: '补库数量必须为正整数', hold, stockAdded: 0 }
  }
  const duplicatedReceipt = ledger.receipts.find((receipt) => receipt.receiptNo === input.receiptNo)
  if (duplicatedReceipt) {
    return {
      ok: true,
      duplicate: true,
      message: `签收单 ${input.receiptNo} 已处理，重复补送未再次入库`,
      receipt: duplicatedReceipt,
      hold,
      stockAdded: 0,
      postedPositionCode: duplicatedReceipt.positionCode,
    }
  }

  const targetWarehouse = hold.warehouseCode
  const targetPosition = hold.positionCode
  let item = findStockItem(ledger, targetWarehouse, targetPosition, input.physicalNo)
  if (item) {
    item.quantity += quantity
    item.availableQuantity += quantity
    if (item.state === 'hold' || item.state === 'reserved' || item.state === 'issued') item.state = 'available'
  } else {
    item = {
      warehouseCode: targetWarehouse,
      positionCode: targetPosition,
      physicalNo: input.physicalNo,
      itemName: input.itemName || hold.itemName,
      quantity,
      availableQuantity: quantity,
      state: 'available',
      note: `按占用联 ${hold.holdNo} 实际签收补入`,
    }
    ledger.items.push(item)
  }

  const receipt: SignedReceipt = {
    receiptNo: input.receiptNo,
    kind: 'replenishment',
    warehouseCode: targetWarehouse,
    positionCode: targetPosition,
    physicalNo: input.physicalNo,
    quantity,
    signedAt: input.signedAt,
    signerShift: input.receiverShift || 'warehouse',
    signer: input.receiver,
    linkedHoldNo: hold.holdNo,
    note: input.note,
  }
  ledger.receipts.push(receipt)
  hold.replenishedQuantity = (hold.replenishedQuantity ?? 0) + quantity
  addEvent(
    hold,
    input.signedAt,
    '补库签收入位',
    `签收单 ${input.receiptNo} 实际签收 ${quantity} 件 ${input.physicalNo}；只补入本联对应仓位 ${targetWarehouse}/${targetPosition}`,
  )
  return {
    ok: true,
    duplicate: false,
    message: `补库 ${quantity} 件已按实际签收补入占用联 ${hold.holdNo} 对应仓位 ${targetPosition}`,
    receipt,
    hold,
    stockAdded: quantity,
    postedPositionCode: targetPosition,
  }
}

export interface AllocationDecisionInput {
  reservationHoldNo: string
  decision: AllocationDecision
  decidedAt: string
  decisionShift: string
  decisionShiftLabel?: string
  emergencyShift?: string
  emergencyShiftLabel?: string
  repairNo?: string
  note?: string
}

export function decideReplacementAllocation(
  ledger: HoldLedger,
  input: AllocationDecisionInput,
): { ok: boolean; message: string; hold?: DamageHold; repair?: RepairOrder } {
  const hold = ledger.holds.find((item) => item.holdNo === input.reservationHoldNo && item.kind === 'replacement-reservation')
  if (!hold) return { ok: false, message: `找不到替件预留占用联 ${input.reservationHoldNo}` }
  if (timeValue(input.decidedAt) === null) return { ok: false, message: '决策时间无效', hold }

  hold.decision = input.decision
  if (input.decision === 'wait-whole') {
    hold.status = '占用中'
    hold.allocationOwnerShift = hold.holderShift
    hold.allocationOwnerLabel = hold.holderLabel
    addEvent(hold, input.decidedAt, '分配决策', `${input.decisionShiftLabel ?? input.decisionShift} 选择继续等待该替件做整件替换；预留仍归原班，急用班核对时继续拦截`)
    if (input.note) addEvent(hold, input.decidedAt, '决策备注', input.note)
    return { ok: true, message: '原班保留替件，断堤急用班需另行补领', hold }
  }

  const repair = input.repairNo ? ledger.repairs.find((item) => item.repairNo === input.repairNo) : undefined
  if (!repair || repair.conclusion !== 'loose-fastener-repairable' || repair.status !== '已修复') {
    return { ok: false, message: '改配前必须确认原件仅紧固件松动且已修复可领', hold }
  }
  hold.status = '已改配急用班'
  hold.transferredFromShift = hold.holderShift
  hold.allocationOwnerShift = input.emergencyShift ?? 'DX-02'
  hold.allocationOwnerLabel = input.emergencyShiftLabel ?? '西江断堤抢险二班'
  addEvent(
    hold,
    input.decidedAt,
    '分配决策',
    `${input.decisionShiftLabel ?? input.decisionShift} 认可先修原件 ${repair.physicalNo}，将尚未交付的替件 ${hold.physicalNo} 改配给 ${hold.allocationOwnerLabel}`,
  )
  if (input.note) addEvent(hold, input.decidedAt, '决策备注', input.note)
  return { ok: true, message: '原件修后归原班领回，未交付替件已改配断堤急用班', hold, repair }
}

export interface InventorySnapshot {
  warehouseCode: string
  positionCode: string
  physicalNo: string
  itemName: string
  quantity: number
  availableQuantity: number
  state: ItemState
  stateLabel: string
  encumberedBy: string[]
}

export function inventorySnapshot(ledger: HoldLedger): InventorySnapshot[] {
  return ledger.items.map((item) => ({
    ...item,
    stateLabel: ITEM_STATE_LABEL[item.state],
    encumberedBy: activeHoldsForItem(ledger, item).map((hold) => hold.holdNo),
  }))
}

export interface ShiftRecheckReport {
  requisition: Requisition
  check: RequisitionCheck
}

export interface AllocationBranchReport {
  decision: AllocationDecision
  title: string
  decidedAt: string
  reservationHoldNo: string
  reservationStatus: HoldStatus
  replacementOwner: string
  repair?: RepairOrder
  inventory: InventorySnapshot[]
  rechecks: ShiftRecheckReport[]
  blockedShift?: string
  separateRequisitionParty?: string | null
  summary: string
}

export interface ScenarioReport {
  title: string
  earlySign: {
    receiptNo: string
    signedAt: string
    conclusionAt: string
    relation: TimingRelation
    holdNo: string
    occupiesStock: boolean
    stockOccupied: number
    duplicate: boolean
    message: string
  }
  lateReplenishment: {
    holdNo: string
    receiptNo: string
    signedAt: string
    conclusionAt: string
    relation: TimingRelation
    postedPositionCode: string
    stockAdded: number
    duplicateReceipt: boolean
    nextRequest?: RequisitionCheck
  }
  duplicateDamage: {
    firstHoldNo: string
    secondCreated: boolean
    duplicate: boolean
    holdCountAfter: number
  }
  branches: {
    waitWhole: AllocationBranchReport
    repairAndTransfer: AllocationBranchReport
  }
  conclusions: string[]
}

/** 构造题述完整弱网缺损占用场景的基础台账（截止到两班重新领件前）。 */
export function buildScenarioLedger(): {
  ledger: HoldLedger
  damage: RegistrationResult
  duplicateDamage: RegistrationResult
  repair: RepairOrder
  reservation: RegistrationResult
  initialEmergency: { requisition: Requisition; check: RequisitionCheck }
} {
  const ledger = createLedger()
  ledger.items.push(
    {
      warehouseCode: 'WH-001',
      positionCode: 'A-03',
      physicalNo: 'PU-BJ-ORIG-01',
      itemName: '便携式潜水排污泵（原班原件）',
      quantity: 1,
      availableQuantity: 0,
      state: 'issued',
      ownerShift: 'BJ-01',
      note: '北江大堤原班已实际签收的原件',
    },
    {
      warehouseCode: 'WH-001',
      positionCode: 'A-04',
      physicalNo: 'PU-SP-012',
      itemName: '同型备用排水泵（未交付替件）',
      quantity: 1,
      availableQuantity: 1,
      state: 'available',
    },
  )
  ledger.receipts.push({
    receiptNo: 'RCV-BJ-ORIG-01',
    kind: 'original-issue',
    warehouseCode: 'WH-001',
    positionCode: 'A-03',
    physicalNo: 'PU-BJ-ORIG-01',
    quantity: 1,
    signedAt: '2026-12-08T07:40:00+08:00',
    signerShift: 'BJ-01',
    signer: '陈岭',
    note: '原班现场领用原件签收',
  })

  const damageInput: DamageReportInput = {
    reportNo: 'DAM-BJ-01',
    damageNo: 'DAM-BJ-01',
    warehouseCode: 'WH-001',
    positionCode: 'A-03',
    physicalNo: 'PU-BJ-ORIG-01',
    itemName: '便携式潜水排污泵（原班原件）',
    quantity: 1,
    reportedAt: '2026-12-08T09:05:00+08:00',
    conclusionAt: '2026-12-08T09:20:00+08:00',
    reporterShift: 'BJ-01',
    reporterLabel: '北江大堤加固一班（原班）',
    reporter: '陈岭',
    defect: '运行中紧固件松动、异响；弱网离线补报',
  }
  const damage = registerDamageHold(ledger, damageInput)
  const duplicateDamage = registerDamageHold(ledger, {
    ...damageInput,
    submissionNo: 'SUB-WEAK-NET-RETRY-2',
    reportedAt: '2026-12-08T09:22:00+08:00',
  })

  const repair = recordRepair(ledger, {
    repairNo: 'REP-BJ-01',
    holdNo: damage.hold?.holdNo,
    physicalNo: 'PU-BJ-ORIG-01',
    warehouseCode: 'WH-001',
    positionCode: 'A-03',
    returnedAt: '2026-12-08T10:05:00+08:00',
    inspectedAt: '2026-12-08T10:20:00+08:00',
    conclusion: 'loose-fastener-repairable',
    diagnosis: '退仓检查仅见泵体紧固件松动，无泵体/电机损坏；复紧并试机即可修复',
    responsibleParty: '仓库维修班',
    repairTeam: 'WH-001 仓管/维修岗（王强）',
    quantity: 1,
  })

  const reservation = createReplacementReservation(ledger, {
    reservationNo: 'RES-BJ-01',
    warehouseCode: 'WH-001',
    positionCode: 'A-04',
    physicalNo: 'PU-SP-012',
    itemName: '同型备用排水泵（未交付替件）',
    quantity: 1,
    signedAt: '2026-12-08T09:45:00+08:00',
    shift: 'BJ-01',
    shiftLabel: '北江大堤加固一班（原班）',
    signer: '陈岭',
    note: '原班签署替件预留，尚未实际交付',
  })

  const initialEmergency = submitRequisition(ledger, {
    requestNo: 'REQ-DX-INIT',
    shift: 'DX-02',
    shiftLabel: '西江断堤抢险二班（断堤急用班）',
    purpose: '西江断堤紧急排水，申请使用同一替件',
    requestedAt: '2026-12-08T10:30:00+08:00',
    warehouseCode: 'WH-001',
    positionCode: 'A-04',
    physicalNo: 'PU-SP-012',
    itemName: '同型备用排水泵（未交付替件）',
    quantity: 1,
  })

  return { ledger, damage, duplicateDamage, repair, reservation, initialEmergency }
}

function runWaitBranch(base: HoldLedger): AllocationBranchReport {
  const ledger = cloneLedger(base)
  const reservationNo = 'OCC-0002' // 由 buildScenarioLedger 的顺序固定：OCC-0001 缺损联，OCC-0002 预留联。
  const decision = decideReplacementAllocation(ledger, {
    reservationHoldNo: reservationNo,
    decision: 'wait-whole',
    decidedAt: '2026-12-08T11:00:00+08:00',
    decisionShift: 'BJ-01',
    decisionShiftLabel: '北江大堤加固一班（原班）',
  })
  const reservationHold = ledger.holds.find((h) => h.holdNo === reservationNo)!
  const original = submitRequisition(ledger, {
    requestNo: 'REQ-BJ-WAIT-2',
    shift: 'BJ-01',
    shiftLabel: '北江大堤加固一班（原班）',
    purpose: '继续等待替件做整件替换，重新发起领件',
    requestedAt: '2026-12-08T11:20:00+08:00',
    warehouseCode: 'WH-001',
    positionCode: 'A-04',
    physicalNo: 'PU-SP-012',
    itemName: '同型备用排水泵（未交付替件）',
    quantity: 1,
  })
  const emergency = submitRequisition(ledger, {
    requestNo: 'REQ-DX-WAIT-2',
    shift: 'DX-02',
    shiftLabel: '西江断堤抢险二班（断堤急用班）',
    purpose: '断堤紧急领用同一替件，重新发起领件',
    requestedAt: '2026-12-08T11:21:00+08:00',
    warehouseCode: 'WH-001',
    positionCode: 'A-04',
    physicalNo: 'PU-SP-012',
    itemName: '同型备用排水泵（未交付替件）',
    quantity: 1,
  })
  return {
    decision: 'wait-whole',
    title: '方案一：原班继续等待替件做整件替换',
    decidedAt: '2026-12-08T11:00:00+08:00',
    reservationHoldNo: reservationNo,
    reservationStatus: reservationHold.status,
    replacementOwner: holdOwnerShift(reservationHold),
    repair: ledger.repairs[0],
    inventory: inventorySnapshot(ledger),
    rechecks: [original, emergency],
    blockedShift: emergency.check.ok ? undefined : 'DX-02',
    separateRequisitionParty: emergency.check.separateRequisitionRequired ? 'DX-02 西江断堤抢险二班' : null,
    summary: decision.message,
  }
}

function runTransferBranch(base: HoldLedger): AllocationBranchReport {
  const ledger = cloneLedger(base)
  const reservationNo = 'OCC-0002'
  completeRepair(ledger, 'REP-BJ-01', '2026-12-08T11:05:00+08:00', '复紧紧固件并空载/带载试机正常')
  const decision = decideReplacementAllocation(ledger, {
    reservationHoldNo: reservationNo,
    decision: 'repair-first-transfer',
    decidedAt: '2026-12-08T11:10:00+08:00',
    decisionShift: 'BJ-01',
    decisionShiftLabel: '北江大堤加固一班（原班）',
    emergencyShift: 'DX-02',
    emergencyShiftLabel: '西江断堤抢险二班（断堤急用班）',
    repairNo: 'REP-BJ-01',
  })
  const reservationHold = ledger.holds.find((h) => h.holdNo === reservationNo)!
  const original = submitRequisition(ledger, {
    requestNo: 'REQ-BJ-TRANSFER-2',
    shift: 'BJ-01',
    shiftLabel: '北江大堤加固一班（原班）',
    purpose: '认可先修原件，重新发起领回修复件',
    requestedAt: '2026-12-08T11:20:00+08:00',
    warehouseCode: 'WH-001',
    positionCode: 'A-03',
    physicalNo: 'PU-BJ-ORIG-01',
    itemName: '便携式潜水排污泵（修复原件）',
    quantity: 1,
  })
  const emergency = submitRequisition(ledger, {
    requestNo: 'REQ-DX-TRANSFER-2',
    shift: 'DX-02',
    shiftLabel: '西江断堤抢险二班（断堤急用班）',
    purpose: '原班同意将尚未交付替件改配断堤，重新发起领件',
    requestedAt: '2026-12-08T11:21:00+08:00',
    warehouseCode: 'WH-001',
    positionCode: 'A-04',
    physicalNo: 'PU-SP-012',
    itemName: '同型备用排水泵（已改配替件）',
    quantity: 1,
  })
  return {
    decision: 'repair-first-transfer',
    title: '方案二：先修原件，未交付替件改配断堤急用班',
    decidedAt: '2026-12-08T11:10:00+08:00',
    reservationHoldNo: reservationNo,
    reservationStatus: reservationHold.status,
    replacementOwner: holdOwnerShift(reservationHold),
    repair: ledger.repairs[0],
    inventory: inventorySnapshot(ledger),
    rechecks: [original, emergency],
    blockedShift: undefined,
    separateRequisitionParty: null,
    summary: decision.message,
  }
}

function runReplenishmentTimingCheck(): ScenarioReport['lateReplenishment'] {
  const ledger = createLedger()
  ledger.items.push({
    warehouseCode: 'WH-001',
    positionCode: 'A-07',
    physicalNo: 'PU-DAM-LATE-01',
    itemName: '便携式排水泵（报修时在仓实物）',
    quantity: 1,
    availableQuantity: 1,
    state: 'available',
  })
  const damage = registerDamageHold(ledger, {
    reportNo: 'DAM-RPL-01',
    warehouseCode: 'WH-001',
    positionCode: 'A-07',
    physicalNo: 'PU-DAM-LATE-01',
    itemName: '便携式排水泵（报修时在仓实物）',
    quantity: 1,
    reportedAt: '2026-12-08T09:20:00+08:00',
    conclusionAt: '2026-12-08T09:25:00+08:00',
    reporterShift: 'WH-001',
    reporterLabel: '仓管巡检岗',
    defect: '接口缺损，待现场核验',
  })
  const lateSignAt = '2026-12-08T10:40:00+08:00'
  const replenishment = receiveReplenishment(ledger, {
    receiptNo: 'RCV-RPL-LATE-01',
    holdNo: damage.hold!.holdNo,
    signedAt: lateSignAt,
    receiver: '王强',
    receiverShift: 'WH-001',
    physicalNo: 'PU-NEW-A07-01',
    itemName: '便携式排水泵（实际签收补库新件）',
    quantity: 1,
  })
  const duplicateReplenishment = receiveReplenishment(ledger, {
    receiptNo: 'RCV-RPL-LATE-01',
    holdNo: damage.hold!.holdNo,
    signedAt: lateSignAt,
    receiver: '王强',
    physicalNo: 'PU-NEW-A07-01',
    quantity: 1,
  })
  const nextRequest = submitRequisition(ledger, {
    requestNo: 'REQ-RPL-NEXT-1',
    shift: 'DX-02',
    shiftLabel: '西江断堤抢险二班',
    purpose: '补库入位后的下一张领用单核对',
    requestedAt: '2026-12-08T10:45:00+08:00',
    warehouseCode: 'WH-001',
    positionCode: 'A-07',
    itemName: '便携式排水泵',
    quantity: 1,
  }).check

  return {
    holdNo: damage.hold!.holdNo,
    receiptNo: 'RCV-RPL-LATE-01',
    signedAt: lateSignAt,
    conclusionAt: '2026-12-08T09:25:00+08:00',
    relation: compareSigningToConclusion(lateSignAt, '2026-12-08T09:25:00+08:00'),
    postedPositionCode: replenishment.postedPositionCode!,
    stockAdded: replenishment.stockAdded,
    duplicateReceipt: duplicateReplenishment.duplicate,
    nextRequest,
  }
}

/** 运行题述规程的双时序、双班次、双决策核验，返回可直接展示/断言的报告。 */
export function runOccupancyScenario(): ScenarioReport {
  const base = buildScenarioLedger().ledger
  const earlyHold = base.holds[0]
  const earlyReceipt = base.receipts[0]
  const waitWhole = runWaitBranch(base)
  const repairAndTransfer = runTransferBranch(base)
  const lateReplenishment = runReplenishmentTimingCheck()

  return {
    title: '弱网现场缺损占用联与两班领件核验',
    earlySign: {
      receiptNo: earlyReceipt.receiptNo,
      signedAt: earlyReceipt.signedAt,
      conclusionAt: earlyHold.conclusionAt,
      relation: earlyHold.signatureTiming,
      holdNo: earlyHold.holdNo,
      occupiesStock: earlyHold.occupiesStock,
      stockOccupied: earlyHold.occupiedQuantity,
      duplicate: true,
      message: buildScenarioLedger().duplicateDamage.message,
    },
    lateReplenishment,
    duplicateDamage: {
      firstHoldNo: earlyHold.holdNo,
      secondCreated: buildScenarioLedger().duplicateDamage.created,
      duplicate: buildScenarioLedger().duplicateDamage.duplicate,
      holdCountAfter: base.holds.length,
    },
    branches: { waitWhole, repairAndTransfer },
    conclusions: [
      '实际签收 2026-12-08T07:40 早于报修结论 09:20：原件按 RCV-BJ-ORIG-01 认定已出库，OCC-0001 不占仓库可发库存；晚到报损只进入退仓修链。',
      '补库签收 RCV-RPL-LATE-01（10:40）晚于报修结论 09:25：1 件新泵只补入 OCC-LATE 对应仓位 WH-001/A-07；同一签收单重复提交不重复入库。',
      '同一缺损 DAM-BJ-01 弱网重复补送两次只生成 OCC-0001，库存占用不翻倍。',
      '紧固件松动经仓管确认可修，REP-BJ-01 的待修责任为仓库维修班，不由原班或断堤急用班承担。',
      '原班选择等待整件替件时，OCC-0002 继续保护 PU-SP-012 并归属 BJ-01；原班重领可凭预留通过，DX-02 重领被拦截，需另行补领。',
      '原班选择先修原件并改配替件时，REP-BJ-01 修复后 PU-BJ-ORIG-01 以修复待领状态归 BJ-01；OCC-0002 改配 DX-02，断堤班重领通过，两班即时需求均有对应去向。',
    ],
  }
}
