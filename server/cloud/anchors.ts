import type { DeepReadonly, DraftEnvelope } from '../../vendor/mobile-station/packages/station-core/src/index.ts';
import { readBytes, readJson, type StationBucket } from '../../vendor/mobile-station/server/cloud/storage.ts';
import { canonical, cloudRevision, sha256 } from '../../vendor/mobile-station/src/cloud/protocol.ts';
import { record } from './proofs.ts';

/**
 * 6-A 신뢰 기준(managed-data-contract 12.11절).
 * 초안 ZIP 안의 사용 승인·검증 상태는 관리자가 올린 주장일 뿐입니다. 이전 승인·검증을 인정하는 근거는
 * 서버가 직접 쓴 기록만 씁니다.
 * - 서버가 저장한 공개 문서(정규 현재·이력, 기존 시범 현재·이력). 문서 해시가 manifest와 맞는 것만 씁니다.
 * - 기존 운영본(585b62a)이 사진 사용 승인 검토 때 서버에 남긴 기록(`operations/<revision>/media.json`).
 * 게시 최종 확인 기록(`operations/media-rights/`)은 records.ts가 따로 봅니다.
 * 초안(draft) 영역의 파일은 기준으로 쓰지 않습니다. 초안은 관리자가 올린 ZIP 그대로이기 때문입니다.
 */
type Data = DeepReadonly<DraftEnvelope>['data'];
type Edge = Data['edges'][number];
type Floor = Data['floors'][number];

export interface TrustAnchors {
  /** 서버 기록으로 사용 승인이 확인된 자산(ID·revision·파일 해시) */
  approvedMedia: ReadonlySet<string>;
  /** 기존 공개본에서 검증된 구간으로 공개된 거리(구간 ID·revision·거리 값 전체) */
  verifiedDistances: ReadonlySet<string>;
  /** 기존 공개본에서 검증된 층으로 공개된 축척(층 ID·revision·축척·근거) */
  verifiedScales: ReadonlySet<string>;
}

export const anchorMediaKey = (asset: { id: string; revision: string; contentHash: string }) => `${asset.id}:${asset.revision}:${asset.contentHash}`;
export const distanceAnchorKey = (edge: Pick<Edge, 'id' | 'revision' | 'distanceMeters'>) => `${edge.id}\n${edge.revision}\n${canonical(edge.distanceMeters)}`;
export const scaleAnchorKey = (floor: Pick<Floor, 'id' | 'revision' | 'metersPerUnit' | 'scaleEvidenceRef'>) =>
  `${floor.id}\n${floor.revision}\n${floor.metersPerUnit}\n${floor.scaleEvidenceRef}`;

const verified = (row: { verification?: { status?: unknown } }) => row.verification?.status === 'verified';

async function publishedRevisions(bucket: StationBucket, root: string): Promise<string[]> {
  const stored = await readJson(bucket, `${root}/published/current.json`);
  if (!record(stored?.value)) return [];
  const history = Array.isArray(stored.value.history) ? stored.value.history : [];
  return [...new Set([stored.value.revision, ...history])].filter((value): value is string => cloudRevision(value));
}

/** 저장된 공개 문서를 manifest의 문서 해시와 대조해 읽습니다. 맞지 않으면 기준으로 쓰지 않습니다. */
async function publishedDocument(bucket: StationBucket, prefix: string, revision: string): Promise<Data | null> {
  const manifest = await readJson(bucket, `${prefix}/manifest.json`);
  if (!record(manifest?.value) || manifest.value.kind !== 'published' || manifest.value.revision !== revision) return null;
  const bytes = await readBytes(bucket, `${prefix}/station.json`);
  if (!bytes || await sha256(bytes.bytes) !== manifest.value.documentHash) return null;
  try {
    const document: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.bytes));
    return record(document) && document.publicationVersion === revision && record(document.data) ? document.data as unknown as Data : null;
  } catch {
    return null;
  }
}

/** 기존 운영본의 사진 사용 승인 검토 기록에서 승인된 자산 키를 읽습니다(유효 기간은 그 당시 검토 창이며, 같은 파일의 승인 사실은 그대로입니다). */
async function legacyMediaProof(bucket: StationBucket, root: string, revision: string): Promise<string[]> {
  const stored = await readJson(bucket, `${root}/operations/${revision}/media.json`);
  const value = stored?.value;
  if (!record(value) || value.revision !== revision || typeof value.actor !== 'string' || !Array.isArray(value.assets)) return [];
  return value.assets.filter(row => record(row) && typeof row.id === 'string' && typeof row.revision === 'string' &&
    typeof row.contentHash === 'string' && record(row.approval) && row.approval.status === 'approved')
    .map(row => anchorMediaKey(row as { id: string; revision: string; contentHash: string }));
}

/** 역의 정규·시범 공개 기록 전체에서 신뢰 기준을 모읍니다. 한 요청에서 한 번만 읽도록 호출부가 보관합니다. */
export async function trustAnchors(bucket: StationBucket, stationRoot: string): Promise<TrustAnchors> {
  const approvedMedia = new Set<string>();
  const verifiedDistances = new Set<string>();
  const verifiedScales = new Set<string>();
  for (const root of [stationRoot, `${stationRoot}/pilot`]) {
    for (const revision of await publishedRevisions(bucket, root)) {
      for (const key of await legacyMediaProof(bucket, root, revision)) approvedMedia.add(key);
      const data = await publishedDocument(bucket, `${root}/published/revisions/${revision}`, revision);
      if (!data) continue;
      for (const asset of data.assets) if (asset.usageApproval.status === 'approved') approvedMedia.add(anchorMediaKey(asset));
      for (const edge of data.edges) if (verified(edge) && edge.distanceMeters) verifiedDistances.add(distanceAnchorKey(edge));
      for (const floor of data.floors) if (verified(floor) && floor.metersPerUnit !== null) verifiedScales.add(scaleAnchorKey(floor));
    }
  }
  return { approvedMedia, verifiedDistances, verifiedScales };
}

/** 같은 요청 안에서 신뢰 기준을 한 번만 읽습니다. */
export function lazyAnchors(bucket: StationBucket, stationRoot: string): () => Promise<TrustAnchors> {
  let pending: Promise<TrustAnchors> | null = null;
  return () => (pending ??= trustAnchors(bucket, stationRoot));
}
