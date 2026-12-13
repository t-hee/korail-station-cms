// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createStationCloudClient } from '../../src/cloud/client';
import { importStationZip } from '../../src/exchange/stationZip';

// jsdom에는 이미지 디코더가 없습니다. 합성 PNG(640×480)의 디코딩 결과만 대신합니다.
vi.mock('../../src/exchange/rasterFile', async original => ({
  ...await original<typeof import('../../src/exchange/rasterFile')>(),
  browserDecode: async () => ({ width: 640, height: 480 }),
}));

const revision = 'b'.repeat(64);

async function pendingWorkspace() {
  const bytes = new Uint8Array(readFileSync('contract/v1.1/mock-station.zip'));
  const imported = await importStationZip(bytes, { parser: new DOMParser(), decode: async () => ({ width: 640, height: 480 }) });
  if (!imported.ok) throw Error(imported.problems.join(', '));
  return { ...imported.ws, draft: { ...imported.ws.draft, data: { ...imported.ws.draft.data,
    assets: imported.ws.draft.data.assets.map((asset, index) => index === 2
      ? { ...asset, source: 'provided' as const, usageApproval: { status: 'pending' as const, evidenceRef: null } } : asset),
  } } };
}

describe('5-C 클라이언트 초안 저장', () => {
  it('실역사 CMS(managed) 클라이언트는 사용 승인 대기 사진이 있어도 ZIP 자체 검사 후 비공개 저장을 보냅니다', async () => {
    const workspace = await pendingWorkspace();
    const before = JSON.stringify(workspace.draft);
    const sent: { method: string; headers: Headers; bytes: number }[] = [];
    const client = createStationCloudClient('http://127.0.0.1', async (_url, init) => {
      const body = init?.body as Uint8Array;
      sent.push({ method: String(init?.method), headers: new Headers(init?.headers), bytes: body.byteLength });
      return new Response(JSON.stringify({ pointer: { protocol: 'station-cloud-v1', stationId: 'TEST', revision, updatedAt: '2026-12-12T00:00:00.000Z' } }), { status: 201 });
    }, false, true);
    await expect(client.save(workspace, null)).resolves.toMatchObject({ revision });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'PUT' });
    expect(sent[0]!.headers.get('If-None-Match')).toBe('*');
    expect(sent[0]!.bytes).toBeGreaterThan(0);
    // 저장은 승인 상태를 바꾸지 않습니다.
    expect(JSON.stringify(workspace.draft)).toBe(before);
  });

  it('TEST staging(기존 cloud-1 서버) 클라이언트의 사전 차단은 그대로입니다', async () => {
    const workspace = await pendingWorkspace();
    let calls = 0;
    const client = createStationCloudClient('http://127.0.0.1', async () => { calls++; return new Response('{}'); });
    await expect(client.save(workspace, revision)).rejects.toThrow('media-rights-required');
    expect(calls).toBe(0);
  });
});
