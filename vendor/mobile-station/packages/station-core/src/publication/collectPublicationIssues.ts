import type { LocalizedText, PhotoRef, Reviewable, StationDatasetContent } from '../../contract/v1.1/types.ts'
import type { Issue, IssueCode } from '../contract.ts'
import { DJN_PLACEHOLDER } from '../pilot.ts'
import { normalizeIssues } from '../issues.ts'

/** inspectDraft의 구조·참조 검사를 통과한 내부 사본만 전달합니다. */
export function collectPublicationIssues(data: StationDatasetContent, pilot = false, managed = false): Issue[] {
  const issues: Issue[] = []
  function add(code: IssueCode, path: string, recordId: string): void {
    issues.push({ code, severity: 'error', path, recordId })
  }
  function review(row: Reviewable, path: string, id: string): void {
    if (managed) return
    if (row.developmentOnly) add('approval.development', `${path}/developmentOnly`, id)
    if (row.verification.status !== 'verified') add('approval.verification', `${path}/verification`, id)
    // verified 근거의 필수 키·날짜·revision 일치는 앞 구조/참조 단계에서 검사합니다.
  }
  function text(value: LocalizedText | null, path: string, id: string): void {
    if (value === null) return
    for (const language of ['ko', 'en'] as const) {
      if (!value[language].trim()) add('approval.text', `${path}/${language}`, id)
    }
  }
  function photo(value: PhotoRef | null, path: string, id: string): void {
    if (value !== null) text(value.alt, `${path}/alt`, id)
    // 모든 Asset을 별도로 검사하므로 미사용 자산도 검증/사용 승인 의무에서 빠지지 않습니다.
  }

  review(data.station, '/data/station', data.station.id)
  text(data.station.name, '/data/station/name', data.station.id)
  text(data.station.operatingHours, '/data/station/operatingHours', data.station.id)
  data.categories.forEach((row, i) => text(row.name, `/data/categories/${i}/name`, row.id))
  data.navigationEntries.forEach((row, i) => {
    const path = `/data/navigationEntries/${i}`
    text(row.name, `${path}/name`, row.id)
    text(row.pendingDetail, `${path}/pendingDetail`, row.id)
    if (row.target.kind === 'content') text(row.target.text, `${path}/target/text`, row.id)
    if (row.target.kind === 'destinations' && row.target.destinationIds.length === 0) add('approval.target-empty', `${path}/target/destinationIds`, row.id)
  })
  data.floors.forEach((row, i) => {
    const path = `/data/floors/${i}`
    review(row, path, row.id)
    text(row.name, `${path}/name`, row.id)
  })
  const qrNodes = new Set(data.qrLocations.map(row => row.nodeId))
  const destinationNodes = new Set(data.destinations.map(row => row.nodeId))
  data.nodes.forEach((row, i) => {
    const path = `/data/nodes/${i}`
    review(row, path, row.id)
    text(row.name, `${path}/name`, row.id)
    if ((qrNodes.has(row.id) && !row.roles.includes('qr')) || (destinationNodes.has(row.id) && !row.roles.includes('destination'))) {
      add('approval.role', `${path}/roles`, row.id)
    }
  })
  // 3단계 3-D: cms-managed-1(시범이 아닌 managed)은 거리·사진이 선택입니다. 신뢰 거리가 아니면 경로를 무단위로 계산하고
  // 거리를 표시하지 않으므로 게시를 막지 않습니다(managed-data-contract 2.1·4.2). djn-managed-1은 06b8a0f 규칙 그대로입니다.
  const managedRegular = managed && !pilot
  data.edges.forEach((row, i) => {
    const path = `/data/edges/${i}`
    review(row, path, row.id)
    const cost = row.distanceMeters
    if (!managedRegular) {
      if (cost === null && !pilot) add('approval.cost', `${path}/distanceMeters`, row.id)
      else if (cost !== null) {
        if (cost.source !== 'survey' && cost.source !== 'scaledMap' && !(pilot && cost.source === 'estimate')) add('approval.cost', `${path}/distanceMeters/source`, row.id)
        if (cost.evidenceRef === null || !cost.evidenceRef.trim()) add('approval.evidence', `${path}/distanceMeters/evidenceRef`, row.id)
      }
    }
    const guidePath = `${path}/guide`
    review(row.guide, guidePath, row.id)
    if (row.guide.direction !== null) review(row.guide.direction, `${guidePath}/direction`, row.id)
    text(row.guide.title, `${guidePath}/title`, row.id)
    text(row.guide.instruction, `${guidePath}/instruction`, row.id)
    text(row.guide.landmark, `${guidePath}/landmark`, row.id)
    if ((!pilot || row.guide.photo !== null) && !row.guide.requiredPhoto.trim()) add('approval.text', `${guidePath}/requiredPhoto`, row.id)
    if (!pilot && !managedRegular && row.guide.photo === null) add('guide.photo-missing', `${guidePath}/photo`, row.id)
    photo(row.guide.photo, `${guidePath}/photo`, row.id)
    photo(row.guide.stepMap, `${guidePath}/stepMap`, row.id)
  })
  data.destinations.forEach((row, i) => {
    const path = `/data/destinations/${i}`
    review(row, path, row.id)
    text(row.name, `${path}/name`, row.id)
    text(row.description, `${path}/description`, row.id)
    photo(row.arrivalPhoto, `${path}/arrivalPhoto`, row.id)
  })
  data.qrLocations.forEach((row, i) => {
    const path = `/data/qrLocations/${i}`
    review(row, path, row.id)
    text(row.label, `${path}/label`, row.id)
    text(row.description, `${path}/description`, row.id)
    text(row.signName, `${path}/signName`, row.id)
    row.aliases.forEach((value, j) => text(value, `${path}/aliases/${j}`, row.id))
    row.landmarks.forEach((value, j) => text(value, `${path}/landmarks/${j}`, row.id))
    photo(row.photo, `${path}/photo`, row.id)
  })
  data.assets.forEach((row, i) => {
    const path = `/data/assets/${i}`
    review(row, path, row.id)
    // managed에서도 합성 자산은 공개하지 않습니다. cms-managed-1은 임시 이미지 해시도 막습니다(시범은 아래 시범 규칙이 막음, managed-data-contract 2.2).
    if (managed ? row.source === 'synthetic' || (managedRegular && row.contentHash === DJN_PLACEHOLDER) : row.usageApproval.status !== 'approved') add('approval.usage', `${path}/usageApproval`, row.id)
    // approved evidenceRef와 종류/MIME/메타데이터/카탈로그는 앞 구조 단계에서 검사합니다.
  })
  if (pilot) {
    if (!data.qrLocations.length || !data.destinations.length || !data.edges.length) add('approval.target-empty', '/data', data.station.id)
    const offered = new Set(data.navigationEntries.flatMap(entry => entry.target.kind === 'destinations' ? entry.target.destinationIds : []))
    data.destinations.forEach((destination, i) => {
      if (!offered.has(destination.id)) add('approval.target-empty', `/data/destinations/${i}`, destination.id)
    })
    data.qrLocations.forEach((qr, i) => {
      if (qr.status !== 'active') add('approval.verification', `/data/qrLocations/${i}/status`, qr.id)
    })
    data.assets.forEach((asset, i) => {
      if (asset.source === 'synthetic' || asset.contentHash === DJN_PLACEHOLDER) add('approval.usage', `/data/assets/${i}`, asset.id)
    })
  }
  const sorted = normalizeIssues(issues)
  if (sorted === null) throw new Error('internal-publication-diagnostics')
  return sorted
}
