import { describe, expect, it } from 'vitest';
import { managedFixture, releaseFixture, textOnlyFixture } from '../fixtures/releaseFixture';
import { act, admin, anonymous, publicPath, save, setup, visitor } from '../fixtures/releaseHarness';
import { releaseRoot } from '../../server/cloud/release';

// 5-C: 비공개 클라우드 초안 저장은 공개 조건과 분리합니다. 무결성·권한·충돌 검사는 그대로입니다(합성 자료만 사용).
describe('5-C 비공개 클라우드 초안 저장', () => {
  it('사진·지도·거리·축척·수동 검증이 없는 최소 자료를 저장하고 공개 경로에는 내놓지 않습니다', async () => {
    const h = setup();
    const minimal = textOnlyFixture();
    expect(minimal.draft.data.assets).toEqual([]);
    const revision = await save(h, minimal.zip);
    const archived = await h.call(act(revision, 'package'));
    expect(archived.status).toBe(200);
    expect(new Uint8Array(await archived.arrayBuffer())).toEqual(minimal.zip);
    for (const path of [visitor + 'current', publicPath(revision, 'manifest'), publicPath(revision, 'station')]) {
      expect((await h.call(path, 'GET', undefined, undefined, anonymous)).status).toBe(404);
    }
    expect([...h.bucket.entries.keys()].some(key => key.includes('/published/'))).toBe(false);
  });

  it('사용 승인 대기 사진은 비공개 초안 영역에만 저장하고 로그인 없이 읽을 수 없습니다', async () => {
    const h = setup();
    const pending = managedFixture();
    expect(pending.draft.data.assets.every(asset => asset.usageApproval.status === 'pending')).toBe(true);
    const revision = await save(h, pending.zip);
    const photo = pending.draft.data.assets.find(asset => asset.kind === 'guidePhoto')!;
    const keys = [...h.bucket.entries.keys()];
    expect(keys.filter(key => key.endsWith(photo.path)).every(key => key.startsWith(`${releaseRoot('LAB')}/draft/revisions/`))).toBe(true);
    expect((await h.call(publicPath(revision, `assets/${photo.id}`), 'GET', undefined, undefined, anonymous)).status).toBe(404);
    expect((await h.call(act(revision, `assets/${photo.id}`), 'GET', undefined, undefined, { role: 'none' })).status).toBe(401);
    expect((await h.call(act(revision, `assets/${photo.id}`))).status).toBe(200);
    // 초안 저장은 공개 사용 권한 확인이 아닙니다. 저장한 자료의 승인 상태를 바꾸지 않습니다.
    const stored = await h.call(act(revision, 'station')).then(r => r.json()) as { data: { assets: { usageApproval: { status: string } }[] } };
    expect(stored.data.assets.every(asset => asset.usageApproval.status === 'pending')).toBe(true);
  });

  it('새 revision은 If-Match로만 이어 저장하고 충돌·누락을 거부합니다', async () => {
    const h = setup();
    const first = await save(h, managedFixture().zip);
    const next = managedFixture(d => { d.revision = 'LAB-stage5-next'; });
    expect((await h.call(admin + 'draft', 'PUT', next.zip, undefined)).status).toBe(428);
    expect((await h.call(admin + 'draft', 'PUT', next.zip, null)).status).toBe(409);
    expect((await h.call(admin + 'draft', 'PUT', next.zip, 'f'.repeat(64))).status).toBe(409);
    const second = await save(h, next.zip, first);
    expect(second).not.toBe(first);
    expect(await h.call(admin + 'current').then(r => r.json())).toMatchObject({ revision: second });
    // 이전 초안은 불변으로 남아 다시 내려받을 수 있습니다.
    expect((await h.call(act(first, 'package'))).status).toBe(200);
  });

  it('권한·출처가 없으면 쓰지 않습니다', async () => {
    const h = setup();
    const zip = managedFixture().zip;
    expect((await h.call(admin + 'draft', 'PUT', zip, null, { role: 'none' })).status).toBe(401);
    expect((await h.call(admin + 'draft', 'PUT', zip, null, { role: 'reader' })).status).toBe(403);
    expect((await h.call(admin + 'draft', 'PUT', zip, null, { origin: 'https://elsewhere.example' })).status).toBe(403);
    expect((await h.call(admin + 'draft', 'PUT', zip, null, { headers: { 'X-Station-Intent': 'other' } })).status).toBe(403);
    expect(h.bucket.writes).toBe(0);
  });

  it.each([
    ['bad-hash', (d: Parameters<NonNullable<Parameters<typeof managedFixture>[0]>>[0]) => { d.data.assets[2]!.contentHash = '0'.repeat(64); }],
    ['extra-file', (_d: unknown, files: Record<string, Uint8Array>) => { files['assets/LAB-A999.png'] = Uint8Array.of(1, 2, 3); }],
    ['wrong-extension', (d: Parameters<NonNullable<Parameters<typeof managedFixture>[0]>>[0], files: Record<string, Uint8Array>) => {
      const asset = d.data.assets[2]!;
      files[asset.path.replace('.png', '.jpg')] = files[asset.path]!;
      delete files[asset.path];
      asset.path = asset.path.replace('.png', '.jpg');
    }],
    ['broken-reference', (d: Parameters<NonNullable<Parameters<typeof managedFixture>[0]>>[0]) => { d.data.edges[0]!.toNodeId = 'LAB-N999'; }],
    ['synthetic-asset', (d: Parameters<NonNullable<Parameters<typeof managedFixture>[0]>>[0]) => { d.data.assets[2]!.source = 'synthetic'; }],
  ] as const)('잘못된 초안(%s)은 거부하고 기존 좋은 초안을 유지합니다', async (_name, edit) => {
    const h = setup();
    const first = await save(h, managedFixture().zip);
    const writes = h.bucket.writes;
    const bad = managedFixture((d, files) => { d.revision = 'LAB-stage5-bad'; (edit as (d: unknown, f: Record<string, Uint8Array>) => void)(d, files); });
    expect((await h.call(admin + 'draft', 'PUT', bad.zip, first)).status).toBe(422);
    expect(h.bucket.writes).toBe(writes);
    expect(await h.call(admin + 'current').then(r => r.json())).toMatchObject({ revision: first });
  });

  it('깨진 ZIP 바이트는 거부합니다', async () => {
    const h = setup();
    expect((await h.call(admin + 'draft', 'PUT', Uint8Array.of(80, 75, 3, 4, 0, 0), null)).status).toBe(422);
    expect(h.bucket.writes).toBe(0);
  });

  it('기존 승인 자료(엄격 fixture)도 그대로 저장합니다', async () => {
    const h = setup();
    await save(h, releaseFixture().zip);
  });
});
