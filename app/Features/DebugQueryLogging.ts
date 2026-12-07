/**
 * `debug-query-logging` (#102): log every `/v1` answer of one team with the
 * query as typed, for a support case the team asked for help with.
 *
 * Queries are personal data (#112), so this is never on by default and never
 * rolled out to a share of teams: staff decide it for one team from
 * /admin/flags, with the team's consent recorded as the reason and an end
 * date (at most `MAX_FLAG_DAYS` ahead), after which the team's lines go back
 * to the hash, length and shape every other line carries.
 */
export default {
  name: 'debug-query-logging',
  description: 'Log every request of this team with the full query, for a support case the team consented to. Set an end date.',
  rollout: false,
  resolve: (): boolean => false,
}
