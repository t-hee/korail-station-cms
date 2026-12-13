# 최종 통합 계획 — 후보 코드 재사용과 단계별 작업 범위

- 상태: 1단계 확정본 (2026-12-11). 두 저장소의 `docs/`에 같은 내용으로 둔다.
- 각 단계는 사용자의 별도 지시를 받아 시작한다. 이 문서는 범위와 완료 조건만 정하고, 구현이 끝났다고 주장하지 않는다.
- 정책은 `docs/final-operation-policy.md`, 데이터 규칙은 `docs/managed-data-contract.md`에 있다.

## 1. 단계 순서

| 단계 | 저장소 | 내용 |
|---|---|---|
| 2-1 | 모바일 | PR #3 디자인과 컴포넌트 구조 통합 |
| 2-2 | 모바일 | PR #3의 확정된 기능 변경 반영과 상태 관리 보완 |
| 3 | 모바일 | managed 데이터 소비와 최종 운영 호환성 |
| 4 | CMS | 데이터 등록·편집 간소화 |
| 5 | CMS | 검증·저장·게시 간소화 |
| 6 | 둘 다 | 통합 회귀 테스트 |
| 7 | 둘 다 | 최종 운영 전환과 배포 |

공통 규칙:

- 작업은 로컬 개발 복제본에서만 한다: 모바일 로컬 개발 복제본(브랜치 `feat/final-ui-integration`), CMS 로컬 개발 복제본(브랜치 `feat/cms-operation-simplification`). 원격이 없으며 사용자 지시 없이 push하지 않는다.
- 후보 코드는 파일 전체 덮어쓰기로 가져오지 않는다. 커밋 단위 병합이나 hunk 단위 반영으로 가져오고, 기준 커밋의 운영 수정(모바일 별점 수정, CMS 시범 갱신·차단 사유 표시)을 보존한다.
- 계약 v1.1 원본은 바꾸지 않는다. 계약 메타데이터(`vendor/mobile-station/source.json` 등)와 실제 코드 수정은 해당 단계에서 한다.
- 작업 기록은 각 저장소 `docs/work-log/`에 한국어로 남긴다.

## 2. 참조 보존 상태

| 저장소 | 로컬 태그 | 대상 |
|---|---|---|
| 모바일 | `ref/mobile-base-c131e36` | 개발 기준 |
| 모바일 | `ref/pr3-head-50907d3` | PR #3 머지 커밋(디자이너 7커밋과 bef3cab 병합) |
| 모바일 | `ref/mobile-managed-06b8a0f` | managed 후보 |
| 모바일 | `ref/mobile-rollback-bef3cab` | PR #3과 후보의 공통 기준 |
| CMS | `ref/cms-base-prod-585b62a` | 개발 기준(운영) |
| CMS | `ref/cms-managed-5188d50` | managed 후보 |
| CMS | `ref/cms-prev-prod-0017d58` | 585b62a와 5188d50의 공통 기준 |
| CMS | `ref/cms-remote-main-b35543c` | 비교 전용 |

번들의 모든 원래 ref는 `refs/preserved/…` 아래에 남아 있다.

## 3. 모바일 managed 후보 06b8a0f 분류

분류: 1 그대로 재사용 · 2 운영 수정과 통합 필요 · 3 오류·누락 보완 필요 · 4 미구현 · 5 수용 안 함

06b8a0f는 bef3cab 위의 11개 파일 변경이다. c131e36, PR #3과 각각 충돌 없이 합쳐진다(`git merge-tree` 확인). c131e36→06b8a0f 트리 차이에는 별점 수정 되돌림이 보이지만, 이는 기준 차이일 뿐이다. 따라서 커밋을 c131e36 위에 적용하고 트리를 덮어쓰지 않는다.

