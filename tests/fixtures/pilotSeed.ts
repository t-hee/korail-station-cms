import type { DraftEnvelope } from '../../src/contract';
import type { StationBucket } from '../../vendor/mobile-station/server/cloud/storage.ts';
import { CLOUD_ENGINE, CLOUD_PROTOCOL, jsonBytes, sha256 } from '../../vendor/mobile-station/src/cloud/protocol.ts';
import { DJN_PILOT_ENGINE, validateDjnPilotPublished, validatePublishedDataset } from '../../vendor/mobile-station/packages/station-core/src/index.ts';
import { pilotPublicationData } from '../../server/cloud/pilotPublication';
import { releaseRoot } from '../../server/cloud/release';

/**
 * 5-H 이후 CMS는 새 시범 revision을 만들지 않습니다(이미 게시한 시범 revision의 기간 갱신·종료만).
 * 시범 갱신·종료·소비 검사를 위해 운영본 585b62a가 남기던 형식 그대로 기존 djn-pilot-1 공개본을 합성 자료로 미리 넣습니다.
 * 운영 R2와 무관한 메모리 저장소 전용입니다.
 */
export async function seedPilotPublication(bucket: StationBucket, draft: DraftEnvelope, files: Record<string, Uint8Array>,
  revision: string, options: { publishedAt: string; pilotUntil: string }) {
  const root = `${releaseRoot('DJN')}/pilot/published`;
  const prefix = `${root}/revisions/${revision}`;
  const data = pilotPublicationData(draft.data);
  const document = { kind: 'published', schemaVersion: '1.1', publicationVersion: revision, publishedAt: options.publishedAt,
    contentHash: await sha256(jsonBytes(data)), engineVersion: DJN_PILOT_ENGINE, data };
  const assets = await Promise.all(data.assets.map(async asset => {
    const bytes = files[asset.path]!;
    return { id: asset.id, path: asset.path, revision: asset.revision, contentHash: await sha256(bytes), byteLength: bytes.byteLength, mimeType: asset.mimeType };
  }));
  const checked = validateDjnPilotPublished(document, assets.map(({ path, contentHash, byteLength, mimeType }) => ({ path, contentHash, byteLength, mimeType })));
  if (!checked.ok) throw Error(`seed: ${JSON.stringify(checked.error)}`);
  const write = (key: string, bytes: Uint8Array) => bucket.put(key, bytes, { onlyIf: { etagDoesNotMatch: '*' }, httpMetadata: { contentType: 'application/octet-stream' } });
  for (const asset of data.assets) await write(`${prefix}/${asset.path}`, files[asset.path]!);
  const documentBytes = jsonBytes(document);
  await write(`${prefix}/station.json`, documentBytes);
  await write(`${prefix}/manifest.json`, jsonBytes({ protocol: CLOUD_PROTOCOL, kind: 'published', stationId: 'DJN', revision,
    documentHash: await sha256(documentBytes), archiveHash: null, assets, savedAt: options.publishedAt }));
  await write(`${root}/current.json`, jsonBytes({ protocol: CLOUD_PROTOCOL, stationId: 'DJN', revision, updatedAt: options.publishedAt,
    history: [], pilotUntil: options.pilotUntil }));
}

/** 운영본 585b62a가 정규 게시로 남기던 cloud-1 공개본(검증·승인 완료 합성 자료)입니다. 복구·엔진 유지 검사용입니다. */
export async function seedRegularPublication(bucket: StationBucket, station: string, draft: DraftEnvelope, files: Record<string, Uint8Array>,
  revision: string, publishedAt: string) {
  const root = `${releaseRoot(station)}/published`;
  const prefix = `${root}/revisions/${revision}`;
  const data = draft.data;
  const document = { kind: 'published', schemaVersion: '1.1', publicationVersion: revision, publishedAt,
    contentHash: await sha256(jsonBytes(data)), engineVersion: CLOUD_ENGINE, data };
  const assets = await Promise.all(data.assets.map(async asset => {
    const bytes = files[asset.path]!;
    return { id: asset.id, path: asset.path, revision: asset.revision, contentHash: await sha256(bytes), byteLength: bytes.byteLength, mimeType: asset.mimeType };
  }));
  const checked = validatePublishedDataset(document, assets.map(({ path, contentHash, byteLength, mimeType }) => ({ path, contentHash, byteLength, mimeType })));
  if (!checked.ok) throw Error(`seed: ${JSON.stringify(checked.error)}`);
  const write = (key: string, bytes: Uint8Array) => bucket.put(key, bytes, { onlyIf: { etagDoesNotMatch: '*' }, httpMetadata: { contentType: 'application/octet-stream' } });
  for (const asset of data.assets) await write(`${prefix}/${asset.path}`, files[asset.path]!);
  const documentBytes = jsonBytes(document);
  await write(`${prefix}/station.json`, documentBytes);
  await write(`${prefix}/manifest.json`, jsonBytes({ protocol: CLOUD_PROTOCOL, kind: 'published', stationId: station, revision,
    documentHash: await sha256(documentBytes), archiveHash: null, assets, savedAt: publishedAt }));
  await write(`${root}/current.json`, jsonBytes({ protocol: CLOUD_PROTOCOL, stationId: station, revision, updatedAt: publishedAt, history: [] }));
  return documentBytes;
}
