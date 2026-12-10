import { DJN_PILOT_ENGINE, type StationGuideStep, type StationRoutePath } from './pilot.ts'
import type { BuildGuideSteps, GuideStep, Result } from '../contract/v1.1/routing.types.ts'
import { freezeGraph } from './internal/freezeGraph.ts'
import { consumeRoute } from './routing/consumeRoute.ts'
import { checkGuideMedia } from './routing/guideMedia.ts'
import { fail, issue } from './routing/prepare.ts'

type Dataset = Parameters<BuildGuideSteps>[0]
type Context = Parameters<BuildGuideSteps>[2]

function buildSteps(dataset: Dataset, route: StationRoutePath, context: Context, pilot: false): Result<GuideStep[]>
function buildSteps(dataset: Dataset, route: StationRoutePath, context: Context, pilot: true): Result<StationGuideStep[]>
function buildSteps(dataset: Dataset, route: StationRoutePath, context: Context, pilot: boolean): Result<StationGuideStep[]> {
  const consumed = consumeRoute(dataset, route, context)
  if (!consumed.ok) return consumed
  const { dataset: snapshot, route: checked, edges } = consumed.value
  if (pilot && (snapshot.kind !== 'published' || snapshot.data.station.id !== 'DJN'
    || snapshot.engineVersion !== DJN_PILOT_ENGINE || context?.purpose !== 'operational')) {
    return fail('not-approved', [issue('approval.trust')])
  }
  const media = checkGuideMedia(edges, snapshot.data.assets, pilot)
  if (!media.ok) return media
  const steps: StationGuideStep[] = []
  for (const { edge, index } of edges) {
    // 앞 검사로 보장하더라도 non-null 사진을 타입 단언으로 만들지 않습니다.
    const photo = edge.guide.photo
    if (!pilot && photo === null) return fail('guide-incomplete', [issue('guide.photo-missing', `/data/edges/${index}/guide/photo`, edge.id)])
    const id = 'guide:' + JSON.stringify([
      snapshot.schemaVersion, checked.stationId, snapshot.kind,
      checked.publicationVersion ?? checked.draftRevision, checked.engineVersion, edge.id,
    ])
    // 공유하는 하위 자료는 validator가 입력과 분리해 깊게 동결한 snapshot뿐입니다.
    steps.push({ id, edgeId: edge.id, fromNodeId: edge.fromNodeId, toNodeId: edge.toNodeId,
      guide: { ...edge.guide, photo } })
  }
  freezeGraph(steps)
  return { ok: true, value: steps }
}


/** 공통 v1.1 API는 사진이 있는 안내 단계만 반환합니다. */
export const buildGuideSteps = (dataset: Dataset, route: StationRoutePath, context: Context) =>
  buildSteps(dataset, route, context, false)

/** 유효한 DJN 시험 Published에서만 검증된 텍스트 단계도 반환합니다. */
export const buildDjnPilotGuideSteps = (dataset: Dataset, route: StationRoutePath, context: Context) =>
  buildSteps(dataset, route, context, true)
