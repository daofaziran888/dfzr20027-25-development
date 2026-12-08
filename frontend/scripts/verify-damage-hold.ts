/**
 * 题述场景的可执行核验脚本：
 *   npx vite-node scripts/verify-damage-hold.ts
 * 也可通过 npm run verify:hold 运行。
 */
import { runOccupancyScenario } from '../src/domain/damage-hold'

const report = runOccupancyScenario()

function line(title: string, value: unknown): void {
  console.log(`${title}: ${typeof value === 'string' ? value : JSON.stringify(value, null, 2)}`)
}

console.log(`\n=== ${report.title} ===\n`)
console.log('【签收时序】')
console.log(
  `早签：${report.earlySign.receiptNo} ${report.earlySign.signedAt} < 报修结论 ${report.earlySign.conclusionAt}（${report.earlySign.relation}）；` +
    `占用联 ${report.earlySign.holdNo} 占库存=${report.earlySign.stockOccupied}，重复补送已拦截=${report.duplicateDamage.duplicate}`,
)
console.log(
  `晚签：补库签收 ${report.lateReplenishment.receiptNo} ${report.lateReplenishment.signedAt} > 报修结论 ${report.lateReplenishment.conclusionAt}（${report.lateReplenishment.relation}）；` +
    `补入仓位 ${report.lateReplenishment.postedPositionCode}，入库 ${report.lateReplenishment.stockAdded} 件，重复签收=${report.lateReplenishment.duplicateReceipt}`,
)
console.log(
  `补库后下一张领用单：ok=${report.lateReplenishment.nextRequest?.ok}，可发实物=${report.lateReplenishment.nextRequest?.candidatePhysicalNos.join('、') ?? '无'}`,
)

for (const branch of [report.branches.waitWhole, report.branches.repairAndTransfer]) {
  console.log(`\n【${branch.title}】`)
  console.log(`决策时间 ${branch.decidedAt}；预留联状态=${branch.reservationStatus}；替件归属=${branch.replacementOwner}`)
  console.log(
    `待修责任：${branch.repair?.repairNo} ${branch.repair?.status} / ${branch.repair?.responsibleParty} — ${branch.repair?.diagnosis}`,
  )
  for (const item of branch.rechecks) {
    console.log(
      `- ${item.requisition.requestNo}｜${item.requisition.shiftLabel}｜${item.requisition.physicalNo ?? item.requisition.itemName}` +
        ` => ${item.check.status}；${item.check.message}` +
        (item.check.blockingHoldNos.length ? `；拦截联=${item.check.blockingHoldNos.join('、')}` : ''),
    )
  }
  console.log(`需要另行补领方：${branch.separateRequisitionParty ?? '无（即时两班需求均有去向）'}`)
}

console.log('\n【核验结论】')
for (const conclusion of report.conclusions) console.log(`- ${conclusion}`)
console.log('')
