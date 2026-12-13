import { describe, expect, it } from 'vitest';
import { inputRecordRef, parseInputRecordRef } from '../../src/domain/editor/inputRecords';
import { referenceCode } from '../../src/domain/editor/reviews';

describe('거리·축척 입력 행위 기록 참조(4-D)', () => {
  it('종류·대상·revision·입력 시각만 담고 불투명 참조 형식을 지킵니다', () => {
    const ref = inputRecordRef('distance', 'SYN-E012', 'r7', new Date('2026-12-12T03:04:05.678Z'));
    expect(ref).toBe('cms-input.distance.SYN-E012.r7.20261212T030405Z');
    expect(referenceCode.test(ref)).toBe(true);
    expect(parseInputRecordRef(ref)).toEqual({ kind: 'distance', targetId: 'SYN-E012', revision: 'r7', recordedAt: '2026-12-12T03:04:05Z' });
  });

  it('긴 revision이나 허용하지 않는 문자는 줄이고 바꿔 96자를 넘지 않습니다', () => {
    const ref = inputRecordRef('scale', 'ABCDEFGHIJKLMNOP-F123456789012', `x:${'9'.repeat(60)}`, new Date('2026-12-12T00:00:00Z'));
    expect(ref.length).toBeLessThanOrEqual(96);
    expect(referenceCode.test(ref)).toBe(true);
    expect(parseInputRecordRef(ref)?.kind).toBe('scale');
  });

  it('손으로 넣었던 기존 근거 문자열은 입력 기록 참조로 읽지 않습니다', () => {
    for (const legacy of [null, '', 'SYN-SCALE-F1', '합성 근거', 'cms-input.distance.SYN-E1.r2']) expect(parseInputRecordRef(legacy)).toBeNull();
    expect(() => inputRecordRef('scale', 'SYN-F001', 'r1', new Date(Number.NaN))).toThrow();
  });
});
