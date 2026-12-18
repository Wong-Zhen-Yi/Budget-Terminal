import { validateTickerSymbol } from '@shared/inputValidation'
import type { ArticleFields } from '@shared/articles'

export function journalSymbol(topic: string) {
  if (!topic.startsWith('Journal · ')) return
  const parsed = validateTickerSymbol(topic.slice('Journal · '.length))
  return parsed.ok ? parsed.ticker : undefined
}

export function thesis(symbol: string, previous?: ArticleFields): ArticleFields {
  const date = new Date().toLocaleDateString()
  return {
    title: symbol + (previous ? ' review · ' : ' thesis · ') + date,
    topic: 'Journal · ' + symbol,
    status: 'draft',
    content: previous ? '## Review · ' + date + '\n\nWhat changed?\n\n' + previous.content :
      ['Investment thesis', 'Decision and rationale', 'Fair value and assumptions', 'Catalysts', 'Risks and exit criteria',
        'Evidence and sources', 'Next review date'].map(section => '## ' + section + '\n\n').join('\n'),
  }
}
