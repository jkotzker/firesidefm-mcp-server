import * as z from 'zod/v4';

import { SERVER_NAME, SERVER_VERSION } from '../version.js';
import { FileUploadError, FiresideApiError, FiresideResponseShapeError } from './errors.js';
import {
  breakdownEnvelope,
  campaignSchema,
  chapterEnvelope,
  chaptersEnvelope,
  dailyDownloadsEnvelope,
  episodeMetricsSchema,
  episodeSchema,
  errorBodySchema,
  itemEnvelope,
  linkEnvelope,
  linksEnvelope,
  listEnvelope,
  meSchema,
  monthlyDownloadsEnvelope,
  personSchema,
  podcastSchema,
  sponsorSchema,
  type Upload,
  uploadSchema,
} from './schemas.js';

export const DEFAULT_BASE_URL = 'https://fireside.fm/api/v1/';

/** Fields accepted by Create Episode and Update Episode. Unknown fields are refused by the API. */
export interface EpisodeFields {
  title?: string | undefined;
  subtitle?: string | null | undefined;
  slug?: string | undefined;
  description?: string | null | undefined;
  season?: number | null | undefined;
  episode_type?: 'full' | 'trailer' | 'bonus' | undefined;
  explicit?: boolean | undefined;
  /** A `file_url` from Upload a File. */
  audio_file_url?: string | undefined;
  cover_file_url?: string | undefined;
  header_file_url?: string | undefined;
  transcript_file_url?: string | undefined;
  /** On update, each of these lists replaces the episode's whole list, and an empty one clears it. */
  tags?: string[] | undefined;
  host_tokens?: string[] | undefined;
  guest_tokens?: string[] | undefined;
  sponsorships?: SponsorshipInput[] | undefined;
}

export interface SponsorshipInput {
  campaign_token: string;
  /** Whole seconds, or a timecode such as `12:30`. */
  start?: number | string | undefined;
}

/** The defaults new episodes start with. Update Podcast changes only the ones sent. */
export interface EpisodeDefaults {
  subtitle?: string | null | undefined;
  description?: string | null | undefined;
  keywords?: string | null | undefined;
  tags?: string | null | undefined;
  episode_type?: 'full' | 'trailer' | 'bonus' | undefined;
  auto_season?: boolean | undefined;
}

/** Fields accepted by Update Podcast. Unknown fields, and the title, web address and feed, are refused. */
export interface PodcastFields {
  subtitle?: string | null | undefined;
  description?: string | null | undefined;
  /** A `file_url` from Upload a File with the kind `podcast_cover`. */
  cover_file_url?: string | undefined;
  episode_defaults?: EpisodeDefaults | undefined;
}

export interface ChapterFields {
  /** Whole seconds, or a timecode such as `05:30` or `1:02:03`. */
  start?: number | string | undefined;
  title?: string | undefined;
}

/** One chapter in a Replace Chapters list: with a token it keeps and updates that chapter, without one it adds a new one. */
export interface ChapterInput {
  token?: string | undefined;
  start: number | string;
  title: string;
}

export interface LinkFields {
  url?: string | undefined;
  title?: string | undefined;
  /** null removes the excerpt. */
  excerpt?: string | null | undefined;
}

/** One link in a Replace Links list: with a token it keeps that link and its clicks, without one it adds a new one. */
export interface LinkInput {
  token?: string | undefined;
  url: string;
  title: string;
  excerpt?: string | null | undefined;
}

export type Role = 'host' | 'guest';

export interface PeopleQuery extends PageOptions {
  /** Part of a name. */
  query?: string | undefined;
}

/** Fields accepted when adding or updating a host or guest. A name is required to add one. */
export interface PersonFields {
  name?: string | undefined;
  bio?: string | null | undefined;
  email?: string | null | undefined;
  url?: string | null | undefined;
  twitter?: string | null | undefined;
  instagram?: string | null | undefined;
  facebook?: string | null | undefined;
  linkedin?: string | null | undefined;
  bluesky?: string | null | undefined;
  threads?: string | null | undefined;
  tiktok?: string | null | undefined;
  youtube_url?: string | null | undefined;
  mastodon_url?: string | null | undefined;
  twitch_url?: string | null | undefined;
  substack_url?: string | null | undefined;
  visible?: boolean | undefined;
  /** Hosts only. */
  retired?: boolean | undefined;
  /** A `file_url` from Upload a File with the kind `photo`. */
  photo_file_url?: string | undefined;
}

