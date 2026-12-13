import { CMS_MANAGED_ENGINE, isPilotEngine, type StationGuideStep, type StationRoutePath } from './pilot.ts'
import type { BuildGuideSteps, GuideStep, Result } from '../contract/v1.1/routing.types.ts'
import { freezeGraph } from './internal/freezeGraph.ts'
import { consumeRoute } from './routing/consumeRoute.ts'
import { checkGuideMedia } from './routing/guideMedia.ts'
import { fail, issue } from './routing/prepare.ts'

type Dataset = Parameters<BuildGuideSteps>[0]
type Context = Parameters<BuildGuideSteps>[2]

/** regular는 사진 필수 v1.1 단계, pilot은 DJN 시범, managed는 cms-managed-1(사진 없으면 글 안내 단계, 3단계 3-D)입니다. */
type GuideMode = 'regular' | 'pilot' | 'managed'

function buildSteps(dataset: Dataset, route: StationRoutePath, context: Context, mode: 'regular'): Result<GuideStep[]>
function buildSteps(dataset: Dataset, route: StationRoutePath, context: Context, mode: 'pilot' | 'managed'): Result<StationGuideStep[]>
function buildSteps(dataset: Dataset, route: StationRoutePath, context: Context, mode: GuideMode): Result<StationGuideStep[]> {
  const consumed = consumeRoute(dataset, route, context)
  if (!consumed.ok) return consumed
  const { dataset: snapshot, route: checked, edges } = consumed.value
  const pilot = mode === 'pilot'
  if (pilot && (snapshot.kind !== 'published' || snapshot.data.station.id !== 'DJN'
    || !isPilotEngine(snapshot.engineVersion) || context?.purpose !== 'operational')) {
    return fail('not-approved', [issue('approval.trust')])
  }
  if (mode === 'managed' && (snapshot.kind !== 'published' || snapshot.engineVersion !== CMS_MANAGED_ENGINE)) {
    return fail('not-approved', [issue('approval.trust')])
  }
  const textOnly = mode !== 'regular'
  const media = checkGuideMedia(edges, snapshot.data.assets, pilot, textOnly)
  if (!media.ok) return media
  const steps: StationGuideStep[] = []
  for (const { edge, index } of edges) {
    // 앞 검사로 보장하더라도 non-null 사진을 타입 단언으로 만들지 않습니다.
    const photo = edge.guide.photo
    if (!textOnly && photo === null) return fail('guide-incomplete', [issue('guide.photo-missing', `/data/edges/${index}/guide/photo`, edge.id)])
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
  buildSteps(dataset, route, context, 'regular')

/** 유효한 DJN 시험 Published에서만 검증된 텍스트 단계도 반환합니다. */
export const buildDjnPilotGuideSteps = (dataset: Dataset, route: StationRoutePath, context: Context) =>
  buildSteps(dataset, route, context, 'pilot')

/** cms-managed-1 Published에서 사진이 없는 단계도 한·영 안내 문구로 반환합니다(사진 선택, managed-data-contract 3.1). */
export const buildManagedGuideSteps = (dataset: Dataset, route: StationRoutePath, context: Context) =>
  buildSteps(dataset, route, context, 'managed')
