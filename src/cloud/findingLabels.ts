/**
 * 게시 검사 결과(서버 `server/cloud/findings.ts`)를 관리자용 한국어 문장으로 바꿉니다. 값(문구·근거 문자열)은 서버가 보내지 않으므로 대상 ID만 씁니다.
 * 새 경고 체계를 만들지 않고, 차단 오류와 "선택 항목(권장)" 두 묶음으로만 보입니다(managed-data-contract 5절).
 */
export interface FindingView {
  severity: 'blocker' | 'recommendation';
  code: string;
  target: { kind: string; id: string } | null;
  path: string | null;
  route: { qrId: string; destinationId: string } | null;
  destinationIds: string[];
  /** 한도 초과 차단 오류의 현재 값과 한도(서버가 숫자만 보냄) */
  measure: { value: number; limit: number; unit: 'pixels' | 'bytes' } | null;
}

const blockers: Record<string, string> = {
  'route.disconnected': '모든 구간을 열어도 QR에서 목적지까지 이어지지 않습니다. 구간 연결과 방향을 확인하세요.',
  'route.check-limit': 'QR×목적지 조합이 너무 많아 연결을 자동으로 확인할 수 없습니다.',
  'route.check-unavailable': '경로 연결을 확인하지 못했습니다. 구간 연결을 확인하세요.',
  'public-copy.internal-reference': '공개 자료에 내부 참조로 보이는 문자열이 남아 있습니다. 해당 문구를 고치세요.',
  'media.rejected': '사용 불가로 표시된 사진이 포함되어 있습니다. 사진을 바꾸거나 빼세요.',
  'passage.unavailable': '이전 게시의 통행 기록이 없어 통행 상태를 이어받을 수 없습니다. 구간마다 통행 상태를 정해 저장하세요.',
  'publication.too-large': '공개 자료가 전송 한도를 넘습니다. 사진 수나 크기를 줄이세요.',
  'publication.invalid': '공개 자료를 만들 수 없습니다.',
  'pilot.route-unavailable': '시범 운영 경로를 모두 확인하지 못했습니다.',
  'pilot.pixel-limit': '시범 운영 사진 픽셀 한도를 넘습니다.',
  'publication.pixel-limit': '사진 화소 합계가 모바일 한도를 넘어 모바일이 공개 자료를 불러오지 못합니다. 사진 크기를 줄이거나 사진 수를 줄이세요.',
  'publication.pixel-unverified': '사진 파일의 실제 크기를 확인하지 못해 모바일 화소 한도를 검사할 수 없습니다. 사진을 다시 넣으세요.',
  'publication.confirmation-too-large': '새로 확인할 사진이 너무 많아 게시 최종 확인을 한 번에 보낼 수 없습니다. 새 사진을 나눠 여러 번 게시하세요.',
  'approval.text': '필수 한영 문구가 비어 있습니다.',
  'approval.role': 'QR·목적지 지점의 역할이 빠졌습니다.',
  'approval.target-empty': '메뉴에 연결된 목적지가 없습니다.',
  'approval.usage': '공개할 수 없는 자산(합성·임시 이미지)입니다.',
  'approval.cost': '거리 정보가 이 게시 방식의 조건에 맞지 않습니다.',
  'approval.evidence': '거리 근거가 비어 있습니다.',
  'approval.trust': '이 게시 방식에서 쓸 수 없는 자료입니다.',
  'guide.photo-missing': '이 게시 방식에서는 단계 사진이 필요합니다.',
  'guide.text-missing': '안내 문구가 비어 있습니다.',
  'geometry.invalid': '구간 선 모양이 올바르지 않습니다.',
};
const prefixes: [string, string][] = [
  ['schema.', '데이터 구조 오류입니다.'], ['id.', 'ID 형식이 잘못되었거나 중복됩니다.'], ['ref.', '참조하는 대상이 없거나 맞지 않습니다.'],
  ['file.', '파일 해시·크기·경로가 맞지 않습니다.'], ['media.', '사진·지도 파일 형식이 맞지 않습니다.'], ['asset.', '사진·지도 참조가 맞지 않습니다.'],
  ['value.', '값의 범위나 정밀도가 맞지 않습니다.'], ['date.', '날짜 형식이 맞지 않습니다.'], ['route.', '경로를 계산할 수 없습니다.'],
];
const recommendations: Record<string, string> = {
  'guide.photo-missing': '사진 없음(글 안내로 표시)',
  'guide.arrow-missing': '사진에 화살표 없음',
  'guide.landmark-missing': '랜드마크 없음',
  'floor.map-missing': '층 지도 없음',
  'floor.scale-missing': '축척 없음',
  'distance.missing': '거리 없음',
  'distance.untrusted': '입력 기록을 확인할 수 없는 거리(공개하지 않음)',
  'distance.unitless': '거리·시간 없이 기본 경로로 안내(열린 구간 모두에 확인된 거리가 있어야 m로 표시)',
  'duration.missing': '소요 시간 없음',
  'route.unavailable-now': '현재 통행 상태 때문에 지금은 갈 수 없는 경로',
  'menu.unrecognized': '모바일 시설 메뉴에 나오지 않는 기존 메뉴',
};
const kinds: Record<string, string> = {
  station: '역사', category: '분류', menu: '메뉴', floor: '층', node: '지점', edge: '구간', destination: '목적지', qr: 'QR', asset: '사진·지도', document: '자료 전체',
};

