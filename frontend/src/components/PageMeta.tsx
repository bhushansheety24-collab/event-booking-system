import { useEffect, type ReactNode } from 'react'
import { absoluteUrl } from '../lib/site'

interface PageMetaProps {
  title: string
  description: string
  path: string
  index?: boolean
  jsonLd?: Record<string, unknown> | Record<string, unknown>[]
}

function upsertMeta(attribute: 'name' | 'property', key: string, content: string) {
  let element = document.head.querySelector<HTMLMetaElement>(`meta[${attribute}="${key}"]`)
  if (!element) {
    element = document.createElement('meta')
    element.setAttribute(attribute, key)
    document.head.appendChild(element)
  }
  element.setAttribute('content', content)
}

function upsertCanonical(href: string) {
  let element = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')
  if (!element) {
    element = document.createElement('link')
    element.rel = 'canonical'
    document.head.appendChild(element)
  }
  element.href = href
}

export function PageMeta({ title, description, path, index = true, jsonLd }: PageMetaProps) {
  const structuredData = jsonLd
    ? JSON.stringify({
        '@context': 'https://schema.org',
        '@graph': Array.isArray(jsonLd) ? jsonLd : [jsonLd],
      })
    : ''

  useEffect(() => {
    const canonical = absoluteUrl(path)
    document.title = title
    upsertMeta('name', 'description', description)
    upsertMeta('name', 'robots', index ? 'index, follow' : 'noindex, follow')
    upsertCanonical(canonical)
    upsertMeta('property', 'og:title', title)
    upsertMeta('property', 'og:description', description)
    upsertMeta('property', 'og:url', canonical)
    upsertMeta('property', 'og:type', 'website')
    upsertMeta('property', 'og:site_name', 'Front Row')
    upsertMeta('property', 'og:locale', 'en_IN')
    upsertMeta('name', 'twitter:card', 'summary')
    upsertMeta('name', 'twitter:title', title)
    upsertMeta('name', 'twitter:description', description)

    document.getElementById('page-structured-data')?.remove()
    if (structuredData) {
      const script = document.createElement('script')
      script.id = 'page-structured-data'
      script.type = 'application/ld+json'
      script.text = structuredData
      document.head.appendChild(script)
    }
  }, [description, index, path, structuredData, title])

  return null
}

export function organizationSchema() {
  return {
    '@type': 'Organization',
    name: 'Front Row',
    url: absoluteUrl('/'),
    description: 'Front Row is a ticket desk for concerts, theatre, sports, and conferences.',
  }
}

export function websiteSchema() {
  return {
    '@type': 'WebSite',
    name: 'Front Row',
    url: absoluteUrl('/'),
    description: 'Browse upcoming events and book tickets with a Front Row account.',
  }
}

export function breadcrumbSchema(items: { name: string; path: string }[]) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: absoluteUrl(item.path),
    })),
  }
}

export function PageFallback({ children = 'Loading page…' }: { children?: ReactNode }) {
  return <p className="text-muted">{children}</p>
}
