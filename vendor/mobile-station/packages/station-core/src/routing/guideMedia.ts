import type { Asset, LocalizedText, PhotoRef } from '../../contract/v1.1/types.ts'
import type { DeepReadonly, Issue } from '../../contract/v1.1/routing.types.ts'
import type { IndexedEdge } from './prepare.ts'
import { fail, issue } from './prepare.ts'

/**
 * 검증 snapshot의 메타데이터만 검사하며 실제 파일의 존재나 안전성을 증명하지 않습니다.
 * photoOptional은 사진 없는 단계(글 안내)를 허용합니다(시범, 3단계 3-D cms-managed-1). requiredPhoto 필수 규칙은 pilot만 완화합니다.
 */
export function checkGuideMedia(edges: readonly IndexedEdge[], assets: readonly DeepReadonly<Asset>[], pilot = false, photoOptional = pilot) {
  const indexed = new Map(assets.map(asset => [asset.id, asset]))
  const refs: Issue[] = [], unavailable: Issue[] = [], incomplete: Issue[] = []
  function text(value: DeepReadonly<LocalizedText> | null, path: string, id: string): void {
    if (value !== null) for (const language of ['ko', 'en'] as const) {
      if (!value[language].trim()) incomplete.push(issue('guide.text-missing', `${path}/${language}`, id))
    }
  }
  function photo(ref: DeepReadonly<PhotoRef> | null, kind: 'guidePhoto' | 'stepMap', path: string, id: string): void {
    if (ref === null) return
    const asset = indexed.get(ref.assetId)
    if (!asset) unavailable.push(issue('asset.missing', `${path}/assetId`, id))
    else {
      if (asset.kind !== kind) refs.push(issue('ref.kind', `${path}/assetId`, id))
      if (asset.revision !== ref.assetRevision) unavailable.push(issue('asset.revision', `${path}/assetRevision`, id))
    }
    text(ref.alt, `${path}/alt`, id)
  }
  for (const { edge, index } of edges) {
    const guide = edge.guide, path = `/data/edges/${index}/guide`
    text(guide.title, `${path}/title`, edge.id)
    text(guide.instruction, `${path}/instruction`, edge.id)
    text(guide.landmark, `${path}/landmark`, edge.id)
    if ((!pilot || guide.photo !== null) && !guide.requiredPhoto.trim()) incomplete.push(issue('guide.text-missing', `${path}/requiredPhoto`, edge.id))
    if (!photoOptional && guide.photo === null) incomplete.push(issue('guide.photo-missing', `${path}/photo`, edge.id))
    photo(guide.photo, 'guidePhoto', `${path}/photo`, edge.id)
    photo(guide.stepMap, 'stepMap', `${path}/stepMap`, edge.id)
    if (guide.arrow !== null && guide.photo !== null && guide.arrow.photoRevision !== guide.photo.assetRevision) {
      unavailable.push(issue('asset.revision', `${path}/arrow/photoRevision`, edge.id))
    }
  }
  if (refs.length) return fail('invalid-reference', refs)
  if (unavailable.length) return fail('asset-unavailable', [...unavailable, ...incomplete])
  if (incomplete.length) return fail('guide-incomplete', incomplete)
  return { ok: true as const }
}
