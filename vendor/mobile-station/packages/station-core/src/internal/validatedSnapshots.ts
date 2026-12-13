import type { DraftEnvelope, PublishedEnvelope } from '../../contract/v1.1/types.ts'
import type { DeepReadonly, ValidateDataset, ValidatePublishedDataset, Validated } from '../../contract/v1.1/routing.types.ts'
import { inspectDraft, inspectPublished } from '../draft/inspectDraft.ts'
import { collectPublicationIssues } from '../publication/collectPublicationIssues.ts'
import { isManagedEngine, isPilotEngine } from '../pilot.ts'
import { freezeGraph } from './freezeGraph.ts'

// validator 성공 객체의 로컬 식별일 뿐 발행자 인증/운영 승인이 아닙니다.
// 외부에 등록·브랜드 생성 함수를 제공하지 않고 키는 GC할 수 있게 둡니다.
const snapshots = new WeakSet<object>()
export function isValidatedSnapshot(value: unknown): value is Validated {
  return value !== null && typeof value === 'object' && snapshots.has(value)
}

/** Draft 1.1 공식 API. 구조 성공은 현장/운영 게시 승인과 구분합니다. */
export const validateDataset: ValidateDataset = (input, files, purpose) => {
  const result = inspectDraft(input, files)
  if (!result.ok) return result
  // JavaScript 호출도 검사합니다. 계약의 구조 → query 오류 우선순위를 유지합니다.
  if (purpose !== 'draft-import' && purpose !== 'publication-check') {
    return { ok: false, error: {
      code: 'invalid-query', message: '지원하지 않는 검증 목적입니다.',
      issues: [{ code: 'query.invalid', severity: 'error', path: '' }],
    } }
  }
  const issues = collectPublicationIssues(result.value.draft.data)
  const report = { structurallyValid: true as const, publicationReady: !issues.some(issue => issue.severity === 'error'), issues }
  freezeGraph(result.value.draft)
  // 승인 계약의 비공개 unique-symbol 브랜드는 타입 전용입니다.
  // 모든 검사와 실제 재귀 동결이 끝난 동일 사본에만 단언합니다.
  const frozen: DeepReadonly<DraftEnvelope> = result.value.draft
  const dataset = frozen as Validated<DraftEnvelope>
  snapshots.add(dataset)
  return { ok: true, value: { dataset, report } }
}

/** 데이터 소비 검사만 수행합니다. 발행자 신뢰·바이트 무결성·운영 권한은 증명하지 않습니다. */
function validatePublication(input: unknown, files: Parameters<ValidatePublishedDataset>[1], pilot: boolean): ReturnType<ValidatePublishedDataset> {
  const result = inspectPublished(input, files)
  if (!result.ok) return result
  const envelope = result.value.published
  if (pilot ? !isPilotEngine(envelope.engineVersion) || envelope.data.station.id !== 'DJN' : isPilotEngine(envelope.engineVersion)) {
    return { ok: false, error: { code: 'not-approved', message: '시험 게시 정책과 버전이 일치하지 않습니다.',
      issues: [{ code: 'approval.trust', severity: 'error', path: '' }] } }
  }
  const issues = collectPublicationIssues(envelope.data, pilot, isManagedEngine(envelope.engineVersion))
  const first = issues[0]
  if (first && issues.some(issue => issue.severity === 'error')) {
    // 승인 실패(access)가 필수 안내 부족(presentation)보다 우선합니다.
    const approvalFailure = issues.some(issue => issue.severity === 'error' && issue.code.startsWith('approval.'))
    return { ok: false, error: {
      code: approvalFailure ? 'not-approved' : 'guide-incomplete',
      message: '공개 데이터에 필요한 조건을 충족하지 않습니다.',
      issues: [first, ...issues.slice(1)],
    } }
  }
  freezeGraph(result.value.published)
  // 구조·공개 조건 검사 및 실제 동결이 끝난 동일 Published 사본에만 브랜드를 부여합니다.
  const frozen: DeepReadonly<PublishedEnvelope> = result.value.published
  const dataset = frozen as Validated<PublishedEnvelope>
  snapshots.add(dataset)
  return { ok: true, value: { dataset, report: { structurallyValid: true, publicationReady: true, issues } } }
}

export const validatePublishedDataset: ValidatePublishedDataset = (input, files) => validatePublication(input, files, false)
export const validateDjnPilotPublished: ValidatePublishedDataset = (input, files) => validatePublication(input, files, true)