export interface SponsorFields {
  title?: string | undefined;
  url?: string | null | undefined;
  visible?: boolean | undefined;
}

export interface CampaignFields {
  title?: string | undefined;
  url?: string | null | undefined;
  message?: string | null | undefined;
  script?: string | null | undefined;
  promo_code?: string | null | undefined;
}

export type Breakdown = 'platforms' | 'apps' | 'countries' | 'regions';

export interface BreakdownQuery extends PageOptions {
  /** platforms only: break one app down by platform. */
  app?: string | undefined;
  /** apps only: the apps used on one platform. */
  platform?: string | undefined;
  /** regions only, and required there. */
  country?: string | undefined;
}

export type FileKind = 'audio' | 'cover' | 'header' | 'transcript' | 'podcast_cover' | 'photo';

/** Describes a file for Upload a File, which checks it against the plan's limits before anything is sent. */
export interface UploadRequest {
  kind: FileKind;
  filename: string;
  byte_size: number;
  content_type: string;
}

export interface PublishOptions {
  /** ISO 8601. Future schedules; past backdates; no offset means the podcast's time zone. */
  published_at?: string | undefined;
  visibility?: 'public' | 'unlisted' | undefined;
}

export interface PageOptions {
  page?: number | undefined;
  per_page?: number | undefined;
}

/** Inclusive YYYY-MM-DD days in the podcast's time zone; Fireside answers at most 90 days per request. */
export interface DailyRange {
  start_date?: string | undefined;
  end_date?: string | undefined;
}

export interface FiresideClientOptions {
  token: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  /** Retries after a 429 or a 503, honouring Retry-After. */
  maxRateLimitRetries?: number;
  /** Longest Retry-After we will wait out; anything longer is returned as an error. */
  maxRetryAfterSeconds?: number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Per-attempt limit on waiting for Fireside to respond. */
  requestTimeoutMs?: number;
  /** Shortest time allowed for sending a file; larger files get longer. */
  minUploadTimeoutMs?: number;
}

type Query = Record<string, string | number | undefined>;

export class FiresideClient {
  readonly #token: string;
  readonly #baseUrl: string;
  readonly #fetch: typeof fetch;
  readonly #maxRetries: number;
  readonly #maxRetryAfter: number;
  readonly #sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly #timeoutMs: number;
  readonly #minUploadTimeoutMs: number;

  constructor(options: FiresideClientOptions) {
    this.#token = options.token;
    this.#baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#maxRetries = options.maxRateLimitRetries ?? 2;
    this.#maxRetryAfter = options.maxRetryAfterSeconds ?? 30;
    this.#sleep = options.sleep ?? abortableSleep;
    this.#timeoutMs = options.requestTimeoutMs ?? 15_000;
    this.#minUploadTimeoutMs = options.minUploadTimeoutMs ?? 60_000;
  }

  getMe(signal?: AbortSignal) {
    return this.#request('GET', 'me', itemEnvelope(meSchema), { signal });
  }

  listPodcasts(page: PageOptions = {}, signal?: AbortSignal) {
    return this.#request('GET', 'podcasts', listEnvelope(podcastSchema), { query: { ...page }, signal });
  }

  getPodcast(podcast: string, signal?: AbortSignal) {
    return this.#request('GET', `podcasts/${seg(podcast)}`, itemEnvelope(podcastSchema), { signal });
  }

  updatePodcast(podcast: string, fields: PodcastFields, signal?: AbortSignal) {
    return this.#request('PATCH', `podcasts/${seg(podcast)}`, itemEnvelope(podcastSchema), { body: fields, signal });
  }

