import type { DraftEnvelope, DeepReadonly } from '../../vendor/mobile-station/packages/station-core/src/index.ts';

type Dataset = DeepReadonly<DraftEnvelope>['data'];

export const opaqueReference = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(value);

export function utc(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)) return false;
  const time = new Date(value);
  return Number.isFinite(time.getTime()) && time.toISOString() === value;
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
  if (record(value) && Object.hasOwn(value, 'unknownEdgeIds')) return pilotControlStatus(value, revision);
  if (record(value) && value.revision === revision && opaqueReference(value.evidenceRef) && utc(value.observedAt) &&
    utc(value.validUntil) && withinWindow(value.observedAt, value.validUntil, now, maxMinutes) &&
    Number.isSafeInteger(value.edgeCount) && Number(value.edgeCount) > 0 &&
    Array.isArray(value.closedEdgeIds) && value.closedEdgeIds.every(id => typeof id === 'string') &&
    value.closedEdgeIds.length <= Number(value.edgeCount) && new Set(value.closedEdgeIds).size === value.closedEdgeIds.length) {
    return { status: 'fresh' as const, closedEdgeIds: value.closedEdgeIds as string[] };
  }
  return { status: 'unavailable' as const };
}

// 기존 운영 기록의 폐쇄 목록은 담당자가 상태를 바꿀 때까지 유지합니다.
export function pilotControlStatus(value: unknown, revision: string) {
  if (record(value) && value.revoked !== true && value.revision === revision &&
    Number.isSafeInteger(value.edgeCount) && Number(value.edgeCount) > 0 && Array.isArray(value.closedEdgeIds) &&
    (!Object.hasOwn(value, 'unknownEdgeIds') || Array.isArray(value.unknownEdgeIds))) {
    const blocked = [...value.closedEdgeIds, ...(Array.isArray(value.unknownEdgeIds) ? value.unknownEdgeIds : [])];
    if (blocked.every(id => typeof id === 'string') && blocked.length <= Number(value.edgeCount) &&
      new Set(blocked).size === blocked.length) return { status: 'fresh' as const, closedEdgeIds: blocked as string[] };
  }
  return { status: 'unavailable' as const };
}

export function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
