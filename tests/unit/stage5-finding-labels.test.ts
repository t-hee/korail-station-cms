import { describe, expect, it } from 'vitest';
import { findingTarget, findingTitle, groupRecommendations, parseFindings } from '../../src/cloud/findingLabels';

describe('5-F 관리자 표시용 검사 결과', () => {
  it('형식이 맞지 않는 항목도 버리지 않고 차단 오류로 남깁니다(차단 사실을 숨기지 않음)', () => {
    const parsed = parseFindings([{ severity: 'recommendation', code: 'distance.missing', target: { kind: 'edge', id: 'LAB-E001' } }, 'broken', { code: 7 }]);
    expect(parsed.map(f => [f.severity, f.code])).toEqual([['recommendation', 'distance.missing'], ['blocker', 'unknown'], ['blocker', 'unknown']]);
    expect(findingTitle(parsed[1]!)).toBe('게시할 수 없는 오류입니다.');
  });

  it('차단 오류는 원인과 대상(QR→목적지, 구간, 위치)을 함께 보이고 값은 쓰지 않습니다', () => {
    const [route, text, leak] = parseFindings([
      { severity: 'blocker', code: 'route.disconnected', target: { kind: 'qr', id: 'LAB-QR001' }, route: { qrId: 'LAB-QR001', destinationId: 'LAB-D001' } },
      { severity: 'blocker', code: 'approval.text', target: { kind: 'destination', id: 'LAB-D001' }, path: '/data/destinations/0/description/en' },
      { severity: 'blocker', code: 'public-copy.internal-reference', target: null, path: '/data/destinations/0/description/ko' },
    ]);
    expect(findingTitle(route!)).toContain('이어지지 않습니다');
    expect(findingTarget(route!)).toBe('LAB-QR001 → LAB-D001');
    expect(findingTarget(text!)).toBe('목적지 LAB-D001 · 설명(영어)');
    expect(findingTarget(leak!)).toBe('위치 /data/destinations/0/description/ko');
    expect(findingTitle(parseFindings([{ severity: 'blocker', code: 'ref.missing' }])[0]!)).toBe('참조하는 대상이 없거나 맞지 않습니다.');
  });

  it('권장사항은 종류별로 묶고, 모바일 미연결 메뉴는 그 메뉴에만 있는 목적지를 보입니다', () => {
    const groups = groupRecommendations(parseFindings([
      { severity: 'blocker', code: 'approval.text', target: { kind: 'destination', id: 'LAB-D001' } },
      { severity: 'recommendation', code: 'guide.photo-missing', target: { kind: 'edge', id: 'LAB-E001' } },
      { severity: 'recommendation', code: 'guide.photo-missing', target: { kind: 'edge', id: 'LAB-E002' } },
      { severity: 'recommendation', code: 'menu.unrecognized', target: { kind: 'menu', id: 'cms-facilities-x' }, destinationIds: ['LAB-D002'] },
    ]));
    expect(groups.map(group => [group.title, group.items.length])).toEqual([['사진 없음(글 안내로 표시)', 2], ['모바일 시설 메뉴에 나오지 않는 기존 메뉴', 1]]);
    expect(findingTarget(groups[1]!.items[0]!)).toBe('메뉴 cms-facilities-x · 이 메뉴에만 있는 목적지 LAB-D002');
  });
});
