import { expect } from 'vitest';
import { createReleaseHandler } from '../../server/cloud/release';
import type { ReleaseEnv } from '../../server/cloud/config';
import type { StationBucket } from '../../vendor/mobile-station/server/cloud/storage.ts';
import { releaseFixture as fixture } from './releaseFixture';

/** 격리된 메모리 R2·합성 인증 하네스입니다. 운영 R2·D1·Access를 쓰지 않습니다. */
export const clock = '2026-12-09T01:00:00.000Z';
export const host = 'http://cms.local';
export const visitorOrigin = 'http://mobile.local';
export const admin = '/api/admin/stations/LAB/';
export const visitor = '/api/stations/LAB/';

export class Bucket implements StationBucket {
  readonly entries = new Map<string, { etag: string; bytes: Uint8Array }>();
  failure = '';
  writes = 0;

  async get(key: string) {
    const item = this.entries.get(key);
    return item ? { etag: item.etag, arrayBuffer: async () => Uint8Array.from(item.bytes).buffer } : null;
  }

  async put(key: string, bytes: Uint8Array, { onlyIf }: { onlyIf: { etagMatches?: string; etagDoesNotMatch?: string } }) {
    if (this.failure && key.endsWith(this.failure)) throw Error('synthetic-storage-error');
    const existing = this.entries.get(key);
    if (onlyIf.etagDoesNotMatch === '*' && existing) return null;
    if (onlyIf.etagMatches !== undefined && existing?.etag !== onlyIf.etagMatches) return null;
    const etag = `mock-${++this.writes}`;
    this.entries.set(key, { etag, bytes: Uint8Array.from(bytes) });
    return { etag };
  }
}

export function setup(pilot = false) {
  const bucket = new Bucket();
  const env: ReleaseEnv = {
    STATION_CLOUD_ENABLED: 'true', STATION_CLOUD_ENV: 'real-station-release', STATION_RELEASE_HOSTNAME: 'cms.local',
    STATION_RELEASE_STATION_ID: pilot ? 'DJN' : 'LAB', STATION_RELEASE_DATA: bucket, STATION_PUBLIC_MOBILE_ORIGIN: visitorOrigin,
    STATION_CONTROL_MAX_MINUTES: '90', STATION_PUBLISH_ENABLED: pilot ? 'false' : 'true',
    ...(pilot ? { STATION_DJN_PILOT_PUBLISH_ENABLED: 'true', STATION_DJN_PILOT_UNTIL: '2026-12-09T01:45:00.000Z' } : {}),
  };
  let now = new Date(clock);
  let subject = 'LAB-private-actor';
  const handler = createReleaseHandler({ localHarness: true, now: () => now, authenticate: async request => {
    const role = request.headers.get('X-Synthetic-Role');
    if (role === 'none') return null;
    return { subject, canWrite: role !== 'reader', canPublish: role === 'publisher' };
  } });
  function call(path: string, method = 'GET', body?: Uint8Array | object, expected?: string | null,
    options: { role?: string; origin?: string; configuration?: ReleaseEnv; hostname?: string; headers?: Record<string, string> } = {}) {
    const headers = new Headers({ 'X-Synthetic-Role': options.role ?? 'publisher', 'Origin': options.origin ?? host, 'X-Station-Intent': 'cloud-save',
      ...options.headers });
    if (method !== 'GET') headers.set('Content-Type', body instanceof Uint8Array ? 'application/zip' : 'application/json');
    if (expected === null) headers.set('If-None-Match', '*');
    if (expected) headers.set('If-Match', `"${expected}"`);
    const request = new Request((options.hostname ?? host) + path, { method, headers,
      ...(body ? { body: body instanceof Uint8Array ? Uint8Array.from(body) : JSON.stringify(body) } : {}) });
    return handler({ request, env: options.configuration ?? env });
  }
  return { call, bucket, env, setNow: (value: string) => { now = new Date(value); }, setSubject: (value: string) => { subject = value; } };
}

export type Harness = ReturnType<typeof setup>;
export async function save(h: Harness, zip = fixture().zip, expected: string | null = null, base = admin) {
  const result = await h.call(base + 'draft', 'PUT', zip, expected);
  const value = await result.json() as { pointer?: { revision: string }; errorCode?: string };
  expect(result.status, JSON.stringify(value)).toBe(201);
  return value.pointer!.revision;
}
export const act = (rev: string, name: string, base = admin) => base + `revisions/${rev}/${name}`;
export const publicPath = (rev: string, name: string, base = visitor) => base + `revisions/${rev}/${name}`;
export const anonymous = { role: 'none', origin: visitorOrigin } as const;

/** 저장된 R2 객체를 문자열로 모읍니다(공개 사본·감사 기록 대조용). */
export function storedText(h: Harness, filter: (key: string) => boolean) {
  return [...h.bucket.entries].filter(([key]) => filter(key)).map(([key, { bytes }]) => ({ key, text: Buffer.from(bytes).toString('utf8') }));
}
