/**
 * The links the shell components share (#114): the marketing header, the
 * site footer, and the dashboard and admin sidebars. Pages that do not exist
 * yet are listed so the shell is complete; each lands with its own issue.
 */
export interface NavLink {
  label: string
  href: string
  icon?: string
  external?: boolean
}

export interface NavGroup {
  label: string
  links: NavLink[]
}

export const marketingLinks: NavLink[] = [
  { label: 'Docs', href: '/docs' },
  { label: 'Pricing', href: '/pricing' },
  { label: 'Coverage', href: '/coverage' },
  { label: 'Changelog', href: '/changelog' },
]

export const footerGroups: NavGroup[] = [
  {
    label: 'Product',
    links: [
      { label: 'Pricing', href: '/pricing' },
      { label: 'Coverage', href: '/coverage' },
      { label: 'Changelog', href: '/changelog' },
      { label: 'Status', href: 'https://status.mapshq.org', external: true },
    ],
  },
  {
    label: 'Developers',
    links: [
      { label: 'Docs', href: '/docs' },
      { label: 'API reference', href: '/docs/api' },
      { label: 'Data sources', href: '/attributions' },
    ],
  },
  {
    label: 'Legal',
    links: [
      { label: 'Terms of service', href: '/legal/terms' },
      { label: 'Privacy policy', href: '/legal/privacy' },
      { label: 'Data processing addendum', href: '/legal/dpa' },
      { label: 'Acceptable use', href: '/legal/acceptable-use' },
      { label: 'Subprocessors', href: '/legal/subprocessors' },
    ],
  },
]

export const dashboardGroups: NavGroup[] = [
  {
    label: 'Project',
    links: [
      { label: 'Overview', href: '/dashboard', icon: 'i-hugeicons-dashboard-square-01' },
      { label: 'API keys', href: '/dashboard/keys', icon: 'i-hugeicons-key-01' },
      { label: 'Usage', href: '/dashboard/usage', icon: 'i-hugeicons-chart-line-data-01' },
      { label: 'Playground', href: '/dashboard/playground', icon: 'i-hugeicons-search-01' },
    ],
  },
  {
    label: 'Team',
    links: [
      { label: 'Members', href: '/dashboard/members', icon: 'i-hugeicons-user-group' },
      { label: 'Billing', href: '/dashboard/billing', icon: 'i-hugeicons-credit-card' },
      { label: 'Audit log', href: '/dashboard/audit', icon: 'i-hugeicons-file-validation' },
      { label: 'Settings', href: '/dashboard/settings', icon: 'i-hugeicons-settings-02' },
    ],
  },
]

export const adminGroups: NavGroup[] = [
  {
    label: 'Operations',
    links: [
      { label: 'Overview', href: '/admin', icon: 'i-hugeicons-dashboard-square-01' },
      { label: 'Releases', href: '/admin/releases', icon: 'i-hugeicons-package' },
      { label: 'Data sources', href: '/admin/sources', icon: 'i-hugeicons-database-01' },
      { label: 'Coverage', href: '/admin/coverage', icon: 'i-hugeicons-maps' },
    ],
  },
  {
    label: 'Customers',
    links: [
      { label: 'Teams', href: '/admin/teams', icon: 'i-hugeicons-user-group' },
      { label: 'Abuse', href: '/admin/abuse', icon: 'i-hugeicons-shield-01' },
    ],
  },
]

export const docsGroups: NavGroup[] = [
  {
    label: 'Getting started',
    links: [
      { label: 'Introduction', href: '/docs' },
      { label: 'Quickstart', href: '/docs/quickstart' },
      { label: 'Authentication', href: '/docs/authentication' },
    ],
  },
  {
    label: 'API',
    links: [
      { label: 'Suggest and retrieve', href: '/docs/api/suggest' },
      { label: 'Search and reverse', href: '/docs/api/search' },
      { label: 'Errors', href: '/docs/api/errors' },
      { label: 'Attribution', href: '/docs/attribution' },
    ],
  },
]
