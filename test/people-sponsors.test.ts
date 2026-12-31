import { describe, expect, it } from 'vitest';

import { EP, POD } from './helpers/deps.js';
import { fixture } from './helpers/fake-fetch.js';
import { session, text } from './helpers/session.js';

const open = session();
const W = { writeTools: true };
const HOSTS = `podcasts/${POD}/hosts`;
const GUESTS = `podcasts/${POD}/guests`;
const SPONSORS = `podcasts/${POD}/sponsors`;
const HOST = '9b1e2f3a-0000-4000-8000-000000000021';
const GUEST = 'f27a8b9c-0000-4000-8000-000000000022';
const SPONSOR = 'a1b2c3d4-0000-4000-8000-000000000031';
const CAMPAIGN = 'b2c3d4e5-0000-4000-8000-000000000032';
const PHOTO = 'https://s3.example.com/photo.jpg';

const refused = (code: string, status: number, message = 'Refused') => ({ status, body: { error: { message, code } } });

describe('people', () => {
  it.each([
    ['host', HOSTS, 'hosts', HOST],
    ['guest', GUESTS, 'guests', GUEST],
  ])('fireside_list_people reads the %s list with a Read Only key', async (role, path, name, token) => {
    const { call, requests } = await open([{ method: 'GET', path, body: fixture(name) }]);
    const result = await call('fireside_list_people', { podcast: POD, role, query: 'e' });
    expect(result.isError).toBeFalsy();
    expect(Object.fromEntries(requests[0]!.url.searchParams)).toEqual({ query: 'e', per_page: '25' });
    expect(result.structuredContent).toMatchObject({ people: [{ token }], pagination: { next: null } });
  });

  it('leaves email, bio and social accounts out of a list unless details are asked for', async () => {
    const { call } = await open([
      { method: 'GET', path: GUESTS, body: fixture('guests') },
      { method: 'GET', path: GUESTS, body: fixture('guests') },
    ]);
    const brief = await call('fireside_list_people', { podcast: POD, role: 'guest' });
    // Exact: any other field Fireside sends must stay out.
    expect((brief.structuredContent as { people: object[] }).people).toEqual([
      { token: GUEST, name: 'Sam Lee', url: null, visible: false, photo_url: null },
    ]);
    expect(text(brief)).not.toContain('sam@example.com');
    const full = await call('fireside_list_people', { podcast: POD, role: 'guest', details: true });
    expect(full.structuredContent).toMatchObject({ people: [{ email: 'sam@example.com', bio: null }] });
  });

  it('says whether a host is retired, and leaves it out for guests', async () => {
    const { call } = await open([
      { method: 'GET', path: HOSTS, body: fixture('hosts') },
      { method: 'GET', path: GUESTS, body: fixture('guests') },
    ]);
    const hosts = await call('fireside_list_people', { podcast: POD, role: 'host' });
    expect(hosts.structuredContent).toMatchObject({ people: [{ retired: false }] });
    const guests = await call('fireside_list_people', { podcast: POD, role: 'guest' });
    expect((guests.structuredContent as { people: object[] }).people[0]).not.toHaveProperty('retired');
  });

  it('fireside_add_person POSTs the given fields and returns the person', async () => {
    const { call, requests } = await open([{ method: 'POST', path: GUESTS, status: 201, body: fixture('guest') }], W);
    const result = await call('fireside_add_person', {
      podcast: POD,
      role: 'guest',
      name: 'Sam Lee',
      email: null,
      youtube_url: 'https://youtube.com/@samlee',
      photo_file_url: PHOTO,
    });
    expect(result.isError).toBeFalsy();
    expect(requests[0]!.body).toEqual({
      name: 'Sam Lee',
      email: null,
      youtube_url: 'https://youtube.com/@samlee',
      photo_file_url: PHOTO,
    });
    expect(result.structuredContent).toMatchObject({ person: { token: GUEST } });
  });

  it('returns only the fields sent besides the summary, so a change does not reveal a stored email', async () => {
    const summary = { token: GUEST, name: 'Sam Lee', url: null, visible: false, photo_url: null };
    const route = { method: 'PATCH', path: `${GUESTS}/${GUEST}`, body: fixture('guest') };
    const { call } = await open([route, route], W);
    const hidden = await call('fireside_update_person', { podcast: POD, role: 'guest', person: GUEST, visible: false });
    expect(hidden.structuredContent).toEqual({ person: summary });
    expect(text(hidden)).not.toContain('sam@example.com');
    const changed = await call('fireside_update_person', { podcast: POD, role: 'guest', person: GUEST, email: 'sam@example.com' });
    expect(changed.structuredContent).toEqual({ person: { ...summary, email: 'sam@example.com' } });
  });

  it('fireside_update_person PATCHes only the fields given', async () => {
    const { call, requests } = await open([{ method: 'PATCH', path: `${HOSTS}/${HOST}`, body: fixture('host') }], W);
    const result = await call('fireside_update_person', { podcast: POD, role: 'host', person: HOST, retired: true });
    expect(result.isError).toBeFalsy();
    expect(requests[0]!.body).toEqual({ retired: true });
    expect(result.structuredContent).toMatchObject({ person: { token: HOST } });
  });

  it('fireside_update_person refuses an empty change', async () => {
    const { call, requests } = await open([], W);
    const result = await call('fireside_update_person', { podcast: POD, role: 'host', person: HOST });
    expect(text(result)).toContain('Nothing to change');
    expect(requests).toHaveLength(0);
  });

  it.each([
    ['fireside_add_person', { name: 'Sam Lee' }],
    ['fireside_update_person', { person: GUEST }],
  ])('%s refuses to retire a guest before calling Fireside', async (tool, args) => {
    const { call, requests } = await open([], W);
    const result = await call(tool, { podcast: POD, role: 'guest', retired: true, ...args });
    expect(text(result)).toContain('Only hosts can be retired');
    expect(requests).toHaveLength(0);
  });

  it('refuses a person without a name before calling Fireside', async () => {
    const { call, requests } = await open([], W);
    const result = await call('fireside_add_person', { podcast: POD, role: 'host' });
    expect(result.isError).toBe(true);
    expect(requests).toHaveLength(0);
  });

  it('warns that an add with no answer may have been applied, and that the API cannot delete the copy', async () => {
    const { call } = await open([], W);
    const result = await call('fireside_add_person', { podcast: POD, role: 'guest', name: 'Sam Lee' });
    expect(text(result)).toContain("Check the podcast's hosts or guests with fireside_list_people");
    expect(text(result)).toContain('may add a second copy, which can be deleted only in the Fireside dashboard');
    expect(text(result)).not.toContain('episode');
  });

  it('says not to add the person again when only the photo failed', async () => {
    const { call } = await open(
      [
        {
          method: 'POST',
          path: GUESTS,
          status: 422,
          body: { ...refused('upload_failed', 422, 'photo.jpg could not be processed').body, ...(fixture('guest') as object) },
        },
      ],
      W,
    );
    const result = await call('fireside_add_person', { podcast: POD, role: 'guest', name: 'Sam Lee', photo_file_url: PHOTO });
    expect(text(result)).toContain(`Sam Lee (token ${GUEST}) was added with the other fields`);
    expect(text(result)).toContain('Do not repeat fireside_add_person');
    expect(text(result)).toContain('fireside_update_person');
  });

  it('says the other changes were saved when a photo fails on an update', async () => {
    const { call } = await open(
      [
        {
          method: 'PATCH',
          path: `${HOSTS}/${HOST}`,
          status: 422,
          body: { ...refused('upload_failed', 422).body, ...(fixture('host') as object) },
        },
      ],
      W,
    );
    const result = await call('fireside_update_person', { podcast: POD, role: 'host', person: HOST, photo_file_url: PHOTO });
    expect(text(result)).toContain('any other changes in the same call were saved');
    expect(text(result)).not.toContain('fireside_add_person');
  });

  it('explains plan_required for guests', async () => {
    const { call } = await open([{ method: 'POST', path: GUESTS, ...refused('plan_required', 403) }], W);
    const result = await call('fireside_add_person', { podcast: POD, role: 'guest', name: 'Sam Lee' });
    expect(text(result)).toContain('need a Fireside plan with guests');
  });

  it('explains podcast_inactive when a podcast on hiatus refuses a new host', async () => {
    const { call } = await open([{ method: 'POST', path: HOSTS, ...refused('podcast_inactive', 403) }], W);
    const result = await call('fireside_add_person', { podcast: POD, role: 'host', name: 'Sam Lee' });
    expect(text(result)).toContain('on hiatus');
    expect(text(result)).toContain('hosts, guests and sponsors cannot be changed');
  });

  it('points to fireside_list_people for an unknown person token', async () => {
    const { call } = await open([{ method: 'PATCH', path: `${GUESTS}/${GUEST}`, ...refused('not_found', 404) }], W);
    const result = await call('fireside_update_person', { podcast: POD, role: 'guest', person: GUEST, bio: 'New' });
    expect(text(result)).toContain("fireside_list_people the podcast's host and guest tokens");
  });
});

