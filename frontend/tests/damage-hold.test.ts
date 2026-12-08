import { describe, expect, it } from 'vitest'

import {
  buildScenarioLedger,
  createLedger,
  decideReplacementAllocation,
  registerDamageHold,
  receiveReplenishment,
  runOccupancyScenario,
  submitRequisition,
} from '../src/domain/damage-hold'

const earlyConclusion = '2026-12-08T09:20:00+08:00'

describe('临时缺损占用联 - 签收时序与幂等', () => {
  it('完整规程报告应正确区分早签收、晚补库签收和重复补送', () => {
    const report = runOccupancyScenario()

    expect(report.earlySign.relation).toBe('earlier')
    expect(report.earlySign.holdNo).toBe('OCC-0001')
    expect(report.earlySign.occupiesStock).toBe(false)
    expect(report.earlySign.stockOccupied).toBe(0)

    expect(report.duplicateDamage.firstHoldNo).toBe('OCC-0001')
    expect(report.duplicateDamage.secondCreated).toBe(false)
    expect(report.duplicateDamage.duplicate).toBe(true)
    expect(report.duplicateDamage.holdCountAfter).toBe(2)

    expect(report.lateReplenishment.relation).toBe('later')
    expect(report.lateReplenishment.postedPositionCode).toBe('A-07')
    expect(report.lateReplenishment.stockAdded).toBe(1)
    expect(report.lateReplenishment.duplicateReceipt).toBe(true)
    expect(report.lateReplenishment.nextRequest?.ok).toBe(true)
    expect(report.lateReplenishment.nextRequest?.candidatePhysicalNos).toContain('PU-NEW-A07-01')
  })

  it('原签收早于报修结论时，晚到报损不得把已交付物资记为未出库', () => {
    const ledger = createLedger()
    ledger.items.push({
      warehouseCode: 'WH-001',
      positionCode: 'A-03',
      physicalNo: 'PU-EARLY-01',
      itemName: '早签收原件',
      quantity: 1,
      availableQuantity: 0,
      state: 'issued',
      ownerShift: 'BJ-01',
    })
    ledger.receipts.push({
      receiptNo: 'RCV-EARLY-01',
      kind: 'original-issue',
      warehouseCode: 'WH-001',
      positionCode: 'A-03',
      physicalNo: 'PU-EARLY-01',
      quantity: 1,
      signedAt: '2026-12-08T07:40:00+08:00',
      signerShift: 'BJ-01',
      signer: '陈岭',
    })

    const result = registerDamageHold(ledger, {
      reportNo: 'DAM-EARLY-01',
      warehouseCode: 'WH-001',
      positionCode: 'A-03',
      physicalNo: 'PU-EARLY-01',
      itemName: '早签收原件',
      conclusionAt: earlyConclusion,
      reporterShift: 'BJ-01',
    })
    const item = ledger.items[0]

    expect(result.hold?.status).toBe('已按原签收核验')
    expect(result.hold?.signatureTiming).toBe('earlier')
    expect(result.hold?.originalReceiptNo).toBe('RCV-EARLY-01')
    expect(result.stockOccupied).toBe(0)
    expect(item.state).toBe('issued')
    expect(item.availableQuantity).toBe(0)

    const scenario = buildScenarioLedger()
    const hold = scenario.damage.hold!
    const returnedOriginal = scenario.ledger.items.find((item) => item.physicalNo === 'PU-BJ-ORIG-01')!
    expect(hold.status).toBe('已按原签收核验')
    expect(hold.occupiesStock).toBe(false)
    expect(hold.occupiedQuantity).toBe(0)
    expect(returnedOriginal.state).toBe('returned_repair')
    expect(scenario.ledger.repairs[0].responsibleParty).toBe('仓库维修班')
    expect(scenario.duplicateDamage.duplicate).toBe(true)
    expect(scenario.ledger.holds.filter((item) => item.dedupKey === 'DAM-BJ-01')).toHaveLength(1)
  })

  it('同一缺损重复补送只返回原占用联，不能多占库存', () => {
    const ledger = createLedger()
    ledger.items.push({
      warehouseCode: 'WH-001',
      positionCode: 'A-10',
      physicalNo: 'PU-DUP-01',
      itemName: '测试水泵',
      quantity: 1,
      availableQuantity: 1,
      state: 'available',
    })
    const input = {
      reportNo: 'DAM-DUP-01',
      warehouseCode: 'WH-001',
      positionCode: 'A-10',
      physicalNo: 'PU-DUP-01',
      itemName: '测试水泵',
      quantity: 1,
      reportedAt: '2026-12-08T09:00:00+08:00',
      conclusionAt: earlyConclusion,
      reporterShift: 'BJ-01',
    }

    const first = registerDamageHold(ledger, input)
    const second = registerDamageHold(ledger, { ...input, submissionNo: 'retry-2' })

    expect(first.created).toBe(true)
    expect(first.stockOccupied).toBe(1)
    expect(second.created).toBe(false)
    expect(second.duplicate).toBe(true)
    expect(second.hold?.holdNo).toBe(first.hold?.holdNo)
    expect(ledger.holds).toHaveLength(1)
    expect(ledger.items[0].availableQuantity).toBe(0)
  })

  it('同一实物已有不同缺损占用联时，不能再次占用', () => {
    const ledger = createLedger()
    ledger.items.push({
      warehouseCode: 'WH-001',
      positionCode: 'A-11',
      physicalNo: 'PU-CONFLICT-01',
      itemName: '冲突水泵',
      quantity: 1,
      availableQuantity: 1,
      state: 'available',
    })
    const first = registerDamageHold(ledger, {
      reportNo: 'DAM-A',
      warehouseCode: 'WH-001',
      positionCode: 'A-11',
      physicalNo: 'PU-CONFLICT-01',
      itemName: '冲突水泵',
      conclusionAt: earlyConclusion,
      reporterShift: 'BJ-01',
    })
    const second = registerDamageHold(ledger, {
      reportNo: 'DAM-B',
      warehouseCode: 'WH-001',
      positionCode: 'A-11',
      physicalNo: 'PU-CONFLICT-01',
      itemName: '冲突水泵',
      conclusionAt: '2026-12-08T09:30:00+08:00',
      reporterShift: 'DX-02',
    })

    expect(first.ok).toBe(true)
    expect(second.ok).toBe(false)
    expect(second.message).toContain('OCC-0001')
    expect(ledger.holds).toHaveLength(1)
  })
})

