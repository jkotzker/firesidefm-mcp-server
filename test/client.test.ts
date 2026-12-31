import { describe, expect, it } from 'vitest';

import { FiresideClient } from '../src/fireside/client.js';
import { FiresideApiError, FiresideResponseShapeError } from '../src/fireside/errors.js';
import { describeError } from '../src/tools/errors.js';
import { fakeFetch, fixture, type Route } from './helpers/fake-fetch.js';

const TOKEN = `fire_${'a'.repeat(64)}`;
const POD = '550e8400-e29b-41d4-a716-446655440000';
const EP = '6a20c700-51d3-4c0a-abe7-da88d972a27c';

function client(routes: Route[], extra: { sleeps?: number[] } = {}) {
  const fake = fakeFetch(routes);
  const sleeps = extra.sleeps ?? [];
  const c = new FiresideClient({
    token: TOKEN,
    fetch: fake.fetch,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  return { c, requests: fake.requests, sleeps };
}

describe('FiresideClient reads', () => {
  it('sends the bearer token, JSON accept header and a user agent', async () => {
    const { c, requests } = client([{ method: 'GET', path: 'me', body: fixture('me') }]);
    const me = await c.getMe();
    expect(me.data.api_token.access).toBe('read_only');
    expect(requests[0]!.headers.get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(requests[0]!.headers.get('accept')).toBe('application/json');
    expect(requests[0]!.headers.get('user-agent')).toMatch(/^firesidefm-mcp-server\//);
    expect(requests[0]!.body).toBeUndefined();
  });

  it('lists podcasts with pagination parameters', async () => {
    const { c, requests } = client([{ method: 'GET', path: 'podcasts', body: fixture('podcasts') }]);
    const res = await c.listPodcasts({ page: 2, per_page: 10 });
    expect(res.data[0]!.token).toBe(POD);
    expect(res.pagination.next).toBe(2);
    expect(requests[0]!.url.searchParams.get('page')).toBe('2');
    expect(requests[0]!.url.searchParams.get('per_page')).toBe('10');
  });

  it('omits unset query parameters', async () => {
    const { c, requests } = client([{ method: 'GET', path: `podcasts/${POD}/episodes`, body: fixture('episodes') }]);
    await c.listEpisodes(POD);
    expect([...requests[0]!.url.searchParams.keys()]).toEqual([]);
  });

  it('gets a podcast including total_downloads', async () => {
    const { c } = client([{ method: 'GET', path: `podcasts/${POD}`, body: fixture('podcast') }]);
    expect((await c.getPodcast(POD)).data.total_downloads).toBe(50000);
  });

  it('lists episodes filtered by status', async () => {
    const { c, requests } = client([{ method: 'GET', path: `podcasts/${POD}/episodes`, body: fixture('episodes') }]);
    const res = await c.listEpisodes(POD, { status: 'draft', per_page: 5 });
    expect(res.data[0]!.hosts[0]!.name).toBe('Jane Doe');
    expect(requests[0]!.url.searchParams.get('status')).toBe('draft');
  });

  it('gets an episode with its description', async () => {
    const { c } = client([{ method: 'GET', path: `podcasts/${POD}/episodes/${EP}`, body: fixture('episode') }]);
    expect((await c.getEpisode(POD, EP)).data.description).toContain('Markdown');
  });

  it('gets episode metrics and monthly downloads', async () => {
    const { c } = client([
      { method: 'GET', path: `podcasts/${POD}/metrics/episodes`, body: fixture('episode-metrics') },
      { method: 'GET', path: `podcasts/${POD}/metrics/downloads`, body: fixture('monthly-downloads') },
    ]);
    expect((await c.getEpisodeMetrics(POD)).data[0]!.downloads.total).toBe(5000);
    const monthly = await c.getMonthlyDownloads(POD);
    expect(monthly.meta.total_downloads).toBe(50000);
    expect(monthly.data[0]).toEqual({ date: '2026-03-01', value: 1500 });
  });

  it('gets daily downloads for a podcast or one episode', async () => {
    const { c, requests } = client([
      { method: 'GET', path: `podcasts/${POD}/metrics/daily`, body: fixture('daily-downloads') },
      { method: 'GET', path: `podcasts/${POD}/episodes/${EP}/metrics/daily`, body: fixture('daily-downloads') },
    ]);
    const podcast = await c.getDailyDownloads(POD, undefined);
    expect(podcast.meta.total).toBe(220);
    expect(podcast.data[0]).toEqual({ day: '2026-10-01', downloads: 120, spotify: 15, total: 135 });
    expect([...requests[0]!.url.searchParams.keys()]).toEqual([]);

    await c.getDailyDownloads(POD, EP, { start_date: '2026-09-01', end_date: '2026-09-30' });
    expect(requests[1]!.url.searchParams.get('start_date')).toBe('2026-09-01');
    expect(requests[1]!.url.searchParams.get('end_date')).toBe('2026-09-30');
  });

  it('URL-encodes path segments', async () => {
    const { c, requests } = client([{ method: 'GET', path: 'podcasts/a%2Fb', body: fixture('podcast') }]);
    await c.getPodcast('a/b');
    expect(requests[0]!.url.pathname).toBe('/api/v1/podcasts/a%2Fb');
  });

  it('passes through fields the docs do not list yet', async () => {
    const body = fixture('podcast') as { data: Record<string, unknown> };
    body.data.brand_new_field = 'hello';
    const { c } = client([{ method: 'GET', path: `podcasts/${POD}`, body }]);
    expect((await c.getPodcast(POD)).data).toHaveProperty('brand_new_field', 'hello');
  });
});

describe('FiresideClient writes', () => {
  it('creates an episode with a JSON body', async () => {
    const { c, requests } = client([
      { method: 'POST', path: `podcasts/${POD}/episodes`, status: 201, body: fixture('episode') },
    ]);
    await c.createEpisode(POD, { title: 'Hello', season: 1, episode_type: 'bonus' });
    expect(requests[0]!.headers.get('content-type')).toBe('application/json');
    expect(requests[0]!.body).toEqual({ title: 'Hello', season: 1, episode_type: 'bonus' });
  });

  it('updates an episode with PATCH and only the given fields', async () => {
    const { c, requests } = client([{ method: 'PATCH', path: `podcasts/${POD}/episodes/${EP}`, body: fixture('episode') }]);
    await c.updateEpisode(POD, EP, { subtitle: null });
    expect(requests[0]!.body).toEqual({ subtitle: null });
  });

  it('publishes with schedule and visibility', async () => {
    const { c, requests } = client([
      { method: 'POST', path: `podcasts/${POD}/episodes/${EP}/publish`, body: fixture('episode') },
    ]);
    await c.publishEpisode(POD, EP, { published_at: '2026-10-12T09:00:00-04:00', visibility: 'unlisted' });
    expect(requests[0]!.body).toEqual({ published_at: '2026-10-12T09:00:00-04:00', visibility: 'unlisted' });
  });

  it('unpublishes with no body', async () => {
    const { c, requests } = client([
      { method: 'POST', path: `podcasts/${POD}/episodes/${EP}/unpublish`, body: fixture('episode') },
    ]);
    await c.unpublishEpisode(POD, EP);
    expect(requests[0]!.body).toBeUndefined();
  });
});

describe('FiresideClient errors', () => {
  it.each([
    [401, 'error-unauthorized', 'unauthorized'],
    [403, 'error-write-access', 'write_access_required'],
    [422, 'error-validation', 'validation_failed'],
  ])('maps HTTP %i to a FiresideApiError with its code', async (status, name, code) => {
    const { c } = client([{ method: 'POST', path: `podcasts/${POD}/episodes`, status, body: fixture(name) }]);
    const error = await c.createEpisode(POD, { title: 'x' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(FiresideApiError);
    expect((error as FiresideApiError).details).toMatchObject({ status, code, method: 'POST' });
  });

  it('keeps an Update Podcast upload_failed from passing the podcast off as a saved episode', async () => {
    const podcast = (fixture('podcast') as { data: unknown }).data;
    const { c } = client([
      {
        method: 'PATCH',
        path: `podcasts/${POD}`,
        status: 422,
        body: { error: { message: 'cover could not be processed', code: 'upload_failed' }, data: podcast },
      },
    ]);
    const error = await c.updatePodcast(POD, { cover_file_url: 'https://x.test/c' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(FiresideApiError);
    expect((error as FiresideApiError).details.code).toBe('upload_failed');
    expect((error as FiresideApiError).details.savedEpisode).toBeUndefined();
  });

  it('carries per-field validation messages', async () => {
    const { c } = client([{ method: 'POST', path: `podcasts/${POD}/episodes`, status: 422, body: fixture('error-validation') }]);
    const error = (await c.createEpisode(POD, { slug: 'taken' }).catch((e: unknown) => e)) as FiresideApiError;
    expect(error.message).toBe('slug has already been taken');
    expect(error.details.fields).toEqual({ slug: ['has already been taken'] });
  });

  it('handles a plain-text error body', async () => {
    const { c } = client([
      { method: 'GET', path: 'me', status: 502, body: 'Bad Gateway', headers: { 'Content-Type': 'text/plain' } },
    ]);
    const error = (await c.getMe().catch((e: unknown) => e)) as FiresideApiError;
    expect(error.details.status).toBe(502);
    expect(error.message).toBe('Bad Gateway');
    expect(describeError(error).match(/HTTP 502/g)).toHaveLength(1);
  });

  it('summarises a web page returned instead of a JSON error, by Content-Type or by its markup', async () => {
    const page = '<!DOCTYPE html>\n<html><head><title>Page Not Found | Example</title></head><body>…</body></html>';
    const { c } = client([
      { method: 'GET', path: 'me', status: 404, body: page, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
      { method: 'GET', path: 'me', status: 502, body: '<html>Bad Gateway</html>' },
    ]);
    const notFound = (await c.getMe().catch((e: unknown) => e)) as FiresideApiError;
    expect(notFound.message).toBe('Fireside returned a web page ("Page Not Found | Example") instead of a JSON error.');
    expect(describeError(notFound)).not.toContain('<');
    const gateway = (await c.getMe().catch((e: unknown) => e)) as FiresideApiError;
    expect(gateway.message).toBe('Fireside returned a web page instead of a JSON error.');
  });

  it('mentions a Read Only key for a 403 without a code', async () => {
    const { c } = client([{ method: 'POST', path: `podcasts/${POD}/episodes`, status: 403, body: { error: { message: 'Forbidden' } } }]);
    const text = describeError(await c.createEpisode(POD, { title: 'x' }).catch((e: unknown) => e));
    expect(text).toContain('or the API key is Read Only');
    expect(text).toContain('or the podcast is on hiatus');
    expect(text).toContain('restart the server');
  });

  it('keeps the body of a JSON error in an undocumented shape', async () => {
    const { c } = client([{ method: 'POST', path: `podcasts/${POD}/episodes`, status: 400, body: { errors: ['title is weird'] } }]);
    const error = (await c.createEpisode(POD, { title: 'x' }).catch((e: unknown) => e)) as FiresideApiError;
    expect(error.message).toContain('title is weird');
  });

  it('accepts field errors that are not lists of strings', async () => {
    const body = { error: { message: 'Invalid', code: 'validation_failed', fields: { season: 'must be a number' } } };
    const { c } = client([{ method: 'POST', path: `podcasts/${POD}/episodes`, status: 422, body }]);
    const error = (await c.createEpisode(POD, { title: 'x' }).catch((e: unknown) => e)) as FiresideApiError;
    expect(error.details).toMatchObject({ code: 'validation_failed', fields: { season: 'must be a number' } });
  });

  it('times out a request Fireside never answers', async () => {
    const c = new FiresideClient({
      token: TOKEN,
      requestTimeoutMs: 50,
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))),
    });
    const error = (await c.getMe().catch((e: unknown) => e)) as FiresideApiError;
    expect(error).toBeInstanceOf(FiresideApiError);
    expect(error.message).toContain('did not respond within 0.05 seconds');
  });

  it('wraps network failures', async () => {
    const c = new FiresideClient({
      token: TOKEN,
      fetch: async () => {
        throw new TypeError('fetch failed');
      },
    });
    const error = (await c.getMe().catch((e: unknown) => e)) as FiresideApiError;
    expect(error).toBeInstanceOf(FiresideApiError);
    expect(error.details.status).toBeUndefined();
    expect(error.message).toContain('Could not reach Fireside');
  });

  it('reports a response that does not match the documented shape', async () => {
    const { c } = client([{ method: 'GET', path: 'me', body: { data: { name: 'x' } } }]);
    await expect(c.getMe()).rejects.toBeInstanceOf(FiresideResponseShapeError);
  });
});

describe('FiresideClient rate limiting', () => {
  const limited: Route = {
    method: 'GET',
    path: 'me',
    status: 429,
    body: fixture('error-rate-limited'),
    headers: { 'Retry-After': '3' },
  };

  it('waits out Retry-After and retries', async () => {
    const { c, sleeps, requests } = client([limited, { method: 'GET', path: 'me', body: fixture('me') }]);
    await c.getMe();
    expect(sleeps).toEqual([3000]);
    expect(requests).toHaveLength(2);
  });

  it('gives up after the retry budget', async () => {
    const { c, sleeps } = client([limited, limited, limited]);
    const error = (await c.getMe().catch((e: unknown) => e)) as FiresideApiError;
    expect(error.details).toMatchObject({ status: 429, code: 'rate_limited', retryAfterSeconds: 3 });
    expect(sleeps).toEqual([3000, 3000]);
  });

  it.each(['-5', '1.9', '5abc', 'Wed, 21 Oct 2026 07:28:00 GMT'])('ignores a Retry-After of %s', async (value) => {
    const { c, sleeps } = client([{ ...limited, headers: { 'Retry-After': value } }]);
    const error = (await c.getMe().catch((e: unknown) => e)) as FiresideApiError;
    expect(error.details.retryAfterSeconds).toBeUndefined();
    expect(sleeps).toEqual([]);
  });

  it('never retries an error other than 429 or 503, even with Retry-After', async () => {
    const { c, sleeps, requests } = client([
      { method: 'POST', path: `podcasts/${POD}/episodes/${EP}/publish`, status: 502, body: 'down', headers: { 'Retry-After': '1' } },
    ]);
    const error = (await c.publishEpisode(POD, EP).catch((e: unknown) => e)) as FiresideApiError;
    expect(error.details.status).toBe(502);
    expect(requests).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  // Fireside documents a 503 as a brief read-only period for maintenance: changes are refused, in plain text.
  const maintenance: Route = {
    method: 'POST',
    path: `podcasts/${POD}/episodes/${EP}/publish`,
    status: 503,
    body: 'Fireside is in maintenance mode.',
    headers: { 'Content-Type': 'text/plain', 'Retry-After': '5' },
  };

  it('waits out a maintenance 503 and retries the write', async () => {
    const { c, sleeps, requests } = client([
      maintenance,
      { method: 'POST', path: `podcasts/${POD}/episodes/${EP}/publish`, body: fixture('episode') },
    ]);
    await c.publishEpisode(POD, EP);
    expect(sleeps).toEqual([5000]);
    expect(requests).toHaveLength(2);
  });

  it('says a write refused for maintenance changed nothing, once the retries run out', async () => {
    const { c, sleeps } = client([maintenance, maintenance, maintenance]);
    const error = (await c.publishEpisode(POD, EP).catch((e: unknown) => e)) as FiresideApiError;
    expect(sleeps).toEqual([5000, 5000]);
    expect(error.details).toMatchObject({ status: 503, retryAfterSeconds: 5 });
    const text = describeError(error);
    expect(text).toContain('Fireside is in maintenance mode.');
    expect(text).toContain('read-only for maintenance, so nothing was changed. Try again after 5 seconds.');
    expect(text).not.toContain('may have been applied');
  });

  it('does not claim a failed read changed nothing when Fireside answers 503', async () => {
    const { c } = client([{ method: 'GET', path: 'me', status: 503, body: 'Unavailable', headers: { 'Content-Type': 'text/plain' } }]);
    const text = describeError(await c.getMe().catch((e: unknown) => e));
    expect(text).toContain('Fireside is briefly unavailable. Try again in a few minutes.');
    expect(text).not.toContain('nothing was changed');
  });

  it('does not wait out an unreasonably long Retry-After', async () => {
    const { c, sleeps } = client([{ ...limited, headers: { 'Retry-After': '600' } }]);
    await expect(c.getMe()).rejects.toBeInstanceOf(FiresideApiError);
    expect(sleeps).toEqual([]);
  });

  it('stops waiting when the request is cancelled', async () => {
    const fake = fakeFetch([limited]);
    const c = new FiresideClient({ token: TOKEN, fetch: fake.fetch });
    const controller = new AbortController();
    const pending = c.getMe(controller.signal);
    setTimeout(() => controller.abort(new Error('cancelled')), 10);
    await expect(pending).rejects.toThrow('cancelled');
  });
});

describe('FiresideClient failures that leave a write in an unknown state', () => {
  const create = (fetch: typeof globalThis.fetch, extra: object = {}) =>
    new FiresideClient({ token: TOKEN, fetch, ...extra }).createEpisode(POD, { title: 'x' }).catch((e: unknown) => e);

  it('warns that a timed-out write may have been applied, and does not suggest retrying', async () => {
    const error = await create(
      (_url, init) => new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))),
      { requestTimeoutMs: 20 },
    );
    expect(describeError(error)).toContain('may have received and applied this change');
    expect(describeError(error)).not.toContain('did not reach Fireside');
  });

  it('keeps the status when a response is cut off', async () => {
    const cutOff = new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new TypeError('terminated'));
        },
      }),
      { status: 201 },
    );
    const error = (await create(async () => cutOff)) as FiresideApiError;
    expect(error.details.status).toBe(201);
    expect(describeError(error)).toContain('may have received and applied this change');
  });

  it('says a write was accepted when only the response shape is unexpected', async () => {
    const error = await create(async () => new Response(JSON.stringify({ data: { token: EP } }), { status: 201 }));
    expect(error).toBeInstanceOf(FiresideResponseShapeError);
    expect(describeError(error)).toContain('Fireside accepted the change (HTTP 201)');
    expect(describeError(error)).toContain('Do not repeat the call');
  });

  it('still suggests retrying a failed read', async () => {
    const error = await new FiresideClient({
      token: TOKEN,
      fetch: async () => {
        throw new TypeError('fetch failed');
      },
    })
      .getMe()
      .catch((e: unknown) => e);
    expect(describeError(error)).toContain('did not reach Fireside');
  });
});

