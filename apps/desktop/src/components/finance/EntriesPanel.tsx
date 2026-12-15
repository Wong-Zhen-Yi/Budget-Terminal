import { useState, type ReactNode } from 'react'

import type { FinanceEntry } from '@shared/contract'
import { MAX_ENTRY_DESC } from '@shared/contract'
import { INPUT_LIMITS } from '@shared/inputValidation'
import { Button } from '@/components/ui/Button'
import { DataTable, type Column } from '@/components/ui/DataTable'
import { NumberInput } from '@/components/ui/NumberInput'
import { Panel } from '@/components/ui/Panel'
import { TextInput } from '@/components/ui/TextInput'

interface EntriesPanelProps {
  /** Panel heading; currency stays on the Amount column (`Amount (SGD)`). */
  title: string
  rows: FinanceEntry[]
  footer: ReactNode
  /** Green for the asset table, red for the liability one. */
  onAdd: () => void
  onRemove: (id: string) => void
  onSetDesc: (id: string, desc: string) => void
  onSetAmount: (id: string, amount: number) => void
  className?: string
}

/**
 * The Cash and Debt tables, which differ only in their heading, their Add colour and
 * what their footer totals up.
 *
 * Both are natively SGD and stay SGD however the Totals selector is set — the reference
 * hardcodes the column header and the footer prefix, and the aggregate views are the
 * only place the display currency applies.
 */
export function EntriesPanel({
  title,
  rows,
  footer,
  onAdd,
  onRemove,
  onSetDesc,
  onSetAmount,
  className = '',
}: EntriesPanelProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectHint, setSelectHint] = useState(false)

  const columns: Array<Column<FinanceEntry>> = [
    {
      key: 'desc',
      header: 'Description',
      // A long name runs onto a second line rather than clipping, the way the
      // Dashboard's news headlines do.
      wrap: true,
      sortValue: (row) => row.desc.toLowerCase(),
      cell: (row) => (
        <TextInput
          aria-label={`${row.desc} description`}
          value={row.desc}
          maxLength={MAX_ENTRY_DESC}
          wrap
          onCommit={(value) => onSetDesc(row.id, value)}
        />
      ),
    },
    {
      key: 'amount',
      header: 'Amount (SGD)',
      align: 'right',
      numeric: true,
      width: '7.25rem',
      sortValue: (row) => row.amount,
      cell: (row) => (
        <NumberInput
          aria-label={`${row.desc} amount`}
          value={row.amount}
          decimals={2}
          max={INPUT_LIMITS.money}
          onCommit={(value) => onSetAmount(row.id, value)}
        />
      ),
    },
  ]

  return (
    <Panel
      title={title}
      className={className}
      actions={
        <>
          {selectHint && !selectedId ? (
            <span role="status" className="text-2xs text-warn">
              Select a row first
            </span>
          ) : null}
          <Button variant="accent" onClick={onAdd}>
            + Add
          </Button>
          <Button
            variant="danger"
            aria-disabled={!selectedId}
            title={selectedId ? 'Remove selected row' : 'Select a row first to remove it'}
            className={!selectedId ? 'opacity-50' : ''}
            onClick={() => {
              if (!selectedId) {
                setSelectHint(true)
                window.setTimeout(() => setSelectHint(false), 3000)
                return
              }
              setSelectHint(false)
              onRemove(selectedId)
              setSelectedId(null)
            }}
          >
            Remove
          </Button>
        </>
      }
    >
      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        showIndex
        layout="fixed"
        empty="No entries"
        defaultSort={{ key: 'amount', direction: 'desc' }}
        onRowClick={(row) => {
          setSelectHint(false)
          setSelectedId(row.id === selectedId ? null : row.id)
        }}
        rowClassName={(row) => (row.id === selectedId ? 'bg-accent-dim' : '')}
      />
      {/* The debt footer carries a margin clause, so it may wrap to a second line instead of clipping. */}
      <div className="flex min-h-8 shrink-0 flex-wrap items-center justify-end gap-x-1 border-t border-border px-2 py-1 text-right text-2xs leading-tight font-semibold text-text">
        {footer}
      </div>
    </Panel>
  )
}
