import type { StationWorkspace } from '../domain/editor/state';
import { exportStationZip } from '../exchange/stationZip';
import { browserDecode } from '../exchange/rasterFile';
import { importStationZip } from '../exchange/stationZip';
import { testAssetUrl } from '../data/testStation';
import { cloudRevision, boundedBody } from '../../vendor/mobile-station/src/cloud/protocol.ts';
import { parseFindings } from './findingLabels';
const MAX_ARCHIVE_BYTES = 32 * 1024 * 1024;
const API_TIMEOUT_MS = 10_000;
const DRAFT_TRANSFER_TIMEOUT_MS = 120_000;
const PUBLICATION_TIMEOUT_MS = 120_000;
const savingDrafts = new Set<string>();

export interface ReleaseStatus {
  canWrite: boolean;
  canPublish: boolean;
  publicationEnabled: boolean;
  publishedRevision: string | null;
  history: string[];
  pilotUntil?: string;
  publishedPilotUntil?: string;
  pilotWindowActive?: boolean;
  publishedActive?: boolean;
  /** 정규 게시를 내린 상태(포인터는 남아 있고 공개 응답은 publication-ended) */
  publicationEnded?: boolean;
}
type ProofKind = 'control-review' | 'passage';
/** 게시 최종 확인 한 번의 내용입니다. 승인 코드는 없습니다. media는 확인한 사진의 `ID:revision:해시` 목록입니다. */
export interface PublishConfirmation { version: string; media: string[] }
export interface MediaToConfirm { key: string; id: string; kind: string }
export type PassageState = 'open' | 'closed' | 'unknown';
/** 5-G: 저장된 통행 기록이 없을 때 서버가 계산한 승계 계획(입력 기본값). source가 missing이면 states가 없습니다. */
export type PassageProposal = { source: 'own' | 'inherited' | 'draft-status' | 'missing'; basedOn: string | null; states: Record<string, PassageState> | null };
export type CloudReview = { etag: string | null; review: Record<string, unknown> | null; proposal?: PassageProposal | null };
/** 지금 공개본(초안 기준)과 비교한 변경 목록입니다. first는 첫 정규 게시입니다. */
export type ChangeItem = { kind: string; id: string };
export type ChangeList = { first: boolean; added: ChangeItem[]; changed: ChangeItem[]; removed: ChangeItem[] };
/** 사전 검사 응답의 통행 상태 요약입니다. */
export type PassageSummary = { source: PassageProposal['source']; basedOn: string | null; closedEdgeIds: string[]; unknownEdgeIds: string[]; defaultedEdgeIds: string[] };
const object = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));

