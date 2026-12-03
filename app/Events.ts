import { defineEvents } from '@stacksjs/events'

declare module '@stacksjs/events' {
  interface AppEvents {
    /** A project's API key was replaced (#70); the old one works until `oldKeyValidUntil`. */
    'key:rotated': { projectId: number | undefined, previous: string | null, current: string | null, oldKeyValidUntil: string }
  }
}

/**
 * **Events Configuration**
 *
 * This configuration defines all of your events. Because Stacks is fully-typed, you may
 * hover any of the options below and the definitions will be provided. In case you
 * have any questions, feel free to reach out via Discord or GitHub Discussions.
 *
 * Both halves of every entry are checked. The key must be an event that exists -
 * declare your own on `AppEvents` in `@stacksjs/events` - and each listener must
 * name a file under `app/Listeners/` or `app/Actions/`, or one of the framework
 * defaults behind them.
 */
export default defineEvents({
  // eventName: ['Listener1', 'Listener2'] -> listeners resolve from ./app/Listeners/*, then ./app/Actions/*
  'user:registered': ['SendWelcomeEmail'],
  // A project's API key was rotated (#70); mail (#105) and customer webhooks (#86) listen.
  'key:rotated': [],
})