| 항목 | 파일 | 분류 | 후속 처리(3단계) |
|---|---|---|---|
| 엔진 상수와 `isPilotEngine`·`isManagedEngine` | `packages/station-core/src/pilot.ts` | 1 | 그대로 |
| 시범 판정 일반화 | `buildGuideSteps.ts`, `findRoute.ts`, `routing/routeData.ts`, `src/lib/stationRouteAdapter.ts` | 2 | c131e36·PR #3 위에 적용 |
| managed 검토 생략, 합성 자산만 차단 | `publication/collectPublicationIssues.ts` | 3 | `cms-managed-1`에서도 `approval.cost`(거리 없음)와 `guide.photo-missing`이 차단 오류로 남는다. 사진·거리를 선택으로 바꾸고, 신뢰하지 않는 거리는 오류가 아니라 표시 제외로 둔다. managed 정규에도 임시 이미지 해시를 차단한다 |
| 검증 경로 managed 전달 | `internal/validatedSnapshots.ts` | 1 | 그대로 |
| 사용 승인 검사 선택 | `server/cloud/inspection.ts` | 2 | CMS vendor와 함께 동기화 |
| stepMap 소비 시 검토 상태 무시 | `src/cloud/publishedLoader.ts` | 1 | 그대로 |
| managed 카탈로그·시설 승인 생략 | `src/lib/cmsLocationCatalog.ts`, `src/lib/facilities.ts` | 2 | PR #3의 시설 카드 변경과 합친다 |
| 거리 없는 managed 경로 계산 | `routing/dijkstra.ts`, `routing/routeData.ts` | 4 | `managed-data-contract.md` 2.1. 기존 무단위 비용 재사용 |
| 정규 우선·시범 대체 소비 | `src/cloud/PublishedStationProvider.tsx`, `src/cloud/client.ts` | 4 | `managed-data-contract.md` 9절 |
| 신뢰 거리만 약도에 표시 | PR #3 `NavRouteOverview.tsx` | 4 | 경로 `cost`가 m일 때만(PR #3 표시 방식 그대로) |
| 시설 메뉴 UUID 처리 | `src/lib/facilities.ts` | 4 | 회귀 테스트로 고정 |
| 테스트 | — | 3 | 후보에 테스트가 없다. managed 소비·시범 호환·선택 정보 누락 단위·E2E 추가 |

## 4. CMS managed 후보 5188d50 분류

5188d50은 0017d58 위의 17개 파일 변경이다. 585b62a와 합치면 `src/cloud/ReleaseConsole.tsx` 한 파일에서만 충돌한다(3구간).

| 항목 | 파일 | 분류 | 후속 처리(5단계) |
|---|---|---|---|
| 미디어 검토 양식·승인 코드 입력 제거, `mediaReady = true` | `server/cloud/release.ts`, `ReleaseConsole.tsx` | 2 | 게시 최종 확인 문구에 사용 권한 확인을 포함하고, 확인 내용을 감사 기록에 남긴다(`managed-data-contract.md` 11절) |
| 승인 근거 코드 불필요(`confirmOperationalApproval`만) | `release.ts`, `client.ts` | 1 | 그대로 |
| 통행 기록 시간 만료 제거(`pilotControlStatus` 공통) | `release.ts` | 1 | 그대로 |
| 정규 게시 종료(`ended`)와 404 | `release.ts`, `client.ts` | 3 | 종료와 미게시를 구분하는 응답 코드 추가(모바일 대체 소비 우회 방지) |
| 공개 사본 정화 `sanitizePublication` | `release.ts` | 3 | `scaleEvidenceRef`·`metersPerUnit`, 거리·시간 `evidenceRef` 누락 보완. 원래 참조 문자열 잔존 검사 추가 |
| `publicReferencesOnly` 제거 | `release.ts` | 3 | 정화 후 공개 사본 전체 검사로 대체 |
| 엔진 이어받기(`managed = !prior ∥ prior managed`) | `release.ts` | 3 | 이미 있는 revision 문서는 그 엔진을 따른다(재게시·갱신·되돌리기). 새 revision은 포인터 종류로 정한다: 정규는 `cms-managed-1`, 시범은 새 revision을 받지 않음(`managed-data-contract.md` 2.2) |
| validate와 publish의 문서 불일치 | `release.ts` | 3 | 같은 생성 함수와 같은 엔진으로 검사·게시 |
| managed 정규의 임시 이미지 투영·차단 없음 | `release.ts`, `pilotPublication.ts` | 3 | 투영 적용 또는 차단 오류 |
| managed 정규의 QR×목적지 연결 검사 없음 | `release.ts` | 4 | 모든 구간을 연 상태의 단절은 오류, 통행 제한 때문인 불가는 권장사항 |
| 시범 기간 갱신 UI | `ReleaseConsole.tsx` | 2 | 585b62a의 별도 시범 양식 유지(5절) |
| 게시 차단 사유 표시(`pilotBlock`) | `ReleaseConsole.tsx` | 2 | 585b62a 유지. 정규에도 같은 방식으로 사유 표시 |
| 일괄 검토 UI 제거(`PendingReviews`, `reviewPilotScope`) | `ReleaseConsole.tsx`, `PilotWorkspace.tsx` | 1 | 그대로. 도메인 함수는 참조 확인 후 정리 |
| `RecordReviews` 화면 제거 | `src/ui/admin/LiveAdmin.tsx` | 1 | 그대로. 이력 데이터는 보존 |
| 클라우드 저장 전 ZIP 가져오기, `publishedActive` | `src/cloud/client.ts`, `CloudSyncPanel.tsx` | 2 | 585b62a 클라이언트 변경과 합친다 |
| 통행 기록 이어받기 | `ReleaseConsole.tsx`의 `PassageForm`, `release.ts` `passage` | 4 | 이전 revision 기록 또는 구간 `status`를 기본값으로 이어받는다(38개 재입력 제거) |
| `publication-requests` 명령 | `release.ts`, `client.ts` | 5 | 확장하지 않는다. 기존 API는 그대로 두고 새 UI에 연결하지 않는다 |
| vendor 7개 파일과 `source.json` | `vendor/mobile-station/**` | 3 | 6절 |
| 테스트 변경 | `tests/e2e/release-console.spec.ts`, `tests/cloud-release.test.ts` | 2 | 585b62a 시범 갱신 검사를 유지한 채 합친다 |