describe('临时缺损占用联 - 补库入位', () => {
  it('补库只写入占用联对应仓位，且签收单重复不重复入库', () => {
    const ledger = createLedger()
    ledger.items.push({
      warehouseCode: 'WH-002',
      positionCode: 'B-09',
      physicalNo: 'PU-HOLD-01',
      itemName: '断堤水泵',
      quantity: 1,
      availableQuantity: 1,
      state: 'available',
    })
    const hold = registerDamageHold(ledger, {
      reportNo: 'DAM-RPL-DIRECT',
      warehouseCode: 'WH-002',
      positionCode: 'B-09',
      physicalNo: 'PU-HOLD-01',
      itemName: '断堤水泵',
      conclusionAt: '2026-12-08T09:25:00+08:00',
      reporterShift: 'WH-002',
    })

    const replenishment = receiveReplenishment(ledger, {
      receiptNo: 'RCV-RPL-DIRECT-1',
      holdNo: hold.hold!.holdNo,
      signedAt: '2026-12-08T10:40:00+08:00',
      receiver: '赵卫东',
      physicalNo: 'PU-NEW-B09-01',
      quantity: 2,
    })
    const repeated = receiveReplenishment(ledger, {
      receiptNo: 'RCV-RPL-DIRECT-1',
      holdNo: hold.hold!.holdNo,
      signedAt: '2026-12-08T10:40:00+08:00',
      receiver: '赵卫东',
      physicalNo: 'PU-NEW-B09-01',
      quantity: 2,
    })

    expect(replenishment.ok).toBe(true)
    expect(replenishment.postedPositionCode).toBe('B-09')
    expect(replenishment.stockAdded).toBe(2)
    expect(repeated.duplicate).toBe(true)
    expect(repeated.stockAdded).toBe(0)
    expect(ledger.items.find((item) => item.physicalNo === 'PU-NEW-B09-01')).toMatchObject({
      warehouseCode: 'WH-002',
      positionCode: 'B-09',
      quantity: 2,
      availableQuantity: 2,
    })
  })
})