export interface SavedRevision { revision: string; updatedAt: string }
/** 출처는 빌드 설정으로만 지정합니다. Secret이나 서비스 모드를 UI로 받지 않습니다. */
export function createStationCloudClient(origin: string, fetcher: typeof fetch = fetch, pilot = false, managed = pilot) {
  const url = new URL(origin);
  if (url.origin !== origin || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)))) throw Error('invalid-cloud-origin');
  async function request<T>(station: string, action: string, read: (response: Response) => Promise<T>,
    init: RequestInit = {}, timeoutMs = API_TIMEOUT_MS): Promise<T> {
    if (!/^[A-Z][A-Z0-9]{0,15}$/.test(station) || !/^(current|draft|release|revisions\/[a-f0-9]{64}\/(validate|publication-requests|package|control-review|passage|publish|rollback|end))$/.test(action)) throw Error('invalid-cloud-request');
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      const response = await fetcher(`${origin}/api/admin/stations/${station}${pilot ? '/pilot' : ''}/${action}`, { ...init, credentials: 'include', redirect: 'error', cache: 'no-store', signal });
      if (!response.ok) {
        if (pilot && response.status === 422 && action.endsWith('/control-review')) {
          const detail = await response.json().catch(() => null) as { errorCode?: unknown } | null;
          if (detail?.errorCode === 'control-reconfirmation-required') throw Error('control-reconfirmation-required');
        }
        // 5-F: 사전 검사 이후 서버 상태가 바뀌어 게시를 거부한 경우는 원인을 그대로 알려 다시 검사하게 합니다(게시되지 않음).
        if (response.status === 409 && /\/(validate|publish|rollback)$/.test(action)) {
          const detail = await response.json().catch(() => null) as { errorCode?: unknown } | null;
          const code = detail?.errorCode;
          if (code === 'publication-not-ready' || code === 'confirmation-outdated' || code === 'pilot-revision-closed') throw Error(code);
        }
        throw Error(`cloud-http-${response.status}`);
      }
      const value = await read(response);
      signal.throwIfAborted();
      return value;
    } catch (error) {
      if (signal.aborted) throw Error('cloud-timeout', { cause: error });
      throw error;
    }
  }
  function pointer(input: unknown, station: string): SavedRevision {
    if (!input || typeof input !== 'object' || Reflect.get(input, 'protocol') !== 'station-cloud-v1' || Reflect.get(input, 'stationId') !== station
      || !/^[a-f0-9]{64}$/.test(String(Reflect.get(input, 'revision'))) || typeof Reflect.get(input, 'updatedAt') !== 'string') throw Error('invalid-cloud-response');
    return { revision: Reflect.get(input, 'revision') as string, updatedAt: Reflect.get(input, 'updatedAt') as string };
  }
  async function json(station: string, action: string, init?: RequestInit, timeoutMs = API_TIMEOUT_MS): Promise<unknown> {
    return request(station, action, async response =>
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await boundedBody(response.body, 5 * 1024 * 1024, timeoutMs))) as unknown, init, timeoutMs);
  }
  function post(method: 'PUT' | 'POST', body: unknown, options: Record<string, string> = {}): RequestInit {
    return { method, headers: { 'Content-Type': 'application/json', 'X-Station-Intent': 'cloud-save', ...options }, body: JSON.stringify(body) };
  }
  function readReview(raw: unknown): CloudReview {
    if (!object(raw) || (raw.etag !== null && (typeof raw.etag !== 'string' || !/^[A-Za-z0-9-]{1,128}$/.test(raw.etag))) ||
      (raw.review !== null && !object(raw.review))) throw Error('invalid-review');
    return { etag: raw.etag, review: raw.review, proposal: readProposal(raw.proposal) };
  }
  return {
    async current(station: string): Promise<SavedRevision | null> {
      try { return pointer(await request(station, 'current', response => response.json()), station); }
      catch (error) { if (error instanceof Error && error.message === 'cloud-http-404') return null; throw error; }
    },
    async downloadDraft(station: string, revision: string): Promise<Uint8Array> {
      return request(station, `revisions/${revision}/package`, async response => {
        if (response.headers.get('content-type') !== 'application/zip' || !response.body) throw Error('invalid-cloud-archive');
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let length = 0;
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            length += value.byteLength;
            if (length > MAX_ARCHIVE_BYTES) throw Error('cloud-size-limit');
            chunks.push(value);
          }
        } finally {
          void reader.cancel().catch(() => undefined);
          reader.releaseLock();
        }
        const archive = new Uint8Array(length);
        let offset = 0;
        for (const chunk of chunks) {
          archive.set(chunk, offset);
          offset += chunk.length;
        }
        return archive;
      }, {}, DRAFT_TRANSFER_TIMEOUT_MS);
    },
    async save(ws: StationWorkspace, expected: string | null): Promise<SavedRevision> {
      if (expected !== null && !/^[a-f0-9]{64}$/.test(expected)) throw Error('invalid-revision');
      const station = ws.draft.data.station.id;
      const key = `${origin}/${station}/${pilot ? 'pilot' : 'draft'}`;
      if (savingDrafts.has(key)) throw Error('cloud-save-in-progress');
      savingDrafts.add(key);
      try {
        if (!managed && ws.draft.data.assets.some(a => a.source !== 'synthetic' && a.usageApproval.status !== 'approved')) throw Error('media-rights-required');
        const archive = await exportStationZip(ws, async a => {
          const path = station === 'TEST' ? testAssetUrl(a.path) : null;
          if (!path) return null;
          const response = await fetcher(path); return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
        });
        if (archive.byteLength > MAX_ARCHIVE_BYTES) throw Error('cloud-size-limit');
        if (managed && !(await importStationZip(archive, { parser: new DOMParser(), decode: browserDecode })).ok)
          throw Error('invalid-cloud-archive');
        const body: unknown = await request(station, 'draft', response => response.json(), {
          method: 'PUT', headers: { 'Content-Type': 'application/zip', 'X-Station-Intent': 'cloud-save', ...(expected ? { 'If-Match': `"${expected}"` } : { 'If-None-Match': '*' }) }, body: Uint8Array.from(archive),
        }, DRAFT_TRANSFER_TIMEOUT_MS);
        return pointer(body && typeof body === 'object' ? Reflect.get(body, 'pointer') : null, station);
      } finally { savingDrafts.delete(key); }
    },
    async release(station: string): Promise<ReleaseStatus> {
      const data = await json(station, 'release');
      if (!object(data) || typeof data.canWrite !== 'boolean' || typeof data.canPublish !== 'boolean' ||
        typeof data.publicationEnabled !== 'boolean' || (data.publishedRevision !== null && !cloudRevision(data.publishedRevision)) ||
        !Array.isArray(data.history) || !data.history.every(cloudRevision)) throw Error('invalid-release-status');
      return { canWrite: data.canWrite, canPublish: data.canPublish, publicationEnabled: data.publicationEnabled,
        publishedRevision: data.publishedRevision, history: data.history,
        ...(typeof data.pilotUntil === 'string' ? { pilotUntil: data.pilotUntil } : {}),
        ...(typeof data.publishedPilotUntil === 'string' ? { publishedPilotUntil: data.publishedPilotUntil } : {}),
        ...(typeof data.pilotWindowActive === 'boolean' ? { pilotWindowActive: data.pilotWindowActive } : {}),
        ...(typeof data.publishedActive === 'boolean' ? { publishedActive: data.publishedActive } : {}),
        ...(typeof data.publicationEnded === 'boolean' ? { publicationEnded: data.publicationEnded } : {}) };
    },
    async validate(station: string, revision: string) {
      const result = await json(station, `revisions/${revision}/validate`, post('POST', {}));
      if (!object(result) || result.revision !== revision || !object(result.report) || !Array.isArray(result.report.issues)) {
        throw Error('invalid-validation-response');
      }
      // 5-F: 서버가 사전 검사와 게시에 같이 쓰는 목록입니다. 예전 서버 응답(findings 없음)은 검사 오류를 모두 차단 오류로 봅니다.
      const findings = Array.isArray(result.findings) ? parseFindings(result.findings) : parseFindings(result.report.issues.map(issue =>
        object(issue) ? { severity: 'blocker', code: issue.code, path: issue.path, target: typeof issue.recordId === 'string' ? { kind: 'document', id: issue.recordId } : null } : {}));
      const mediaToConfirm: MediaToConfirm[] = Array.isArray(result.mediaToConfirm) ? result.mediaToConfirm.flatMap(item =>
        object(item) && typeof item.key === 'string' && typeof item.id === 'string' && typeof item.kind === 'string' ? [{ key: item.key, id: item.id, kind: item.kind }] : []) : [];
      return { ready: result.publicationReady === true, mediaReady: result.mediaReady === true, controlReady: result.controlReady === true,
        confirmationVersion: typeof result.confirmationVersion === 'string' ? result.confirmationVersion : null, mediaToConfirm,
        mediaRejected: Array.isArray(result.mediaRejected) ? result.mediaRejected.filter((id): id is string => typeof id === 'string') : [],
        pathsReady: result.pathsReady !== false, pixelReady: result.pixelReady !== false, bytesReady: result.bytesReady !== false,
        findings, blockers: findings.filter(finding => finding.severity === 'blocker'), passage: readPassageSummary(result.passage),
        changes: readChanges(result.changes) };
    },
    async review(station: string, revision: string, kind: ProofKind) {
      return readReview(await json(station, `revisions/${revision}/${kind}`));
    },
    async saveReview(station: string, revision: string, kind: ProofKind, expected: string | null, body: object) {
      const condition: Record<string, string> = expected === null ? { 'If-None-Match': '*' } : { 'If-Match': `"${expected}"` };
      return readReview(await json(station, `revisions/${revision}/${kind}`, post('PUT', body, condition)));
    },
    async publish(station: string, revision: string, expectedPublishedRevision: string | null, confirmation: PublishConfirmation | null, rollback: boolean, approvedPilotUntil?: string, expectedPublishedPilotUntil?: string) {
      const result = await json(station, `revisions/${revision}/${rollback ? 'rollback' : 'publish'}`,
        post('POST', { revision, expectedPublishedRevision, confirmOperationalApproval: true, ...(confirmation ? { confirmation } : {}), approvedPilotUntil, expectedPublishedPilotUntil }), PUBLICATION_TIMEOUT_MS);
      const saved = pointer(result, station);
      if (saved.revision !== revision) throw Error('invalid-publication-revision');
      return saved;
    },
    async endPublication(station: string, revision: string, expectedPublishedPilotUntil?: string) {
      return pointer(await json(station, `revisions/${revision}/end`, post('POST', { expectedPublishedPilotUntil })), station);
    },
    async requestPublication(station: string, revision: string) {
      return request(station, `revisions/${revision}/publication-requests`,
        response => response.json() as Promise<{ status: string; publicationReady: false }>,
        { method: 'POST', headers: { 'X-Station-Intent': 'cloud-save' } });
    },
  };
}

