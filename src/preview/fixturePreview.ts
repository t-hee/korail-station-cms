import type { DirectedEdge, ErrorCode, RouteFixtureCase, RouteFixtureFile, RouteFixturePatch, RouteProfile, StationDatasetContent } from '../contract';
import routeFixtures from '../../contract/v1.1/route-fixtures.json';

/**
 * E단계(공통 엔진 제공 전) 미리보기 시안.
 *
 * 경로를 "찾지" 않습니다. route-fixtures.json에 적힌 기대 결과(성공 edge 배열 또는 실패 코드)를
 * 현재 TEST 초안 위에 그대로 표시만 합니다. 성공 경로는 ROUTING_RULES의 정적 감사 범위(연결·프로필·비용)만 대조하고,
 * 맞지 않으면 표시하지 않고 안전하게 실패합니다. 실제 FindRoute/BuildGuideSteps/BuildRouteGeometry가 제공되면 그것으로 바꿉니다.
 */

export const PREVIEW_ENGINE_LABEL = '합성 fixture 시안 (공통 경로 엔진 아님)';

export function loadRouteFixtures(): RouteFixtureFile {
  const raw: unknown = routeFixtures;
  if (
    typeof raw !== 'object' ||
    raw === null ||
    (raw as { schemaVersion?: unknown }).schemaVersion !== '1.1' ||
    (raw as { expectationFormat?: unknown }).expectationFormat !== 'result-projection-v1'
  ) {
    throw new Error('route-fixtures.json이 1.1 result-projection-v1이 아닙니다.');
  }
  return structuredClone(raw) as RouteFixtureFile;
}

export const PROFILE_LABELS: Record<RouteProfile, string> = {
  shortest: '가장 짧은 길',
  avoidStairs: '계단 피하기',
  stepFree: '단차 없는 길',
};

/** 사용자에게 보이는 안전한 실패 문구. 데모·다른 출발점으로 대체하지 않고 역무원 도움을 안내합니다. */
export const ERROR_MESSAGES: Record<ErrorCode, string> = {
  'invalid-schema': '안내 데이터를 읽을 수 없습니다.',
  'invalid-reference': '안내 데이터의 연결 정보가 맞지 않습니다.',
  'invalid-query': '알 수 없는 QR 코드나 목적지입니다.',
  'inactive-origin': '이 QR 위치는 지금 안내를 제공하지 않습니다.',
  'not-approved': '아직 운영 승인되지 않은 안내 데이터입니다.',
  'version-unavailable': '안내 데이터 버전이 맞지 않습니다.',
  'no-route': '선택한 조건으로 갈 수 있는 길을 찾지 못했습니다.',
  'same-node': '이미 목적지에 있습니다.',
  'missing-cost': '일부 구간 거리 정보가 없어 길을 안내할 수 없습니다.',
  'asset-unavailable': '안내 사진이나 지도를 불러올 수 없습니다.',
  'guide-incomplete': '안내 사진이나 문구가 아직 준비되지 않았습니다.',
  'closure-status-unavailable': '통행 제한 정보를 확인할 수 없어 안내를 멈췄습니다.',
};
export const HELP_TEXT = '가까운 역무원에게 도움을 요청해 주세요.';

export function describePatch(p: RouteFixturePatch): string {
  if ('qrId' in p) return `가정: ${p.qrId} QR을 사용 중지(inactive)로 바꿈`;
  if ('status' in p) return `가정: ${p.edgeId} 구간을 통행 불가(closed)로 바꿈`;
  return `가정: ${p.edgeId} 구간 거리를 비움(null)`;
}

export interface PreviewStep {
  index: number;
  edge: DirectedEdge;
  floorId: string;
  /** 층을 넘어가는 구간이면 도착 층 */
  toFloorId: string | null;
  /** 공개 필수 문구가 비어 성공 단계로 볼 수 없으면 누락 항목 */
  incomplete: string[];
  /** 사진이 없어 글로만 안내하는 단계(managed 선택 항목, 미완성 아님) */
  textOnly: boolean;
}

export type FixturePreview =
  | { kind: 'route'; steps: PreviewStep[]; cost: number; floorIds: string[] }
  | { kind: 'failure'; code: ErrorCode; message: string }
  | { kind: 'mismatch'; problems: string[] };