describe('两班重新领件 - 替件分配与待修责任', () => {
  it('原班等待整件替换时，原班凭预留通过，断堤班被拦截并需另行补领', () => {
    const report = runOccupancyScenario()
    const branch = report.branches.waitWhole
    const [original, emergency] = branch.rechecks

    expect(branch.decision).toBe('wait-whole')
    expect(branch.reservationStatus).toBe('占用中')
    expect(branch.replacementOwner).toBe('BJ-01')
    expect(branch.repair?.conclusion).toBe('loose-fastener-repairable')
    expect(branch.repair?.status).toBe('待修')
    expect(branch.repair?.responsibleParty).toBe('仓库维修班')

    expect(original.requisition.requestNo).toBe('REQ-BJ-WAIT-2')
    expect(original.check.ok).toBe(true)
    expect(original.check.resolution).toBe('own-reservation')
    expect(original.check.linkedHoldNo).toBe('OCC-0002')

    expect(emergency.requisition.requestNo).toBe('REQ-DX-WAIT-2')
    expect(emergency.check.ok).toBe(false)
    expect(emergency.check.resolution).toBe('occupied-blocked')
    expect(emergency.check.blockingHoldNos).toEqual(['OCC-0002'])
    expect(emergency.check.separateRequisitionRequired).toBe(true)
    expect(branch.separateRequisitionParty).toContain('DX-02')

    const replacement = branch.inventory.find((item) => item.physicalNo === 'PU-SP-012')!
    expect(replacement.availableQuantity).toBe(0)
    expect(replacement.encumberedBy).toEqual(['OCC-0002'])
  })

  it('先修原件并改配替件后，原班领修复件、断堤班领改配替件，均不再被拦截', () => {
    const report = runOccupancyScenario()
    const branch = report.branches.repairAndTransfer
    const [original, emergency] = branch.rechecks

    expect(branch.decision).toBe('repair-first-transfer')
    expect(branch.reservationStatus).toBe('已改配急用班')
    expect(branch.replacementOwner).toBe('DX-02')
    expect(branch.repair?.status).toBe('已修复')
    expect(branch.separateRequisitionParty).toBeNull()

    expect(original.requisition.requestNo).toBe('REQ-BJ-TRANSFER-2')
    expect(original.check.ok).toBe(true)
    expect(original.check.resolution).toBe('repaired-claim')
    expect(original.check.message).toContain('不消耗新仓库可发库存')

    expect(emergency.requisition.requestNo).toBe('REQ-DX-TRANSFER-2')
    expect(emergency.check.ok).toBe(true)
    expect(emergency.check.resolution).toBe('transferred-allocation')
    expect(emergency.check.linkedHoldNo).toBe('OCC-0002')

    const repairedOriginal = branch.inventory.find((item) => item.physicalNo === 'PU-BJ-ORIG-01')!
    expect(repairedOriginal.state).toBe('repaired_claimable')
    expect(repairedOriginal.availableQuantity).toBe(1)
    const replacement = branch.inventory.find((item) => item.physicalNo === 'PU-SP-012')!
    expect(replacement.availableQuantity).toBe(0)
    expect(replacement.encumberedBy).toEqual(['OCC-0002'])
  })

  it('原件未修复完成时，不能把替件改配给急用班', () => {
    const scenario = buildScenarioLedger()
    const result = decideReplacementAllocation(scenario.ledger, {
      reservationHoldNo: 'OCC-0002',
      decision: 'repair-first-transfer',
      decidedAt: '2026-12-08T11:10:00+08:00',
      decisionShift: 'BJ-01',
      emergencyShift: 'DX-02',
      repairNo: 'REP-BJ-01',
    })

    expect(result.ok).toBe(false)
    expect(result.message).toContain('修复')
    const hold = scenario.ledger.holds.find((item) => item.holdNo === 'OCC-0002')!
    expect(hold.status).toBe('占用中')
    expect(hold.allocationOwnerShift).toBeUndefined()
  })

  it('初始断堤领用单在决策前就会被原班替件预留占用联核对拦截', () => {
    const scenario = buildScenarioLedger()
    const { check } = scenario.initialEmergency

    expect(check.ok).toBe(false)
    expect(check.status).toBe('占用拦截')
    expect(check.blockingHoldNos).toEqual(['OCC-0002'])
    expect(check.separateRequisitionRequired).toBe(true)

    const subsequent = submitRequisition(scenario.ledger, {
      requestNo: 'REQ-UNKNOWN',
      shift: 'DX-02',
      purpose: '数量非法',
      requestedAt: '2026-12-08T10:31:00+08:00',
      itemName: '水泵',
      quantity: 0,
    })
    expect(subsequent.check.ok).toBe(false)
    expect(subsequent.check.status).toBe('核验失败')
  })
})
