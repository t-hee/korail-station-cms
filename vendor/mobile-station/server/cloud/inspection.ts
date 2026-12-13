import { DOMParser } from '@xmldom/xmldom'
import { validateDataset } from '../../packages/station-core/src/index.ts'
import type { DraftEnvelope, DeepReadonly, PackageFile } from '../../packages/station-core/src/index.ts'
import { readCmsZip } from '../../src/dev/cms/zip.ts'
import { inspectCmsSvg, sniffCmsRaster } from '../../src/dev/cms/media.ts'
import { CLOUD_MAX_BYTES, jsonBytes, sha256 } from '../../src/cloud/protocol.ts'
/** Worker에는 래스터 픽셀 디코더가 없습니다. 이 단계는 헤더/해시 검사이며 운영 게시 검사를 대체하지 않습니다. */
export async function inspectDraftArchive(archive: Uint8Array, requireUsageApproval = true) {
  const parsed = await readCmsZip(archive, { limits: { archive: CLOUD_MAX_BYTES, total: CLOUD_MAX_BYTES } })
  if (!parsed.ok) throw Error(parsed.error.code)
  const input: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(parsed.value.get('station.json')!))
  const files: PackageFile[] = [], inspected = new Map<string, ReturnType<typeof sniffCmsRaster>>()
  for (const [path, bytes] of parsed.value) {
    if (path === 'station.json') continue
    let media
    if (path.endsWith('.svg')) {
      // 플랫폼 DOM 어댑터입니다. Validated 또는 데이터 승인 타입을 단언하지 않습니다.
      const parser = new DOMParser({ onError() { throw Error('invalid-xml') } }) as unknown as globalThis.DOMParser
      const svg = inspectCmsSvg(bytes, parser)
      if (!svg.ok) throw Error('unsafe-svg')
      media = svg.value
    } else media = sniffCmsRaster(bytes)
    if (!media) throw Error('invalid-media')
    const allowed: Record<string, string[]> = { 'image/svg+xml': ['svg'], 'image/png': ['png'], 'image/jpeg': ['jpg', 'jpeg'], 'image/webp': ['webp'] }
    if (!allowed[media.mimeType]?.includes(path.split('.').pop()!)) throw Error('media-extension')
    files.push({ path, contentHash: await sha256(bytes), byteLength: bytes.byteLength, mimeType: media.mimeType }); inspected.set(path, media)
  }
  const checked = validateDataset(input, files, 'draft-import')
  if (!checked.ok) throw Error(checked.error.code)
  const draft = checked.value.dataset
  // 실제/제공 자료는 비공개 저장도 외부 전송입니다. 사용 승인 전에는 R2에 쓰지 않습니다.
  if (requireUsageApproval && draft.data.assets.some(asset => asset.source !== 'synthetic' && asset.usageApproval.status !== 'approved')) throw Error('media-rights-required')
  if (parsed.value.size !== draft.data.assets.length + 1) throw Error('extra-file')
  for (const asset of draft.data.assets) {
    const info = inspected.get(asset.path)
    if (!info || asset.width !== info.width || asset.height !== info.height) throw Error('media-dimensions')
    if (asset.kind === 'floorMap') for (const floor of draft.data.floors.filter(f => f.mapAssetId === asset.id)) {
      if (!floor.viewBox || !info.viewBox || (['minX', 'minY', 'width', 'height'] as const).some(key => floor.viewBox![key] !== info.viewBox![key])) throw Error('map-viewbox')
    }
  }
  const bytes = jsonBytes(draft), revision = await sha256(bytes)
  return { draft, files, contents: parsed.value, bytes, revision, report: checked.value.report }
}
export type InspectedDraft = Awaited<ReturnType<typeof inspectDraftArchive>>
/** 독립 운영 미디어 검사 제공자 연결점입니다. 기본 Functions에는 연결하지 않습니다. */
export type OperationalAssetAudit = (draft: DeepReadonly<DraftEnvelope>, files: ReadonlyMap<string, Uint8Array>) => Promise<boolean>
