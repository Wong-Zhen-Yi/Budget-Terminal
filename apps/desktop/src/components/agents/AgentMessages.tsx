import { memo, useEffect, useState } from 'react'
import type { AgentImage, AgentMessage } from '@shared/agents'
import { AgentChatImage } from './AgentChatImage'
import { AgentMarkdown } from './AgentMarkdown'
import { AgentRunDetails } from './AgentRunDetails'

interface MessageProps {
  assistant: string
  message: AgentMessage
  imagesLocked: boolean
  onUseImage: (image: AgentImage) => void
}

const Message = memo(function Message({ assistant, message, imagesLocked, onUseImage }: MessageProps) {
  const [copyStatus, setCopyStatus] = useState('')

  useEffect(() => {
    if (!copyStatus) return
    const timer = window.setTimeout(() => setCopyStatus(''), 2500)
    return () => window.clearTimeout(timer)
  }, [copyStatus])

  async function copyReply() {
    try {
      await window.api.writeClipboard(message.text)
      setCopyStatus('Copied')
    } catch {
      setCopyStatus('Copy failed')
    }
  }

  return <article className={`agents-message ${message.role}`} aria-label={message.role === 'assistant' ? `${assistant} response` : message.role === 'user' ? 'Your message' : 'Agent activity'}>
    <div className="agents-message-meta">
      {message.role === 'assistant' ? assistant : message.role === 'user' ? 'You' : 'Activity'}
      <time dateTime={new Date(message.at).toISOString()}>{new Date(message.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
      {message.role === 'assistant' && message.text.trim() && <div className="agents-copy-reply">
        {copyStatus && <span role="status" aria-live="polite">{copyStatus}</span>}
        <button type="button" aria-label="Copy reply as Markdown" title="Copy reply as Markdown" onClick={() => void copyReply()}>Copy reply</button>
      </div>}
    </div>
    {message.role === 'assistant' ? <AgentMarkdown text={message.text} /> : <p className="agents-plain-message">{message.text}</p>}
    {message.run && <AgentRunDetails run={message.run} />}
    {message.imageStatus === 'generating' && <p className="agents-thinking" role="status">Waiting on an image request… Image generation is not available for Claude Code, Codex, Grok or local models.</p>}
    {message.imageArtifacts?.map(artifact => <AgentChatImage key={artifact.id} artifact={artifact} locked={imagesLocked} onUse={onUseImage} />)}
    {message.images?.filter(name => !message.imageArtifacts?.some(artifact => artifact.name === name)).map((name, index) => <span className="agents-image-name" key={index}>Attached image: {name}</span>)}
  </article>
})

// Polls and composer edits should not reconcile the entire conversation.
export const AgentMessages = memo(function AgentMessages({ messages, imagesLocked, onUseImage, assistant = 'Agent' }: {
  assistant?: string
  messages: AgentMessage[]
  imagesLocked: boolean
  onUseImage: (image: AgentImage) => void
}) {
  return <>{messages.map(message => <Message key={message.id} assistant={assistant} message={message} imagesLocked={imagesLocked} onUseImage={onUseImage} />)}</>
})
