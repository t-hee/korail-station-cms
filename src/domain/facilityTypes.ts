import type { LocalizedText } from '../contract';

/**
 * 모바일이 편의시설 유형으로 알아보는 고정 slug(모바일 3단계 34f3b46 `src/lib/facilities.ts`의 `facilityTypes`와 같은 순서·이름).
 * CMS는 새 편의시설 메뉴의 ID로 이 slug만 쓰며 새 slug를 만들지 않습니다(managed-data-contract 8절).
 * 기존 `restrooms-nursing`(화장실 호환)과 `cms-facilities-<UUID>` 항목은 ID를 바꾸지 않고 그대로 둡니다.
 */
export const FACILITY_TYPES: readonly ({ id: string } & LocalizedText)[] = [
  { id: 'restrooms', ko: '화장실', en: 'Restrooms' },
  { id: 'nursing-room', ko: '수유실', en: 'Nursing room' },
  { id: 'luggage-lockers', ko: '물품보관함', en: 'Luggage lockers' },
  { id: 'elevators', ko: '엘리베이터', en: 'Elevators' },
  { id: 'pharmacy', ko: '약국', en: 'Pharmacy' },
  { id: 'atm', ko: 'ATM', en: 'ATM' },
  { id: 'drinking-water', ko: '정수기', en: 'Drinking water' },
  { id: 'nearby-qr', ko: '주변 QR 찾기', en: 'Find a QR location' },
  { id: 'lost-property', ko: '유실물센터', en: 'Lost and found' },
  { id: 'cafe', ko: '카페', en: 'Cafe' },
  { id: 'dining', ko: '식당', en: 'Dining' },
];

export function facilityType(id: string | undefined) {
  return FACILITY_TYPES.find(type => type.id === id) ?? null;
}
