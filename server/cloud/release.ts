import { authenticate, type AdminIdentity } from '../../vendor/mobile-station/server/cloud/auth.ts';
import { assertRevisionTransition } from '../../vendor/mobile-station/server/cloud/revisions.ts';
import { inspectDraftArchive } from '../../vendor/mobile-station/server/cloud/inspection.ts';
import { immutable, movePointer, readBytes, readJson, type StationBucket } from '../../vendor/mobile-station/server/cloud/storage.ts';
import { CLOUD_PROTOCOL, CLOUD_MAX_BYTES, boundedBody, cloudRevision, jsonBytes, parsePointer, sha256, type CloudManifest, type CloudPointer } from '../../vendor/mobile-station/src/cloud/protocol.ts';
import { findDjnPilotRoute, pilotDeadline, validateDjnPilotPublished, validatePublishedDataset, type PackageFile } from '../../vendor/mobile-station/packages/station-core/src/index.ts';
import { controlAttestation, controlStatus, opaqueReference, pilotControlStatus, record, utc } from './proofs.ts';
import { CONFIRMATION_VERSION, changeSummary, inputRecord, mediaKey, mediaRights, recordInputs, recordMediaConfirmation, sameMediaSet, staleApprovals } from './records.ts';
import { managedPublicCopy, type PublicCopy } from './publicCopy.ts';
import { blocker, issueFindings, limitBlocker, menuFindings, optionalFindings, pathBlocker, routeFindings, sortFindings, type Finding } from './findings.ts';
import { publicationPixels } from './pixels.ts';
import { passageLists, planPassage, readPassage, type PassagePlan } from './passage.ts';
import { CMS_MANAGED_ENGINE } from '../../vendor/mobile-station/packages/station-core/src/pilot.ts';
import { releaseConfig, type ReleaseEnv } from './config.ts';
import { pilotPublicationData } from './pilotPublication.ts';
import { lazyAnchors, type TrustAnchors } from './anchors.ts';

type Inspection = Awaited<ReturnType<typeof inspectDraftArchive>>;
type StoredDraft = Inspection & { archiveHash: string };
type Stored = Awaited<ReturnType<typeof readJson>>;
type PublishedPointer = CloudPointer & { history: string[]; pilotUntil?: string };
type Dependencies = { authenticate?: typeof authenticate; now?: () => Date; localHarness?: boolean };

class Failure extends Error {
  constructor(public readonly status: number, code: string) { super(code); }
}

function requireThat(value: unknown, status: number, code: string): asserts value {
  if (!value) throw new Failure(status, code);
}

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

async function bodyJson(request: Request, maximum: number) {
  requireThat(request.headers.get('Content-Type') === 'application/json', 415, 'json-required');
  try {
    const input: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await boundedBody(request.body, maximum)));
    requireThat(record(input), 400, 'invalid-json');
    return input;
  } catch {
    throw new Failure(400, 'invalid-json');
  }
}

/**
 * 게시·복구 요청(publish·rollback) 본문 한도입니다. 다른 API의 본문 한도는 그대로입니다.
 * - 게시 최종 확인은 확인할 사진 키(ID:revision:파일 해시) 전체를 한 번에 보냅니다. 키 하나는 CMS 형식으로 약 85~90자,
 *   JSON 배열 항목으로 88~93바이트이고, 키 밖의 고정부는 약 300바이트입니다.
 * - 이전 한도 8KiB는 확인 89건까지만 받아 실제 정규 후보(97~98건)의 확인 요청을 400으로 거부했습니다.
 * - 64KiB에서는 고정부 여유(PUBLISH_BODY_RESERVE)를 빼고 확인 목록 64,512바이트, CMS 형식 키 약 700건까지 들어갑니다.
 *   본문은 Content-Length와 관계없이 실제로 받은 바이트를 세며 읽고, 한도를 넘으면 기존 규약대로 400 invalid-json으로 거부합니다.
 */
export const PUBLISH_BODY_LIMIT = 64 * 1024;
/** 확인 목록 밖의 게시 요청 필드(revision·기대 공개 revision·확인 버전·시범 기간)에 남겨 두는 크기입니다. */
export const PUBLISH_BODY_RESERVE = 1024;

export const releaseRoot = (station: string) => `station-cloud/v1/real-station-release/${station}`;
const revisionPath = (base: string, revision: string) => `${base}/revisions/${revision}`;
const assetsOf = (inspected: Inspection) => inspected.draft.data.assets.map(({ id, path, revision, contentHash, byteLength, mimeType }) => ({ id, path, revision, contentHash, byteLength, mimeType }));

async function readPointer(bucket: StationBucket, base: string, station: string) {
  const stored = await readJson(bucket, `${base}/current.json`);
  const pointer = stored ? parsePointer(stored.value, station) : null;
  requireThat(!stored || pointer, 503, 'storage-integrity');
  return { stored, pointer };
}

function historyOf(stored: Stored): string[] {
  if (!stored) return [];
  const value = record(stored.value) ? stored.value.history : null;
  requireThat(Array.isArray(value) && value.every(cloudRevision), 503, 'storage-integrity');
  return value;
}

async function manifestAt(bucket: StationBucket, prefix: string, station: string, revision: string, kind: CloudManifest['kind']) {
  const stored = await readJson(bucket, `${prefix}/manifest.json`);
  if (!stored) return null;
  const value = stored.value;
  requireThat(record(value) && value.protocol === CLOUD_PROTOCOL && value.stationId === station && value.revision === revision &&
    value.kind === kind && cloudRevision(value.documentHash) && Array.isArray(value.assets), 503, 'storage-integrity');
  return value as unknown as CloudManifest;
}

async function draftAt(bucket: StationBucket, draftBase: string, station: string, revision: string): Promise<StoredDraft> {
  const prefix = revisionPath(draftBase, revision);
  const manifest = await manifestAt(bucket, prefix, station, revision, 'draft');
  requireThat(manifest, 404, 'version-unavailable');
  const zip = await readBytes(bucket, `${prefix}/package.zip`);
  requireThat(zip && await sha256(zip.bytes) === manifest.archiveHash, 503, 'storage-integrity');
  const inspected = await inspectDraftArchive(zip.bytes, false);
  requireThat(inspected.revision === revision && inspected.draft.data.station.id === station, 503, 'storage-integrity');
  return { ...inspected, archiveHash: manifest.archiveHash! };
}