## 5. ReleaseConsole 충돌 3구간 해소 방침

| 구간 | 585b62a(운영) | 5188d50(후보) | 해소 |
|---|---|---|---|
| 1. `publishApproved` 서명과 진입 조건 | `(approvalRef, rollback, selectedUntil)`. `canWrite`·`canPublish`·`publicationEnabled`·`validation.ready` 확인 | `(rollback, selectedUntil)`. 위 조건 없음 | 후보 서명 + 운영본 진입 조건. 시범 양식의 호출 `publishApproved('', false, entered)`를 `publishApproved(false, entered)`로 바꾼다 |
| 2. `savePending`·`canRenew`·`pilotBlock` | 일괄 검토 저장, `canRenew = pilot && revision === publishedRevision`, 차단 사유 문자열 | `savePending` 삭제, `canRenew`에 종료된 정규 재게시 추가 | `savePending` 삭제. `pilotBlock` 유지. `canRenew = loaded.revision === publishedRevision && (pilot ∥ publishedActive === false)` |
| 3. 하단 양식 | 시범이면 `PendingReviews`, 정규이면 승인 코드 입력 양식 | 시범·정규 공용 양식(시범 기간 입력 포함), 승인 코드 없음 | `PendingReviews` 삭제. 하단 양식은 정규 전용(`!pilot`)으로 두고 승인 코드 입력을 뺀다. 버튼은 복구 / 같은 revision 재게시 / 게시. 시범은 585b62a의 "DJN 시험 공개 기간" 양식만 쓴다 |

자동 병합되는 부분 중 확인할 것: 종료 버튼(`endPublication`, 시범·정규 공용), `PassageForm`(공용), 차단 사유 `aria-describedby` 연결

## 6. vendor/mobile-station 대응 관계와 source.json

