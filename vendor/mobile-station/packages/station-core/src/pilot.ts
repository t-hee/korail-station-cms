import type { DeepReadonly, GuideStep, RoutePath, Validated } from '../contract/v1.1/routing.types.ts'
import type { DirectedEdge } from '../contract/v1.1/types.ts'
import { toDistanceUnits } from './numbers.ts'

export const DJN_PILOT_ENGINE = 'station-core-1.1-djn-pilot-1'
export const CMS_MANAGED_PILOT_ENGINE = 'station-core-1.1-djn-managed-1'
export const CMS_MANAGED_ENGINE = 'station-core-1.1-cms-managed-1'
export const isPilotEngine = (engine: string) => engine === DJN_PILOT_ENGINE || engine === CMS_MANAGED_PILOT_ENGINE
export const isManagedEngine = (engine: string) => engine === CMS_MANAGED_ENGINE || engine === CMS_MANAGED_PILOT_ENGINE
export const DJN_PLACEHOLDER = '2fc6e1e7759c7805d8a4c6b3039af7659065c4677716306d4a06cd28241b09b5'

/**
 * cms-managed-1 경로 비용 판정(managed-data-contract 2.1, 3단계 3-D). 저장 상태가 open인(경로에 쓸 수 있는) 모든 구간에
 * 신뢰 거리(source가 survey·scaledMap이고 근거 참조가 있는 유효한 값)가 있으면 기존 m 비용 탐색, 하나라도 없으면 기존 시범의
 * 무단위 비용(같은 층 1, 층간 2)입니다. 게시 문서 단위로 한 번 정하며 경로·요청마다 섞지 않습니다. 거리 값을 만들지 않습니다.
 */
export function trustedDistances(edges: readonly DeepReadonly<DirectedEdge>[]): boolean {
  return edges.every(edge => edge.status !== 'open' || (edge.distanceMeters !== null
    && (edge.distanceMeters.source === 'survey' || edge.distanceMeters.source === 'scaledMap')
    && edge.distanceMeters.evidenceRef !== null && edge.distanceMeters.evidenceRef.trim() !== ''
    && toDistanceUnits(edge.distanceMeters.value) !== null))
}

/** 무단위 비용(cost: null)으로 탐색하는 게시 문서입니다. 시범 엔진 전체와 신뢰 거리가 모자란 cms-managed-1입니다. */
export function unitlessPublication(dataset: Validated): boolean {
  if (dataset.kind !== 'published') return false
  return isPilotEngine(dataset.engineVersion) || (dataset.engineVersion === CMS_MANAGED_ENGINE && !trustedDistances(dataset.data.edges))
}

/** 무단위 탐색 비용은 반환하지 않습니다. 일반 v1.1 RoutePath의 m 타입은 그대로입니다. */
export type PilotRoutePath = Omit<Extract<RoutePath, { draftRevision: null }>, 'cost'> & { readonly cost: null }
export type StationRoutePath = RoutePath | PilotRoutePath
export type StationGuideStep = Omit<GuideStep, 'guide'> & { guide: Omit<GuideStep['guide'], 'photo'> & { photo: GuideStep['guide']['photo'] | null } }

export function pilotDeadline(value: unknown, now = Date.now()): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return null
  const time = Date.parse(value)
  return Number.isFinite(time) && time > now && new Date(time).toISOString() === value ? value : null
}
