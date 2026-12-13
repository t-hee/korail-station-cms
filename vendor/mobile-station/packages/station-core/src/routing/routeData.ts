import { CMS_MANAGED_ENGINE, isPilotEngine, unitlessPublication, type StationRoutePath } from '../pilot.ts'
import type { RoutePath, Validated } from '../../contract/v1.1/routing.types.ts'
import type { RouteProfile } from '../../contract/v1.1/types.ts'
import { readFields } from '../fields.ts'
import { toDistanceUnits } from '../numbers.ts'
import { allowed, storedAllowed } from './eligibility.ts'
import { arrayValues, fail, issue, prepareSnapshot } from './prepare.ts'
import type { Graph, IndexedEdge } from './prepare.ts'
import type { QueryData } from './request.ts'

/** readonly 단언 대신 descriptor 사본으로 호출 경로의 정확한 형태를 검사합니다. */
function readRoute(input: unknown): StationRoutePath | null {
  const row = readFields(input, ['stationId', 'engineVersion', 'publicationVersion', 'draftRevision', 'originQrId', 'originNodeId', 'destinationId', 'profile', 'nodeIds', 'edgeIds', 'cost'])
  if (!row) return null
  const cost = readFields(row.cost, ['value', 'unit']), nodes = arrayValues(row.nodeIds), edges = arrayValues(row.edgeIds)
  // 무단위 경로(cost: null)는 시범 엔진과 cms-managed-1에서만 읽습니다. 문서와의 일치는 checkRouteData가 다시 확인합니다.
  const unitless = row.cost === null && typeof row.engineVersion === 'string' && (isPilotEngine(row.engineVersion) || row.engineVersion === CMS_MANAGED_ENGINE)
  if ((!unitless && (!cost || cost.unit !== 'm' || typeof cost.value !== 'number' || toDistanceUnits(cost.value) === null))
    || !nodes || !edges || edges.length === 0 || nodes.length !== edges.length + 1
    || !nodes.every((id): id is string => typeof id === 'string') || !edges.every((id): id is string => typeof id === 'string')
    || typeof row.stationId !== 'string' || typeof row.engineVersion !== 'string' || !row.engineVersion.trim()
    || typeof row.originNodeId !== 'string' || typeof row.destinationId !== 'string'
    || (row.originQrId !== null && typeof row.originQrId !== 'string')
    || (row.profile !== 'shortest' && row.profile !== 'avoidStairs' && row.profile !== 'stepFree')) return null
  const common: Omit<RoutePath, 'publicationVersion' | 'draftRevision' | 'cost'> = { stationId: row.stationId, engineVersion: row.engineVersion, originQrId: row.originQrId,
    originNodeId: row.originNodeId, destinationId: row.destinationId, profile: row.profile,
    nodeIds: nodes, edgeIds: edges }
  if (unitless) return row.draftRevision === null && typeof row.publicationVersion === 'string' && row.publicationVersion.trim()
    ? { ...common, publicationVersion: row.publicationVersion, draftRevision: null, cost: null } : null
  if (!cost || typeof cost.value !== 'number') return null
  const measured = { ...common, cost: { value: cost.value, unit: 'm' as const } }
  if (row.publicationVersion === null && typeof row.draftRevision === 'string' && row.draftRevision.trim()) {
    return { ...measured, publicationVersion: null, draftRevision: row.draftRevision }
  }
  if (row.draftRevision === null && typeof row.publicationVersion === 'string' && row.publicationVersion.trim()) {
    return { ...measured, publicationVersion: row.publicationVersion, draftRevision: null }
  }
  return null
}

/** snapshot와 descriptor를 안전하게 읽습니다. 운영 context를 만들지 않습니다. */
export function readRouteInput(datasetInput: unknown, routeInput: unknown) {
  const prepared = prepareSnapshot(datasetInput)
  if (!prepared.ok) return prepared
  const route = readRoute(routeInput)
  if (!route) return fail('invalid-query', [issue('query.invalid')])
  return { ok: true as const, value: { ...prepared.value, route } }
}