- CMS 585b62a의 vendor 42개 파일은 모바일 c131e36과 바이트가 같다. bef3cab, e7ef5ee, PR #3 커밋 등 모바일 커밋 20개와도 같다. 그런데 `source.json`의 `commit`은 `90037fa`를 가리키고, 그 커밋과는 31/42만 같다. 메타데이터가 틀렸다.
- 5188d50 vendor는 모바일 06b8a0f와 42/42 같다. `commit: 06b8a0f`는 맞지만 `pilotCommit: e7ef5ee`는 35/42만 같아 오래된 값이다.
- 세 커밋(585b62a, 5188d50, b35543c) 모두 `source.json` 안의 해시표는 실제 파일과 42/42 일치한다. 틀린 것은 출처 커밋 메타데이터뿐이다.
- 5단계: 3단계를 마친 모바일 최종 커밋에서 42개 파일을 다시 복사하고, `source.json`의 `commit`(필요하면 `pilotCommit`)을 그 SHA로 고친다. `node scripts/verify-mobile-vendor.mjs`와 모바일 커밋 대비 바이트 비교로 확인한다.

## 7. 정규·시범·managed 간 우회 점검 결과

1. 엔진 이어받기 규칙 때문에 오래된 `cloud-1` 정규 게시가 있으면 이후 정규 게시가 계속 엄격 규칙이 된다. 시범 포인터가 비어 있으면 managed 시범(`djn-managed-1`)이 새로 생긴다 → 기존 revision은 그 문서의 엔진, 새 revision은 포인터 종류로 결정(4절)
2. validate는 항상 managed 문서로, publish는 이전 문서 기준으로 만들어 검사 결과와 게시 문서가 다를 수 있다 → 같은 생성 함수
3. 정규 게시 종료와 미게시가 같은 404여서, 모바일을 "정규 우선, 시범 대체"로 바꾸면 종료된 정규 대신 시범이 다시 보일 수 있다 → 응답 코드 구분, 7단계 전환 절차에서 시범 종료 순서 고정
4. managed 정규는 임시 이미지 해시 자산을 막지 않는다 → 차단
5. managed 정규는 QR×목적지 연결을 검사하지 않는다 → 5단계
6. 공개 사본 정화가 축척·거리 근거를 빠뜨린다 → 보완
7. 미디어 승인 양식을 없애고 그 확인을 어디에도 남기지 않는다 → 게시 최종 확인에 포함
8. managed 판정을 문서 엔진 문자열 외의 신호(환경변수, 호스트)로 하는 경로는 없다(확인함). 앞으로도 만들지 않는다.

## 8. PR #3 재구성 계획(2-1·2-2)

- PR #3의 7개 커밋은 `6f8aee9`(bef3cab 두 커밋 전)를 기준으로 만들어졌고, 머지 커밋 50907d3이 bef3cab를 합쳤다. 번역 키(`src/locales/ui.ts`) 변경은 모두 `7fbce7a` 한 커밋에 모여 있어, 앞 커밋들은 혼자서는 빌드되지 않는다.
- 따라서 커밋별 cherry-pick 대신 `bef3cab..50907d3`의 순변경(101개 파일)을 화면 영역 단위로 나누어 c131e36 위에 다시 적용한다. 각 단위는 자기가 쓰는 `ui.ts` 키를 함께 가져와 단독으로 빌드·검사되게 한다. 원 커밋 출처는 커밋 메시지에 남긴다.

### 2-1 단위(디자인·컴포넌트 구조)

