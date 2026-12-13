import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import type { PersonFields, Role } from '../fireside/client.js';
import { paginationSchema, type Person, personSchema } from '../fireside/schemas.js';
import { guarded, ok, pageArgs, pick, podcastArg, type ToolDeps } from './common.js';
import { ToolInputError } from './errors.js';

const LIVE =
  "Changes to a visible person can appear on the podcast's website and in its feed right away. The result shows the " +
  'fields that were sent, and not other contact details.';

const roleArg = z.enum(['host', 'guest']).describe('host or guest. The two are separate lists in Fireside.');

const url = z.url({ protocol: /^https?$/ }).nullable().optional();
const account = z.string().trim().min(1).nullable().optional().describe('A username or profile URL. null clears it.');
const profile = url.describe('A full http or https profile URL. null clears it.');

const personFields = {
  name: z.string().trim().min(1).describe("The person's name, as listeners see it."),
  bio: z.string().nullable().optional().describe("Shown on the podcast's website. null clears it."),
  email: z.string().trim().min(1).nullable().optional().describe('Not shown to listeners. null clears it.'),
  url: url.describe('Their website: a full http or https URL. null clears it.'),
  twitter: account,
  instagram: account,
  facebook: account,
  linkedin: account,
  bluesky: account,
  threads: account,
  tiktok: account,
  youtube_url: profile,
  mastodon_url: profile,
  twitch_url: profile,
  substack_url: profile,
  visible: z
    .boolean()
    .optional()
    .describe("Whether listeners see this person on the podcast's website and in its feed. New people are visible."),
  retired: z
    .boolean()
    .optional()
    .describe('Hosts only. A retired host stays on past episodes but does not start on new ones.'),
  photo_file_url: z
    .string()
    .min(1)
    .optional()
    .describe('A photo, cropped to a square: a file_url from fireside_upload_file with image_kind photo.'),
};
const FIELD_KEYS = Object.keys(personFields) as (keyof typeof personFields)[];

const listOutput = z.object({ people: z.array(personSchema), pagination: paginationSchema });
const itemOutput = z.object({ person: personSchema });

export function registerPeopleTools(server: McpServer, { client, resolver }: ToolDeps, write: boolean): void {
  server.registerTool(
    'fireside_list_people',
    {
      title: 'List hosts or guests',
      description:
        "List a podcast's hosts (in the order the podcast shows them) or guests (alphabetical), each with the token " +
        'that fireside_create_episode and fireside_update_episode take in host_tokens and guest_tokens. Email ' +
        'addresses, bios and social accounts are left out unless details is set; listeners never see the email ' +
        'addresses. Needs the owner, manager, or producer role.',
      inputSchema: z.strictObject({
        podcast: podcastArg(resolver),
        role: roleArg,
        query: z.string().trim().min(1).optional().describe('Find people by part of their name.'),
        details: z
          .boolean()
          .optional()
          .describe('Also return email, bio, social accounts and dates. Set it only when they are needed.'),
        ...pageArgs(100, 25),
      }),
      outputSchema: listOutput,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    (args, ctx) =>
      guarded(async () => {
        const podcast = await resolver.podcast(args.podcast, ctx.mcpReq.signal);
        const query = pick(args, 'query', 'page', 'per_page');
        const res = await client.listPeople(podcast, args.role, query, ctx.mcpReq.signal);
        return ok({
          people: args.details === true ? res.data : res.data.map(personSummary),
          pagination: res.pagination,
        });
      }),
  );
  if (!write) return;

  server.registerTool(
    'fireside_add_person',
    {
      title: 'Add host or guest',
      description:
        "Add a host or guest to a podcast. Search with fireside_list_people first, so they aren't added twice: " +
        'people can be deleted only in the Fireside dashboard. This does not put them on an episode; pass the token ' +
        `to fireside_update_episode for that. ${LIVE} Guests need a Fireside plan with guests.`,
      inputSchema: z.strictObject({ podcast: podcastArg(resolver), role: roleArg, ...personFields }),
      outputSchema: itemOutput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    (args, ctx) =>
      guarded(async () => {
        refuseRetiredGuest(args.role, args.retired);
        const podcast = await resolver.podcast(args.podcast, ctx.mcpReq.signal);
        const fields: PersonFields = pick(args, ...FIELD_KEYS);
        const res = await client.createPerson(podcast, args.role, fields, ctx.mcpReq.signal);
        return ok({ person: writtenPerson(res.data, fields) });
      }),
  );

  server.registerTool(
    'fireside_update_person',
    {
      title: 'Update host or guest',
      description:
        "Change a host's or guest's details, leaving other fields alone. The change is to the person, not to one " +
        `episode, so it can show on every episode they are on. ${LIVE}`,
      inputSchema: z.strictObject({
        podcast: podcastArg(resolver),
        role: roleArg,
        person: z.string().trim().min(1).describe('The host or guest token, from fireside_list_people.'),
        ...personFields,
        name: personFields.name.optional(),
      }),
      outputSchema: itemOutput,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    (args, ctx) =>
      guarded(async () => {
        refuseRetiredGuest(args.role, args.retired);
        const changes: PersonFields = pick(args, ...FIELD_KEYS);
        if (Object.keys(changes).length === 0) {
          throw new ToolInputError(`Nothing to change: pass at least one of ${FIELD_KEYS.join(', ')}.`);
        }
        const podcast = await resolver.podcast(args.podcast, ctx.mcpReq.signal);
        const res = await client.updatePerson(podcast, args.role, args.person, changes, ctx.mcpReq.signal);
        return ok({ person: writtenPerson(res.data, changes) });
      }),
  );
}

/** Enough to recognise someone and put them on an episode, without contact details nobody asked for. */
function personSummary(p: Person): Person {
  return {
    token: p.token,
    name: p.name,
    url: p.url,
    visible: p.visible,
    photo_url: p.photo_url,
    ...(p.retired === undefined ? {} : { retired: p.retired }),
  };
}

/** The summary plus the fields that were sent: a change such as hiding a guest must not reveal a stored email. */
function writtenPerson(p: Person, sent: PersonFields): Person {
  const { photo_file_url: _, ...fields } = sent;
  return { ...personSummary(p), ...pick(p, ...(Object.keys(fields) as (keyof typeof fields)[])) };
}

function refuseRetiredGuest(role: Role, retired: boolean | undefined): void {
  if (role === 'guest' && retired !== undefined) {
    throw new ToolInputError('Only hosts can be retired. Leave out retired for a guest; visible: false hides one.');
  }
}