async function storeDraft(bucket: StationBucket, base: string, station: string, inspected: Inspection, archive: Uint8Array, now: string) {
  const revision = inspected.revision;
  const prefix = revisionPath(base, revision);
  if (await manifestAt(bucket, prefix, station, revision, 'draft')) return;
  for (const asset of inspected.draft.data.assets) {
    await immutable(bucket, `${prefix}/${asset.path}`, inspected.contents.get(asset.path)!, asset.mimeType);
  }
  await immutable(bucket, `${prefix}/station.json`, inspected.bytes, 'application/json');
  const zipKey = `${prefix}/package.zip`;
  const written = await bucket.put(zipKey, archive, { onlyIf: { etagDoesNotMatch: '*' }, httpMetadata: { contentType: 'application/zip' } });
  const actual = written ? archive : (await readBytes(bucket, zipKey))?.bytes;
  requireThat(actual && (written || (await inspectDraftArchive(actual, false)).revision === revision), 503, 'storage-integrity');
  const manifest: CloudManifest = { protocol: CLOUD_PROTOCOL, kind: 'draft', stationId: station, revision,
    documentHash: revision, archiveHash: await sha256(actual), assets: assetsOf(inspected), savedAt: now };
  // 같은 snapshot의 동시 제출은 같은 데이터와 바이트입니다. 최초 manifest의 서버 시각을 보존합니다.
  await bucket.put(`${prefix}/manifest.json`, jsonBytes(manifest), { onlyIf: { etagDoesNotMatch: '*' }, httpMetadata: { contentType: 'application/json' } });
}

type PublishedDocument = { kind: 'published'; schemaVersion: '1.1'; publicationVersion: string; publishedAt: string; contentHash: string;
  engineVersion: string; data: Inspection['draft']['data'] };
interface Prepared {
  document: PublishedDocument;
  files: PackageFile[];
  /** 같은 revision의 공개 문서가 이미 저장되어 있어 그대로 다시 쓰는 경우(재게시·되돌리기·시범 갱신) */
  existing: boolean;
  /** 새로 만든 managed 공개 사본의 토큰 대응·누출 검사 결과. 기존 문서·시범 문서는 null */
  copy: PublicCopy | null;
}

/**
 * 사전 검사와 실제 게시가 함께 쓰는 공개 문서 준비 단계입니다(같은 함수·같은 엔진·같은 공개 사본).
 * - 같은 revision의 공개 문서가 이미 있으면 다시 만들지 않고 저장된 불변 문서를 씁니다. 엔진·자산 참조·바이트가 그대로입니다.
 * - 새 revision이면 초안에서 공개 사본을 만듭니다.
 */
async function preparePublication(bucket: StationBucket, publicBase: string, stationRoot: string, station: string, revision: string,
  inspected: StoredDraft, now: string, pilot: boolean, anchors: () => Promise<TrustAnchors>): Promise<Prepared> {
  const prefix = revisionPath(publicBase, revision);
  const manifest = await manifestAt(bucket, prefix, station, revision, 'published');
  if (manifest) {
    const stored = await readBytes(bucket, `${prefix}/station.json`);
    requireThat(stored && await sha256(stored.bytes) === manifest.documentHash, 503, 'storage-integrity');
    const document = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(stored.bytes)) as PublishedDocument;
    requireThat(record(document) && document.publicationVersion === revision, 503, 'storage-integrity');
    const files = manifest.assets.map(({ path, contentHash, byteLength, mimeType }) => ({ path, contentHash, byteLength, mimeType }));
    return { document, files, existing: true, copy: null };
  }
  // 5-H 엔진 정책: 시범(djn-pilot-1·djn-managed-1)은 이미 게시한 revision의 기간 갱신·종료와 소비 호환만 합니다.
  // 새 자료는 정규 cms-managed-1로만 게시합니다. 만료된 시범 자료를 새 문서로 복제하지 않습니다.
  requireThat(!pilot, 409, 'pilot-revision-closed');
  const copy = await managedPublicCopy(inspected.draft.data, inspected.archiveHash, ref => inputRecord(bucket, stationRoot, ref), anchors);
  const data = copy.data as Inspection['draft']['data'];
  const document: PublishedDocument = { kind: 'published', schemaVersion: '1.1', publicationVersion: revision, publishedAt: now,
    contentHash: await sha256(jsonBytes(data)), engineVersion: CMS_MANAGED_ENGINE, data };
  const paths = new Set(data.assets.map(asset => asset.path));
  return { document, files: inspected.files.filter(file => paths.has(file.path)), existing: false, copy };
}

/** 준비한 공개 문서를 불변 위치에 씁니다. 기존 문서는 다시 쓰지 않고 저장된 자산 바이트가 온전한지만 확인합니다. */
async function commitPublication(bucket: StationBucket, prefix: string, station: string, revision: string, prepared: Prepared,
  inspected: StoredDraft, pilot: boolean) {
  const validate = pilot ? validateDjnPilotPublished : validatePublishedDataset;
  requireThat(validate(prepared.document, prepared.files).ok, 422, 'invalid-publication');
  if (prepared.existing) {
    for (const file of prepared.files) {
      const stored = await readBytes(bucket, `${prefix}/${file.path}`);
      requireThat(stored && await sha256(stored.bytes) === file.contentHash, 503, 'storage-integrity');
    }
    return;
  }
  const { document: candidate, files } = prepared;
  const paths = new Set(files.map(file => file.path));
  for (const asset of candidate.data.assets) {
    await immutable(bucket, `${prefix}/${asset.path}`, inspected.contents.get(asset.path)!, asset.mimeType);
  }
  const documentKey = `${prefix}/station.json`;
  const proposed = jsonBytes(candidate);
  const written = await bucket.put(documentKey, proposed, { onlyIf: { etagDoesNotMatch: '*' }, httpMetadata: { contentType: 'application/json' } });
  const document = written ? proposed : (await readBytes(bucket, documentKey))?.bytes;
  requireThat(document, 503, 'storage-integrity');
  const published: unknown = JSON.parse(new TextDecoder().decode(document));
  const checked = validate(published, files);
  requireThat(checked.ok && checked.value.dataset.publicationVersion === revision && checked.value.dataset.engineVersion === candidate.engineVersion &&
    checked.value.dataset.contentHash === candidate.contentHash &&
    await sha256(jsonBytes(checked.value.dataset.data)) === candidate.contentHash, 503, 'storage-integrity');
  const manifest: CloudManifest = { protocol: CLOUD_PROTOCOL, kind: 'published', stationId: station, revision,
    documentHash: await sha256(document), archiveHash: null, assets: assetsOf(inspected).filter(asset => paths.has(asset.path)), savedAt: checked.value.dataset.publishedAt };
  await immutable(bucket, `${prefix}/manifest.json`, jsonBytes(manifest), 'application/json');
}