| 단위 | 원 커밋 | 주요 파일 | 포함 정책 |
|---|---|---|---|
| A1 공통 토큰·아이콘·레이아웃 | d7f70e6, 1dbfed8 일부, 7fbce7a 일부 | `styles/tokens.css`·`global.css`·`components.css`, `FacilityPictogram.tsx`, `assets/icons/**`, `AppLayout.tsx` | 픽토그램 통일, 주차장 아이콘, 공통 하단 서비스명 제거, 좁은 화면 줄바꿈 |
| A2 편의시설·카테고리 | 1dbfed8 | `FacilityExplorer`·`FacilityInfoCard`·`FacilityPointCard`·`FacilityCatalogBrowser`·`FacilityRouteUnavailableDialog`·`CategoryPage`·`useCategoryItemReady`, `styles/facility.css`·`category.css` | 카드 디자인, 미등록 시설 비활성(문구 없음), 층 탭, 단일 지점 자동 선택, 운영 상태 미확인 문구 삭제 |
| A3 출입구·교통 | 2291809 | `ExitFinder.tsx`, `styles/exit.css` | 카드 디자인, 주변 장소 지도 링크 위치, 현장 확인·버스 대조 문구 삭제 |
| A4 열차·승강장 | 35355dc | `TrainsPage`, `PlatformsPage`, `HourChips`, `TrainCompareCard`, `assets/images/platform-how-to/*` | 시간 칩, 코레일톡 예시 3장(교체 금지), 전광판 비교 카드 삭제, 다시 시도 버튼 유지 |
| A5 위치 화면 디자인 | adce65c의 화면 부분 | `OriginLocationCard`, `LocationCameraPanel`, `LocationsPage`, `NearbyQrPage`, `styles/locations.css`·`origin-entry.css` | 사진·위치 확인 접기, 스캔 터치 범위, 위치 확인 필요 라벨 삭제 |
| A6 경로·안내·도착·종료 디자인 | b2b983a | `NavRouteOverview`, `RouteSummaryCard`, `RouteGeometryMap`, `NavGuide`, `NavArrival`, `NavEnded`, `ArrivalDestinationCard`, `ChangeDestinationCard`, `PhotoViewer`, `styles/nav.css` | 경로 유형 UI, 약도 안 거리, 하단 고정 영역, 도착·종료 카드, 엘리베이터 미확인·도착 한계·중복 주의 문구 삭제(안전 모달 유지) |
| A7 도움·FAQ 디자인 | 7fbce7a | `HelpPage`, `FAQAccordion`, `FAQPage`, `styles/support.css`, `App.tsx` | 도움·FAQ 디자인 |

### 2-2 동작 보완(상태 관리)

