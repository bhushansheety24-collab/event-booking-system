import type { ReactNode } from 'react'

export function Field({
  label,
  hint,
  error,
  children,
  id,
}: {
  label: string
  hint?: string
  error?: string
  children: ReactNode
  id?: string
}) {
  const errorId = id && error ? `${id}-error` : undefined
  const hintId = id && hint && !error ? `${id}-hint` : undefined
  const message = error ? (
    <p id={errorId} className="mt-1.5 text-sm text-clay" role="alert">{error}</p>
  ) : hint ? (
    <p id={hintId} className="mt-1.5 text-sm text-muted">{hint}</p>
  ) : null

  if (!id) {
    return (
      <label className="block">
        <span className="mb-1.5 block text-sm font-medium">{label}</span>
        {children}
        {message}
      </label>
    )
  }

  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">{label}</label>
      {children}
      {message}
    </div>
  )
}

export const inputClass =
  'w-full rounded-lg border border-line bg-white px-3 py-2.5 text-base text-ink shadow-sm placeholder:text-muted/80'

export function Button({
  children,
  variant = 'primary',
  type = 'button',
  disabled,
  onClick,
  className = '',
}: {
  children: ReactNode
  variant?: 'primary' | 'ghost' | 'danger' | 'secondary'
  type?: 'button' | 'submit'
  disabled?: boolean
  onClick?: () => void
  className?: string
}) {
  const styles = {
    primary: 'bg-pine text-white hover:bg-pine-dark disabled:bg-pine/40',
    secondary: 'border border-line bg-card text-ink hover:bg-paper disabled:opacity-50',
    ghost: 'text-ink hover:bg-black/5 disabled:opacity-50',
    danger: 'bg-clay text-white hover:bg-clay/90 disabled:opacity-50',
  }[variant]
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex items-center justify-center rounded-lg px-4 py-2.5 text-sm font-semibold transition disabled:cursor-not-allowed ${styles} ${className}`}
    >
      {children}
    </button>
  )
}

export function Notice({ tone, children }: { tone: 'error' | 'success' | 'info'; children: ReactNode }) {
  const styles = {
    error: 'border-clay/30 bg-clay/10 text-clay',
    success: 'border-pine/20 bg-moss text-pine-dark',
    info: 'border-line bg-card text-muted',
  }[tone]
  return <p className={`rounded-lg border px-3 py-2 text-sm ${styles}`} role={tone === 'error' ? 'alert' : 'status'}>{children}</p>
}

export function Modal({
  title,
  children,
  onClose,
}: {
  title: string
  children: ReactNode
  onClose: () => void
}) {
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-ink/40 p-4 sm:items-center" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="dialog-title"
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-card p-5 shadow-xl sm:p-6"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 id="dialog-title" className="font-display text-2xl text-ink">{title}</h2>
          <button type="button" className="rounded-md px-2 py-1 text-sm text-muted hover:bg-paper" onClick={onClose}>
            Close
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

export function SkeletonGrid() {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-hidden="true">
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="h-64 animate-pulse rounded-2xl bg-line/70" />
      ))}
    </div>
  )
}
