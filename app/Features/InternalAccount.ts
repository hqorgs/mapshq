/**
 * `internal-account` (#113, #127): a team that is one of our own apps.
 *
 * Its traffic is metered like anyone's (the dashboards and the dogfood numbers
 * read it), but its plan never caps it and it is never invoiced for overage:
 * app/Billing/entitlements.ts gives it an unlimited allowance. Staff turn it on
 * team by team from /admin/flags; a share of customers can never be made
 * internal, so it takes no rollout.
 */
export default {
  name: 'internal-account',
  description: 'One of our own apps: metered as usual, but never capped by its plan or invoiced for overage.',
  rollout: false,
  resolve: (): boolean => false,
}