  listEpisodes(
    podcast: string,
    options: PageOptions & { status?: 'published' | 'scheduled' | 'draft' | undefined } = {},
    signal?: AbortSignal,
  ) {
    return this.#request('GET', `podcasts/${seg(podcast)}/episodes`, listEnvelope(episodeSchema), {
      query: { ...options },
      signal,
    });
  }

  getEpisode(podcast: string, episode: string, signal?: AbortSignal) {
    return this.#request('GET', episodePath(podcast, episode), itemEnvelope(episodeSchema), { signal });
  }

  createEpisode(podcast: string, fields: EpisodeFields, signal?: AbortSignal) {
    return this.#request('POST', `podcasts/${seg(podcast)}/episodes`, itemEnvelope(episodeSchema), {
      body: fields,
      signal,
    });
  }

  updateEpisode(podcast: string, episode: string, fields: EpisodeFields, signal?: AbortSignal) {
    return this.#request('PATCH', episodePath(podcast, episode), itemEnvelope(episodeSchema), {
      body: fields,
      signal,
    });
  }

  publishEpisode(podcast: string, episode: string, options: PublishOptions = {}, signal?: AbortSignal) {
    return this.#request('POST', `${episodePath(podcast, episode)}/publish`, itemEnvelope(episodeSchema), {
      body: options,
      signal,
    });
  }

  unpublishEpisode(podcast: string, episode: string, signal?: AbortSignal) {
    return this.#request('POST', `${episodePath(podcast, episode)}/unpublish`, itemEnvelope(episodeSchema), {
      signal,
    });
  }

  listChapters(podcast: string, episode: string, signal?: AbortSignal) {
    return this.#request('GET', `${episodePath(podcast, episode)}/chapters`, chaptersEnvelope, { signal });
  }

  replaceChapters(podcast: string, episode: string, chapters: ChapterInput[], signal?: AbortSignal) {
    return this.#request('PUT', `${episodePath(podcast, episode)}/chapters`, chaptersEnvelope, {
      body: { chapters },
      signal,
    });
  }

  createChapter(podcast: string, episode: string, chapter: ChapterFields, signal?: AbortSignal) {
    return this.#request('POST', `${episodePath(podcast, episode)}/chapters`, chapterEnvelope, { body: chapter, signal });
  }

  updateChapter(podcast: string, episode: string, chapter: string, fields: ChapterFields, signal?: AbortSignal) {
    return this.#request('PATCH', `${episodePath(podcast, episode)}/chapters/${seg(chapter)}`, chapterEnvelope, {
      body: fields,
      signal,
    });
  }

  deleteChapter(podcast: string, episode: string, chapter: string, signal?: AbortSignal) {
    return this.#request('DELETE', `${episodePath(podcast, episode)}/chapters/${seg(chapter)}`, chapterEnvelope, {
      signal,
    });
  }

  listLinks(podcast: string, episode: string, signal?: AbortSignal) {
    return this.#request('GET', `${episodePath(podcast, episode)}/links`, linksEnvelope, { signal });
  }

  replaceLinks(podcast: string, episode: string, links: LinkInput[], signal?: AbortSignal) {
    return this.#request('PUT', `${episodePath(podcast, episode)}/links`, linksEnvelope, { body: { links }, signal });
  }

  createLink(podcast: string, episode: string, link: LinkFields, signal?: AbortSignal) {
    return this.#request('POST', `${episodePath(podcast, episode)}/links`, linkEnvelope, { body: link, signal });
  }

  updateLink(podcast: string, episode: string, link: string, fields: LinkFields, signal?: AbortSignal) {
    return this.#request('PATCH', `${episodePath(podcast, episode)}/links/${seg(link)}`, linkEnvelope, {
      body: fields,
      signal,
    });
  }

  deleteLink(podcast: string, episode: string, link: string, signal?: AbortSignal) {
    return this.#request('DELETE', `${episodePath(podcast, episode)}/links/${seg(link)}`, linkEnvelope, { signal });
  }

  listPeople(podcast: string, role: Role, query: PeopleQuery = {}, signal?: AbortSignal) {
    return this.#request('GET', peoplePath(podcast, role), listEnvelope(personSchema), { query: { ...query }, signal });
  }

  createPerson(podcast: string, role: Role, fields: PersonFields, signal?: AbortSignal) {
    return this.#request('POST', peoplePath(podcast, role), itemEnvelope(personSchema), { body: fields, signal });
  }

  updatePerson(podcast: string, role: Role, person: string, fields: PersonFields, signal?: AbortSignal) {
    return this.#request('PATCH', `${peoplePath(podcast, role)}/${seg(person)}`, itemEnvelope(personSchema), {
      body: fields,
      signal,
    });
  }

  listSponsors(podcast: string, page: PageOptions = {}, signal?: AbortSignal) {
    return this.#request('GET', `podcasts/${seg(podcast)}/sponsors`, listEnvelope(sponsorSchema), {
      query: { ...page },
      signal,
    });
  }

  createSponsor(podcast: string, fields: SponsorFields, signal?: AbortSignal) {
    return this.#request('POST', `podcasts/${seg(podcast)}/sponsors`, itemEnvelope(sponsorSchema), {
      body: fields,
      signal,
    });
  }

  updateSponsor(podcast: string, sponsor: string, fields: SponsorFields, signal?: AbortSignal) {
    return this.#request('PATCH', sponsorPath(podcast, sponsor), itemEnvelope(sponsorSchema), { body: fields, signal });
  }

  createCampaign(podcast: string, sponsor: string, fields: CampaignFields, signal?: AbortSignal) {
    return this.#request('POST', `${sponsorPath(podcast, sponsor)}/campaigns`, itemEnvelope(campaignSchema), {
      body: fields,
      signal,
    });
  }

  updateCampaign(podcast: string, sponsor: string, campaign: string, fields: CampaignFields, signal?: AbortSignal) {
    return this.#request(
      'PATCH',
      `${sponsorPath(podcast, sponsor)}/campaigns/${seg(campaign)}`,
      itemEnvelope(campaignSchema),
      { body: fields, signal },
    );
  }

  createUpload(podcast: string, request: UploadRequest, signal?: AbortSignal) {
    return this.#request('POST', `podcasts/${seg(podcast)}/uploads`, itemEnvelope(uploadSchema), {
      body: request,
      signal,
    });
  }

  /**
   * Sends a file to the signed URL from createUpload. That URL carries its own authorisation, so the
   * Fireside key is never sent with it. `onProgress` is called with the bytes sent so far.
   */
  async sendFile(
    upload: Pick<Upload, 'upload_url' | 'method' | 'headers'>,
    file: { chunks: AsyncIterable<Uint8Array>; size: number },
    options: { signal?: AbortSignal | undefined; onProgress?: ((sent: number) => void) | undefined } = {},
  ): Promise<void> {
    if (!URL.canParse(upload.upload_url) || new URL(upload.upload_url).protocol !== 'https:') {
      throw new FileUploadError('Fireside returned an upload address that is not https, so the file was not sent.');
    }
    // The documentation specifies PUT; anything else is not what this code was written to send.
    if (upload.method.toUpperCase() !== 'PUT') {
      throw new FileUploadError(`Fireside asked for an upload by ${upload.method}, not PUT, so the file was not sent.`);
    }
    const onProgress = options.onProgress;
    async function* body() {
      let sent = 0;
      for await (const chunk of file.chunks) {
        sent += chunk.byteLength;
        onProgress?.(sent);
        yield chunk;
      }
    }
    // At least 100 KB per second, so a large file is not cut off by a limit meant for small ones.
    const limitMs = Math.max(this.#minUploadTimeoutMs, Math.ceil(file.size / 100));
    const timeout = AbortSignal.timeout(limitMs);
    const headers = new Headers(upload.headers);
    for (const name of ['content-length', 'transfer-encoding', 'host']) headers.delete(name);
    // Signed storage uploads refuse chunked bodies, so the length is sent explicitly.
    headers.set('Content-Length', String(file.size));
    const init: RequestInit & { duplex: 'half' } = {
      method: 'PUT',
      headers,
      body: body(),
      duplex: 'half',
      // A redirect would turn the upload into a GET elsewhere, re-sending these headers, and look like success.
      redirect: 'error',
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    };

    let response: Response;
    try {
      response = await this.#fetch(upload.upload_url, init);
    } catch (cause) {
      if (options.signal?.aborted) throw cause;
      if (timeout.aborted) {
        throw new FileUploadError(`The upload did not finish within ${Math.round(limitMs / 1000)} seconds.`);
      }
      // The signed URL is a credential for this one file; keep it out of error text.
      throw new FileUploadError(`Could not send the file: ${describe(cause).replaceAll(upload.upload_url, '[upload URL]')}`);
    }
    const text = await response.text().catch(() => '');
    if (!response.ok) {
      // Storage services answer in XML; only the error code is shown, since the rest can echo the signature.
      const code = /<Code>([^<]{1,64})<\/Code>/.exec(text)?.[1];
      throw new FileUploadError(
        `The storage service refused the file (HTTP ${response.status}${code ? `, ${code}` : ''}).`,
        response.status,
      );
    }
  }

  getEpisodeMetrics(podcast: string, page: PageOptions = {}, signal?: AbortSignal) {
    return this.#request('GET', `podcasts/${seg(podcast)}/metrics/episodes`, listEnvelope(episodeMetricsSchema), {
      query: { ...page },
      signal,
    });
  }

  getMonthlyDownloads(podcast: string, page: PageOptions = {}, signal?: AbortSignal) {
    return this.#request('GET', `podcasts/${seg(podcast)}/metrics/downloads`, monthlyDownloadsEnvelope, {
      query: { ...page },
      signal,
    });
  }

  /** Downloads per day for the whole podcast, or for one episode when `episode` is given. */
  getDailyDownloads(podcast: string, episode: string | undefined, range: DailyRange = {}, signal?: AbortSignal) {
    const scope = episode === undefined ? '' : `episodes/${seg(episode)}/`;
    return this.#request('GET', `podcasts/${seg(podcast)}/${scope}metrics/daily`, dailyDownloadsEnvelope, {
      query: { ...range },
      signal,
    });
  }

  /**
   * All-time downloads by platform, app, country, or region within a country, for the whole podcast or,
   * when `episode` is given, for one episode. Needs a plan with Advanced Metrics.
   */
  getBreakdown(
    podcast: string,
    episode: string | undefined,
    by: Breakdown,
    query: BreakdownQuery = {},
    signal?: AbortSignal,
  ) {
    const scope = episode === undefined ? '' : `episodes/${seg(episode)}/`;
    return this.#request('GET', `podcasts/${seg(podcast)}/${scope}metrics/${by}`, breakdownEnvelope, {
      query: { ...query },
      signal,
    });
  }

  async #request<S extends z.ZodType>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    schema: S,
    options: { query?: Query; body?: object; signal?: AbortSignal | undefined },
  ): Promise<z.infer<S>> {
    const url = new URL(path, this.#baseUrl);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.#token}`,
      Accept: 'application/json',
      'User-Agent': `${SERVER_NAME}/${SERVER_VERSION}`,
    };
    const init: RequestInit = { method, headers };
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(options.body);
    }

    for (let attempt = 0; ; attempt++) {
      const timeout = AbortSignal.timeout(this.#timeoutMs);
      init.signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
      let response: Response;
      let body: unknown;
      try {
        response = await this.#fetch(url, init);
      } catch (cause) {
        throw this.#transportError(cause, { method, path }, timeout, options.signal);
      }
      try {
        body = await readJson(response);
      } catch (cause) {
        // Fireside answered, so a write may already have been applied: keep the status.
        throw this.#transportError(cause, { method, path, status: response.status }, timeout, options.signal);
      }

      if (response.ok) {
        const parsed = schema.safeParse(body);
        if (!parsed.success) {
          throw new FiresideResponseShapeError(
            { method, path, status: response.status },
            parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
          );
        }
        return parsed.data;
      }

      const error = toApiError(response, body, method, path);
      const wait = error.details.retryAfterSeconds;
      // A 429 (rate limit) and a 503 (read-only for maintenance) both mean the request was not processed,
      // so retrying is safe for writes too.
      const retryable = response.status === 429 || response.status === 503;
      if (retryable && attempt < this.#maxRetries && wait !== undefined && wait <= this.#maxRetryAfter) {
        await this.#sleep(wait * 1000, options.signal);
        continue;
      }
      throw error;
    }
  }

  /** A request that failed without a complete response: timed out, unreachable, or cut off. */
  #transportError(
    cause: unknown,
    details: { method: string; path: string; status?: number },
    timeout: AbortSignal,
    callerSignal: AbortSignal | undefined,
  ): unknown {
    if (callerSignal?.aborted) return cause;
    if (timeout.aborted) {
      return new FiresideApiError(`Fireside did not respond within ${this.#timeoutMs / 1000} seconds.`, details);
    }
    // Error text from fetch can quote request headers; never let the key through.
    const reason = describe(cause).replaceAll(this.#token, '[FIRESIDE_API_TOKEN]');
    const message =
      details.status === undefined
        ? `Could not reach Fireside: ${reason}`
        : `Fireside's response was cut off: ${reason}`;
    return new FiresideApiError(message, details);
  }
}

