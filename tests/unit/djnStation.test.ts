// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { buildDjnWorkspace } from '../../src/data/djnStation';
import { addNode, createStation } from '../../src/domain/editor/commands';

describe('대전역 3층 지도 기본 탑재', () => {
  it('DJN 역사·3층·지도를 만들고 축척·근거는 넣지 않는다', async () => {
    const ws = (await buildDjnWorkspace(null))!;
    const d = ws.draft.data;
    expect(d.station.id).toBe('DJN');
    expect(d.floors).toHaveLength(1);
    const f = d.floors[0]!;
    expect(f).toMatchObject({ id: 'DJN-F003', order: 3, viewBox: { minX: 0, minY: 0, width: 1400, height: 680 }, metersPerUnit: null, scaleEvidenceRef: null });
    expect(f.verification.status).toBe('unverified');
    const a = d.assets.find((x) => x.id === f.mapAssetId)!;
    const original = readFileSync('src/data/stations/djn-3f.svg');
    expect(a.contentHash).toBe(createHash('sha256').update(original).digest('hex')); // 원본 바이트 그대로
    expect(a.byteLength).toBe(original.length);
    expect(new Uint8Array(await ws.files.get(a.path)!.arrayBuffer())).toEqual(new Uint8Array(original));
    expect(d.nodes).toHaveLength(0);
  });

  it('이미 층이 있는 DJN은 건드리지 않는다', async () => {
    const ws = (await buildDjnWorkspace(null))!;
    const edited = addNode(ws, 'DJN-F003', { x: 100, y: 300 });
    if (!edited.ok) throw new Error();
    expect(await buildDjnWorkspace(edited.value.ws)).toBeNull();
  });

  it('층이 없는 기존 DJN에는 3층 지도를 붙이고 이름은 유지한다', async () => {
    const r = createStation('DJN', { ko: '대전', en: 'Daejeon Stn' });
    if (!r.ok) throw new Error();
    const ws = (await buildDjnWorkspace(r.value))!;
    expect(ws.draft.data.station.name).toEqual({ ko: '대전', en: 'Daejeon Stn' });
    expect(ws.draft.data.floors.map((f) => f.id)).toEqual(['DJN-F003']);
  });
});
