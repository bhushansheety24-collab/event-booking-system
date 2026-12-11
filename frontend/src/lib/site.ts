const CATEGORY_LABELS: Record<string, string> = {
  concert: 'Concert',
  conference: 'Conference',
  sports: 'Sports',
  theatre: 'Theatre',
}

export function categoryLabel(category: string) {
  return CATEGORY_LABELS[category] ?? category
}

export function eventSlug(eventCode: string) {
  return eventCode.trim().toLowerCase()
}

export function siteOrigin() {
  const configured = import.meta.env.VITE_SITE_URL?.trim()
  if (configured) return configured.replace(/\/$/, '')
  return window.location.origin
}

export function absoluteUrl(path: string) {
  if (path.startsWith('http://') || path.startsWith('https://')) return path
  return `${siteOrigin()}${path.startsWith('/') ? path : `/${path}`}`
}
