import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import Team from '../Models/Team'
import { evaluateTeamSpend } from '../Support/Enterprise/spend'

/** Periodically evaluate customer spend caps and custom alert thresholds (#202). */
export async function evaluateAllTeamSpend(): Promise<{ evaluated: number, capped: number, alerted: number }> {
  const teams = await Team.all()
  let evaluated = 0
  let capped = 0
  let alerted = 0
  for (const team of teams) {
    if (team.spendCapCents === null || team.spendCapCents === undefined) continue
    const snap = await evaluateTeamSpend(Number(team.id))
    evaluated++
    if (snap.capReached) capped++
    if (snap.triggeredThresholds.length > 0) alerted++
  }
  log.info(`[spend] evaluated ${evaluated} capped team(s): ${capped} at cap, ${alerted} triggered alerts`)
  return { evaluated, capped, alerted }
}

export default new Job({
  name: 'EvaluateSpendJob',
  description: 'Evaluate customer monthly spend caps and custom alert thresholds (#202)',
  queue: 'default',
  tries: 1,
  async handle() {
    return await evaluateAllTeamSpend()
  },
})
