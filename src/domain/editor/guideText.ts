import type { EdgeGuide, LocalizedText, PhotoRef } from '../../contract';

/**
 * 안내 문구에서 계약 키를 채우는 단일 규칙(managed-data-contract 4.1). 편집 명령만 이 규칙을 쓰며,
 * ZIP 가져오기·IndexedDB 복원은 저장된 값을 그대로 읽고 다시 만들지 않습니다.
 *
 * - title: 관리자가 바꾼 언어의 안내 문구를 그대로 복사합니다. 바꾸지 않은 언어의 기존 제목은 보존합니다.
 * - requiredPhoto: 한국어 안내 문구가 바뀔 때만 그 문구를 복사합니다.
 * - 사진·약도 alt: 바뀐 언어에서 alt가 이전 문구와 같거나(자동값) 비어 있을 때만 새 문구를 따릅니다.
 *   관리자가 직접 고친 alt는 보존합니다.
 * - landmark·direction·arrow는 건드리지 않습니다.
 */
export function guideForInstruction(guide: EdgeGuide, instruction: LocalizedText): Pick<EdgeGuide, 'title' | 'instruction' | 'requiredPhoto' | 'photo' | 'stepMap'> {
  const before = guide.instruction;
  const changed = { ko: before.ko !== instruction.ko, en: before.en !== instruction.en };
  const title = {
    ko: changed.ko ? instruction.ko : guide.title.ko,
    en: changed.en ? instruction.en : guide.title.en,
  };
  return {
    title,
    instruction: { ko: instruction.ko, en: instruction.en },
    requiredPhoto: changed.ko ? instruction.ko : guide.requiredPhoto,
    photo: followAlt(guide.photo, before, instruction),
    stepMap: followAlt(guide.stepMap, before, instruction),
  };
}

/** 자동값(이전 원본과 같음)이거나 빈 언어만 새 원본을 따릅니다. 바뀌지 않은 언어는 그대로 둡니다. */
export function followText(current: LocalizedText, before: LocalizedText, after: LocalizedText): LocalizedText {
  const pick = (lang: 'ko' | 'en') =>
    before[lang] !== after[lang] && (current[lang] === before[lang] || current[lang].trim() === '') ? after[lang] : current[lang];
  return { ko: pick('ko'), en: pick('en') };
}

/** 사진을 새로 붙이거나 바꿀 때의 alt: 기존 alt의 비지 않은 언어는 보존하고 빈 언어만 원본 문장으로 채웁니다. */
export function altForPhoto(previous: LocalizedText | undefined, source: LocalizedText): LocalizedText {
  return {
    ko: previous?.ko.trim() ? previous.ko : source.ko,
    en: previous?.en.trim() ? previous.en : source.en,
  };
}

function followAlt(ref: PhotoRef | null, before: LocalizedText, after: LocalizedText): PhotoRef | null {
  if (!ref) return ref;
  const alt = followText(ref.alt, before, after);
  return alt.ko === ref.alt.ko && alt.en === ref.alt.en ? ref : { ...ref, alt };
}