export function routeQuery(route: StationRoutePath) {
  return {
    stationId: route.stationId, publicationVersion: route.publicationVersion,
    origin: route.originQrId === null ? { kind: 'node', nodeId: route.originNodeId } : { kind: 'qr', qrId: route.originQrId },
    destinationId: route.destinationId, profile: route.profile,
  }
}

/** context와 무관한 연결·비용 검사를 두 표시 엔진이 공유합니다. */
export function checkRouteData(dataset: Validated, graph: Graph, route: StationRoutePath, request: QueryData) {
  const problems = []
  if (request.node.id !== route.originNodeId || (request.qr?.id ?? null) !== route.originQrId) problems.push(issue('query.origin-unknown', '/originQrId'))
  if (route.nodeIds[0] !== request.node.id || route.nodeIds.at(-1) !== request.destination.nodeId) problems.push(issue('query.invalid', '/nodeIds'))
  // 양수 비용 FindRoute는 단순 경로입니다. 반복 구간을 삽입해 단계 ID를 중복시킬 수 없습니다.
  if (new Set(route.nodeIds).size !== route.nodeIds.length) problems.push(issue('query.invalid', '/nodeIds'))
  const edges = []
  for (const [i, id] of route.edgeIds.entries()) {
    const indexed = graph.edges.get(id)
    if (!indexed || indexed.edge.fromNodeId !== route.nodeIds[i] || indexed.edge.toNodeId !== route.nodeIds[i + 1]) {
      problems.push(issue('query.invalid', `/edgeIds/${i}`))
    } else edges.push(indexed)
  }
  for (const [i, id] of route.nodeIds.entries()) if (!graph.nodes.has(id)) problems.push(issue('query.invalid', `/nodeIds/${i}`))
  if (problems.length) return fail('invalid-query', problems)
  // 비용 합은 십진 0.001m 정수로 비교합니다. 반올림·부동소수 합을 쓰지 않습니다.
  // 무단위 여부는 게시 문서 단위 판정(시범 엔진·신뢰 거리가 모자란 cms-managed-1)과 같아야 합니다.
  if (unitlessPublication(dataset) !== (route.cost === null)) return fail('invalid-query', [issue('query.invalid', '/cost')])
  if (route.cost === null) return { ok: true as const, value: { dataset, graph, route, edges, missing: [] } }
  const missing = edges.filter(row => row.edge.distanceMeters === null)
  if (!missing.length) {
    let sum = 0n
    for (const row of edges) {
      const units = toDistanceUnits(row.edge.distanceMeters!.value)
      if (units === null) return fail('invalid-schema', [issue('value.precision', `/data/edges/${row.index}/distanceMeters/value`, row.edge.id)])
      sum += BigInt(units)
    }
    if (sum > BigInt(Number.MAX_SAFE_INTEGER)) return fail('invalid-schema', [issue('value.range', '/cost/value')])
    if (BigInt(toDistanceUnits(route.cost.value)!) !== sum) return fail('invalid-query', [issue('query.invalid', '/cost/value')])
  }
  return { ok: true as const, value: { dataset, graph, route, edges, missing } }
}

export function checkRouteTraversal(edges: readonly IndexedEdge[], missing: readonly IndexedEdge[], profile: RouteProfile, closed?: ReadonlySet<string>) {
  const blocked = edges.filter(row => !(closed ? allowed(row, profile, closed) : storedAllowed(row, profile)))
  if (blocked.length) return fail('no-route', blocked.map(row => issue('route.no-route', `/data/edges/${row.index}/status`, row.edge.id)))
  if (missing.length) return fail('missing-cost', missing.map(row => issue('route.missing-cost', `/data/edges/${row.index}/distanceMeters`, row.edge.id)))
  return { ok: true as const }
}
