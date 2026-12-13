import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import type { DraftEnvelope } from '../../src/contract';
import type { storeExporterFixture } from '../fixtures/exporter-station';

/**
 * 합성 LABX 초안(구간마다 합성 PNG 사진·화살표·대체텍스트, 사용 승인 대기·미검증)을 격리 브라우저 IndexedDB에 넣고 엽니다.
 * large이면 LABX-E002 사진을 브라우저 canvas로 그린 2400×1800 합성 PNG로 바꿉니다(실제 사진 아님).
 */
async function openFixture(page: Page, large = false) {
  await page.route('**/stage4-photo-host', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto('/stage4-photo-host');
  await page.evaluate(async withLarge => {
    const load = (path: string) => import(/* @vite-ignore */ path);
    const fixture = await load('/tests/fixtures/exporter-station.ts') as { storeExporterFixture: typeof storeExporterFixture };
    await fixture.storeExporterFixture('complete');
    if (!withLarge) return;
    const photos = await load('/src/domain/editor/photos.ts') as typeof import('../../src/domain/editor/photos');
    const raster = await load('/src/exchange/rasterFile.ts') as typeof import('../../src/exchange/rasterFile');
    const storage = await load('/src/storage/indexedDbRepository.ts') as typeof import('../../src/storage/indexedDbRepository');
    const canvas = document.createElement('canvas');
    canvas.width = 2400;
    canvas.height = 1800;
    const ctx = canvas.getContext('2d')!;
    const gradient = ctx.createLinearGradient(0, 0, 2400, 1800);
    gradient.addColorStop(0, '#1642a0');
    gradient.addColorStop(1, '#f2c14e');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 2400, 1800);
    for (let i = 0; i < 400; i++) {
      ctx.fillStyle = `hsl(${(i * 37) % 360} 60% 50%)`;
      ctx.beginPath();
      ctx.arc((i * 97) % 2400, (i * 53) % 1800, 20 + (i % 50), 0, Math.PI * 2);
      ctx.fill();
    }
    const png = await new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob!), 'image/png'));
    const r = await raster.inspectRasterFile(png, raster.browserDecode);
    if (!r.ok) throw Error(r.problems.join(' '));
    const repository = await storage.openRepository();
    const ws = (await repository.load('LABX'))!;
    const value = <T,>(x: { ok: true; value: T } | { ok: false; message: string }) => { if (!x.ok) throw Error(x.message); return x.value; };
    let next = value(photos.attachEdgePhoto(ws, 'LABX-E002', { bytes: new Blob([r.bytes as Uint8Array<ArrayBuffer>], { type: r.mimeType }),
      mimeType: r.mimeType, ext: r.ext, width: r.width, height: r.height, contentHash: r.contentHash, byteLength: r.byteLength })).ws;
    next = value(photos.setEdgePhotoAlt(next, 'LABX-E002', { ko: '합성 큰 사진', en: 'Synthetic large photo' }));
    next = value(photos.setEdgeArrow(next, 'LABX-E002', { x: 0.3, y: 0.7, rotation: 45 }));
    await repository.save(next, ws);
  }, large);
  await page.goto('/');
}

async function downloaded(page: Page, click: () => Promise<void>) {
  const pending = page.waitForEvent('download');
  await click();
  const files = unzipSync(readFileSync(await (await pending).path()));
  return { files, draft: JSON.parse(new TextDecoder().decode(files['station.json']!)) as DraftEnvelope };
}

async function backup(page: Page) {
  await page.getByRole('banner').getByRole('button', { name: '백업', exact: true }).click();
  return downloaded(page, () => page.getByRole('button', { name: 'LABX ZIP 백업 내려받기' }).click());
}