function seg(value: string): string {
  return encodeURIComponent(value);
}

function episodePath(podcast: string, episode: string): string {
  return `podcasts/${seg(podcast)}/episodes/${seg(episode)}`;
}

function peoplePath(podcast: string, role: Role): string {
  return `podcasts/${seg(podcast)}/${role}s`;
}

function sponsorPath(podcast: string, sponsor: string): string {
  return `podcasts/${seg(podcast)}/sponsors/${seg(sponsor)}`;
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text === '') return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

const savedEpisodeSchema = z.looseObject({ token: z.string(), slug: z.string() });
const savedPersonSchema = z.looseObject({ token: z.string(), name: z.string() });

function toApiError(response: Response, body: unknown, method: string, path: string): FiresideApiError {
  const parsed = errorBodySchema.safeParse(body);
  // Fireside documents Retry-After in whole seconds; anything else is ignored.
  const retryAfter = response.headers.get('retry-after')?.trim();
  const details: FiresideApiError['details'] = { status: response.status, method, path };
  if (retryAfter && /^\d+$/.test(retryAfter)) details.retryAfterSeconds = Number(retryAfter);
  if (parsed.success) {
    const { message, code, fields } = parsed.data.error;
    if (code !== undefined) details.code = code;
    if (fields !== undefined) details.fields = fields;
    const saved = savedEpisodeSchema.safeParse(parsed.data.data);
    // Update Podcast's upload_failed carries the podcast, not an episode.
    if (code === 'upload_failed' && saved.success && /\/episodes(\/|$)/.test(path)) {
      details.savedEpisode = { token: saved.data.token, slug: saved.data.slug };
    }
    const person = savedPersonSchema.safeParse(parsed.data.data);
    if (code === 'upload_failed' && person.success && /\/(hosts|guests)(\/|$)/.test(path)) {
      details.savedPerson = { token: person.data.token, name: person.data.name };
    }
    return new FiresideApiError(message, details);
  }
  // Errors raised before a request reaches the API, such as an unknown path, come as a web page.
  if (typeof body === 'string' && isHtml(response, body)) {
    const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(body)?.[1]?.replace(/\s+/g, ' ').trim().slice(0, 100);
    return new FiresideApiError(`Fireside returned a web page${title ? ` ("${title}")` : ''} instead of a JSON error.`, details);
  }
  const snippet = (typeof body === 'string' ? body : body === undefined ? '' : JSON.stringify(body)).slice(0, 300);
  // The status is reported alongside the message, so the message carries only the body.
  return new FiresideApiError(snippet || 'Fireside returned no error details.', details);
}

function isHtml(response: Response, body: string): boolean {
  return /\btext\/html\b/i.test(response.headers.get('content-type') ?? '') || /^\s*<(!doctype\s+html|html)\b/i.test(body);
}

/** The error message plus its cause: Node's fetch reports only "fetch failed" and keeps the reason in `cause`. */
function describe(cause: unknown): string {
  if (!(cause instanceof Error)) return String(cause);
  const inner = cause.cause instanceof Error ? ((cause.cause as NodeJS.ErrnoException).code ?? cause.cause.message) : undefined;
  return inner && !cause.message.includes(inner) ? `${cause.message} (${inner})` : cause.message;
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
