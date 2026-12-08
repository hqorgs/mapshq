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
      { label: 'Blog', href: '/blog' },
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
      { label: 'Security', href: '/security' },
      { label: 'Service level agreement', href: '/legal/sla' },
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
      { label: 'Projects', href: '/dashboard/projects', icon: 'i-hugeicons-folder-01' },
      { label: 'API keys', href: '/dashboard/keys', icon: 'i-hugeicons-key-01' },
      { label: 'Usage', href: '/dashboard/usage', icon: 'i-hugeicons-chart-line-data-01' },
      { label: 'Batches', href: '/dashboard/batches', icon: 'i-hugeicons-layers-01' },
      { label: 'Playground', href: '/dashboard/playground', icon: 'i-hugeicons-search-01' },
    ],
  },
  {
    label: 'Platform',
    links: [
      { label: 'Map styles', href: '/dashboard/styles', icon: 'i-hugeicons-maps' },
      { label: 'Overlays', href: '/dashboard/overlays', icon: 'i-hugeicons-location-01' },
      { label: 'Datasets & geofences', href: '/dashboard/datasets', icon: 'i-hugeicons-database-01' },
      { label: 'Extracts', href: '/dashboard/extracts', icon: 'i-hugeicons-download-01' },
      { label: 'Exports', href: '/dashboard/exports', icon: 'i-hugeicons-file-export' },
    ],
  },
  {
    label: 'Team',
    links: [
      { label: 'Members', href: '/dashboard/members', icon: 'i-hugeicons-user-group' },
      { label: 'Billing', href: '/dashboard/billing', icon: 'i-hugeicons-credit-card' },
      { label: 'Enterprise', href: '/dashboard/enterprise', icon: 'i-hugeicons-shield-01' },
      { label: 'Webhooks', href: '/dashboard/webhooks', icon: 'i-hugeicons-webhook' },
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
      { label: 'Builds', href: '/admin/builds', icon: 'i-hugeicons-package' },
      { label: 'Data sources', href: '/admin/sources', icon: 'i-hugeicons-database-01' },
      { label: 'Coverage', href: '/admin/coverage', icon: 'i-hugeicons-maps' },
      { label: 'Tiles & instances', href: '/admin/tiles', icon: 'i-hugeicons-server-stack-01' },
      { label: 'Corrections', href: '/admin/corrections', icon: 'i-hugeicons-edit-02' },
    ],
  },
  {
    label: 'Customers',
    links: [
      { label: 'Customers', href: '/admin/customers', icon: 'i-hugeicons-user-group' },
      { label: 'Feature flags', href: '/admin/flags', icon: 'i-hugeicons-flag-02' },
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