test('저장된 사진을 원본 ZIP 백업 후 일괄 최적화하고 ID·대체텍스트·화살표를 보존하며 바뀐 파일은 새 revision으로 둡니다', async ({ page }) => {
  await openFixture(page, true);
  const before = await backup(page);
  const photos = before.draft.data.assets.filter(a => a.kind === 'guidePhoto');
  const large = photos.find(a => a.width === 2400)!;
  const small = photos.filter(a => a !== large);
  expect(photos.length).toBe(6);
  expect(large).toMatchObject({ mimeType: 'image/png', height: 1800 });
  expect(photos.every(a => a.mimeType === 'image/png' && a.usageApproval.status === 'pending')).toBe(true);

  const panel = page.getByRole('region', { name: '사진 최적화' });
  await expect(panel).toContainText('최적화 대상 6장');
  const original = await downloaded(page, () => panel.getByRole('button', { name: '원본 ZIP 백업 후 사진 6장 최적화' }).click());
  // 최적화 전에 내려받은 ZIP에 원본 PNG가 그대로 있습니다.
  expect(original.draft).toEqual(before.draft);
  for (const a of photos) expect(original.files[a.path]).toEqual(before.files[a.path]);
  await expect(panel.getByRole('status')).toContainText('사진 1장을 최적화했습니다');
  // 이미 작은 합성 PNG는 WebP로 바꿔도 줄지 않아 원본을 유지하고 사유를 보여 줍니다.
  await expect(panel.getByRole('list', { name: '원본을 유지한 사진' }).getByRole('listitem')).toHaveCount(5);
  await expect(panel.getByRole('list', { name: '원본을 유지한 사진' })).toContainText('최적화해도 용량이 줄지 않아 원본을 유지합니다.');
  await expect(page.getByRole('banner').getByRole('status')).toContainText('이 브라우저에 저장됨');

  const after = await backup(page);
  const next = after.draft.data.assets.find(x => x.id === large.id)!;
  expect(next.revision).not.toBe(large.revision);
  expect(next).toMatchObject({ id: large.id, kind: 'guidePhoto', mimeType: 'image/webp', path: `assets/${large.id}.webp`,
    width: 1600, height: 1200, usageApproval: large.usageApproval, verification: large.verification, source: large.source, developmentOnly: large.developmentOnly });
  expect(next.byteLength).toBeLessThan(large.byteLength);
  expect(after.files[next.path]?.byteLength).toBe(next.byteLength);
  expect(after.files[large.path]).toBeUndefined();
  for (const a of small) {
    expect(after.draft.data.assets.find(x => x.id === a.id)).toEqual(a);
    expect(after.files[a.path]).toEqual(before.files[a.path]);
  }
  // 5단계: 바뀐 사진을 쓰는 안내만 사진 참조·화살표 photoRevision을 새 revision으로 맞춥니다. 대체텍스트와 다른 구간은 그대로입니다.
  for (const [index, edge] of after.draft.data.edges.entries()) {
    const old = before.draft.data.edges[index]!;
    if (old.guide.photo?.assetId !== large.id) { expect(edge).toEqual(old); continue; }
    expect(edge.guide.photo).toEqual({ ...old.guide.photo, assetRevision: next.revision });
    if (old.guide.arrow) expect(edge.guide.arrow).toEqual(old.guide.arrow.photoRevision === large.revision ? { ...old.guide.arrow, photoRevision: next.revision } : old.guide.arrow);
    expect({ ...edge, guide: null }).toEqual({ ...old, guide: null });
  }
  expect(after.draft.revision).not.toBe(before.draft.revision);
});

test('일반 역에서도 사진을 1600px WebP로 최적화해 교체하고 같은 구도면 사진 ID와 화살표를 유지합니다', async ({ page }) => {
  await openFixture(page);
  const before = await backup(page);
  const edge = before.draft.data.edges.find(e => e.id === 'LABX-E001')!;
  const asset = before.draft.data.assets.find(a => a.id === edge.guide.photo!.assetId)!;

  await page.getByRole('button', { name: '기본정보', exact: true }).click();
  await page.getByRole('button', { name: /^길안내/ }).click();
  await page.getByRole('tab', { name: /구간/ }).click();
  await page.getByRole('button', { name: /LABX-E001/ }).first().click();
  const inspector = page.getByLabel('구간 정보');
  await inspector.getByRole('tab', { name: '안내' }).click();
  await inspector.getByRole('button', { name: /사진 (업로드|교체)/ }).first().click();
  const dialog = page.getByRole('dialog', { name: '안내 사진' });
  await expect(dialog).toContainText('최대 1600px로 최적화합니다');
  // 확장자와 실제 형식이 다르면 기존과 같이 거부합니다.
  await dialog.locator('input[type=file]').setInputFiles({ name: 'synthetic.jpg', mimeType: 'image/jpeg', buffer: readFileSync('contract/v1.1/assets/TEST-A102.png') });
  await dialog.getByRole('button', { name: '적용', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('확장자');
  await dialog.locator('input[type=file]').setInputFiles('contract/v1.1/assets/TEST-A102.png');
  await dialog.getByLabel('같은 방향과 구도로 촬영한 사진입니다. 화살표 위치를 유지합니다.').check();
  await dialog.getByRole('button', { name: '적용', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(inspector.locator('.photo-arrow')).toBeVisible();
  await expect(page.getByRole('banner').getByRole('status')).toContainText('이 브라우저에 저장됨');

  const after = await backup(page);
  const replaced = after.draft.data.assets.find(a => a.id === asset.id)!;
  expect(replaced).toMatchObject({ id: asset.id, mimeType: 'image/webp', path: `assets/${asset.id}.webp`, width: 640, height: 480,
    usageApproval: { status: 'pending', evidenceRef: null }, verification: { status: 'unverified', evidence: null } });
  expect(replaced.revision).not.toBe(asset.revision);
  const guide = after.draft.data.edges.find(e => e.id === 'LABX-E001')!.guide;
  expect(guide.photo).toEqual({ assetId: asset.id, assetRevision: replaced.revision, alt: edge.guide.photo!.alt });
  expect(guide.arrow).toEqual({ ...edge.guide.arrow, photoRevision: replaced.revision });
  expect(after.draft.data.assets.filter(a => a.id === asset.id)).toHaveLength(1);
});
