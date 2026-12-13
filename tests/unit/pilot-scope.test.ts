// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { djnPilotFixture } from '../fixtures/releaseFixture';
import { emptyMeta } from '../../src/domain/editor/state';
import { pilotScope } from '../../src/domain/editor/pilotScope';
import { exportStationZip, importStationZip } from '../../src/exchange/stationZip';

it('선택 구간의 시험 ZIP만 내보내며 사진의 승인·검증 상태를 만들지 않습니다', async () => {
  const { draft, files } = djnPilotFixture();
  const candidate = draft.data.edges[0]!.guide.photo!;
  const photo = draft.data.assets.find(asset => asset.id === candidate.assetId)!;
  photo.usageApproval = { status: 'pending', evidenceRef: null };
  photo.verification = { status: 'unverified', evidence: null };
  photo.developmentOnly = true;
  const source = { draft, meta: emptyMeta(), files: new Map(Object.entries(files).map(([name, bytes]) =>
    [name, new Blob([Uint8Array.from(bytes)])])) };
  const scope = { qrIds: ['DJN-QR001'], destinationIds: ['DJN-D001'], edgeIds: ['DJN-E001', 'DJN-E002', 'DJN-E003', 'DJN-E004'] };
  expect(pilotScope(source, { ...scope, qrIds: ['DJN-QR888'] }).ok).toBe(false);
  const scoped = pilotScope(source, scope);
  if (!scoped.ok) throw Error(scoped.message);
  expect(scoped.value.draft.data.edges.map(edge => edge.id)).toEqual(scope.edgeIds);
  expect(scoped.value.draft.data.assets.length).toBeLessThan(source.draft.data.assets.length);
  expect(source.draft.data.edges).toHaveLength(11);
  const zip = await exportStationZip(scoped.value);
  const returned = await importStationZip(zip, { parser: new DOMParser() });
  if (!returned.ok) throw Error(returned.problems.join(','));
  expect(returned.ws.draft.data.assets.find(a => a.id === photo.id)).toMatchObject({
    contentHash: createHash('sha256').update(files[photo.path]!).digest('hex'),
    revision: photo.revision, usageApproval: { status: 'pending', evidenceRef: null },
    verification: { status: 'unverified', evidence: null }, developmentOnly: true,
  });
});
