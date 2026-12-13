import { CMS_MANAGED_ENGINE, isPilotEngine, unitlessPublication, type StationRoutePath } from './pilot.ts'
import type { FindRoute, Result } from '../contract/v1.1/routing.types.ts'
import { freezeGraph } from './internal/freezeGraph.ts'
import { fail, issue, prepareSnapshot } from './routing/prepare.ts'
import { authorizeQuery, prepareQuery } from './routing/request.ts'
import { search } from './routing/dijkstra.ts'
import { toDistanceUnits } from './numbers.ts'

/**
 * 경로 탐색 정책입니다(엔진별 분기 유지). regular는 기존 v1.1(m 비용), pilot은 DJN 시범(무단위),
 * managed는 cms-managed-1(게시 문서 단위로 m·무단위 중 하나, managed-data-contract 2.1)입니다.
 */
type RouteMode = 'regular' | 'pilot' | 'managed'

function findStationRoute(dataset: Parameters<FindRoute>[0], query: Parameters<FindRoute>[1],
  context: Parameters<FindRoute>[2], mode: RouteMode): Result<StationRoutePath> {
  const prepared = prepareSnapshot(dataset)
  if (!prepared.ok) return prepared
  const { graph } = prepared.value
  const pilot = mode === 'pilot'
  const isPilot = dataset.kind === 'published' && isPilotEngine(dataset.engineVersion)
  // cms-managed-1은 managed 탐색에서만 받습니다. 기존 findRoute가 신뢰 거리가 아닌 값을 m 비용으로 쓰지 않게 합니다.
  const isManaged = dataset.kind === 'published' && dataset.engineVersion === CMS_MANAGED_ENGINE
  if (pilot !== isPilot || (mode === 'managed') !== isManaged || (pilot && (dataset.data.station.id !== 'DJN' || context?.purpose !== 'operational'))) {
    return fail('not-approved', [issue('approval.trust')])
  }
  const parsed = prepareQuery(dataset, graph, query, context)
  if (!parsed.ok) return parsed
  const { execution, qr, node, destination, profile } = parsed.value
  const access = authorizeQuery(dataset, graph, parsed.value)
  if (!access.ok) return access
  // 한 탐색 안에서 실제 거리와 무단위 비용을 섞지 않습니다(같은 dijkstra의 두 비용 함수 중 하나만 씀).
  const unitless = unitlessPublication(dataset)
  const result = search(graph, node.id, destination.nodeId, profile, access.value, unitless)
  if (result.kind === 'no-route') return fail('no-route', [issue('route.no-route', '/destinationId', destination.id)])
  if (result.kind === 'missing-cost') return fail('missing-cost', result.edges.map(row => issue('route.missing-cost', `/data/edges/${row.index}/distanceMeters`, row.edge.id)))
  if (result.kind === 'overflow' || result.kind === 'invalid-cost') return fail('invalid-schema', [issue(result.kind === 'overflow' ? 'value.range' : 'value.precision', `/data/edges/${result.edge.index}/distanceMeters/value`, result.edge.edge.id)])
  const metres = result.units / 1000
  if (!unitless && toDistanceUnits(metres) !== result.units) return fail('invalid-schema', [issue('value.precision', '/data/edges')])
  const common = {
    stationId: dataset.data.station.id, engineVersion: execution.engineVersion,
    originQrId: qr?.id ?? null, originNodeId: node.id, destinationId: destination.id, profile,
    nodeIds: [node.id, ...result.edges.map(row => row.edge.toNodeId)], edgeIds: result.edges.map(row => row.edge.id),
  }
  const value: StationRoutePath = unitless && dataset.kind === 'published'
    ? { ...common, publicationVersion: dataset.publicationVersion, draftRevision: null, cost: null }
    : { ...common, cost: { value: metres, unit: 'm' },
      ...(dataset.kind === 'draft' ? { publicationVersion: null, draftRevision: dataset.revision }
        : { publicationVersion: dataset.publicationVersion, draftRevision: null }) }
  freezeGraph(value)
  return { ok: true, value }
}

export const findRoute: FindRoute = (dataset, query, context) => {
  const result = findStationRoute(dataset, query, context, 'regular')
  if (!result.ok) return result
  if (result.value.cost === null) return fail('invalid-query', [issue('query.invalid')])
  return { ok: true, value: result.value }
}

export const findDjnPilotRoute = (dataset: Parameters<FindRoute>[0], query: Parameters<FindRoute>[1], context: Parameters<FindRoute>[2]) =>
  findStationRoute(dataset, query, context, 'pilot')

/** cms-managed-1 게시 문서의 경로입니다. 신뢰 거리가 모두 있으면 m 비용, 아니면 무단위 비용(cost: null)이며 무단위 값을 거리로 내보내지 않습니다. */
export const findManagedRoute = (dataset: Parameters<FindRoute>[0], query: Parameters<FindRoute>[1], context: Parameters<FindRoute>[2]) =>
  findStationRoute(dataset, query, context, 'managed')