describe('sponsors', () => {
  it('fireside_list_sponsors returns sponsors with their campaigns, with a Read Only key', async () => {
    const { call, requests } = await open([{ method: 'GET', path: SPONSORS, body: fixture('sponsors') }]);
    const result = await call('fireside_list_sponsors', { podcast: POD });
    expect(result.isError).toBeFalsy();
    expect(requests[0]!.url.searchParams.get('per_page')).toBe('25');
    expect(result.structuredContent).toMatchObject({
      sponsors: [{ token: SPONSOR, campaigns: [{ token: CAMPAIGN, promo_code: 'EXAMPLE' }] }],
      pagination: { max_per_page: 50 },
    });
  });

  it('refuses a page of more than 50 sponsors, the most Fireside gives, before calling it', async () => {
    const { call, requests } = await open([]);
    const result = await call('fireside_list_sponsors', { podcast: POD, per_page: 51 });
    expect(result.isError).toBe(true);
    expect(requests).toHaveLength(0);
  });

  it('fireside_add_sponsor accepts an answer without campaigns', async () => {
    const { call, requests } = await open([{ method: 'POST', path: SPONSORS, status: 201, body: fixture('sponsor') }], W);
    const result = await call('fireside_add_sponsor', { podcast: POD, title: 'Example Backup', url: 'https://example.com' });
    expect(result.isError).toBeFalsy();
    expect(requests[0]!.body).toEqual({ title: 'Example Backup', url: 'https://example.com' });
    expect(result.structuredContent).toMatchObject({ sponsor: { token: SPONSOR } });
  });

  it('fireside_update_sponsor PATCHes only the fields given', async () => {
    const { call, requests } = await open([{ method: 'PATCH', path: `${SPONSORS}/${SPONSOR}`, body: fixture('sponsor') }], W);
    const result = await call('fireside_update_sponsor', { podcast: POD, sponsor: SPONSOR, visible: false });
    expect(result.isError).toBeFalsy();
    expect(requests[0]!.body).toEqual({ visible: false });
  });

  it('fireside_add_campaign POSTs under the sponsor', async () => {
    const path = `${SPONSORS}/${SPONSOR}/campaigns`;
    const { call, requests } = await open([{ method: 'POST', path, status: 201, body: fixture('campaign') }], W);
    const result = await call('fireside_add_campaign', {
      podcast: POD,
      sponsor: SPONSOR,
      title: 'Cloud Backup',
      promo_code: 'EXAMPLE',
    });
    expect(result.isError).toBeFalsy();
    expect(requests[0]!.body).toEqual({ title: 'Cloud Backup', promo_code: 'EXAMPLE' });
    expect(result.structuredContent).toMatchObject({ campaign: { token: CAMPAIGN } });
  });

  it('fireside_update_campaign PATCHes the campaign, and null clears a field', async () => {
    const path = `${SPONSORS}/${SPONSOR}/campaigns/${CAMPAIGN}`;
    const { call, requests } = await open([{ method: 'PATCH', path, body: fixture('campaign') }], W);
    const result = await call('fireside_update_campaign', { podcast: POD, sponsor: SPONSOR, campaign: CAMPAIGN, script: null });
    expect(result.isError).toBeFalsy();
    expect(requests[0]!.body).toEqual({ script: null });
  });

  it.each([
    ['fireside_update_sponsor', { sponsor: SPONSOR }],
    ['fireside_update_campaign', { sponsor: SPONSOR, campaign: CAMPAIGN }],
  ])('%s refuses an empty change', async (tool, args) => {
    const { call, requests } = await open([], W);
    const result = await call(tool, { podcast: POD, ...args });
    expect(text(result)).toContain('Nothing to change');
    expect(requests).toHaveLength(0);
  });

  it('explains plan_required for sponsors', async () => {
    const { call } = await open([{ method: 'POST', path: SPONSORS, ...refused('plan_required', 403) }], W);
    const result = await call('fireside_add_sponsor', { podcast: POD, title: 'Example Backup' });
    expect(text(result)).toContain('need a Fireside plan with sponsors');
  });

  it('points to fireside_list_sponsors when an add of a campaign has no answer', async () => {
    const { call } = await open([], W);
    const result = await call('fireside_add_campaign', { podcast: POD, sponsor: SPONSOR, title: 'Cloud Backup' });
    expect(text(result)).toContain("Check the podcast's sponsors and campaigns with fireside_list_sponsors");
    expect(text(result)).toContain('which can be deleted only in the Fireside dashboard');
  });

  it('says a change was saved when its answer cannot be read', async () => {
    const { call } = await open([{ method: 'POST', path: SPONSORS, status: 201, body: { data: { title: 'No token' } } }], W);
    const result = await call('fireside_add_sponsor', { podcast: POD, title: 'Example Backup' });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("The change was saved. Do not repeat the call; check the podcast's sponsors");
  });
});

it('does not mistake an episode path for a person or sponsor', async () => {
  const { call } = await open([], W);
  const result = await call('fireside_update_episode', { podcast: POD, episode: EP, title: 'New' });
  expect(text(result)).toContain('fireside_get_episode');
});