| 항목 | 관련 파일 | 완료 조건 |
|---|---|---|
| 위치 재설정 진입만으로 안내를 멈추지 않음. 새 위치·경로가 확정되면 대체 | `NavRelocate.tsx`, `lib/navGuidanceSession.ts`, `lib/navRoute.ts`(`checkRelocation`), `lib/locationSetup*.ts`, `hooks/useLocationSetup.ts`, `cloud/CloudPublishedPage.tsx` | 취소·실패·같은 위치·새로고침·뒤로 가기마다 기존 안내가 그대로 이어지거나 새 안내로 한 번만 대체됨 |
| 처음부터 다시 보기·마지막 안내 다시 보기 버튼 삭제 | `NavEnded`, `NavArrival`, `navGuidanceSession` | 버튼만 삭제. `ended` 기록, 설문·이벤트 연결, 세션 키 참조를 확인한 뒤 남은 참조가 없을 때만 함수를 정리 |
| 도착 후 다른 목적지에서 원래 출발 QR을 현재 위치로 쓰지 않음 | `ChangeDestinationCard`, `NavArrival`, 홈·카테고리 링크 생성부 | 다른 목적지 링크에 원래 `origin`이 실리지 않고 위치 선택(스캔·주변 QR)으로 이어짐. 미확인 도착을 위치로 확정하지 않음 |
| 도움 화면 복귀 | `HelpPage`, `lib/helpNavigation.ts` | 복귀 링크 라벨과 대상이 일치(PR #3의 `navRelocateCrumb` 라벨·`returnHref` 대상 불일치 수정). 외부·잘못된 복귀 주소 차단 규칙은 유지 |
| 주변 QR 찾기·QR 스캔 흐름 | `NearbyQrPage`, `LocationCameraPanel` | 기존 E2E 통과 |

## 9. 단계별 범위·예상 파일·완료 조건·회귀 테스트

검사 명령은 각 저장소 `package.json` 기준이다. 외부 자원을 쓰는 스크립트(`test:cloud:staging` 등)는 실행 전에 대상을 확인하고, 운영 자원이면 실행하지 않는다.

### 2-1 모바일

- 범위: 8절 A1–A7
- 완료 조건: 각 단위 커밋이 단독으로 `typecheck:core`, `lint`, `build` 통과. 6.1·6.2절 항목 반영 확인. 별점 수정(`src/components/StarRating.tsx`) 유지
- 회귀: `test:e2e`, `test:ui-design`, `test:ui-contract`, `test:mobile`. 바뀐 문구에 맞춘 기대값 갱신은 근거 주석과 함께 하고, 설문·이벤트·세션 검사는 지우지 않는다

### 2-2 모바일

- 범위: 8절 2-2 표
- 완료 조건: 위치 재설정·도착 후 목적지 변경·도움 복귀 시나리오 E2E 추가와 통과. 삭제 버튼과 연결된 참조 목록을 작업 기록에 남김
- 회귀: `test:e2e`, `test:cloud:e2e`, `test:field-events:e2e`(로컬 하네스), `test:recovery`

### 3 모바일

- 범위: 06b8a0f 적용(3절), `cms-managed-1` 소비, 정규 우선·시범 대체 소비, 시범 만료·로딩 상태, 선택 정보 누락 처리, 거리 없는 managed 경로, 시설 UUID 회귀 테스트, 현장 테스트 종료 후 테스트용 홈·설문 UI 비활성 경로(빌드 변수 기반, 데이터·API 보존), 운영 열차 API 503 원인 정리와 선택지 보고(우회 금지), 시범 분기 E2E
- 예상 파일: `packages/station-core/src/{pilot.ts,findRoute.ts,buildGuideSteps.ts,routing/*,publication/collectPublicationIssues.ts,internal/validatedSnapshots.ts}`, `src/cloud/{PublishedStationProvider.tsx,client.ts,publishedLoader.ts,CloudPublishedPage.tsx}`, `src/lib/{facilities.ts,cmsLocationCatalog.ts,stationRouteAdapter.ts}`, `server/cloud/inspection.ts`, 관련 테스트
- 완료 조건: 시범 공개본 형식(`djn-pilot-1`, 사진 38/38, 거리 0/38) 합성 사본과 managed 합성 사본을 모두 소비. 사진 없는 구간, 거리 없는 구간, 일부 구간만 거리 있는 경우의 표시 규칙 검사. 만료 시 자료 폐기. 정규 종료 시 시범으로 넘어가지 않음
- 회귀: `test:core`, `test:loader`, `test:loader:browser`, `test:cloud`, `test:cloud:e2e`, `test:functions`, `test:train`, `test:e2e`

### 4 CMS

- 범위: 구간 안내 입력을 한·영 문구 하나로 줄임. `title`·`requiredPhoto` 자동 생성, alt 자동 생성과 수정. 사진·거리·약도·축척 선택화. 거리·축척 근거 코드 입력란 제거와 내부 기록 참조 자동 생성. 기존 데이터 편집 호환. 시설 메뉴 slug ID. 작업 상태 복원(새로고침 후 마지막 역·작업 위치, ZIP 가져오기 후 ID 발급 상한 보존). 기존 이미지 최적화를 DJN 시범 외 모든 역 사진에 재사용
- 예상 파일: `src/ui/admin/screens/RouteEditScreen.tsx`, `src/ui/panels/EdgeEditor.tsx`, `src/domain/editor/{commands.ts,photos.ts,floors.ts}`, `src/domain/guideStatus.ts`, `src/ui/admin/data/routeView.ts`, `src/app/App.tsx`, `src/ui/admin/LiveMenuList.tsx`, `src/exchange/{pilotPhoto.ts,stationZip.ts}`, `src/ui/admin/components/Photo.tsx`, `src/ui/admin/LiveRecords.tsx`, `src/ui/workspace/usePersistence.ts`, 관련 테스트
- 완료 조건: 문구 한·영만 입력해 저장·사전 검사를 통과한 구간이 모바일 글 안내로 나옴(합성 fixture). 기존 ZIP과 공개본 형식 자료가 그대로 열리고 다시 저장해도 ID·참조가 바뀌지 않음. 기존 검증 이력을 보존
- 회귀: `typecheck`, `lint`, `test`, `test:e2e`, `verify:contract`

### 5 CMS

- 범위: 5188d50 통합(4·5절), managed 게시 정책, 오류와 권장사항 구분 표시, 게시 실패 사유와 대상 표시, 게시 최종 확인과 자동 감사 기록, 공개 사본 정화 보완, 시범 갱신 유지, 통행 기록 이어받기, revision과 이전 버전 복구 정책 확인, vendor 재동기화와 `source.json` 수정
- 예상 파일: `server/cloud/{release.ts,proofs.ts,pilotPublication.ts}`, `src/cloud/{ReleaseConsole.tsx,client.ts,CloudSyncPanel.tsx,PilotWorkspace.tsx}`, `src/ui/admin/LiveAdmin.tsx`, `vendor/mobile-station/**`, `tests/e2e/release-console.spec.ts`, `tests/cloud-release.test.ts`
- 완료 조건: 메모리 R2 하네스에서 정규 managed 게시·재게시·되돌리기·종료, 시범 같은 revision 갱신, revision 충돌 409, 권한 403이 모두 검사됨. 공개 사본에 원래 내부 참조 문자열이 없음. 합성·임시 자산 차단. validate와 publish의 문서 해시 일치
- 회귀: `typecheck`, `lint`, `test`, `test:e2e`, `test:e2e:pilot`, `test:e2e:release`, `verify:contract`, `test:exporter:mobile`

### 6 통합

- CMS에서 만든 합성 managed 게시본을 모바일 로컬 환경에서 소비하는 왕복 검사. 시범 형식 합성본과 managed 합성본을 번갈아 읽기. 두 저장소 전체 회귀
- 실제 운영 D1·R2와 운영 API는 쓰지 않는다

### 7 운영 전환

- `final-operation-policy.md` 9절 선행 조건을 모두 확인한 뒤 사용자 지시로 진행한다. 순서 초안: CMS 배포 → 정규 managed 게시(최종 확인) → 모바일 빌드 전환 배포 → 공개 확인 → 시범 포인터 종료(사용자 결정 시각) → 현장 테스트 UI 비활성(수집 종료 이후)

## 10. 기존 결함 배정

| 결함 | 근거 | 단계 |
|---|---|---|
| ZIP 가져오기에서 ID 발급 상한(`issuedMax`)을 현재 ID로만 다시 계산해, 삭제된 ID가 재발급될 수 있음 | `src/exchange/stationZip.ts`의 `bump` | 4 |
| `touchGuide` 주석과 실제 동작 불일치 | `src/domain/editor/photos.ts` | 4 |
| 시범 기간 갱신·되돌리기는 기존 revision 문서를 다시 만들어 대조하므로, 엔진 결정이 바뀌면 `storage-integrity`(503)로 실패함 | `server/cloud/release.ts`의 `buildPublication` | 5 |
| 새 레코드 기본값 `developmentOnly: true` | `commands.ts:15`, `floors.ts:72`, `photos.ts:46` | 5(managed에서는 차단 사유가 아니므로 데이터는 그대로 두고 게시 판정만 정리) |
| PR #3 도움 화면 복귀 라벨·대상 불일치 | PR #3 `HelpPage.tsx` | 2-2 |
| 모바일 `AGENTS.md`의 Published 자산 "동시 8개" 서술과 코드(4개) 불일치 | 모바일 `AGENTS.md` 현장 운영 변경 항목 | 3(문서 정정) |
| 운영 열차 API가 운영 호스트에서 항상 503 | 모바일 `server/trainApi.ts`(`rate-limit-unavailable`), `server/trainPreviewPolicy.ts` | 3(원인 정리·선택지 보고) |

## 11. 1단계 검사 결과 요약

- `python3 -I contract/v1.1/validation/verify-package.py`(CMS): issueCodes 49, errorCodes 12, 미해결 P0 없음, technicalApproval approved, operationalApproval not-approved. `--tsc` 타입 검사는 의존성 설치가 필요해 실행하지 않았다
- `node scripts/verify-mobile-vendor.mjs`(CMS): vendor 42개와 계약 타입 바이트 일치
- 계약 원본: CMS `contract/v1.1` 31개 파일 다이제스트가 승인 패키지와 같다. 모바일 c131e36의 `packages/station-core/contract/v1.1`은 12개 파일이다. 그중 10개는 CMS와 바이트가 같다. `MANIFEST.json`은 모바일에만 있고, `README.md`는 모바일용 내용이라 CMS 파일과 다르다
- PR #3, 06b8a0f, 5188d50, b35543c 모두 계약 파일을 바꾸지 않는다