const excludedByProfile = (e: DirectedEdge, profile: RouteProfile): string | null => {
  if (profile === 'avoidStairs' && e.kind === 'stairs') return '계단 피하기 경로에 계단이 있습니다';
  if (profile === 'stepFree' && (e.kind === 'stairs' || e.kind === 'escalator')) return '단차 없는 길에 계단/에스컬레이터가 있습니다';
  if (profile === 'stepFree' && !e.stepFree) return '단차 없는 길에 stepFree=false 구간이 있습니다';
  return null;
};

/** fixture 한 건을 현재 초안 위에 표시할 수 있는지 정적으로 대조합니다(경로 탐색 아님). */
export function previewFixtureCase(data: StationDatasetContent, c: RouteFixtureCase): FixturePreview {
  const problems: string[] = [];
  if (c.query.stationId !== data.station.id) return { kind: 'mismatch', problems: [`fixture 역(${c.query.stationId})과 현재 역(${data.station.id})이 다릅니다.`] };
  if (!c.expected.ok) return { kind: 'failure', code: c.expected.code, message: ERROR_MESSAGES[c.expected.code] };

  const origin = c.query.origin;
  const originNodeId = origin.kind === 'node' ? origin.nodeId : data.qrLocations.find((q) => q.id === origin.qrId)?.nodeId;
  const dest = data.destinations.find((d) => d.id === c.query.destinationId);
  if (!originNodeId) problems.push('출발 QR/지점이 초안에 없습니다.');
  if (!dest) problems.push('목적지가 초안에 없습니다.');
  const edges = c.expected.edgeIds.map((id) => data.edges.find((e) => e.id === id));
  const nodeFloor = new Map(data.nodes.map((n) => [n.id, n.floorId]));
  let at = originNodeId;
  let cost = 0;
  edges.forEach((e, i) => {
    const id = c.expected.ok ? c.expected.edgeIds[i] : '';
    if (!e) return problems.push(`${id}: 구간이 초안에 없습니다.`);
    if (e.fromNodeId !== at) problems.push(`${e.id}: 앞 구간과 이어지지 않습니다.`);
    at = e.toNodeId;
    if (e.status !== 'open') problems.push(`${e.id}: 통행 가능(open) 상태가 아닙니다.`);
    const ex = excludedByProfile(e, c.query.profile);
    if (ex) problems.push(`${e.id}: ${ex}.`);
    if (!e.distanceMeters) problems.push(`${e.id}: 거리가 없습니다.`);
    else cost += Math.round(e.distanceMeters.value * 1000);
  });
  if (dest && at !== dest.nodeId) problems.push('마지막 구간이 목적지 지점에서 끝나지 않습니다.');
  if (problems.length === 0 && cost !== Math.round(c.expected.cost.value * 1000)) problems.push(`구간 거리 합(${cost / 1000}m)이 fixture 비용(${c.expected.cost.value}m)과 다릅니다.`);
  if (problems.length) return { kind: 'mismatch', problems };

  const steps: PreviewStep[] = (edges as DirectedEdge[]).map((e, i) => {
    const from = nodeFloor.get(e.fromNodeId)!;
    const to = nodeFloor.get(e.toNodeId)!;
    const g = e.guide;
    const incomplete: string[] = [];
    // cms-managed-1에서 사진은 선택 항목이다. 사진이 없으면 글 안내 단계로 보이고 미완성으로 치지 않는다.
    if (g.photo && (!g.photo.alt.ko || !g.photo.alt.en)) incomplete.push('사진 설명');
    if (!g.title.ko || !g.title.en) incomplete.push('제목');
    if (!g.instruction.ko || !g.instruction.en) incomplete.push('안내 문구');
    return { index: i + 1, edge: e, floorId: from, toFloorId: from === to ? null : to, incomplete, textOnly: !g.photo };
  });
  const floorIds = [...new Set(steps.flatMap((s) => (s.toFloorId ? [s.floorId, s.toFloorId] : [s.floorId])))];
  return { kind: 'route', steps, cost: cost / 1000, floorIds };
}
