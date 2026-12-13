import type { DirectedEdge } from '../contract';

/**
 * 관리자가 채워야 하는 EdgeGuide 항목(CMS 표시용). 공통 BuildGuideSteps/validator 판정이 아닙니다.
 * 직접 입력은 안내 문구 한·영뿐입니다. 사진·약도·화살표는 선택이며(managed-data-contract 4.1),
 * 제목·촬영 요구·대체 텍스트는 안내 문구에서 자동으로 채우므로 입력 항목으로 세지 않습니다.
 * 이미 있는 사진 설명이나 랜드마크가 한쪽 언어만 비어 있으면 알려 줍니다.
 */
export function guideMissing(edge: DirectedEdge): string[] {
  const g = edge.guide;
  const blank = (s: string) => s.trim() === '';
  const out: string[] = [];
  if (blank(g.instruction.ko) || blank(g.instruction.en)) out.push('안내 문구(한영)');
  if (g.photo && (blank(g.photo.alt.ko) || blank(g.photo.alt.en))) out.push('사진 설명(한영)');
  if (g.landmark && (blank(g.landmark.ko) || blank(g.landmark.en))) out.push('랜드마크(한영)');
  return out;
}

/**
 * 입력란을 없앤 기존 값(제목·촬영 요구)이 안내 문구와 다를 때 보존 사실을 보여 줄 문장입니다.
 * 값은 바꾸지 않으며, 관리자가 해당 언어의 안내 문구를 고칠 때 문구와 같게 맞춰집니다.
 */
export function legacyGuideText(edge: DirectedEdge): string[] {
  const g = edge.guide;
  const out: string[] = [];
  if (g.title.ko !== g.instruction.ko || g.title.en !== g.instruction.en) {
    out.push(`기존 제목 보존: ${g.title.ko || '(비어 있음)'} / ${g.title.en || '(empty)'} · 안내 문구를 고치면 문구와 같아집니다.`);
  }
  if (g.requiredPhoto !== g.instruction.ko) {
    out.push(`기존 촬영 요구 보존: ${g.requiredPhoto || '(비어 있음)'} · 한국어 안내 문구를 고치면 문구와 같아집니다.`);
  }
  return out;
}
