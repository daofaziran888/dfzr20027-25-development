import {
  buildScenarioLedger,
  type HoldLedger,
} from '@/domain/damage-hold'

const STORAGE_KEY = 'flood-control-patrol:damage-hold-ledger:v1'

function persist(ledger: HoldLedger): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ledger))
}

function isValidLedger(value: unknown): value is HoldLedger {
  if (!value || typeof value !== 'object') return false
  const ledger = value as Partial<HoldLedger>
  return (
    Array.isArray(ledger.items) &&
    Array.isArray(ledger.receipts) &&
    Array.isArray(ledger.reports) &&
    Array.isArray(ledger.holds) &&
    Array.isArray(ledger.repairs) &&
    Array.isArray(ledger.requisitions) &&
    typeof ledger.holdSeq === 'number'
  )
}

/** 首次打开时播种题述场景台账；之后所有办理结果保存在浏览器 localStorage。 */
export function loadDamageHoldLedger(): HoldLedger {
  if (typeof window === 'undefined' || !window.localStorage) {
    return buildScenarioLedger().ledger
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      const seed = buildScenarioLedger().ledger
      persist(seed)
      return seed
    }
    const parsed: unknown = JSON.parse(raw)
    if (!isValidLedger(parsed)) throw new Error('占用联台账结构无效')
    return parsed
  } catch (error) {
    const seed = buildScenarioLedger().ledger
    persist(seed)
    return seed
  }
}

export function saveDamageHoldLedger(ledger: HoldLedger): void {
  persist(ledger)
}

export function resetDamageHoldLedger(): HoldLedger {
  const seed = buildScenarioLedger().ledger
  persist(seed)
  return seed
}

export function damageHoldStorageKey(): string {
  return STORAGE_KEY
}
