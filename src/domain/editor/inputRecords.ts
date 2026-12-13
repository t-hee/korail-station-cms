/**
 * 거리·축척 입력 행위의 내부 기록 참조(managed-data-contract 4.2·4.3·11절, 12.8절).
 *
 * 관리자에게 근거 코드를 받지 않는 대신, 실측 거리 입력이나 축척 설정이 실제로 일어났을 때
 * "무엇을(종류·대상 ID) 어느 revision으로 언제 입력했는가"만 담은 참조를 만듭니다.
 * - 현장 확인·검증·승인을 뜻하지 않습니다. verification은 바꾸지 않습니다.
 * - 도면 이름 같은 내부 자료 식별자를 넣지 않습니다. 형식은 불투명 참조 규칙
 *   (`^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$`)을 지킵니다.
 * - 로그인 관리자 신원은 로컬 편집기에서 알 수 없으므로 담지 않습니다. 클라우드 저장·게시 때의
 *   서버 감사 기록과 공개 사본의 불투명 토큰 교체는 5단계 서버가 맡습니다.
 */
export type InputRecordKind = 'distance' | 'scale';

export interface InputRecord {
  kind: InputRecordKind;
  targetId: string;
  revision: string;
  recordedAt: string;
}

const PREFIX = 'cms-input';
const REF_RE = /^cms-input\.(distance|scale)\.([A-Z][A-Z0-9]{0,15}-[FE][0-9]{1,12})\.([A-Za-z0-9-]{1,24})\.(\d{8}T\d{6}Z)$/;

const compactTime = (now: Date) => now.toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/[-:]/g, '');

/** 입력 직후 대상의 revision(편집으로 올라간 값)과 입력 시각으로 참조를 만듭니다. */
export function inputRecordRef(kind: InputRecordKind, targetId: string, revision: string, now: Date): string {
  if (!Number.isFinite(now.getTime())) throw new Error('입력 시각이 올바르지 않습니다.');
  const safeRevision = revision.replace(/[^A-Za-z0-9-]/g, '-').slice(-24) || 'r';
  return `${PREFIX}.${kind}.${targetId}.${safeRevision}.${compactTime(now)}`;
}

/** CMS가 만든 입력 기록 참조인지 읽습니다. 손으로 넣었던 기존 근거 문자열은 null입니다. */
export function parseInputRecordRef(ref: string | null): InputRecord | null {
  const m = ref === null ? null : REF_RE.exec(ref);
  if (!m) return null;
  const t = m[4]!;
  const recordedAt = `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}T${t.slice(9, 11)}:${t.slice(11, 13)}:${t.slice(13, 15)}Z`;
  return { kind: m[1] as InputRecordKind, targetId: m[2]!, revision: m[3]!, recordedAt };
}
