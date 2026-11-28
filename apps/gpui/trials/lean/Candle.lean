set_option warningAsError true

/-- Check candle bounds after the caller converts all four prices to one tick scale. -/
@[export bt_candle_in_range]
def candleInRange (low high openPrice closePrice : UInt64) : Bool :=
  decide (low ≤ openPrice ∧ openPrice ≤ high ∧ low ≤ closePrice ∧ closePrice ≤ high)

theorem candleInRange_iff (low high openPrice closePrice : UInt64) :
    candleInRange low high openPrice closePrice = true ↔
      low ≤ openPrice ∧ openPrice ≤ high ∧ low ≤ closePrice ∧ closePrice ≤ high := by
  exact decide_eq_true_iff

#print axioms candleInRange_iff
