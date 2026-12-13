import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createStation } from '../../src/domain/editor/commands';
import { measureFloorScale, preservePrivateData, updatePrivateFloor } from '../../src/domain/editor/privateData';
import { exportStationZip } from '../../src/exchange/stationZip';
import { openRepository } from '../../src/storage/indexedDbRepository';

describe('브라우저 전용 평면도와 축척 근거', () => {
  it('두 점과 실측 거리만으로 계산하고 범위를 벗어나거나 동일한 점을 거부합니다', () => {
    const box = { minX: -10, minY: 20, width: 50, height: 50 };
    const measured = { first: { x: 0, y: 20 }, second: { x: 3, y: 24 }, meters: 4, reference: 'SCALE-F01' };
    expect(measureFloorScale(box, measured)).toBe(.8);
    expect(measureFloorScale(box, { ...measured, second: measured.first })).toBeNull();
    expect(measureFloorScale(box, { ...measured, second: { x: -10.1, y: 20 } })).toBeNull();
    expect(measureFloorScale(box, { ...measured, meters: Infinity })).toBeNull();
    // 4단계: reference는 계산 입력이 아니라 축척 설정 기록 참조라 비어 있어도 계산합니다.
    expect(measureFloorScale(box, { ...measured, reference: '' })).toBe(.8);
  });
  it('기존 IndexedDB 레코드에서 로컬 바이트를 저장하며 공개 ZIP은 바이트까지 그대로입니다', async () => {
    const created = createStation('LAB', { ko: '합성 역사', en: 'Synthetic station' });
    if (!created.ok) throw Error(created.message);
    const repo = await openRepository(new IDBFactory());
    await repo.save(created.value, null);
    const before = (await repo.load('LAB'))!;
    const plan = { name: 'private-plan.pdf', contentHash: 'a'.repeat(64), bytes: new Blob(['%PDF-1.4\n%%EOF'], { type: 'application/pdf' }) };
    const updated = updatePrivateFloor(before, 'LAB-F001', () => ({ plan }));
    await repo.save(updated, before);
    const read = (await repo.load('LAB'))!;
    expect(await read.meta.privateEditor?.floors?.['LAB-F001']?.plan?.bytes.text()).toBe(await plan.bytes.text());
    expect(read.draft).toEqual(before.draft);
    expect(await exportStationZip(read)).toEqual(await exportStationZip(before));
    expect(preservePrivateData(before, read).meta.privateEditor?.floors?.['LAB-F001']?.plan?.name).toBe(plan.name);
    await expect(repo.save(before, before)).rejects.toThrow('다른 탭');
  });
});
