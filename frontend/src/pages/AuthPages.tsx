import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { ApiError } from '../api/client'
import { useAuth } from '../auth/AuthProvider'
import { PageMeta } from '../components/PageMeta'
import { Button, Field, Notice, inputClass } from '../components/ui'

function emailError(email: string) {
  if (!email.trim()) return 'Email is required'
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'Enter a valid email'
  return ''
}

export function LoginPage() {
  const { user, login } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const from = (location.state as { from?: string } | null)?.from ?? '/'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({})
  const [formError, setFormError] = useState('')
  const [pending, setPending] = useState(false)
  const submitting = useRef(false)

  if (user) return <Navigate to={from} replace />

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (submitting.current) return
    const next = {
      email: emailError(email),
      password: password ? '' : 'Password is required',
    }
    setErrors(next)
    if (next.email || next.password) return
    submitting.current = true
    setPending(true)
    setFormError('')
    try {
      await login(email.trim(), password)
      navigate(from, { replace: true })
    } catch (error) {
      setFormError(error instanceof ApiError ? error.message : 'Could not log in. Check your email and password, then try again.')
    } finally {
      submitting.current = false
      setPending(false)
    }
  }

  return (
    <>
      <PageMeta
        title="Log in | Front Row"
        description="Log in to Front Row to see upcoming events, book tickets, and manage your own bookings."
        path="/login"
        index={false}
      />
      <AuthCard
        title="Welcome back"
        lede="Sign in to see upcoming concerts, theatre, sports, and conferences, and the tickets you have already booked."
      >
        <form className="space-y-5" onSubmit={onSubmit} noValidate aria-busy={pending}>
          {formError ? <Notice tone="error">{formError}</Notice> : null}
          <Field id="login-email" label="Email" error={errors.email}>
            <input
              id="login-email"
              className={inputClass}
              type="email"
              name="email"
              autoComplete="email"
              inputMode="email"
              aria-invalid={errors.email ? true : undefined}
              aria-describedby={errors.email ? 'login-email-error' : undefined}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </Field>
          <PasswordField
            id="login-password"
            label="Password"
            autoComplete="current-password"
            value={password}
            error={errors.password}
            onChange={setPassword}
          />
          <Button type="submit" disabled={pending} className="mt-1 w-full">
            {pending ? 'Signing in…' : 'Log in'}
          </Button>
        </form>
        <p className="mt-5 text-sm text-muted">
          No account yet? <Link className="font-semibold text-pine underline-offset-4 hover:underline" to="/register">Create one</Link>
        </p>
      </AuthCard>
    </>
  )
}

export function RegisterPage() {
  const { user, register } = useAuth()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<{ name?: string; email?: string; password?: string }>({})
  const [formError, setFormError] = useState('')
  const [pending, setPending] = useState(false)
  const submitting = useRef(false)

  if (user) return <Navigate to="/" replace />

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (submitting.current) return
    const next = {
      name: name.trim() ? '' : 'Name is required',
      email: emailError(email),
      password: password.length >= 8 ? '' : 'Password must be at least 8 characters',
    }
    setErrors(next)
    if (next.name || next.email || next.password) return
    submitting.current = true
    setPending(true)
    setFormError('')
    try {
      await register(name.trim(), email.trim(), password)
      navigate('/', { replace: true })
    } catch (error) {
      setFormError(error instanceof ApiError ? error.message : 'Could not create the account. Try again in a moment.')
    } finally {
      submitting.current = false
      setPending(false)
    }
  }

  return (
    <>
      <PageMeta
        title="Create an account | Front Row"
        description="Register a Front Row guest account. You can book tickets and cancel them before the event starts."
        path="/register"
        index={false}
      />
      <AuthCard
        title="Create an account"
        lede="This creates a guest account. You can book seats and cancel them before the event starts. Administrator access is granted on the server."
      >
        <form className="space-y-5" onSubmit={onSubmit} noValidate aria-busy={pending}>
          {formError ? <Notice tone="error">{formError}</Notice> : null}
          <Field id="register-name" label="Name" error={errors.name}>
            <input
              id="register-name"
              className={inputClass}
              name="name"
              autoComplete="name"
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={errors.name ? 'register-name-error' : undefined}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <Field id="register-email" label="Email" error={errors.email}>
            <input
              id="register-email"
              className={inputClass}
              type="email"
              name="email"
              autoComplete="email"
              inputMode="email"
              aria-invalid={errors.email ? true : undefined}
              aria-describedby={errors.email ? 'register-email-error' : undefined}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </Field>
          <PasswordField
            id="register-password"
            label="Password"
            autoComplete="new-password"
            hint="At least 8 characters."
            value={password}
            error={errors.password}
            onChange={setPassword}
          />
          <Button type="submit" disabled={pending} className="mt-1 w-full">
            {pending ? 'Creating account…' : 'Create account'}
          </Button>
        </form>
        <p className="mt-5 text-sm text-muted">
          Already registered? <Link className="font-semibold text-pine underline-offset-4 hover:underline" to="/login">Log in</Link>
        </p>
      </AuthCard>
    </>
  )
}

function PasswordField({
  id,
  label,
  autoComplete,
  hint,
  value,
  error,
  onChange,
}: {
  id: string
  label: string
  autoComplete: string
  hint?: string
  value: string
  error?: string
  onChange: (value: string) => void
}) {
  const [visible, setVisible] = useState(false)
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined
  return (
    <Field id={id} label={label} error={error} hint={hint}>
      <div className="relative">
        <input
          id={id}
          className={`${inputClass} pr-16`}
          type={visible ? 'text' : 'password'}
          name="password"
          autoComplete={autoComplete}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
        <button
          type="button"
          className="absolute inset-y-1 right-1 rounded-md px-2.5 text-xs font-semibold text-pine hover:bg-moss"
          aria-controls={id}
          aria-pressed={visible}
          aria-label={visible ? 'Hide password' : 'Show password'}
          onClick={() => setVisible((current) => !current)}
        >
          {visible ? 'Hide' : 'Show'}
        </button>
      </div>
    </Field>
  )
}

function AuthCard({ title, lede, children }: { title: string; lede: string; children: ReactNode }) {
  return (
    <section className="mx-auto grid w-full max-w-5xl items-center gap-8 sm:gap-10 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] lg:gap-16">
      <div className="max-w-md">
        <p className="text-sm font-semibold uppercase tracking-[0.16em] text-pine">Account</p>
        <h1 className="mt-3 font-display text-4xl leading-tight sm:text-5xl">{title}</h1>
        <p className="mt-4 text-base leading-7 text-muted">{lede}</p>
      </div>
      <div className="rounded-2xl border border-line bg-card p-6 shadow-[0_20px_50px_-32px_rgba(28,25,21,0.55)] sm:p-8">
        {children}
      </div>
    </section>
  )
}