export function findingTitle(finding: FindingView): string {
  if (finding.severity === 'recommendation') return recommendations[finding.code] ?? '선택 항목';
  const title = blockers[finding.code] ?? prefixes.find(([prefix]) => finding.code.startsWith(prefix))?.[1] ?? '게시할 수 없는 오류입니다.';
  return finding.measure ? `${title} ${measureText(finding.measure)}` : title;
}

/** 세 자리마다 쉼표를 넣은 정수 표기입니다(브라우저 언어 설정과 관계없이 같은 결과). */
function grouped(value: number): string {
  return String(Math.trunc(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function measureText(measure: NonNullable<FindingView['measure']>): string {
  const unit = measure.unit === 'pixels' ? '화소' : '바이트';
  return `(현재 ${grouped(measure.value)}${unit} / 한도 ${grouped(measure.limit)}${unit})`;
}

const fields: Record<string, string> = {
  name: '이름', description: '설명', instruction: '안내 문구', title: '제목', landmark: '랜드마크', label: '이름표', alt: '사진 설명',
  requiredPhoto: '촬영 요구', signName: '표지 이름', operatingHours: '운영 시간', pendingDetail: '준비 중 안내', text: '안내 내용',
  aliases: '다른 이름', landmarks: '주변 표지', destinationIds: '연결 목적지', roles: '지점 역할', usageApproval: '사용 권한',
};
const languages: Record<string, string> = { ko: '한국어', en: '영어' };

/** JSON 경로 끝에서 관리자가 고칠 항목 이름을 만듭니다(예: /data/destinations/0/description/en → 설명(영어)). */
function fieldOf(path: string | null): string {
  if (!path) return '';
  const parts = path.split('/').filter(part => part && !/^\d+$/.test(part));
  const language = languages[parts.at(-1) ?? ''];
  const field = [...parts].reverse().find(part => fields[part]);
  return field ? `${fields[field]}${language ? `(${language})` : ''}` : '';
}

export function findingTarget(finding: FindingView): string {
  if (finding.route) return `${finding.route.qrId} → ${finding.route.destinationId}`;
  const field = finding.target ? fieldOf(finding.path) : '';
  const target = finding.target ? `${kinds[finding.target.kind] ?? finding.target.kind} ${finding.target.id}${field ? ` · ${field}` : ''}` : '';
  const only = finding.code === 'menu.unrecognized' && finding.destinationIds.length > 0 ? ` · 이 메뉴에만 있는 목적지 ${finding.destinationIds.join(', ')}` : '';
  return target + only + (finding.path && !finding.target ? `위치 ${finding.path}` : '');
}

/** 권장사항을 코드별로 묶습니다. 순서는 서버가 정한 ASCII 순서를 그대로 따릅니다. */
export function groupRecommendations(findings: readonly FindingView[]): { code: string; title: string; items: FindingView[] }[] {
  const groups = new Map<string, FindingView[]>();
  for (const finding of findings) if (finding.severity === 'recommendation') groups.set(finding.code, [...(groups.get(finding.code) ?? []), finding]);
  return [...groups].map(([code, items]) => ({ code, title: findingTitle(items[0]!), items }));
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 서버 응답을 검사합니다. 형식이 맞지 않는 항목은 버리지 않고 일반 오류로 남겨 차단 사실을 숨기지 않습니다. */
export function parseFindings(value: unknown): FindingView[] {
  if (!Array.isArray(value)) return [];
  return value.map(item => {
    const row = record(item) ? item : {};
    const target = record(row.target) && typeof row.target.kind === 'string' && typeof row.target.id === 'string' ? { kind: row.target.kind, id: row.target.id } : null;
    const route = record(row.route) && typeof row.route.qrId === 'string' && typeof row.route.destinationId === 'string'
      ? { qrId: row.route.qrId, destinationId: row.route.destinationId } : null;
    const measure = record(row.measure) && Number.isSafeInteger(row.measure.value) && Number.isSafeInteger(row.measure.limit)
      && (row.measure.unit === 'pixels' || row.measure.unit === 'bytes')
      ? { value: row.measure.value as number, limit: row.measure.limit as number, unit: row.measure.unit === 'pixels' ? 'pixels' as const : 'bytes' as const } : null;
    return {
      severity: row.severity === 'recommendation' ? 'recommendation' as const : 'blocker' as const,
      code: typeof row.code === 'string' ? row.code : 'unknown', target, path: typeof row.path === 'string' ? row.path : null, route,
      destinationIds: Array.isArray(row.destinationIds) ? row.destinationIds.filter((id): id is string => typeof id === 'string') : [],
      measure,
    };
  });
}
