import type { DeepReadonly, DraftEnvelope } from '../../vendor/mobile-station/packages/station-core/src/index.ts';
import { DJN_PLACEHOLDER } from '../../vendor/mobile-station/packages/station-core/src/pilot.ts';

type Data = DeepReadonly<DraftEnvelope>['data'];

// 이 DJN 현장 시험에서 방향성 연결이 확인되지 않은 목적지입니다. 일반 게시와 원본 초안은 그대로입니다.
const FIELD_EXCLUDED_DESTINATION = 'DJN-D004';

export function pilotPublicationData(data: Data): Data {
  const placeholders = new Set(data.assets.filter(asset => asset.contentHash === DJN_PLACEHOLDER).map(asset => asset.id));
  const omitted = data.station.id === 'DJN' ? FIELD_EXCLUDED_DESTINATION : null;
  const droppedArrival = data.destinations.find(row => row.id === omitted)?.arrivalPhoto?.assetId;
  const destinations = omitted ? data.destinations.filter(row => row.id !== omitted) : data.destinations;
  const navigationEntries = omitted ? data.navigationEntries.flatMap(entry => {
    if (entry.target.kind !== 'destinations' || !entry.target.destinationIds.includes(omitted)) return [entry];
    const destinationIds = entry.target.destinationIds.filter(id => id !== omitted);
    return destinationIds.length ? [{ ...entry, target: { kind: 'destinations' as const, destinationIds } }] : [];
  }) : data.navigationEntries;
  // 공개 투영입니다. 이미 확인한 지점·방향·안내 문구와 그 증빙은 원본 revision에 고정합니다.
  const edges = data.edges.map(edge => edge.guide.photo && placeholders.has(edge.guide.photo.assetId)
    ? { ...edge, guide: { ...edge.guide, photo: null, arrow: null } } : edge);
  const assets = data.assets.filter(asset => !placeholders.has(asset.id) &&
    (asset.id !== droppedArrival || destinations.some(row => row.arrivalPhoto?.assetId === asset.id)));
  return { ...data, destinations, navigationEntries, edges, assets };
}
