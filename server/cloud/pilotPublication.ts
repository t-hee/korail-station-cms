import type { DeepReadonly, DraftEnvelope } from '../../vendor/mobile-station/packages/station-core/src/index.ts';
import { DJN_PLACEHOLDER } from '../../vendor/mobile-station/packages/station-core/src/pilot.ts';

type Data = DeepReadonly<DraftEnvelope>['data'];

// 2026-12-10 16시: 오전에 방향성 연결 미확인으로 넣었던 DJN-D004(물품보관소 C) 고정 제외를 해제합니다.
// 하행 구간 DJN-E079 등록과 현장 동선·사진 확인이 끝났습니다. 목적지 범위는 시험 사본 선택(pilotScope)과
// 게시 사전 검사(모든 QR×목적지 경로·통행 확인·미디어 승인)로만 정합니다. 서버 코드에 목적지 ID를 두지 않습니다.
export function pilotPublicationData(data: Data): Data {
  const placeholders = new Set(data.assets.filter(asset => asset.contentHash === DJN_PLACEHOLDER).map(asset => asset.id));
  // 공개 투영입니다. 이미 확인한 지점·방향·안내 문구와 그 증빙은 원본 revision에 고정합니다.
  const edges = data.edges.map(edge => edge.guide.photo && placeholders.has(edge.guide.photo.assetId)
    ? { ...edge, guide: { ...edge.guide, photo: null, arrow: null } } : edge);
  const assets = data.assets.filter(asset => !placeholders.has(asset.id));
  return { ...data, edges, assets };
}