const passageSources = ['own', 'inherited', 'draft-status', 'missing'] as const;
const ids = (value: unknown) => Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];

function readProposal(value: unknown): PassageProposal | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const source = passageSources.find(item => item === row.source);
  if (!source) return null;
  const states = row.states && typeof row.states === 'object' && !Array.isArray(row.states)
    ? Object.fromEntries(Object.entries(row.states as Record<string, unknown>).filter((entry): entry is [string, PassageState] =>
      entry[1] === 'open' || entry[1] === 'closed' || entry[1] === 'unknown')) : null;
  return { source, basedOn: typeof row.basedOn === 'string' ? row.basedOn : null, states };
}

function readPassageSummary(value: unknown): PassageSummary | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const source = passageSources.find(item => item === row.source);
  return source ? { source, basedOn: typeof row.basedOn === 'string' ? row.basedOn : null,
    closedEdgeIds: ids(row.closedEdgeIds), unknownEdgeIds: ids(row.unknownEdgeIds), defaultedEdgeIds: ids(row.defaultedEdgeIds) } : null;
}

function readChanges(value: unknown): ChangeList | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const items = (list: unknown): ChangeItem[] => Array.isArray(list) ? list.flatMap(item => item && typeof item === 'object' &&
    typeof (item as ChangeItem).kind === 'string' && typeof (item as ChangeItem).id === 'string' ? [{ kind: (item as ChangeItem).kind, id: (item as ChangeItem).id }] : []) : [];
  return { first: row.first === true, added: items(row.added), changed: items(row.changed), removed: items(row.removed) };
}
