import type { DeepReadonly, DraftEnvelope } from '../../vendor/mobile-station/packages/station-core/src/index.ts';
import { pilotControlStatus, record, utc } from './proofs.ts';

/**
 * 5-G 통행 상태 승계(managed-data-contract 7절). 정규 managed 게시에만 씁니다. 시범·cloud-1 정책과 섞지 않습니다.
 * - 시간이 지났다는 이유로 기록이 만료되지 않습니다(`pilotControlStatus` 규칙: 철회·다른 revision·형식 오류만 사용 불가).
 * - 새 revision은 지금 공개 중인 revision의 통행 기록을 이어받습니다. 의미가 같은 구간만 이어받고,
 *   새 구간·의미가 바뀐 구간은 관리자가 초안에 정한 구간 상태를 씁니다(복구 때는 그 revision의 기록, 없으면 확인 필요).
 * - 이전 게시가 있는데 그 통행 기록이 없으면 이어받지 않고 차단합니다(없는 기록을 통행 가능으로 바꾸지 않음).
 */
type Data = DeepReadonly<DraftEnvelope>['data'];
type Edge = Data['edges'][number];
export type PassageState = 'open' | 'closed' | 'unknown';
export interface PassageRecord { states: Map<string, PassageState>; recordedAt: string | null }
export interface PassagePlan {
  /** own: 이 revision에 저장된 기록, inherited: 공개 중인 revision에서 이어받음, draft-status: 첫 게시라 초안 구간 상태, missing: 정할 수 없음 */
  source: 'own' | 'inherited' | 'draft-status' | 'missing';
  basedOn: string | null;
  states: Record<string, PassageState> | null;
  /** 이어받은 구간(의미가 같은 구간) */
  inheritedEdgeIds: string[];
  /** 새 구간·의미가 바뀐 구간: 초안 상태(또는 복구 시 그 revision의 기록·확인 필요)를 씀 */
  defaultedEdgeIds: string[];
}

/** 통행 가능 여부의 의미를 이루는 값입니다. 안내 문구·사진·거리 변경은 통행 상태와 무관하므로 넣지 않습니다. */
function meaning(edge: DeepReadonly<Edge>) {
  return JSON.stringify([edge.fromNodeId, edge.toNodeId, edge.kind, edge.stepFree, edge.status, edge.geometry.map(point => [point.x, point.y])]);
}

/** 저장된 통행 기록을 그 revision의 구간 목록에 맞춰 읽습니다. 구간 수가 맞지 않거나 형식이 틀리면 null(승계 불가)입니다. */
export function readPassage(value: unknown, revision: string, edges: readonly DeepReadonly<Edge>[]): PassageRecord | null {
  const status = pilotControlStatus(value, revision);
  if (status.status !== 'fresh' || !record(value) || value.edgeCount !== edges.length) return null;
  const ids = new Set(edges.map(edge => edge.id));
  const closed = value.closedEdgeIds as string[];
  const unknown = Array.isArray(value.unknownEdgeIds) ? value.unknownEdgeIds as string[] : [];
  if (![...closed, ...unknown].every(id => ids.has(id))) return null;
  const states = new Map<string, PassageState>(edges.map(edge => [edge.id, 'open']));
  for (const id of closed) states.set(id, 'closed');
  for (const id of unknown) states.set(id, 'unknown');
  return { states, recordedAt: utc(value.recordedAt) ? value.recordedAt : null };
}

export function planPassage(input: {
  edges: readonly DeepReadonly<Edge>[];
  own: PassageRecord | null;
  /** 지금 공개 포인터가 가리키는 revision(대상과 다를 때)과 그 자료·기록 */
  current: { revision: string; edges: readonly DeepReadonly<Edge>[]; record: PassageRecord | null } | null;
  /** 정규 게시 이력이 한 번이라도 있는지 */
  published: boolean;
  /** 이미 게시한 적이 있는 revision으로 되돌리는지(복구) */
  restoring: boolean;
}): PassagePlan {
  const { edges, own, current, published, restoring } = input;
  const plan = (source: PassagePlan['source'], states: Map<string, PassageState> | null, basedOn: string | null = null,
    inheritedEdgeIds: string[] = [], defaultedEdgeIds: string[] = []): PassagePlan =>
    ({ source, basedOn, states: states ? Object.fromEntries(edges.map(edge => [edge.id, states.get(edge.id)!])) : null, inheritedEdgeIds, defaultedEdgeIds });
  if (!current) {
    if (own) return plan('own', own.states);
    // 첫 게시: 관리자가 초안 구간마다 정한 통행 상태를 씁니다.
    if (!published) return plan('draft-status', new Map(edges.map(edge => [edge.id, edge.status])), null, [], edges.map(edge => edge.id));
    return plan('missing', null);
  }
  // 공개 중인 기록보다 나중에 이 revision에 직접 저장한 기록이면 그대로 씁니다(관리자의 최신 결정).
  if (own && (!current.record || (own.recordedAt !== null && current.record.recordedAt !== null && own.recordedAt > current.record.recordedAt))) {
    return plan('own', own.states);
  }
  if (!current.record) return plan('missing', null, current.revision);
  const previous = new Map(current.edges.map(edge => [edge.id, edge]));
  const states = new Map<string, PassageState>();
  const inherited: string[] = [], defaulted: string[] = [];
  for (const edge of edges) {
    const before = previous.get(edge.id);
    const state = before && meaning(before) === meaning(edge) ? current.record.states.get(edge.id) : undefined;
    if (state) { states.set(edge.id, state); inherited.push(edge.id); continue; }
    defaulted.push(edge.id);
    // 복구: 지금 공개본에 없는 구간은 그 사이 아무도 관리하지 않았으므로 옛 기록을 믿지 않고 확인 필요로 둡니다.
    // 새 revision: 이 revision에 저장해 둔 관리자 기록이 있으면 그 상태, 없으면 관리자가 초안에 정한 구간 상태입니다.
    states.set(edge.id, restoring ? 'unknown' : own?.states.get(edge.id) ?? edge.status);
  }
  return plan('inherited', states, current.revision, inherited, defaulted);
}

/** 저장 형식(통행 기록 항목)으로 바꿉니다. 정렬은 ASCII 비교입니다. */
export function passageLists(states: Record<string, PassageState>) {
  const pick = (state: PassageState) => Object.keys(states).filter(id => states[id] === state).sort();
  return { edgeCount: Object.keys(states).length, closedEdgeIds: pick('closed'), unknownEdgeIds: pick('unknown') };
}
