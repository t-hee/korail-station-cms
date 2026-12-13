import { readFileSync } from 'node:fs';
import { unzipSync, zipSync } from 'fflate';
import type { DraftEnvelope, Reviewable } from '../../src/contract';
import { jsonBytes } from '../../vendor/mobile-station/src/cloud/protocol.ts';
import { setFloorScale, setSurveyDistance } from '../../src/domain/editor/commands';
import { emptyMeta, type CommandResult, type StationWorkspace } from '../../src/domain/editor/state';

const sample = unzipSync(readFileSync('contract/v1.1/mock-station.zip'));

// LAB은 운영과 무관한 합성 실험용입니다. 제공 자료와 승인 상태는 테스트 어댑터에서만 구성합니다.
export function releaseFixture(edit?: (draft: DraftEnvelope, files: Record<string, Uint8Array>) => void, station = 'LAB') {
  const draft = JSON.parse(Buffer.from(sample['station.json']!).toString('utf8').replaceAll('TEST', station)) as DraftEnvelope;
  const d = draft.data;
  const guides = d.edges.map(edge => edge.guide);
  for (const row of [d.station, ...d.floors, ...d.nodes, ...d.edges, ...guides, ...d.destinations, ...d.qrLocations, ...d.assets] as Reviewable[]) {
    row.developmentOnly = false;
    row.verification = { status: 'verified', evidence: { reference: 'LAB-field-check', verifiedAt: '2026-12-09T00:00:00Z', revision: row.revision } };
  }
  for (const floor of d.floors) if (floor.scaleEvidenceRef) floor.scaleEvidenceRef = 'LAB-scale-reference';
  for (const q of d.qrLocations) {
    const node = d.nodes.find(n => n.id === q.nodeId)!;
    if (!node.roles.includes('qr')) node.roles.push('qr');
  }
  for (const destination of d.destinations) {
    const node = d.nodes.find(n => n.id === destination.nodeId)!;
    if (!node.roles.includes('destination')) node.roles.push('destination');
  }
  for (const edge of d.edges) {
    if (edge.distanceMeters) edge.distanceMeters = { ...edge.distanceMeters, source: 'survey', evidenceRef: 'LAB-survey' };
    if (edge.estimatedSeconds?.evidenceRef) edge.estimatedSeconds.evidenceRef = 'LAB-time';
  }
  for (const asset of d.assets) {
    asset.source = 'provided';
    asset.usageApproval = { status: 'approved', evidenceRef: `LAB-rights-${asset.id}` };
  }
  const files = Object.fromEntries(Object.entries(sample).filter(([name]) => name !== 'station.json')
    .map(([name, bytes]) => [name.replaceAll('TEST', station), bytes]));
  edit?.(draft, files);
  const zip = zipSync({ 'station.json': jsonBytes(draft), ...files });
  return { draft, zip, files };
}

export function djnPilotFixture() {
  return releaseFixture(draft => {
    draft.data.destinations = draft.data.destinations.filter(destination => destination.id === 'DJN-D001');
    for (const [index, edge] of draft.data.edges.entries()) {
      edge.distanceMeters = index % 2 ? null : { value: 2.2, source: 'estimate', evidenceRef: 'FIXTURE-pilot-estimate' };
    }
  }, 'DJN');
}

/**
 * 4단계 CMS 입력 기본값을 따른 합성 자료입니다: 새 자산은 사용 승인 대기(pending), 모든 레코드는 미확인·개발용,
 * 거리·축척 없음. 실제 역 자료가 아니며 검증·승인 이력을 만들지 않습니다.
 */
export function managedFixture(edit?: (draft: DraftEnvelope, files: Record<string, Uint8Array>) => void, station = 'LAB') {
  return releaseFixture((draft, files) => {
    const d = draft.data;
    const guides = d.edges.map(edge => edge.guide);
    for (const row of [d.station, ...d.floors, ...d.nodes, ...d.edges, ...guides, ...d.destinations, ...d.qrLocations, ...d.assets] as Reviewable[]) {
      row.developmentOnly = true;
      row.verification = { status: 'unverified', evidence: null };
    }
    for (const floor of d.floors) { floor.metersPerUnit = null; floor.scaleEvidenceRef = null; }
    for (const edge of d.edges) { edge.distanceMeters = null; edge.estimatedSeconds = null; }
    for (const asset of d.assets) asset.usageApproval = { status: 'pending', evidenceRef: null };
    edit?.(draft, files);
  }, station);
}

/** 사진·지도 없이 글 안내만 있는 최소 자료입니다(층 지도·단계 사진·도착/출발 사진 제거). */
export function textOnlyFixture(edit?: (draft: DraftEnvelope, files: Record<string, Uint8Array>) => void, station = 'LAB') {
  return managedFixture((draft, files) => {
    const d = draft.data;
    for (const edge of d.edges) edge.guide = { ...edge.guide, photo: null, arrow: null, stepMap: null };
    for (const destination of d.destinations) destination.arrivalPhoto = null;
    for (const qr of d.qrLocations) qr.photo = null;
    for (const floor of d.floors) { floor.mapAssetId = null; floor.viewBox = null; }
    for (const asset of d.assets) delete files[asset.path];
    d.assets = [];
    edit?.(draft, files);
  }, station);
}

/** 관리자가 CMS 편집기에서 거리를 입력한 시각(하네스 서버 시각 2026-12-09T01:00Z보다 앞섭니다). */
export const ADMIN_INPUT_AT = new Date('2026-12-09T00:30:00.000Z');

/**
 * 6-A: 관리자가 CMS 편집기의 실제 도메인 명령(setFloorScale·setSurveyDistance)으로 축척과 실측 거리를 입력한 결과를 만듭니다.
 * 명령이 대상 revision을 올리고 그 revision·입력 시각으로 입력 기록 참조를 만듭니다. 손으로 참조 문자열을 쓰지 않습니다.
 * 같은 층 구간은 축척 기반, 나머지는 실측 7.5m입니다(합성 값).
 */
export function adminMeasured(draft: DraftEnvelope, at = ADMIN_INPUT_AT, meters = 7.5) {
  let ws: StationWorkspace = { draft, files: new Map(), meta: emptyMeta() };
  const must = (result: CommandResult) => { if (!result.ok) throw Error(result.message); return result.value; };
  for (const floor of draft.data.floors) ws = must(setFloorScale(ws, floor.id, 0.05, null, at));
  for (const edge of ws.draft.data.edges) if (edge.distanceMeters === null) ws = must(setSurveyDistance(ws, edge.id, meters, undefined, at));
  draft.data = ws.draft.data;
}
