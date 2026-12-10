import type { DraftEnvelope, DeepReadonly } from '../../vendor/mobile-station/packages/station-core/src/index.ts';

type Dataset = DeepReadonly<DraftEnvelope>['data'];

export const opaqueReference = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(value);

export function utc(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)) return false;
  const time = new Date(value);
  return Number.isFinite(time.getTime()) && time.toISOString() === value;
}

export function publicReferencesOnly(data: Dataset): boolean {
  const rows = [data.station, ...data.floors, ...data.nodes, ...data.edges, ...data.destinations, ...data.qrLocations, ...data.assets,
    ...data.edges.map(e => e.guide), ...data.edges.flatMap(e => e.guide.direction ? [e.guide.direction] : [])];
  return rows.every(r => r.verification.status === 'verified' && opaqueReference(r.verification.evidence.reference))
    && data.assets.every(a => a.usageApproval.status === 'approved' && opaqueReference(a.usageApproval.evidenceRef))
    && data.floors.every(f => f.scaleEvidenceRef === null || opaqueReference(f.scaleEvidenceRef))
    && data.edges.every(e => [e.distanceMeters, e.estimatedSeconds].every(value =>
      !value || value.evidenceRef === null || opaqueReference(value.evidenceRef)));
}

export function mediaAttestation(input: Record<string, unknown>, data: Dataset, now: string) {
  const { authorityRef, approvalRef, validFrom, validUntil, browserDecoded, publicContentReviewed } = input;
  if (!opaqueReference(authorityRef) || !opaqueReference(approvalRef) || !utc(validFrom) || !utc(validUntil) ||
    validFrom > now || now >= validUntil || browserDecoded !== true || publicContentReviewed !== true) return null;
  if (!data.assets.length || !publicReferencesOnly(data) || data.assets.some(a => a.source === 'synthetic')) return null;
  return { authorityRef, approvalRef, validFrom, validUntil, browserDecoded, publicContentReviewed,
    assets: data.assets.map(a => ({ id: a.id, revision: a.revision, contentHash: a.contentHash, approval: a.usageApproval })) };
}

// 저장된 같은 revision의 승인 범위 중 실제 공개할 자산만 ID·revision·해시·승인 근거까지 대조합니다.
export function mediaCovers(value: unknown, data: Dataset): boolean {
  if (!record(value) || !Array.isArray(value.assets)) return false;
  const approvals = new Map(value.assets.filter(record).map(asset => [asset.id, asset]));
  return data.assets.every(asset => {
    const approval = approvals.get(asset.id);
    return approval?.revision === asset.revision && approval.contentHash === asset.contentHash &&
      record(approval.approval) && approval.approval.status === asset.usageApproval.status &&
      approval.approval.evidenceRef === asset.usageApproval.evidenceRef;
  });
}

export function validMediaWindow(value: unknown, revision: string, now: string): boolean {
  if (!record(value) || value.revoked === true) return false;
  const { validFrom, validUntil, authorityRef, approvalRef } = value;
  return value.revision === revision && value.browserDecoded === true && value.publicContentReviewed === true &&
    opaqueReference(authorityRef) && opaqueReference(approvalRef) && utc(validFrom) && utc(validUntil) && validFrom <= now && now < validUntil;
}

export function controlAttestation(input: Record<string, unknown>, data: Dataset, now: string, maxMinutes: number) {
  const { observedAt, validUntil, evidenceRef, edges } = input;
  if (!opaqueReference(evidenceRef) || !utc(observedAt) || !utc(validUntil) ||
    !withinWindow(observedAt, validUntil, now, maxMinutes) || !Array.isArray(edges) ||
    !data.edges.length || edges.length !== data.edges.length) return null;
  const pending = new Set(data.edges.map(e => e.id));
  const closedEdgeIds: string[] = [];
  for (const row of edges) {
    if (!record(row) || typeof row.id !== 'string' || !pending.delete(row.id) ||
      (row.status !== 'open' && row.status !== 'closed')) return null;
    if (row.status === 'closed') closedEdgeIds.push(row.id);
  }
  return { observedAt, validUntil, evidenceRef, edgeCount: data.edges.length, closedEdgeIds: closedEdgeIds.sort() };
}

function withinWindow(observedAt: string, validUntil: string, now: string, maxMinutes: number) {
  return observedAt <= now && now < validUntil && Date.parse(validUntil) - Date.parse(observedAt) <= maxMinutes * 60_000;
}

export function controlStatus(value: unknown, revision: string, now: string, maxMinutes: number) {
  if (record(value) && value.revision === revision && opaqueReference(value.evidenceRef) && utc(value.observedAt) &&
    utc(value.validUntil) && withinWindow(value.observedAt, value.validUntil, now, maxMinutes) &&
    Number.isSafeInteger(value.edgeCount) && Number(value.edgeCount) > 0 &&
    Array.isArray(value.closedEdgeIds) && value.closedEdgeIds.every(id => typeof id === 'string') &&
    value.closedEdgeIds.length <= Number(value.edgeCount) && new Set(value.closedEdgeIds).size === value.closedEdgeIds.length) {
    return { status: 'fresh' as const, closedEdgeIds: value.closedEdgeIds as string[] };
  }
  return { status: 'unavailable' as const };
}

/**
 * DJN 현장 시험 통행 상태(2026-12-10 운영 결정). 입력한 validUntil로 30분마다 강제 만료하지 않고,
 * 실제 관찰 시각부터 STATION_CONTROL_MAX_MINUTES 동안 시험 종료 시각 전까지 유효합니다.
 * 철회, 다른 revision, 형식 오류, 미래 관찰 시각은 그대로 unavailable(fail-closed)이며 차단 구간 목록은 그대로 반영합니다.
 */
export function pilotControlStatus(value: unknown, revision: string, now: string, maxMinutes: number, deadline: string) {
  if (record(value) && value.revoked !== true && value.revision === revision && opaqueReference(value.evidenceRef) &&
    utc(value.observedAt) && utc(value.validUntil) && value.observedAt <= now && now < deadline &&
    Date.parse(now) - Date.parse(value.observedAt) < maxMinutes * 60_000 &&
    Number.isSafeInteger(value.edgeCount) && Number(value.edgeCount) > 0 &&
    Array.isArray(value.closedEdgeIds) && value.closedEdgeIds.every(id => typeof id === 'string') &&
    value.closedEdgeIds.length <= Number(value.edgeCount) && new Set(value.closedEdgeIds).size === value.closedEdgeIds.length) {
    return { status: 'fresh' as const, closedEdgeIds: value.closedEdgeIds as string[] };
  }
  return { status: 'unavailable' as const };
}

export function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
