import { useState } from 'react'

import { Button } from './Button'
import { Modal } from './Modal'

export interface RemovalRequest {
  description: string
  submit: () => Promise<string | undefined>
}

export function ConfirmRemovalDialog({ request, onClose }: {
  request: RemovalRequest
  onClose: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const confirm = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const failure = await request.submit()
      if (failure) setError(failure)
      else onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not remove the record.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title="Confirm removal"
      width="400px"
      onClose={onClose}
      dismissible={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="danger" onClick={() => void confirm()} disabled={busy}>
            {busy ? 'Removing…' : 'Confirm removal'}
          </Button>
        </>
      }
    >
      <p className="text-2xs text-text">{request.description}</p>
      {error ? <p role="alert" className="mt-2 text-2xs text-down">{error}</p> : null}
    </Modal>
  )
}