/** 변경 요약용으로 현재 공개 문서의 data를 읽습니다. 읽을 수 없으면 null(요약에서 첫 게시로 보지 않도록 호출부가 구분). */
async function publishedData(bucket: StationBucket, publicBase: string, revision: string): Promise<Inspection['draft']['data'] | null> {
  const stored = await readJson(bucket, `${revisionPath(publicBase, revision)}/station.json`);
  return record(stored?.value) && record(stored.value.data) ? stored.value.data as unknown as Inspection['draft']['data'] : null;
}

function expectedMatch(request: Request, current: string | null) {
  const match = request.headers.get('If-Match');
  const none = request.headers.get('If-None-Match');
  requireThat((match !== null) !== (none !== null), 428, 'revision-required');
  requireThat(current === null ? none === '*' : match === `"${current}"`, 409, 'revision-conflict');
}

async function serveResource(bucket: StationBucket, base: string, station: string, revision: string, admin: boolean, field: string, assetId?: string, pilotUntil?: string) {
  const prefix = revisionPath(base, revision);
  const manifest = await manifestAt(bucket, prefix, station, revision, admin ? 'draft' : 'published');
  requireThat(manifest, 404, 'version-unavailable');
  if (field === 'manifest') return response(pilotUntil ? { ...manifest, pilotUntil } : manifest);
  const asset = assetId ? manifest.assets.find(a => a.id === assetId) : null;
  requireThat(!assetId || asset, 404, 'asset-unavailable');
  const file = await readBytes(bucket, `${prefix}/${asset?.path ?? (field === 'package' ? 'package.zip' : 'station.json')}`);
  requireThat(file && await sha256(file.bytes) === (asset?.contentHash ?? (field === 'package' ? manifest.archiveHash : manifest.documentHash)), 503, 'storage-integrity');
  return new Response(Uint8Array.from(file.bytes), { headers: {
    'Content-Type': asset?.mimeType ?? (field === 'package' ? 'application/zip' : 'application/json'),
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox",
    ...(asset?.mimeType === 'image/svg+xml' ? { 'Content-Disposition': 'attachment' } : {}),
  } });
}

