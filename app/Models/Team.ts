import { defineModel, teamMembershipOwnership } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/**
 * The framework's Team, plus its own Stripe customer (`billable`), the record
 * of which terms of service the team accepted and when (#87), and whether it
 * is suspended (#74). These columns
 * are written only through `Team.forceUpdate` in app/Legal/terms.ts and
 * app/Support/suspension.ts: they are not fillable, so the teams API cannot
 * set them.
 */
export default defineModel({
  name: 'Team',
  table: 'teams',
  primaryKey: 'id',
  autoIncrement: true,

  // The owner column is the primary key: a caller may write the team they are
  // actually a member of, resolved by the same auth path every other
  // team-scoped model uses (stacksjs/stacks#2375).
  ownership: teamMembershipOwnership(),

  traits: {
    useUuid: true,
    useTimestamps: true,
    // The team is its own Stripe customer (`stripe_id`): its billing details,
    // invoices and portal are the team's, whichever member pays (#123).
    billable: true,
    useSearch: {
      displayable: ['id', 'name', 'description', 'memberCount', 'createdAt'],
      searchable: ['name', 'description'],
      sortable: ['name', 'createdAt', 'updatedAt', 'memberCount'],
      filterable: ['status'],
    },

    useSeeder: {
      count: 5,
    },

    // Read-only, as the framework's Team: membership scoping cannot tell a
    // viewer from an owner, so generated writes let any member rename or
    // delete the team. Its people are managed at /api/teams/{id}/... (#84).
    useApi: {
      uri: 'teams',
      routes: ['index', 'show'],
      middleware: ['auth'],
    },
  },

  hasMany: ['TeamMember', 'TeamInvitation'],

  attributes: {
    // Not unique (#71): every sign-up gets a personal team named after its
    // owner ("Ada's Team"), so a unique name refused the second person called
    // Ada. Teams are told apart by id and uuid; the name is only a label.
    name: {
      order: 1,
      fillable: true,
      validation: {
        rule: schema.string().required().min(2).max(100),
      },
      factory: faker => faker.company.name(),
    },

    description: {
      order: 2,
      fillable: true,
      validation: {
        rule: schema.string().max(500),
      },
      factory: faker => faker.company.catchPhrase(),
    },

    memberCount: {
      order: 3,
      fillable: false,
      default: 0,
      validation: {
        rule: schema.number().min(0),
      },
    },

    status: {
      order: 4,
      fillable: true,
      validation: {
        rule: schema.string(),
      },
      factory: faker => faker.helpers.arrayElement(['active', 'inactive']),
    },

    // The `legal.termsVersion` (config/mapshq.ts) the team last accepted.
    termsVersion: {
      order: 5,
      fillable: false,
      required: false,
      validation: {
        rule: schema.string().max(32),
      },
      factory: () => null,
    },

    termsAcceptedAt: {
      order: 6,
      fillable: false,
      required: false,
      validation: {
        rule: schema.timestamp(),
      },
      factory: () => null,
    },

    // Set while the team is suspended (#74): every key of every project is
    // refused with `team_suspended`. Written only by app/Support/suspension.ts.
    suspendedAt: {
      order: 7,
      fillable: false,
      required: false,
      validation: {
        rule: schema.timestamp(),
      },
      factory: () => null,
    },

    // Why, in words an API caller may read: it is the refusal's detail.
    suspensionReason: {
      order: 8,
      fillable: false,
      required: false,
      validation: {
        rule: schema.string().max(255),
      },
      factory: () => null,
    },

    // Whether owners and billing members get the early usage warning (80%,
    // `quota.noticeThresholds`) as well as the one at 100%, which cannot be
    // turned off (#81).
    usageWarnings: {
      order: 9,
      fillable: true,
      required: false,
      default: true,
      validation: {
        rule: schema.boolean(),
      },
      factory: () => true,
    },

    // Whether every member must sign in with a second factor - an authenticator
    // app or a passkey - before reaching key management (#72). Written only by
    // UpdateTeamSecurityAction, which checks the person turning it on has one.
    requireTwoFactor: {
      order: 10,
      fillable: false,
      required: false,
      default: false,
      validation: {
        rule: schema.boolean(),
      },
      factory: () => false,
    },

    // The project the dashboard opens on when none is chosen (#125): its keys
    // and usage come first. Written by UpdateTeamSettingsAction, which
    // checks the project is the team's own and not archived, and at sign-up
    // by app/Listeners/Projects/CreateDefaultProject.ts (#71); archiving it
    // clears this.
    defaultProjectId: {
      order: 11,
      fillable: false,
      required: false,
      validation: {
        rule: schema.number().min(1),
      },
      factory: () => null,
    },

    // Reseller / platform sub-account hierarchy (#203): one level only.
    parentTeamId: {
      order: 12,
      fillable: false,
      required: false,
      foreignKey: false,
      validation: {
        rule: schema.number().min(1),
      },
      factory: () => null,
    },

    // Customer monthly spend cap in USD cents (#202); null = uncapped.
    spendCapCents: {
      order: 13,
      fillable: false,
      required: false,
      validation: {
        rule: schema.number().min(0),
      },
      factory: () => null,
    },

    // What happens when spendCapCents is hit (#202): 'stop' refuses overage, 'notify' alerts only.
    capBehavior: {
      order: 14,
      fillable: false,
      required: false,
      default: 'stop',
      validation: {
        rule: schema.string().max(16),
      },
      factory: () => 'stop',
    },

    // JSON array of custom alert thresholds (e.g. `[{"type":"percent","value":50},{"type":"cents","value":5000}]`, #202).
    spendAlertThresholds: {
      order: 15,
      fillable: false,
      required: false,
      default: '[]',
      validation: {
        rule: schema.string().max(1000),
      },
      factory: () => '[]',
    },

    // Optional per-sub-account monthly request cap and RPS limit (#203).
    subaccountQuota: {
      order: 16,
      fillable: false,
      required: false,
      validation: {
        rule: schema.number().min(1),
      },
      factory: () => null,
    },

    subaccountRatePerSecond: {
      order: 17,
      fillable: false,
      required: false,
      validation: {
        rule: schema.number().min(1),
      },
      factory: () => null,
    },

    // When one of the team's keys first got an answer from `/v1` (#103): the
    // funnel's last step. Written once, by app/Analytics/first-request.ts.
    firstRequestAt: {
      order: 18,
      fillable: false,
      required: false,
      validation: {
        rule: schema.timestamp(),
      },
      factory: () => null,
    },
  },

  dashboard: {
    columns: ['name', 'memberCount', 'status', 'createdAt'],
    // The row of numbers above the list: teams, active ones, members.
    regions: { listTop: 'DataStatCards' },
    // A count of members is called what it counts.
    fields: {
      memberCount: { label: 'Members' },
      description: { input: 'longtext' },
    },
    highlight: true,
  },
} as const)