describe('FiresideClient error text', () => {
  it('never includes the API key', async () => {
    const c = new FiresideClient({
      token: TOKEN,
      fetch: async () => {
        throw new TypeError(`Headers.append: "Bearer ${TOKEN}" is an invalid header value.`);
      },
    });
    const error = (await c.getMe().catch((e: unknown) => e)) as FiresideApiError;
    expect(error.message).not.toContain(TOKEN);
    expect(error.message).toContain('[FIRESIDE_API_TOKEN]');
  });

  it('includes the reason Node keeps in the cause of "fetch failed"', async () => {
    const c = new FiresideClient({
      token: TOKEN,
      fetch: async () => {
        throw new TypeError('fetch failed', { cause: Object.assign(new Error('getaddrinfo ENOTFOUND fireside.fm'), { code: 'ENOTFOUND' }) });
      },
    });
    const error = (await c.getMe().catch((e: unknown) => e)) as FiresideApiError;
    expect(error.message).toBe('Could not reach Fireside: fetch failed (ENOTFOUND)');
  });

  it('accepts an episode without artwork', async () => {
    const body = fixture('episode') as { data: Record<string, unknown> };
    body.data.artwork_url = null;
    const { c } = client([{ method: 'GET', path: `podcasts/${POD}/episodes/${EP}`, body }]);
    expect((await c.getEpisode(POD, EP)).data.artwork_url).toBeNull();
  });
});