/** CMS Pages 실역사 경계입니다. 기존 모바일 TEST staging과 R2 바인딩·경로를 공유하지 않습니다. */
export function createReleaseHandler(deps: Dependencies = {}) {
  return async ({ request, env }: { request: Request; env: ReleaseEnv }) => {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    const admin = url.pathname.startsWith('/api/admin/');
    const config = releaseConfig(env, url, deps.localHarness);
    const cors = (result: Response) => {
      if (!admin && config?.publicOrigin && origin === config.publicOrigin) {
        result.headers.set('Access-Control-Allow-Origin', origin);
        result.headers.set('Access-Control-Allow-Credentials', 'true');
        result.headers.set('Vary', 'Origin');
      }
      return result;
    };
    try {
      requireThat(config, 503, 'release-unavailable');
      requireThat(!url.search && !url.hash && !/%|\\|\/\//.test(url.pathname), 400, 'invalid-request');
      const match = /^\/api\/(?:admin\/)?stations\/([A-Z][A-Z0-9]{0,15})\/(.+)$/.exec(url.pathname);
      const { bucket, stationId: station, maximum } = config;
      requireThat(match?.[1] === station, 404, 'station-not-registered');
      const pilot = match[2]!.startsWith('pilot/');
      const action = pilot ? match[2]!.slice('pilot/'.length) : match[2]!;
      const method = request.method;
      const now = (deps.now ?? (() => new Date()))().toISOString();
      const deadline = pilot && station === 'DJN' ? pilotDeadline(env.STATION_DJN_PILOT_UNTIL, Date.parse(now)) : null;
      requireThat(!pilot || station === 'DJN', 404, 'pilot-unavailable');
      const storedPilotUntil = (stored: Stored) => {
        const value = record(stored?.value) ? stored.value.pilotUntil : null;
        return utc(value) ? value : null;
      };
      const publicationEnded = (stored: Stored) => record(stored?.value) && stored.value.ended === true;
      const pilotExpiry = (stored: Stored) => {
        const saved = pilotDeadline(storedPilotUntil(stored), Date.parse(now));
        return saved;
      };
      const publicationEnabled = pilot ? env.STATION_DJN_PILOT_PUBLISH_ENABLED === 'true' : env.STATION_PUBLISH_ENABLED === 'true';
      const stationRoot = releaseRoot(station);
      const root = stationRoot + (pilot ? '/pilot' : ''), draftBase = `${root}/draft`, publicBase = `${root}/published`;
      const operation = (kind: 'media' | 'control', revision: string) => `${root}/operations/${revision}/${kind}.json`;
      // 정규 게시가 한 번이라도 있었다는 영속 표시입니다(포인터 없음과 미게시를 구분). 처음 쓴 값을 바꾸지 않습니다.
      const publishedMarker = `${publicBase}/published-marker.json`;
      const ensurePublishedMarker = async (revision: string) => {
        if (pilot || await readJson(bucket, publishedMarker)) return;
        await bucket.put(publishedMarker, jsonBytes({ protocol: CLOUD_PROTOCOL, stationId: station, firstRevision: revision, recordedAt: now }),
          { onlyIf: { etagDoesNotMatch: '*' }, httpMetadata: { contentType: 'application/json' } });
      };
      const controlOf = (value: unknown, revision: string, checkedAt: string) => pilot
        ? pilotControlStatus(value, revision) : controlStatus(value, revision, checkedAt, maximum);
      const currentControl = async (revision: string) => pilotControlStatus((await readJson(bucket, operation('control', revision)))?.value, revision);
      // 5-G: 정규 managed 게시의 통행 상태 계획(저장된 기록·공개 중 revision에서 승계·첫 게시 초안 상태). 시간 만료 없음.
      const passagePlanFor = async (revision: string, edges: Inspection['draft']['data']['edges']) => {
        const { pointer, stored } = await readPointer(bucket, publicBase, station);
        const own = await readJson(bucket, operation('control', revision));
        let current: Parameters<typeof planPassage>[0]['current'] = null;
        if (pointer && pointer.revision !== revision) {
          const published = await publishedData(bucket, publicBase, pointer.revision);
          requireThat(published, 503, 'storage-integrity');
          const saved = await readJson(bucket, operation('control', pointer.revision));
          current = { revision: pointer.revision, edges: published.edges, record: readPassage(saved?.value, pointer.revision, published.edges) };
        }
        const plan = planPassage({ edges, own: readPassage(own?.value, revision, edges), current, published: Boolean(pointer),
          restoring: historyOf(stored).includes(revision) });
        return { plan, etag: own?.etag ?? null };
      };
      // 5-I: 변경사항 요약은 관리자가 저장한 초안끼리 비교합니다(공개 사본의 토큰은 revision마다 달라 비교에 쓰지 않음).
      // 지금 공개 중인 revision의 초안이 없으면(기존 기록) 그 공개 문서와 비교합니다.
      const changesFor = async (revision: string, next: Inspection['draft']['data']) => {
        const { pointer } = await readPointer(bucket, publicBase, station);
        if (!pointer) return changeSummary(null, next);
        if (pointer.revision === revision) return changeSummary(next, next);
        const before = await draftAt(bucket, draftBase, station, pointer.revision).then(found => found.draft.data)
          .catch(() => publishedData(bucket, publicBase, pointer.revision));
        return before ? changeSummary(before, next) : null;
      };
      const closureOf = (plan: PassagePlan) => plan.states
        ? { status: 'fresh' as const, closedEdgeIds: Object.keys(plan.states).filter(id => plan.states![id] !== 'open').sort() } : { status: 'unavailable' as const };
      let identity: AdminIdentity | null = null;
      if (admin) {
        identity = await (deps.authenticate ?? authenticate)(request, env, station);
        requireThat(identity, 401, 'admin-required');
        if (method !== 'GET') {
          requireThat(identity.canWrite, 403, 'write-not-authorized');
          requireThat(origin === url.origin && request.headers.get('X-Station-Intent') === 'cloud-save', 403, 'origin-denied');
        }
      } else requireThat(method === 'GET', 405, 'method-not-allowed');
      const base = admin ? draftBase : publicBase;
      if (method === 'GET' && action === 'current') {
        const { pointer, stored } = await readPointer(bucket, base, station);
        if (pilot && !admin && pointer) requireThat(pilotExpiry(stored), 404, 'pilot-unavailable');
        if (!pilot && !admin) {
          // 5-H(모바일 3단계 합의): 한 번도 게시하지 않음 → no-current-version(모바일이 이때만 시범으로 넘어감),
          // 게시를 내림 → publication-ended(시범으로 넘어가지 않음). 게시 기록이 있는데 포인터가 없으면 미게시로 단정하지 않습니다.
          if (!pointer) {
            requireThat(!(await readJson(bucket, publishedMarker)), 503, 'storage-integrity');
            throw new Failure(404, 'no-current-version');
          }
          requireThat(!publicationEnded(stored), 404, 'publication-ended');
        }
        requireThat(pointer && (admin || !publicationEnded(stored)), 404, 'version-unavailable');
        return cors(response(pointer));
      }
      if (admin && method === 'GET' && action === 'release') {
        const { pointer, stored } = await readPointer(bucket, publicBase, station);
        // 표시가 생기기 전에 게시된 기존 정규 포인터도 관리자가 상태를 열면 게시 기록으로 남깁니다.
        if (pointer && identity!.canWrite) await ensurePublishedMarker(pointer.revision);
        return response({ canWrite: identity!.canWrite, canPublish: identity!.canPublish, publicationEnabled,
          publishedRevision: pointer?.revision ?? null, publishedActive: Boolean(pointer && !publicationEnded(stored) && (!pilot || pilotExpiry(stored))), history: pilot ? [] : historyOf(stored),
          ...(pilot ? {} : { publicationEnded: Boolean(pointer && publicationEnded(stored)) }),
          ...(pilot ? { pilotUntil: deadline, publishedPilotUntil: storedPilotUntil(stored), pilotWindowActive: Boolean(pilotExpiry(stored)) } : {}) });
      }
      if (admin && method === 'PUT' && action === 'draft') {
        requireThat(request.headers.get('Content-Type') === 'application/zip', 415, 'zip-required');
        const { pointer, stored } = await readPointer(bucket, draftBase, station);
        expectedMatch(request, pointer?.revision ?? null);
        let archive: Uint8Array;
        let inspected: Inspection;
        try { archive = await boundedBody(request.body, CLOUD_MAX_BYTES, 120_000); inspected = await inspectDraftArchive(archive, false); }
        catch { throw new Failure(422, 'invalid-draft-or-assets'); }
        requireThat(inspected.draft.data.station.id === station && inspected.draft.data.assets.every(a => a.source !== 'synthetic'), 422, 'station-or-source-mismatch');
        let previous: Inspection['draft'] | null = null;
        if (pointer && pointer.revision !== inspected.revision) {
          const old = await readBytes(bucket, `${revisionPath(draftBase, pointer.revision)}/station.json`);
          requireThat(old && await sha256(old.bytes) === pointer.revision, 503, 'storage-integrity');
          previous = JSON.parse(new TextDecoder().decode(old.bytes)) as Inspection['draft'];
          try { assertRevisionTransition(previous, inspected.draft); }
          catch { throw new Failure(422, 'invalid-record-revision'); }
          // 같은 자산 ID의 파일이 바뀌면 이전 파일의 사용 승인을 쓰지 않습니다.
          requireThat(staleApprovals(previous.data, inspected.draft.data).length === 0, 422, 'stale-media-approval');
        }
        if (pointer?.revision === inspected.revision) return response({ pointer, publicationReady: false, technicalPublicationReady: inspected.report.publicationReady });
        await storeDraft(bucket, draftBase, station, inspected, archive, now);
        // 처음 보는 거리·축척 입력 참조에 로그인 관리자·서버 시각을 붙여 기록합니다(입력 사실만, 검증 아님).
        await recordInputs(bucket, stationRoot, previous?.data ?? null, inspected.draft.data,
          { actor: identity!.subject, recordedAt: now, draftRevision: inspected.revision });
        const next: CloudPointer = { protocol: CLOUD_PROTOCOL, stationId: station, revision: inspected.revision, updatedAt: now };
        requireThat(await movePointer(bucket, `${draftBase}/current.json`, next, stored?.etag ?? null), 409, 'revision-conflict');
        return response({ pointer: next, publicationReady: false, technicalPublicationReady: inspected.report.publicationReady }, 201);
      }

      const resource = /^revisions\/([a-f0-9]{64})\/(manifest|station|package|control|assets\/([A-Z][A-Z0-9-]+))$/.exec(action);
      if (method === 'GET' && resource) {
        const [, revision = '', field = '', assetId] = resource;
        let servedDeadline: string | undefined;
        if (!admin) {
          const { pointer, stored } = await readPointer(bucket, publicBase, station);
          if (pilot) {
            servedDeadline = pilotExpiry(stored) ?? undefined;
            requireThat(servedDeadline && pointer?.revision === revision, 404, 'version-unavailable');
          }
          requireThat(pointer && !publicationEnded(stored) && (pointer.revision === revision || (!pilot && historyOf(stored).includes(revision))), 404, 'version-unavailable');
          requireThat(field !== 'package', 404, 'version-unavailable');
          if (field === 'control') return cors(response(await currentControl(revision)));
        } else if (field === 'control') return response({ status: 'unavailable' });
        return cors(await serveResource(bucket, base, station, revision, admin, field, assetId, servedDeadline));
      }

      const commands = /^revisions\/([a-f0-9]{64})\/(media-review|control-review|passage|validate|publication-requests|publish|rollback|end)$/.exec(action);
      requireThat(admin && commands, 404, 'not-found');
      const [, revision = '', command = ''] = commands;
      if (command === 'passage') {
        requireThat(identity!.canPublish, 403, 'publisher-required');
        const key = operation('control', revision);
        const saved = await readJson(bucket, key);
        if (method === 'GET') {
          // 정규: 저장된 기록이 없을 때 입력 화면의 기본값으로 쓸 승계 계획을 함께 돌려줍니다(저장하지 않음).
          const proposal = pilot ? null : (await passagePlanFor(revision, (await draftAt(bucket, draftBase, station, revision)).draft.data.edges)).plan;
          return response({ etag: saved?.etag ?? null, review: saved?.value ?? null, ...(proposal ? { proposal } : {}) });
        }
        requireThat(method === 'PUT', 405, 'method-not-allowed');
        expectedMatch(request, saved?.etag ?? null);
        const { draft } = await draftAt(bucket, draftBase, station, revision);
        const data = pilot ? pilotPublicationData(draft.data) : draft.data;
        const { edges } = await bodyJson(request, 1024 * 1024);
        requireThat(Array.isArray(edges) && edges.length === data.edges.length && edges.length > 0, 422, 'invalid-control-state');
        const ids = new Set(data.edges.map(edge => edge.id));
        const closedEdgeIds: string[] = [];
        const unknownEdgeIds: string[] = [];
        for (const row of edges) {
          requireThat(record(row) && typeof row.id === 'string' && ids.delete(row.id) &&
            (row.status === 'open' || row.status === 'closed' || row.status === 'unknown'), 422, 'invalid-control-state');
          if (row.status === 'closed') closedEdgeIds.push(row.id);
          if (row.status === 'unknown') unknownEdgeIds.push(row.id);
        }
        const entry = { revision, actor: identity!.subject, recordedAt: now, edgeCount: edges.length,
          closedEdgeIds: closedEdgeIds.sort(), unknownEdgeIds: unknownEdgeIds.sort() };
        await immutable(bucket, `${root}/operations/${revision}/audit/${crypto.randomUUID()}.json`, jsonBytes({ kind: 'passage', entry }), 'application/json');
        const written = await movePointer(bucket, key, entry, saved?.etag ?? null);
        requireThat(written, 409, 'revision-conflict');
        return response({ etag: written.etag, review: entry });
      }
      if (command === 'end') {
        requireThat(identity!.canPublish, 403, 'publication-not-authorized');
        requireThat(method === 'POST', 405, 'method-not-allowed');
        const body = await bodyJson(request, 8192);
        const { pointer, stored } = await readPointer(bucket, publicBase, station);
        const previous = storedPilotUntil(stored);
        requireThat(pointer?.revision === revision && (!pilot || (previous && body.expectedPublishedPilotUntil === previous)),
          409, 'publication-conflict');
        // 정규: 이미 내린 게시의 재요청은 저장된 상태를 그대로 돌려줍니다(종료 상태는 포인터에 남아 재시작 후에도 유지).
        if (!pilot && publicationEnded(stored)) return response(pointer);
        await ensurePublishedMarker(revision);
        const next = { ...pointer, history: historyOf(stored), ...(pilot ? { pilotUntil: now } : { ended: true }), updatedAt: now };
        await immutable(bucket, `${root}/operations/${revision}/audit/${crypto.randomUUID()}.json`, jsonBytes(pilot
          ? { command, actor: identity!.subject, recordedAt: now, previousPilotUntil: previous, pilotUntil: now }
          : { kind: 'publication-end', command, actor: identity!.subject, recordedAt: now, station, revision }), 'application/json');
        requireThat(await movePointer(bucket, `${publicBase}/current.json`, next, stored?.etag ?? null), 409, 'publication-conflict');
        return response(next);
      }
      // 5단계: 승인 코드 기반 미디어 검토와 근거 코드·유효 시간 기반 통행 확인은 정규 게시에서 쓰지 않습니다.
      // 기존 시범 포인터의 통행 확인 API만 호환을 위해 남깁니다.
      requireThat(command !== 'media-review' && (command !== 'control-review' || pilot), 404, 'not-found');
      if (command === 'control-review') {
        requireThat(identity!.canPublish, 403, 'publisher-required');
        const kind = 'control';
        const key = operation(kind, revision);
        const saved = await readJson(bucket, key);
        if (method === 'GET') {
          // 정규: 저장된 기록이 없을 때 입력 화면의 기본값으로 쓸 승계 계획을 함께 돌려줍니다(저장하지 않음).
          const proposal = pilot ? null : (await passagePlanFor(revision, (await draftAt(bucket, draftBase, station, revision)).draft.data.edges)).plan;
          return response({ etag: saved?.etag ?? null, review: saved?.value ?? null, ...(proposal ? { proposal } : {}) });
        }
        requireThat(method === 'PUT', 405, 'method-not-allowed');
        expectedMatch(request, saved?.etag ?? null);
        const inspected = await draftAt(bucket, draftBase, station, revision);
        const body = await bodyJson(request, 1024 * 1024);
        const previous = saved?.value;
        if (body.revoke !== true && record(previous) && previous.revoked !== true) {
          // 차단 추가·유지는 재확인 없이 바로 반영합니다. 차단 해제(closed→open)와 만료된 기록의 대체만 전 구간 현장 재확인을 요구합니다.
          const before = controlOf(previous, revision, now);
          const closedBefore = new Set(before.status === 'fresh' ? before.closedEdgeIds : []);
          const extendsWindow = utc(previous.validUntil) && utc(body.validUntil) && body.validUntil > previous.validUntil;
          const reopens = before.status !== 'fresh' || extendsWindow || !Array.isArray(body.edges) ||
            body.edges.some(row => record(row) && row.status === 'open' && typeof row.id === 'string' && closedBefore.has(row.id));
          requireThat(!reopens || body.reconfirmedAll === true, 422, 'control-reconfirmation-required');
        }
        const data = pilot ? pilotPublicationData(inspected.draft.data) : inspected.draft.data;
        const attestation = body.revoke === true ?
          (opaqueReference(body.evidenceRef) && saved ? { revoked: true, evidenceRef: body.evidenceRef } : null) :
          controlAttestation(body, data, now, maximum);
        requireThat(attestation, 422, 'invalid-control-review');
        const entry = { ...attestation, revision, actor: identity!.subject, recordedAt: now };
        await immutable(bucket, `${root}/operations/${revision}/audit/${crypto.randomUUID()}.json`, jsonBytes({ kind, entry }), 'application/json');
        const written = await movePointer(bucket, key, entry, saved?.etag ?? null);
        requireThat(written, 409, 'revision-conflict');
        return response({ etag: written.etag, review: entry });
      }

      requireThat(method === 'POST', 405, 'method-not-allowed');
      // 게시·복구는 공개 자료를 준비하기 전에 게시 권한과 게시 스위치부터 확인합니다(권한 오류를 다른 오류와 구분).
      if (command === 'publish' || command === 'rollback') requireThat(identity!.canPublish && publicationEnabled, 403, 'publication-not-authorized');
      const inspected = await draftAt(bucket, draftBase, station, revision);
      // 6-A: 이전 승인·검증은 서버가 저장한 기존 공개본과 확인 기록으로만 인정합니다(초안 ZIP의 상태 값만으로 믿지 않음).
      const anchors = lazyAnchors(bucket, stationRoot);
      const prepared = await preparePublication(bucket, publicBase, stationRoot, station, revision, inspected, now, pilot, anchors);
      const { document } = prepared;
      const data = document.data;
      // 사용 권한: 사용 불가(rejected)는 차단, 서버 기록으로 이전 승인을 확인할 수 없는 사진은 게시 최종 확인에서 관리자가 확인합니다(자동 승인 없음).
      const rights = await mediaRights(bucket, stationRoot, data.assets, anchors);
      const mediaReady = rights.rejected.length === 0;
      const mediaToConfirm = rights.pending.map(asset => ({ key: mediaKey(asset), id: asset.id, kind: asset.kind, revision: asset.revision, contentHash: asset.contentHash }));
      const passage = pilot ? null : await passagePlanFor(revision, data.edges);
      const control = passage ? closureOf(passage.plan) : await currentControl(revision);
      const controlReady = control.status === 'fresh';
      const validate = pilot ? validateDjnPilotPublished : validatePublishedDataset;
      const candidate = validate(document, prepared.files);
      const report = candidate.ok ? candidate.value.report : {
        structurallyValid: true, publicationReady: false, issues: candidate.error.issues,
      };
      const source = pilot ? pilotPublicationData(inspected.draft.data) : inspected.draft.data;
      const pathsReadyFor = (status: typeof control) => !pilot || (candidate.ok && status.status === 'fresh' &&
        data.qrLocations.length * data.destinations.length <= 48 && data.qrLocations.every(qr => data.destinations.every(destination =>
          findDjnPilotRoute(candidate.value.dataset, { stationId: station, publicationVersion: revision, origin: { kind: 'qr', qrId: qr.id },
            destinationId: destination.id, profile: 'shortest' },
          { purpose: 'operational', engineVersion: document.engineVersion, publicationTrusted: true, closure: status }).ok)));
      const pathsReady = pathsReadyFor(control);
      // 모바일 공개본 로더와 같은 기준의 래스터 화소 합계입니다(정규·시범 공통). 초안 저장에서는 검사하지 않고 사전 검사·게시에서만 막습니다.
      const pixels = publicationPixels(data.assets, inspected.files, inspected.contents);
      const pixelReady = pixels.unverifiedAssetIds.length === 0 && pixels.total <= pixels.limit;
      // 게시 최종 확인 목록이 게시 요청 본문 한도에 들어가는지 미리 봅니다. 사전 검사를 통과한 게시가 본문 한도로 거부되지 않게 합니다.
      const confirmationBytes = jsonBytes(mediaToConfirm.map(item => item.key)).byteLength;
      const confirmationReady = confirmationBytes <= PUBLISH_BODY_LIMIT - PUBLISH_BODY_RESERVE;
      const bytesReady = (jsonBytes(document).byteLength <= 5 * 1024 * 1024 &&
        data.assets.reduce((sum, asset) => sum + asset.byteLength, jsonBytes(document).byteLength) <= CLOUD_MAX_BYTES);
      // 공개 사본에 원래 내부 참조나 내부 도면처럼 보이는 문자열이 남으면 게시하지 않습니다.
      const publicCopyReady = !prepared.copy || prepared.copy.leaks.length === 0;
      // 5-F: 사전 검사와 실제 게시는 이 한 목록으로 판정합니다. 차단 오류가 하나도 없을 때만 게시할 수 있습니다.
      const findings: Finding[] = [...issueFindings(report.issues, data)];
      if (!candidate.ok && report.issues.length === 0) findings.push(blocker('publication.invalid', { kind: 'document', id: station }));
      for (const leak of prepared.copy?.leaks ?? []) findings.push(pathBlocker('public-copy.internal-reference', leak.path, data));
      for (const asset of rights.rejected) findings.push(blocker('media.rejected', { kind: 'asset', id: asset.id }));
      if (!controlReady) findings.push(blocker('passage.unavailable', { kind: 'document', id: station }));
      if (!bytesReady) findings.push(blocker('publication.too-large', { kind: 'document', id: station }));
      if (pilot && !pathsReady) findings.push(blocker('pilot.route-unavailable', { kind: 'document', id: station }));
      if (pilot && !pixelReady) findings.push(blocker('pilot.pixel-limit', { kind: 'document', id: station }));
      if (!pilot) {
        for (const id of pixels.unverifiedAssetIds) findings.push(blocker('publication.pixel-unverified', { kind: 'asset', id }));
        if (pixels.total > pixels.limit) {
          findings.push(limitBlocker('publication.pixel-limit', { kind: 'document', id: station }, { value: pixels.total, limit: pixels.limit, unit: 'pixels' }));
        }
      }
      if (!confirmationReady) {
        findings.push(limitBlocker('publication.confirmation-too-large', { kind: 'document', id: station },
          { value: confirmationBytes + PUBLISH_BODY_RESERVE, limit: PUBLISH_BODY_LIMIT, unit: 'bytes' }));
      }
      // 연결 검사는 cms-managed-1 문서에만 합니다. 이미 게시된 이전 엔진 문서는 다시 쓰지 않으므로 그 시점의 판정을 그대로 둡니다.
      if (!pilot && document.engineVersion === CMS_MANAGED_ENGINE) {
        // 권장사항은 차단 오류가 있어도 함께 보입니다. 경로 연결은 모바일 검사를 통과한 문서에서만 계산할 수 있습니다.
        findings.push(...optionalFindings(source, data), ...menuFindings(source));
        if (candidate.ok) findings.push(...routeFindings(candidate.value.dataset, prepared.files, control.status === 'fresh' ? control : null));
      }
      const sorted = sortFindings(findings);
      const changes = await changesFor(revision, inspected.draft.data);
      const blockerCount = sorted.filter(finding => finding.severity === 'blocker').length;
      const ready = blockerCount === 0;
      if (command === 'validate') return response({ revision, publicationReady: ready, report, findings: sorted, blockerCount,
        recommendationCount: sorted.length - blockerCount, changes, mediaReady, controlReady,
        ...(passage ? { passage: { source: passage.plan.source, basedOn: passage.plan.basedOn, ...(passage.plan.states ? passageLists(passage.plan.states) : {}),
          inheritedEdgeIds: passage.plan.inheritedEdgeIds, defaultedEdgeIds: passage.plan.defaultedEdgeIds } } : {}),
        engineVersion: document.engineVersion, contentHash: document.contentHash, confirmationVersion: CONFIRMATION_VERSION,
        mediaToConfirm, mediaRejected: rights.rejected.map(asset => asset.id), mediaUnrecordedApproval: rights.unrecorded.map(asset => asset.id), publicCopyReady, existingPublication: prepared.existing,
        publicCopyLeaks: prepared.copy?.leaks ?? [], untrustedDistanceEdgeIds: prepared.copy?.untrustedDistanceEdgeIds ?? [],
        pixels: { total: pixels.total, limit: pixels.limit, unverifiedAssetIds: pixels.unverifiedAssetIds },
        confirmationSize: { bytes: confirmationBytes + PUBLISH_BODY_RESERVE, limit: PUBLISH_BODY_LIMIT },
        ...(pilot ? { pathsReady: Boolean(pathsReady), pixelReady, bytesReady } : {}) });
      if (command === 'publication-requests') {
        const status = ready ? 'awaiting-publisher-approval' : 'blocked';
        await immutable(bucket, `${root}/operations/${revision}/requests/${crypto.randomUUID()}.json`, jsonBytes({
          status, mediaReady, controlReady, actor: identity!.subject, requestedAt: now, report,
        }), 'application/json');
        return response({ revision, status, publicationReady: false }, 202);
      }

      requireThat(identity!.canPublish && publicationEnabled, 403, 'publication-not-authorized');
      requireThat(ready, 409, 'publication-not-ready');
      const body = await bodyJson(request, PUBLISH_BODY_LIMIT);
      requireThat(body.confirmOperationalApproval === true && body.revision === revision, 400, 'approval-required');
      // 게시 최종 확인 한 번에 운영 공개와 새로 추가·변경된 사진의 사용 권한을 함께 확인합니다(승인 코드 없음).
      const confirmation = record(body.confirmation) ? body.confirmation : null;
      requireThat((pilot && !confirmation && rights.pending.length === 0) || confirmation?.version === CONFIRMATION_VERSION, 400, 'confirmation-required');
      // 확인할 사진이 남아 있으면 관리자가 본 목록과 서버 목록이 같아야 합니다(그사이 바뀌었으면 다시 확인).
      requireThat(rights.pending.length === 0 || sameMediaSet(confirmation?.media, rights.pending), 409, 'confirmation-outdated');
      const { pointer, stored } = await readPointer(bucket, publicBase, station);
      const requestedUntil = pilot ? pilotDeadline(body.approvedPilotUntil ?? deadline, Date.parse(now)) : null;
      requireThat(!pilot || requestedUntil, 400, 'pilot-period-required');
      function matchesPublication(current: Awaited<ReturnType<typeof readPointer>>) {
        const saved = storedPilotUntil(current.stored);
        return current.pointer?.revision === revision && !publicationEnded(current.stored) && (!pilot || (saved !== null && saved === requestedUntil));
      }
      const renewing = pilot && pointer?.revision === revision && !matchesPublication({ pointer, stored });
      if (command === 'publish') {
        requireThat((await readPointer(bucket, draftBase, station)).pointer?.revision === revision, 409, 'draft-no-longer-current');
        // 같은 자료의 기간 연장은 새 승인으로 처리하고, 그 이후의 재시도에는 확정된 포인터를 반환합니다.
        if (matchesPublication({ pointer, stored })) return response(pointer);
        requireThat(!renewing || (body.approvedPilotUntil === requestedUntil &&
          body.expectedPublishedPilotUntil === storedPilotUntil(stored)), 409, 'publication-conflict');
      }
      requireThat(body.expectedPublishedRevision === (pointer?.revision ?? null), 409, 'publication-conflict');
      const history = historyOf(stored);
      const prefix = revisionPath(publicBase, revision);
      if (command === 'rollback') {
        requireThat(!pilot, 409, 'rollback-version-unavailable');
        requireThat(pointer && history.includes(revision) && revision !== pointer.revision, 409, 'rollback-version-unavailable');
        requireThat(await manifestAt(bucket, prefix, station, revision, 'published'), 503, 'storage-integrity');
      }
      // 복구·재게시는 저장된 불변 문서와 자산을 다시 대조만 합니다. 부분 업로드가 실패하면 기존 current가 남습니다.
      await commitPublication(bucket, prefix, station, revision, prepared, inspected, pilot);
      const previous = pilot ? [] : [...new Set([...history, ...(pointer && pointer.revision !== revision ? [pointer.revision] : [])])].filter(id => id !== revision);
      requireThat(previous.length <= 512, 409, 'history-retention-limit');
      await recordMediaConfirmation(bucket, stationRoot, rights.pending, { actor: identity!.subject, recordedAt: now, publicationRevision: revision });
      await immutable(bucket, `${root}/operations/${revision}/audit/${crypto.randomUUID()}.json`, jsonBytes({
        kind: 'publication', command, actor: identity!.subject, recordedAt: now, station, revision, expected: pointer?.revision ?? null,
        engineVersion: document.engineVersion, contentHash: document.contentHash,
        confirmation: { version: confirmation ? CONFIRMATION_VERSION : null, operationalApproval: true,
          media: rights.pending.map(asset => ({ id: asset.id, revision: asset.revision, contentHash: asset.contentHash })) },
        changes,
        // 공개 토큰과 원래 내부 참조(입력 기록 참조 포함)의 대응입니다. 공개 문서에는 토큰만 있습니다.
        internalReferences: prepared.copy?.links ?? [],
        ...(pilot ? { previousPilotUntil: storedPilotUntil(stored), pilotUntil: requestedUntil } : {}),
      }), 'application/json');
      const committedAt = (deps.now ?? (() => new Date()))().toISOString();
      requireThat(!pilot || pilotDeadline(requestedUntil, Date.parse(committedAt)), 409, 'pilot-unavailable');
      if (passage && passage.plan.source !== 'own') {
        // 이어받은(또는 첫 게시의 초안) 통행 상태를 이 revision의 기록으로 남깁니다. 현장 재확인이 아니라 승계 사실만 적습니다.
        const entry = { revision, actor: identity!.subject, recordedAt: now, ...passageLists(passage.plan.states!),
          source: passage.plan.source, basedOn: passage.plan.basedOn,
          inheritedEdgeIds: passage.plan.inheritedEdgeIds, defaultedEdgeIds: passage.plan.defaultedEdgeIds };
        await immutable(bucket, `${root}/operations/${revision}/audit/${crypto.randomUUID()}.json`, jsonBytes({ kind: 'passage', command, entry }), 'application/json');
        requireThat(await movePointer(bucket, operation('control', revision), entry, passage.etag), 409, 'publication-conflict');
      }
      const latestControl = await currentControl(revision);
      requireThat(latestControl.status === 'fresh' && pathsReadyFor(latestControl), 409, 'publication-not-ready');
      // 정규: 사전 검사 이후 다른 관리자가 통행 상태를 바꿨다면 계획과 다른 기록으로 게시하지 않습니다.
      requireThat(!passage || latestControl.closedEdgeIds.slice().sort().join() === (control.status === 'fresh' ? control.closedEdgeIds.join() : ''),
        409, 'publication-not-ready');
      await ensurePublishedMarker(revision);
      const next: PublishedPointer = { protocol: CLOUD_PROTOCOL, stationId: station, revision, updatedAt: committedAt, history: previous, ...(requestedUntil ? { pilotUntil: requestedUntil } : {}) };
      const committed = await movePointer(bucket, `${publicBase}/current.json`, next, stored?.etag ?? null);
      if (!committed && command === 'publish') {
        const latest = await readPointer(bucket, publicBase, station);
        if (matchesPublication(latest)) return response(latest.pointer);
      }
      requireThat(committed, 409, 'publication-conflict');
      return response(next, 201);
    } catch (error) {
      return cors(response({ errorCode: error instanceof Failure ? error.message : 'storage-or-validation-failed' }, error instanceof Failure ? error.status : 503));
    }
  };
}
