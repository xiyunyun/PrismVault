import React from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  getChangelogForVersion,
  parseMarkdownToChangelogSections,
  type ChangelogCategory,
  type ChangelogSection
} from '@shared/changelog'
import { SAFE_MARKDOWN_COMPONENTS } from '../utils/markdown'

export const CHANGELOG_CATEGORY_META: Record<
  ChangelogCategory,
  { label: string; bg: string; border: string; text: string; dot: string }
> = {
  feature: {
    label: '新增功能',
    bg: 'var(--tag-feature-bg)',
    border: 'var(--tag-feature-border)',
    text: 'var(--tag-feature-text)',
    dot: 'var(--tag-feature-dot)'
  },
  improvement: {
    label: '体验优化',
    bg: 'var(--tag-improve-bg)',
    border: 'var(--tag-improve-border)',
    text: 'var(--tag-improve-text)',
    dot: 'var(--tag-improve-dot)'
  },
  fix: {
    label: '问题修复',
    bg: 'var(--tag-fix-bg)',
    border: 'var(--tag-fix-border)',
    text: 'var(--tag-fix-text)',
    dot: 'var(--tag-fix-dot)'
  }
}

function renderItemText(text: string): React.ReactNode {
  const sepIdx = text.indexOf('：')
  if (sepIdx > 0 && sepIdx <= 24) {
    const head = text.slice(0, sepIdx + 1)
    const rest = text.slice(sepIdx + 1)
    return (
      <>
        <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
          {head}
        </span>
        <span style={{ color: 'var(--text-secondary)' }}>{rest}</span>
      </>
    )
  }
  return <span style={{ color: 'var(--text-secondary)' }}>{text}</span>
}

interface ChangelogBlocksProps {
  sections: ChangelogSection[]
  filterCategory?: ChangelogCategory | 'all'
  compact?: boolean
}

export const ChangelogBlocks: React.FC<ChangelogBlocksProps> = ({
  sections,
  filterCategory = 'all',
  compact = false
}) => {
  const visible = sections.filter(
    (s) => s.items.length > 0 && (filterCategory === 'all' || s.category === filterCategory)
  )
  if (visible.length === 0) return null

  return (
    <div className={compact ? 'space-y-2' : 'space-y-2.5'}>
      {visible.map((section) => {
        const meta = CHANGELOG_CATEGORY_META[section.category]
        return (
          <div
            key={section.category}
            className={`rounded-xl border ${compact ? 'p-3' : 'p-3.5'}`}
            style={{
              backgroundColor: 'var(--changelog-card-bg)',
              borderColor: 'var(--changelog-card-border)'
            }}
          >
            <div className="mb-2">
              <span
                className="inline-flex items-center px-2.5 py-0.5 rounded-md border text-xs font-semibold tracking-wide"
                style={{
                  backgroundColor: meta.bg,
                  borderColor: meta.border,
                  color: meta.text
                }}
              >
                {meta.label}
              </span>
            </div>
            <ul className={compact ? 'space-y-1.5 m-0 p-0 list-none' : 'space-y-2 m-0 p-0 list-none'}>
              {section.items.map((item, idx) => (
                <li
                  key={idx}
                  className={`flex items-start gap-2.5 ${
                    compact ? 'text-xs leading-relaxed' : 'text-[0.82rem] leading-relaxed'
                  }`}
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0 mt-[0.58em]"
                    style={{ backgroundColor: meta.dot }}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1">{renderItemText(item)}</span>
                </li>
              ))}
            </ul>
          </div>
        )
      })}
    </div>
  )
}

interface ReleaseNotesViewProps {
  version?: string
  notes?: string
  compact?: boolean
}

export const ReleaseNotesView: React.FC<ReleaseNotesViewProps> = ({
  version,
  notes,
  compact = false
}) => {
  const parsedSections = notes ? parseMarkdownToChangelogSections(notes) : null
  const localSections = !parsedSections && version ? getChangelogForVersion(version)?.sections ?? null : null
  const sections = parsedSections ?? localSections

  if (sections && sections.length > 0) {
    return <ChangelogBlocks sections={sections} compact={compact} />
  }

  if (notes && notes.trim()) {
    return (
      <div
        className={`rounded-xl border markdown-body text-xs leading-relaxed ${compact ? 'p-3' : 'p-4'}`}
        style={{
          backgroundColor: 'var(--changelog-card-bg)',
          borderColor: 'var(--changelog-card-border)'
        }}
      >
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={SAFE_MARKDOWN_COMPONENTS}>
          {notes}
        </ReactMarkdown>
      </div>
    )
  }

  return (
    <div
      className={`rounded-xl border text-xs ${compact ? 'p-3' : 'p-4'}`}
      style={{
        backgroundColor: 'var(--changelog-card-bg)',
        borderColor: 'var(--changelog-card-border)',
        color: 'var(--text-muted)'
      }}
    >
      本次版本暂无详细更新日志，可前往 Releases 页面查看。
    </div>
  )
}
