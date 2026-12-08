/**
 * The home page's live demo (#115) counted as the `demo_query` product event
 * (#103): one event per typeahead session that starts on the demo key, so a
 * visitor typing an address counts once however many keystrokes it takes.
 * Nothing about the query is sent; the event carries no properties at all.
 */

import type { BillableUnit } from '../Search/Session'
import { trackProductEvent } from './events'

/** Count a suggest call's session when it started one on the demo key. Never waits for the send. */
export function noteDemoQuery(maps: { demo?: boolean } | undefined, unit: BillableUnit): void {
  if (maps?.demo && unit === 'session')
    void trackProductEvent('demo_query')
}
