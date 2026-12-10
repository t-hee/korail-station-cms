import type { GuideStep, RoutePath } from '../contract/v1.1/routing.types.ts'

export const DJN_PILOT_ENGINE = 'station-core-1.1-djn-pilot-1'
export const DJN_PLACEHOLDER = '2fc6e1e7759c7805d8a4c6b3039af7659065c4677716306d4a06cd28241b09b5'

/** 무단위 탐색 비용은 반환하지 않습니다. 일반 v1.1 RoutePath의 m 타입은 그대로입니다. */
export type PilotRoutePath = Omit<Extract<RoutePath, { draftRevision: null }>, 'cost'> & { readonly cost: null }
export type StationRoutePath = RoutePath | PilotRoutePath
export type StationGuideStep = Omit<GuideStep, 'guide'> & { guide: Omit<GuideStep['guide'], 'photo'> & { photo: GuideStep['guide']['photo'] | null } }

export function pilotDeadline(value: unknown, now = Date.now()): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return null
  const time = Date.parse(value)
  return Number.isFinite(time) && time > now && new Date(time).toISOString() === value ? value : null
}
