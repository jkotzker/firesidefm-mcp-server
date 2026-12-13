import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import type { CampaignFields, SponsorFields } from '../fireside/client.js';
import { campaignSchema, paginationSchema, sponsorSchema } from '../fireside/schemas.js';
import { guarded, ok, pageArgs, pick, podcastArg, type ToolDeps } from './common.js';
import { ToolInputError } from './errors.js';

const PLAN = 'Needs a Fireside plan with sponsors.';
const NO_DELETE = 'can be deleted only in the Fireside dashboard';

const sponsorArg = z.string().trim().min(1).describe('The sponsor token, from fireside_list_sponsors.');
const url = z.url({ protocol: /^https?$/ }).nullable().optional();

const sponsorFields = {
  title: z.string().trim().min(1).describe("The sponsor's name."),
  url: url.describe("The sponsor's website: a full http or https URL. null clears it."),
  visible: z
    .boolean()
    .optional()
    .describe('false hides the sponsor: it stays on its episodes but is not offered for new ones in the dashboard.'),
};
const SPONSOR_KEYS = Object.keys(sponsorFields) as (keyof typeof sponsorFields)[];

const campaignFields = {
  title: z.string().trim().min(1).describe("The campaign's name."),
  url: url.describe('The address the read sends listeners to: a full http or https URL. null clears it.'),
  message: z.string().nullable().optional().describe("The sponsor's message. null clears it."),
  script: z.string().nullable().optional().describe('The script for the read. null clears it.'),
  promo_code: z.string().nullable().optional().describe('The promo code for listeners. null clears it.'),
};
const CAMPAIGN_KEYS = Object.keys(campaignFields) as (keyof typeof campaignFields)[];

const listOutput = z.object({ sponsors: z.array(sponsorSchema), pagination: paginationSchema });
const sponsorOutput = z.object({ sponsor: sponsorSchema });
const campaignOutput = z.object({ campaign: campaignSchema });

export function registerSponsorTools(server: McpServer, { client, resolver }: ToolDeps, write: boolean): void {
  server.registerTool(
    'fireside_list_sponsors',
    {
      title: 'List sponsors',
      description:
        "List a podcast's sponsors, each with its campaigns. A campaign is one read a sponsor buys; its token goes in " +
        'sponsorships on fireside_create_episode and fireside_update_episode. Needs the owner, manager, or ' +
        'producer role.',
      inputSchema: z.strictObject({ podcast: podcastArg(resolver), ...pageArgs(50, 25) }),
      outputSchema: listOutput,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    (args, ctx) =>
      guarded(async () => {
        const podcast = await resolver.podcast(args.podcast, ctx.mcpReq.signal);
        const res = await client.listSponsors(podcast, pick(args, 'page', 'per_page'), ctx.mcpReq.signal);
        return ok({ sponsors: res.data, pagination: res.pagination });
      }),
  );
  if (!write) return;

  server.registerTool(
    'fireside_add_sponsor',
    {
      title: 'Add sponsor',
      description:
        "Add a sponsor to a podcast. Check fireside_list_sponsors first, so it isn't added twice: sponsors " +
        `${NO_DELETE}. To use it on an episode, add a campaign with fireside_add_campaign. ${PLAN}`,
      inputSchema: z.strictObject({ podcast: podcastArg(resolver), ...sponsorFields }),
      outputSchema: sponsorOutput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    (args, ctx) =>
      guarded(async () => {
        const podcast = await resolver.podcast(args.podcast, ctx.mcpReq.signal);
        const fields: SponsorFields = pick(args, ...SPONSOR_KEYS);
        return ok({ sponsor: (await client.createSponsor(podcast, fields, ctx.mcpReq.signal)).data });
      }),
  );

  server.registerTool(
    'fireside_update_sponsor',
    {
      title: 'Update sponsor',
      description: `Change a sponsor's title, url or visibility, leaving the rest alone. ${PLAN}`,
      inputSchema: z.strictObject({
        podcast: podcastArg(resolver),
        sponsor: sponsorArg,
        ...sponsorFields,
        title: sponsorFields.title.optional(),
      }),
      outputSchema: sponsorOutput,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    (args, ctx) =>
      guarded(async () => {
        const changes: SponsorFields = pick(args, ...SPONSOR_KEYS);
        if (Object.keys(changes).length === 0) {
          throw new ToolInputError(`Nothing to change: pass at least one of ${SPONSOR_KEYS.join(', ')}.`);
        }
        const podcast = await resolver.podcast(args.podcast, ctx.mcpReq.signal);
        const res = await client.updateSponsor(podcast, args.sponsor, changes, ctx.mcpReq.signal);
        return ok({ sponsor: res.data });
      }),
  );

  server.registerTool(
    'fireside_add_campaign',
    {
      title: 'Add sponsor campaign',
      description:
        'Add a campaign, one read a sponsor buys, to a sponsor. This does not put it on an episode; pass the ' +
        `campaign's token in sponsorships to fireside_update_episode for that. Campaigns ${NO_DELETE}. ${PLAN}`,
      inputSchema: z.strictObject({ podcast: podcastArg(resolver), sponsor: sponsorArg, ...campaignFields }),
      outputSchema: campaignOutput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    (args, ctx) =>
      guarded(async () => {
        const podcast = await resolver.podcast(args.podcast, ctx.mcpReq.signal);
        const fields: CampaignFields = pick(args, ...CAMPAIGN_KEYS);
        return ok({ campaign: (await client.createCampaign(podcast, args.sponsor, fields, ctx.mcpReq.signal)).data });
      }),
  );

  server.registerTool(
    'fireside_update_campaign',
    {
      title: 'Update sponsor campaign',
      description:
        "Change a campaign's title, url, message, script or promo code, leaving the rest alone. The change shows on " +
        `every episode that carries the campaign, published ones included. ${PLAN}`,
      inputSchema: z.strictObject({
        podcast: podcastArg(resolver),
        sponsor: sponsorArg,
        campaign: z.string().trim().min(1).describe('The campaign token, from fireside_list_sponsors.'),
        ...campaignFields,
        title: campaignFields.title.optional(),
      }),
      outputSchema: campaignOutput,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    (args, ctx) =>
      guarded(async () => {
        const changes: CampaignFields = pick(args, ...CAMPAIGN_KEYS);
        if (Object.keys(changes).length === 0) {
          throw new ToolInputError(`Nothing to change: pass at least one of ${CAMPAIGN_KEYS.join(', ')}.`);
        }
        const podcast = await resolver.podcast(args.podcast, ctx.mcpReq.signal);
        const res = await client.updateCampaign(podcast, args.sponsor, args.campaign, changes, ctx.mcpReq.signal);
        return ok({ campaign: res.data });
      }),
  );
}
