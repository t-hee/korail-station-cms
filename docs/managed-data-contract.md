# managed 데이터 계약 — 계약 v1.1 운영 정책 부속서

- 상태: 1단계 확정본 (2026-12-11). 두 저장소의 `docs/`에 같은 내용으로 둔다.
- 2026-12-12 4단계 동기화: 모바일 3단계(`34f3b46`) 실제 구현을 대조해 12절을 추가했다. 정책은 바꾸지 않았고, 차이는 12.9절에 근거와 함께 적었다. 당시 모바일 사본에는 12절이 없었다(12.9절 1번).
- 2026-12-12 6단계 6-C 동기화: 12.11절(6-A)과 13절(6단계 최종 기준)을 더하고 두 저장소 사본을 바이트 단위로 다시 맞췄다.
- 이 문서는 계약 v1.1(`contract/v1.1/`, 모바일은 `packages/station-core/contract/v1.1/`)을 수정하지 않는다. 계약의 스키마, 키, 타입, ID 규칙은 그대로 쓴다. 이 부속서는 엔진 문자열로 구분되는 정책 프로파일에서 어떤 규범을 다르게 적용하는지 정한다.
- 정책 근거는 `docs/final-operation-policy.md`에, 구현 순서는 `docs/final-integration-plan.md`에 있다.

## 1. 원칙

1. schemaVersion은 `'1.1'`만 쓴다. 1.0 자료를 자동으로 승격하지 않는다.
2. 계약은 폐쇄형 스키마라 모든 키가 필수다. 관리자 입력란을 없애는 일과 데이터 키를 없애는 일을 구분한다. 입력란을 없앤 키는 자동 생성값이나 계약이 허용하는 `null`로 채운다.
3. 거리, 소요 시간, 축척, 확인 상태처럼 실제 근거가 필요한 값은 만들어 내지 않는다. 근거가 없으면 `null` 또는 미확인 상태로 둔다.
4. 기존 ID와 참조 관계를 유지한다. 기존 게시본(시범 `aaccd6fc…` 포함)과 기존 ZIP 백업은 계속 읽을 수 있어야 한다.
5. 계약 구조를 바꿔야만 하는 경우가 생기면 구현 전에 이유와 마이그레이션 범위를 보고하고 별도 버전으로 제안한다. 1단계 분석에서는 그런 경우가 없었다(7절).

## 2. 엔진·정책 프로파일

엔진 문자열은 게시 문서의 `engineVersion`에 기록되며, 소비 규칙을 고르는 유일한 근거다. 헬퍼는 managed 후보 06b8a0f의 `packages/station-core/src/pilot.ts`를 재사용한다(`isPilotEngine`, `isManagedEngine`).

| 엔진 | 상수 | 성격 | 게시 위치 | 만료 | 검토 상태로 차단 | 경로 비용 | 생성 주체(통합 후) |
|---|---|---|---|---|---|---|---|
| `station-core-1.1-cloud-1` | `CLOUD_ENGINE` | 기존 정규(엄격) | 정규 포인터 | 없음 | 함(verified·승인·개발용 아님) | m(모든 구간 거리 필수) | 새로 만들지 않음. 기존 게시본과 되돌리기 대상으로만 소비 |
| `station-core-1.1-djn-pilot-1` | `DJN_PILOT_ENGINE` | 기존 시범 | 시범 포인터 | `pilotUntil` 필수 | 함 | 무단위(같은 층 1, 층간 2), `cost: null` | 같은 revision 갱신·종료만. 현재 공개본 `aaccd6fc…` |
| `station-core-1.1-djn-managed-1` | `CMS_MANAGED_PILOT_ENGINE` | managed 시범 | 시범 포인터 | `pilotUntil` 필수 | 안 함 | 무단위 | 새로 만들지 않음. 모바일 소비만 허용(06b8a0f 그대로) |
| `station-core-1.1-cms-managed-1` | `CMS_MANAGED_ENGINE` | 최종 운영 | 정규 포인터 | 없음 | 안 함 | 아래 2.1 | 통합 후 정규 게시의 기본값 |

### 2.1 cms-managed-1 경로 비용

- 경로에 쓸 수 있는 모든 구간에 신뢰 거리가 있으면 기존 m 비용 탐색을 쓴다. 신뢰 거리는 `source`가 `survey` 또는 `scaledMap`이고 근거 참조가 있는 거리다. 이때 경로 `cost`는 m이고, PR #3 약도 머리글에 합계 거리가 표시된다.
- 하나라도 없으면 기존 시범 엔진의 무단위 비용(같은 층 1, 층간 2)을 그대로 쓰고 `cost: null`로 둔다. 이때 거리는 표시하지 않는다. 판정은 게시 문서 단위로 한 번 하고, 경로마다 섞지 않는다.
- 새 경로 탐색 알고리즘, 좌표 기반 거리 계산, 자동 좌우 방향, 직진 병합은 추가하지 않는다. 기존 `dijkstra.ts`의 두 비용 함수 중 하나를 고를 뿐이다.

### 2.2 프로파일 간 우회 방지

- 시범 요청은 시범 엔진(`isPilotEngine`)만, 정규 요청은 시범이 아닌 엔진만 받는다(06b8a0f `validatedSnapshots.ts` 규칙 유지).
- managed 판정은 문서의 엔진 문자열로만 한다. 환경변수, 호스트명, 빌드 모드로 엄격 규칙을 끄지 않는다.
- CMS의 엔진 결정 규칙:
  - 해당 revision의 공개 문서가 이미 있으면(같은 revision 재게시, 시범 기간 갱신, 되돌리기) 그 불변 문서의 엔진을 그대로 따른다. 다른 엔진으로 다시 만들면 저장 무결성 검사(`storage-integrity`)에 걸린다.
  - 새 revision이면 포인터 종류로 정한다. 정규 포인터는 `cms-managed-1`이다. 시범 포인터는 새 revision을 받지 않는다(갱신·종료만).
  - 5188d50처럼 포인터에 걸린 이전 문서의 엔진을 이어받는 방식(`managed = !prior || prior managed`)은 쓰지 않는다. 그 방식에서는 오래된 `cloud-1` 정규 게시가 남아 있으면 이후 게시가 계속 엄격 규칙이 된다.
- 사전 검사(validate)와 실제 게시(publish)는 같은 함수로 같은 엔진·같은 공개 사본을 만들어 검사한다.
- managed에서도 합성 자산(`source: 'synthetic'`)과 임시 이미지 해시(`DJN_PLACEHOLDER`) 자산은 공개하지 않는다. 시범의 `pilotPublicationData` 투영(임시 이미지와 그 화살표 제외)은 정규 managed에도 적용하거나 차단 오류로 처리한다.

## 3. v1.1 규범의 재정의와 유지

### 3.1 managed 프로파일에서 다르게 적용하는 규범

| 계약 위치 | 원래 규범 | managed 적용 |
|---|---|---|
| DATA_SCHEMA §2 | 미검증·개발용·미승인 자료는 공개 차단 | 검토 상태로 차단하지 않는다. `verification`·`developmentOnly`·`usageApproval`은 내부 이력으로 보존한다 |
| DATA_SCHEMA §6 | 운영 안내에 안내 사진 필수, 운영 거리는 verified survey/scaledMap 필수 | 사진 선택. 거리 선택. 신뢰 거리가 아닌 값은 표시하지 않는다 |
| ROUTING_RULES 2–3 | m 비용 Dijkstra, 거리 없는 간선 제외 | 2.1절 규칙 |
| ROUTING_RULES 6 | operational은 검증·사용 승인·verified 거리 필요 | 게시 최종 확인과 공개 사본 검사로 대신한다. 통행 기록은 7절 |
| BuildGuideSteps | 단계 사진 필수 | 사진이 없으면 글 안내 단계(`textOnly`) |

### 3.2 managed에서도 그대로 유지하는 규범

- 공개 필수 문구: 이름·안내 문구 등 `LocalizedText`는 한·영 모두 비어 있지 않아야 한다. `guide.title`, `guide.instruction`, `guide.requiredPhoto`, 사진·약도가 있을 때의 `alt`가 해당한다.
- 편집하면 해당 레코드의 `verification`을 미확인으로 되돌리는 규칙(§4)은 유지한다. managed에서는 이것이 차단 사유가 아닐 뿐이다.
- ID 형식, 참조 존재, 방향 간선과 역방향 짝, QR·목적지 노드 역할, 자산 바이트·해시·MIME·크기 검사
- 폐쇄 구간 처리: `closed`와 `unknown`은 경로에서 제외한다.

## 4. 필드별 CMS 입력 정책과 모바일 처리

표기: 필수 = 비면 게시 차단 오류. 선택 = 비어도 게시 가능. 자동 = 관리자 입력 없이 CMS가 채움.

### 4.1 구간 안내(`DirectedEdge.guide`)

| 필드 | 계약 | CMS 입력(4단계) | 자동 생성·기본값 | 모바일 처리 |
|---|---|---|---|---|
| `instruction` ko/en | LocalizedText | 필수. 관리자가 입력하는 유일한 안내 문구 | 없음 | 단계 본문 |
| `title` ko/en | LocalizedText | 입력란 없음 | `instruction`을 그대로 복사하고 문구를 고치면 함께 갱신. 기존 값이 다르면 보존하고, 관리자가 문구를 고칠 때 문구와 같게 맞춘다 | 제목과 문구가 같으면 한 번만 표시(기존 `guideCopy`) |
| `requiredPhoto` | string | 입력란 없음 | `instruction.ko` 복사(문구를 고치면 갱신) | 이용자에게 표시하지 않는다. 운영 화면에서 노출되지 않는지 3단계에서 확인 |
| `landmark` | LocalizedText 또는 null | 새 입력란 없음 | 새 구간은 `null`. 기존 값은 보존하고, 값이 있는 구간에서만 편집·삭제 가능 | 있으면 단계 위치 표시에 사용(기존 규칙) |
| `photo` | PhotoRef 또는 null | 선택 업로드. 기존 최적화 재사용 | 없음 | 없으면 글 안내 단계 |
| `photo.alt` ko/en | LocalizedText | 자동 생성, 수정 가능 | 사진을 붙일 때 `instruction` 한·영 문장으로 채운다. alt가 현재 문구와 같으면 문구 수정 때 함께 갱신하고, 관리자가 바꾼 alt는 보존한다 | `<img alt>` |
| `arrow` | Arrow 또는 null | 선택(사진 위 배치) | 사진을 바꾸면 기존 규칙대로 제거 또는 유지 | 있으면 표시 |
| `direction` | Reviewable 또는 null | 입력란 없음 | 새 구간 `null`, 기존 값 보존 | 기존 처리 |
| `stepMap` | PhotoRef 또는 null | 선택 | alt 규칙은 `photo`와 같음 | 있으면 약도 |
| `verification`, `developmentOnly`, `revision` | Reviewable | 입력란 없음 | 기존 명령 규칙(편집 시 revision 증가·미확인) 유지 | managed에서는 검사하지 않음 |

### 4.2 구간 속성(`DirectedEdge`)

| 필드 | CMS 입력 | 자동·기본값 | 게시 판정 | 모바일 처리 |
|---|---|---|---|---|
| `fromNodeId`·`toNodeId`·`reverseEdgeId`·`geometry` | 지도 편집(기존) | 기존 | 참조·방향 오류는 차단 | 경로·약도 |
| `kind` | 선택 상자(기존) | 기존 | 필수(계약) | 계단·에스컬레이터 안전 모달의 근거 |
| `status` open/closed/unknown | 선택 상자(기존) | 새 구간 `open`(기존 `blankEdge`) | 차단 아님 | closed·unknown은 경로 제외 |
| `stepFree` | 3택(기존) | 기존 | 차단 아님 | 기존 `avoidStairs` 규칙 |
| `wheelchairVerified` | 입력란 없음 | 기존 값 유지 | 차단 아님 | 기존 |
| `distanceMeters` | 선택: 실측 m 입력 또는 축척 기반 자동 계산(기존). 근거 코드 입력란은 없앤다 | `evidenceRef`는 입력 행위의 내부 기록 참조로 자동 생성(5절 감사 기록과 연결) | 차단 아님. 신뢰 거리가 아니면 권장사항으로만 표시 | 2.1절. 경로 `cost`가 m일 때만 약도 머리글에 표시 |
| `estimatedSeconds` | 입력란 없음 | `null` | 차단 아님 | 표시하지 않음 |

### 4.3 층(`Floor`)

| 필드 | CMS 입력 | 자동 | 공개 사본 | 모바일 |
|---|---|---|---|---|
| `name`, `order` | 필수(기존) | — | 그대로 | 층 탭 |
| `mapAssetId`·`viewBox` | 선택(평면도는 `<img>`로만) | — | 그대로 | 약도 배경 |
| `metersPerUnit` | 선택(축척 설정) | — | `null`로 비운다. 모바일은 사용하지 않고, 거리는 간선에 이미 계산되어 있다 | 사용 안 함 |
| `scaleEvidenceRef` | 근거 입력란 없음 | 축척 설정 행위의 내부 기록 참조 자동 생성 | `null`로 비운다 | 사용 안 함 |

### 4.4 메뉴·목적지·QR

| 필드 | CMS 입력 | 자동 | 모바일 |
|---|---|---|---|
| `NavigationEntry.id`(편의시설) | 시설 종류 선택 | 새 항목은 모바일 고정 slug(아래 8절)를 ID로 쓴다 | slug ID만 시설 메뉴로 사용 |
| `NavigationEntry.name` ko/en | 필수 | — | 메뉴 이름 |
| `target.destinationIds` | 목적지 연결 | — | 0개면 미등록 시설로 비활성(문구 없음) |
| `Destination.name`·`description` | 둘 다 기존 입력 유지. 계약상 `LocalizedText`(null 불가)라 한·영 모두 필수 | — | 카드·도착 화면. 지점 구분은 `description`에 의존 |
| `Destination.arrivalPhoto` | 선택 | alt는 이름으로 자동 생성 | 있으면 도착 사진 |
| `QrLocation` 표시 문구 | 기존 입력 | — | 기존 |
| `Asset.source`·`usageApproval` | 입력란 없음 | 업로드 자산은 `provided` 또는 `field`. `usageApproval`은 기존 값 보존. 새 자산은 `pending` | managed는 `synthetic`만 차단 |

## 5. 게시 차단 오류와 권장사항

### 5.1 차단 오류 — 게시 불가, 원인·대상 표시

- 구조·스키마: 계약 위반, 알 수 없는 키, 잘못된 ID 형식, schemaVersion 불일치
- 참조: 없는 노드·층·자산·목적지 참조, 역방향 짝 불일치, QR·목적지 노드 역할 누락(`approval.role`)
- 공개 필수 문구 누락(`approval.text`): 이름·설명 등 계약상 필수 `LocalizedText`, `instruction` 한·영. `title`·`requiredPhoto`·alt는 자동 생성되므로 이 오류가 생기지 않아야 하며, 그래도 비면 오류
- 메뉴 대상 없음(`approval.target-empty`): 목적지 메뉴에 연결 목적지가 0개
- 공개 불가 자산: 합성 자산, 임시 이미지 해시, 해시·바이트·MIME 불일치, 크기 초과
- 공개 사본에 내부 참조가 남음(6절 검사 실패)
- 모든 구간을 열어 둔 상태로 계산해도 도달할 수 없는 QR×목적지 조합(그래프 단절)
- revision 충돌(409), 권한 없음(403), 게시 스위치 꺼짐

### 5.2 권장사항 — 게시 가능, 목록에 표시만

- 사진·약도·화살표·랜드마크 없음
- 거리 없음, 또는 신뢰 거리가 아님(표시에서 제외됨을 알림)
- 축척 없음
- 통행 상태 `closed`·`unknown` 때문에 지금 도달할 수 없는 조합(실제 통행 제한이므로 게시를 막지 않는다)
- 개발용·미확인 검토 상태(managed에서는 이력 정보일 뿐)

권장사항을 보여 주려고 새 경고 문구 체계를 만들지 않는다. 기존 사전 검사 목록에 "선택 항목" 묶음으로만 보인다.

## 6. 공개 데이터의 내부 참조 제거

공개 사본은 게시할 때 만들며, 초안과 내부 이력은 바꾸지 않는다. managed 공개 사본에는 다음 규칙을 모두 적용한다(5188d50 `sanitizePublication` 확장).

| 위치 | 처리 |
|---|---|
| `*.verification.evidence.reference` | 5188d50 규칙: 불투명 참조가 아니면 미확인으로 바꿈. managed에서는 모든 검증 근거 참조를 불투명 토큰으로 바꾸거나 미확인으로 바꾼다 |
| `assets[].usageApproval.evidenceRef` | 위와 같음 |
| `floors[].scaleEvidenceRef`, `floors[].metersPerUnit` | `null` (5188d50 누락) |
| `edges[].distanceMeters.evidenceRef`, `edges[].estimatedSeconds.evidenceRef` | 값이 있으면 같은 revision 안에서만 의미 있는 불투명 토큰(내부 참조와 revision의 해시)으로 바꾼다. 원래 값이 없으면 토큰을 만들지 않는다 (5188d50 누락) |
| 관리자 신원·이메일·감사 기록 | 공개 문서에 넣지 않는다(기존 유지) |

불투명 참조 형식 검사(`opaqueReference`, `^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$`)만으로는 내부 도면 번호를 담은 근거 문자열을 걸러 낼 수 없다. 그래서 형식이 맞더라도 원래 참조 문자열은 공개 사본에 남기지 않는다. 게시 전에 공개 사본 전체를 다시 검사해 원래 내부 참조 문자열이 하나라도 있으면 차단 오류로 처리한다.

## 7. 통행 상태

- 근거: 구간의 `status`와 revision별 통행 기록 `operations/{revision}/control.json`(`closedEdgeIds`, `unknownEdgeIds`, `edgeCount`)
- 유효성: `pilotControlStatus` 규칙을 정규·시범 모두에 적용한다(5188d50 방향). 시간이 지났다고 만료되지 않는다. 철회, 다른 revision, 형식 오류는 사용 불가다.
- 정규 `controlStatus`의 시간 창(`STATION_CONTROL_MAX_MINUTES`)은 managed 정규 게시에 쓰지 않는다.
- 새 revision을 게시할 때는 기록을 자동으로 이어받는다. 이전 revision 기록이 있으면 같은 구간 ID의 상태를, 없으면 구간의 `status`를 기본값으로 쓴다(현재 `PassageForm`은 전 구간 `unknown` 기본값이라 38개를 다시 입력해야 한다. 5단계 신규 구현). 이어받은 기록에는 "관리자 X가 시각 T에 revision R 게시 시 이어받음"만 적고, 현장 재확인으로 기록하지 않는다.
- 관리자가 통행 상태를 바꾸면 그 행위만 기록한다(누가, 언제, 어떤 구간).
- 모바일: `closed`·`unknown`은 경로에서 빠지고, 도달 불가하면 기존 "경로 없음" 처리를 한다.
- 5단계 구현(2026-12-12, `server/cloud/passage.ts`, 정규 managed만)
  - 우선순위: 이 revision에 저장한 기록이 공개 중 기록보다 나중이면 그 기록 → 아니면 공개 중 revision의 기록에서 이어받기 → 정규 게시가 한 번도 없으면 초안 구간 상태.
  - 이어받는 구간: 같은 ID이면서 출발·도착 노드, 종류, 무단차 여부, 초안 구간 상태, 선 모양이 모두 같은 구간. 안내 문구·사진·거리 변경은 통행 의미가 아니므로 이어받는다.
  - 이어받지 않는 구간: 새 구간·의미가 바뀐 구간은 이 revision에 저장한 관리자 상태, 없으면 초안 구간 상태. 복구(이미 게시한 revision으로 되돌림)에서는 지금 공개본에 없는 구간을 `unknown`으로 둔다(옛 기록을 믿지 않음). 삭제된 구간은 새 기록에 없다.
  - 이전 게시가 있는데 그 기록이 없거나(누락·철회·구간 수 불일치) 읽을 수 없으면 이어받지 않고 차단 오류(`passage.unavailable`)다. 관리자가 통행 상태를 정해 저장하면 게시된다.
  - 게시·복구 때 이어받은 상태를 그 revision의 기록으로 남기고 감사 기록(`kind: passage`, `source`, `basedOn`)을 만든다. 현장 재확인으로 적지 않는다.
  - 사전 검사 응답의 `passage`와 통행 상태 입력 화면의 기본값이 같은 계획을 쓴다. 사전 검사 뒤 다른 관리자가 통행 상태를 바꾸면 게시를 409로 거부하고 다시 검사하게 한다.
- 6단계 확인(시범 → 정규 첫 게시)
  - 시범 영역(`.../DJN/pilot/`)과 정규 영역은 저장 위치가 다르다. 정규 게시가 한 번도 없으면 첫 정규 게시는 초안 구간 상태를 쓰고, 시범 revision의 통행 기록을 이어받지 않는다.
  - 보존된 실제 자료에서는 시범 통행 기록(닫힘·미확인 0)과 초안 구간 상태(모두 열림)가 같아 결과가 같다.
  - 7단계 절차: 첫 정규 게시 전에 운영 시범 통행 기록과 초안 구간 상태를 읽기 전용으로 대조한다. 다르면 정규 revision에 통행 상태를 먼저 저장하고 게시한다.

## 8. 시설 메뉴 식별자

- 모바일은 편의시설 메뉴를 고정 slug로만 알아본다(`src/lib/facilities.ts`의 `facilityTypes`): `restrooms`, `nursing-room`, `luggage-lockers`, `elevators`, `pharmacy`, `atm`, `drinking-water`, `nearby-qr`, `lost-property`, `cafe`, `dining`. 예외는 기존 `restrooms-nursing` 화장실 호환 규칙이다.
- CMS `createSidebarMenu`는 지금 `cms-facilities-<UUID>` ID를 만든다(`src/ui/admin/LiveMenuList.tsx`). 모바일은 이 항목을 시설 메뉴로 쓰지 않는다.
- 공개본 `aaccd6fc…`에는 UUID 항목 4개(성심당 D001, 물품보관소 A/B/C D002–D004)와 slug 항목 `dining`(D001), `luggage-lockers`(D002–D004)가 함께 있다. 모든 목적지가 slug 항목에도 들어 있으므로 모바일에서 빠지는 목적지는 없다.
- 결정(4단계): CMS의 새 편의시설 항목은 시설 종류를 고르면 slug를 ID로 쓴다. 같은 slug는 한 번만 만들 수 있고, 같은 종류의 지점은 그 항목의 `destinationIds`에 추가한다. 기존 UUID 항목의 ID는 바꾸지 않는다(참조 보존). 모바일은 계속 무시하고, CMS 사전 검사는 "모바일 미연결 메뉴"를 권장사항으로 표시한다.
- 3단계 3-E(2026-12-12): 위 모바일 동작(UUID 항목 무시, 유형·목적지 단위 중복 제거, 미등록 유형은 등록 0곳 비활성 카드)을 회귀 테스트로 고정했다(`tests/cms/facilities.test.ts`, `tests/cloud-e2e/published-facility-menus.spec.ts`, 합성 자료). 모바일 코드는 바꾸지 않았다. UUID 항목에만 연결된 목적지의 개발 Preview 확인 화면은 새 UI라 만들지 않았고, 그 확인은 CMS 사전 검사의 "모바일 미연결 메뉴" 권장사항(4단계)으로 한다.
- 모바일 3단계: 위 규칙을 회귀 테스트로 고정하고, UUID 항목에만 연결된 목적지가 생기면 개발 Preview에서 확인할 수 있게 한다. 자동 매핑 추정은 하지 않는다.

## 9. 모바일 소비 방식(3단계 구현 대상)

1. 정규 포인터 `/api/stations/{station}/current`를 먼저 읽는다. 엔진이 `cms-managed-1` 또는 `cloud-1`이면 정규 규칙으로 검증하고 만료 없이 쓴다.
2. 정규 포인터가 "게시된 적 없음"일 때만 시범 포인터 `/api/stations/DJN/pilot/current`로 넘어간다. 시범 엔진(`djn-pilot-1`, `djn-managed-1`)만 받고, `pilotUntil` 만료 타이머를 유지한다.
3. 정규 게시가 "종료됨"이면 시범으로 넘어가지 않고 안내 불가 상태를 보인다. 지금 서버는 종료와 미게시에 모두 404 `version-unavailable`을 반환하므로 둘을 구분하는 오류 코드가 필요하다(5단계 CMS 서버, 응답 코드만 추가하고 데이터 스키마는 바꾸지 않는다). 구분이 들어가기 전에는 7단계 운영 절차에서 "정규 게시 확인 후 시범 종료"로 대신 막는다.
4. 현재 빌드 변수 `VITE_DJN_PILOT_ENABLED`로 하나의 모드만 고르는 구조는 위 순서로 바꾸되, 같은 변수로 시범만 읽는 기존 동작을 고를 수 있게 남겨 현장 테스트 운영본을 보호한다.
5. 로딩·만료·실패 상태: 로딩 중, 만료, 게시 없음, 네트워크 실패를 기존 문구 체계 안에서 구분한다. 만료된 시범 자료로 안내를 이어 가지 않는다.
6. 선택 정보: 사진·약도·거리·랜드마크가 없어도 화면이 빈 자리 없이 그려져야 한다(`textOnly` 경로 재사용).

## 10. 기존 데이터 호환

| 자료 | 읽기 | 편집(CMS) | 게시 |
|---|---|---|---|
| 시범 공개본 `aaccd6fc…`(djn-pilot-1) | 모바일: 시범 규칙(기존) | 같은 revision 갱신·종료만 | 시범 포인터 유지 |
| 기존 정규 공개본(cloud-1, 있을 경우) | 모바일: 엄격 규칙(기존) | — | 정규 이력의 되돌리기 대상 |
| 기존 초안·ZIP 백업(현재 데이터 포함) | CMS: 그대로 열림 | `title`·`requiredPhoto`가 문구와 다르면 보존하고 표시. 문구를 고칠 때 맞춘다 | managed 공개 사본 규칙 적용 |
| 기존 UUID 시설 메뉴 | 모바일: 무시(목적지 손실 없음) | 이름·연결 편집 가능, ID 유지 | 권장사항 표시 |
| 기존 검증·승인 이력 | 보존 | 바꾸거나 지우지 않음 | 공개 사본에서 내부 참조만 가림 |

## 11. 내부 자동 기록(감사)

- 기록 위치는 기존과 같다: `operations/{revision}/audit/*.json`, 포인터 문서, 통행 기록
- 게시: `{command, actor, recordedAt, expected, revision, confirmation}`. `confirmation`은 관리자가 게시 최종 확인 한 번에 확인한 내용이다. 사용 권한이 있는 자료만 공개하고 운영 공개를 승인한다는 뜻이며, 확인 문구의 버전 식별자를 남긴다. 승인 코드는 받지 않는다.
- 시범 갱신·종료: 기존 기록(`previousPilotUntil`, `pilotUntil`) 유지
- 통행 상태: 변경 구간과 이어받기 여부(7절)
- 거리·축척 입력: 입력 행위 기록을 만들고, 그 기록 ID를 `evidenceRef`·`scaleEvidenceRef`로 쓴다
- 수행하지 않은 현장 확인, 검증, 승인은 기록하지 않는다. `verification`을 자동으로 `verified`로 바꾸지 않는다.

## 12. 모바일 3단계 구현 대조와 4단계 동기화(2026-12-12)

기준: 모바일 `34f3b46`(3단계 완료)과 작업 기록 `docs/work-log/2026-12-12-stage3-operational-compat.md`의 CMS 인계 표, CMS `a17a6c3`. 이 절은 1~11절을 바꾸지 않는다. 3단계 구현이 정한 세부 사실을 덧붙이고, 다른 점은 12.9절에 적는다.

### 12.1 엔진과 소비 조건

- 정규 출처가 받는 엔진: `station-core-1.1-cloud-1`, `station-core-1.1-cms-managed-1`.
- 시범 출처가 받는 엔진: `station-core-1.1-djn-pilot-1`, `station-core-1.1-djn-managed-1`.
- 그 밖의 엔진은 자산을 받기 전에 `unsupported-engine`으로 거부한다.
- 판정 함수: 모바일 `packages/station-core/src/pilot.ts`의 `isPilotEngine`·`isManagedEngine`.
- 소비 순서(9절 구현)
  - DJN 정규 우선. 정규 `current`가 404 `no-current-version`일 때만 시범으로 넘어간다.
  - `VITE_DJN_PILOT_ENABLED=true`이면 시범만 쓴다. 지금 현장 운영본이 이 방식이다.
  - DJN이 아닌 역은 정규만 쓴다.
  - 안내 중에는 revision을 고정하고, 새 안내만 새 revision을 쓴다.

### 12.2 정규 미게시와 게시 종료의 응답 구분

- 모바일이 기대하는 응답: 정규 게시가 한 번도 없으면 404와 본문 `errorCode: "no-current-version"`, 게시를 내렸으면 404와 `"publication-ended"`.
- 모바일은 본문 `errorCode`를 4KiB 이내에서 형식 검사 후 읽는다.
- 지금 CMS 서버는 두 경우 모두 404 `version-unavailable`을 돌려준다. 모바일은 이것을 구분할 수 없는 404로 보고 시범으로 넘어가지 않는다(안전한 쪽).
- 5단계 CMS 서버에서 응답 코드만 추가한다. 게시 자료 계약(manifest·station.json·자산 해시)은 바꾸지 않는다. 구분이 들어가기 전에는 9절 3번처럼 7단계 운영 절차로 막는다.
- 5단계 구현(2026-12-12)
  - 정규 공개 `current`: 포인터와 게시 기록 표시(`published/published-marker.json`)가 모두 없으면 404 `no-current-version`, 포인터가 종료 상태(`ended: true`)면 404 `publication-ended`, 표시는 있는데 포인터가 없으면 503 `storage-integrity`(미게시로 단정하지 않음).
  - 표시는 첫 정규 게시·복구·종료 때와, 표시 이전에 게시된 기존 포인터를 쓰기 권한 관리자가 상태 화면에서 열 때 한 번 만든다. 처음 쓴 값을 바꾸지 않는다.
  - 종료 상태는 포인터에 저장되어 서버 재시작 뒤에도 유지된다. 같은 revision 재게시나 이전 revision 복구로만 다시 공개된다. 종료 재요청은 상태만 돌려준다.
  - 시범 공개 응답(`pilot-unavailable`·`version-unavailable`)은 바꾸지 않았다.

### 12.3 선택 정보, 신뢰 거리, 거리 없는 경로

- cms-managed-1에서 없어도 되는 것: 단계 사진(`guide.photo`), 화살표, 층 지도, 거리(`distanceMeters`), 소요 시간, 수동 검증, 근거, 사용 승인, 개발용 표시.
- 반드시 있어야 하는 참조: QR→노드, 목적지→노드, 구간 양 끝 노드, 시설 메뉴 `destinationIds`의 목적지, 문서가 가리키는 자산(해시·크기 일치), 한·영 안내 문구.
- 신뢰 거리(`trustedDistances`): 열린(`status: 'open'`) 모든 구간이 다음을 모두 만족할 때만 참이다.
  - `distanceMeters`가 null이 아니다.
  - `source`가 `survey` 또는 `scaledMap`이다.
  - `evidenceRef`가 null이 아니고 공백이 아니다.
  - 값이 유효한 거리 단위로 바뀐다.
- 하나라도 어긋나면 문서 전체가 무단위다(`unitlessPublication`, 비용 null, 거리·시간 표시 없음, '기본 경로' 표기). 경로마다 섞지 않는다.
- 사진이 없는 단계는 약도, 약도도 없으면 글 안내로 이어진다.

### 12.4 게시 전 차단 오류와 선택 정보 누락(모바일 managed 기준)

- 모바일 `collectPublicationIssues`(managed, 시범이 아닌 경우)가 막는 것
  - 구조·참조 오류, 해시·크기 불일치, 지원하지 않는 엔진, 합성 자산, `DJN_PLACEHOLDER`
  - 공개 필수 문구(`approval.text`): `guide.title`·`guide.instruction` 한·영, 값이 있는 `landmark`, 사진·약도가 있을 때 `alt`, `requiredPhoto`(사진 유무와 상관없이 비면 오류)
- 막지 않는 것: 거리·근거·사진 누락, 검토 상태.
- 따라서 CMS가 `title`·`requiredPhoto`·`alt`를 안내 문구에서 자동으로 채워야 managed 게시 전 검사를 통과한다(4.1절 그대로).

### 12.5 시설 메뉴와 통행 상태

- 시설 메뉴: 8절과 같다. 모바일은 `facilityTypes` 11개 slug와 기존 `restrooms-nursing`만 시설 유형으로 쓴다. 식별자 형식은 `^[a-z0-9]+(?:-[a-z0-9]+)*$`(64자 이하)다.
- 통행 상태
  - cms-managed-1은 경로 계산, 안내 시작, 다시 시도 때만 최신 통행 기록(fresh)을 확인한다. 확인할 수 없으면 시작하지 않는다.
  - 단계마다 확인하는 방식은 시범 엔진에만 있다. 2026-12-12 사용자 결정으로 이 방식을 유지한다.
  - `closed`·`unknown`은 경로에서 뺀다.
  - revision 간 승계와 시간 만료 제거는 7절대로 5단계에서 한다.

### 12.6 CMS vendor 동기화 대상(5단계)

모바일 원본에서 `vendor/mobile-station`으로 옮길 파일:

- `packages/station-core/src/pilot.ts`(엔진 상수, `trustedDistances`, `unitlessPublication`)
- `packages/station-core/src/findRoute.ts`(`findManagedRoute`), `buildGuideSteps.ts`(`buildManagedGuideSteps`), `routing/routeData.ts`, `routing/guideMedia.ts`
- `packages/station-core/src/publication/collectPublicationIssues.ts`, `internal/validatedSnapshots.ts`
- `server/cloud/inspection.ts`(`requireUsageApproval`)

managed 자료 검사에는 `findManagedRoute`를 써야 한다. `findRoute`는 cms-managed-1을 거부한다. 동기화 뒤 `scripts/verify-mobile-vendor.mjs`와 `source.json`이 같은 원본 커밋을 가리켜야 한다. 4단계에서는 vendor를 바꾸지 않는다.

### 12.7 기존 시범 자료 호환

- 시범 공개본 `aaccd6fc…`(djn-pilot-1)는 모바일 시범 규칙으로 계속 읽힌다. 3단계에서 격리 사본으로 다시 확인했다.
- CMS 4단계는 시범 기간 갱신, 게시 차단 사유 표시, 시범 포인터를 바꾸지 않는다.
- 5단계(5-H 엔진 정책): 시범 경로는 이미 게시한 시범 revision의 기간 갱신(환경 기한 이내)·종료·통행 관리만 한다. 새 시범 revision의 사전 검사·게시는 409 `pilot-revision-closed`로 거부하고 아무것도 쓰지 않는다. 새 자료는 정규 `cms-managed-1`로 게시한다. djn-managed-1 문서는 만들지 않고 모바일 소비 호환만 유지한다.
- 6단계 확인
  - 기존 시범 공개본은 5단계 공개 사본 규칙 이전에 게시되어, 검증·사용 승인 근거 필드에 원래 내부 근거 라벨이 그대로 있다(토큰 아님). 관리자 계정 식별자, 도면 번호, 파일 경로, 이메일 형태의 값은 없다.
  - 시범 기간이 끝나 공개 API는 404 `pilot-unavailable`을 돌려준다. 저장소 객체는 보존 대상이라 6단계에서 바꾸지 않았다.
  - 7단계: 운영 R2 버킷에 공개 접근(공개 개발 주소·사용자 도메인)이 꺼져 있는지 사용자가 확인하고, 이 객체의 보존·정리 방법을 정한다.
  - 같은 자료를 정규 `cms-managed-1`로 게시하면 근거 필드가 모두 토큰으로 바뀐다(13절 4번).

### 12.8 4단계 입력 구현과 공개 사본 요구(5단계 인계)

- 거리·축척 입력의 내부 기록 참조
  - 관리자가 실측 거리를 넣거나 축척을 정하면 CMS 도메인 명령이 그 입력 행위의 참조 문자열을 만든다. 근거 코드 입력란은 없앴다.
  - 형식: `cms-input.<distance|scale>.<대상 ID>.<입력 후 revision>.<입력 시각 UTC>`
  - 실제 입력 행위(무엇을, 어느 revision으로, 언제)만 담는다. 현장 확인이나 검증을 뜻하지 않으며, `verification`을 바꾸지 않는다.
  - 도면 이름 같은 내부 자료 식별자를 넣지 않는다.
- 기존 값 보존
  - 기존에 손으로 넣은 근거 문자열(예: 도면 기반 참조)은 값을 바꾸지 않는 한 그대로 둔다.
  - 이런 문자열은 공개되면 안 되는 값일 수 있다.
- 5단계 공개 사본에서 해야 할 일
  - 6절대로 `distanceMeters.evidenceRef`를 비어 있지 않은 불투명 토큰(내부 참조와 revision의 해시)으로 바꾼다.
  - `null`로 비우면 모바일이 모든 거리를 신뢰하지 않아 문서 전체가 무단위가 된다(12.3절).
  - 원래 값이 null인 거리에는 토큰을 만들지 않는다.
  - 층의 `metersPerUnit`·`scaleEvidenceRef`는 `null`로 비운다. 모바일은 층 축척을 쓰지 않고, vendor 검사도 `scaledMap` 거리와 층 축척의 일치를 다시 계산하지 않는다.
- 5단계 서버 기록: 클라우드 저장·게시 때 처음 보는 `cms-input.*` 참조에 대해 로그인 관리자와 시각을 붙인 감사 기록을 만든다(11절). 4단계 로컬에서는 관리자 신원을 알 수 없어 만들지 않는다.

### 12.9 정책과 구현의 차이(정책은 바꾸지 않음)

1. 문서 동기화
   - 최종 운영 정책 문서는 두 저장소에서 바이트가 같아야 한다고 정했다.
   - 그런데 3단계 모바일 커밋이 모바일 사본에만 줄을 더했다(이 문서 8절 3-E 1줄, 운영 정책 10절 3번 1줄).
   - 4단계는 그 두 줄을 CMS 사본에 같은 내용으로 넣고 이 12절과 운영 정책 11절을 더했다. 이번에는 모바일을 바꾸지 않으므로 모바일 사본에는 12절·11절이 없다.
   - 영향: 문서만 다르고 동작에는 영향이 없다.
   - 처리: 모바일 사본 동기화는 6단계 전 모바일 별도 커밋이나 6단계에서 한다.
   - 6단계 6-C에서 처리했다. 두 저장소의 세 문서를 바이트 단위로 맞췄다.
2. 2.1절의 "경로에 쓸 수 있는 모든 구간"은 모바일 구현에서 "`status`가 `open`인 모든 구간"이다. 같은 뜻으로 본다.
3. 2.1절의 "근거 참조가 있는 거리"를 모바일은 "공백이 아닌 `evidenceRef`"로만 판정하고, 참조의 출처나 형식은 보지 않는다. 그래서 12.8절의 공개 토큰 규칙이 신뢰 거리 판정을 지키는 유일한 장치다.
4. 8절의 "CMS 사전 검사가 모바일 미연결 메뉴를 권장사항으로 표시"는 5단계 사전 검사 분리와 함께 구현한다. 4단계에서는 새 메뉴를 slug로 만드는 일만 한다.

### 12.10 사진 최적화(4단계 구현, 5단계 revision 보정)

1. 사진을 올리거나 바꿀 때는 모든 역에서 시범 운영의 최적화 설정을 쓴다.
   - EXIF 방향을 적용하고, 긴 변을 1600px 이하로 줄이고, WebP(품질 0.87)로 저장한다.
   - 원본 파일은 32MiB·48MP 이하만 받고 저장하지 않는다. 이름의 확장자가 실제 형식과 다르면 거부한다.
   - 교체할 때 그 사진을 한 곳에서만 쓰면 사진 ID를 유지하고 revision을 올린다.
   - 같은 구도라고 확인하면 화살표를 유지하고 `photoRevision`을 새 revision으로 맞춘다.
   - 새 사진은 지금처럼 `source=provided`, 사용 승인 `pending`, 미검증, 개발용이다.
2. 이미 저장된 사진은 일괄 최적화로 줄인다. 대상은 안내·출발·도착 사진 가운데 긴 변이 1600px를 넘거나 WebP가 아닌 것이다. 층 지도와 단계 지도는 대상이 아니다.
   - 시작 전에 현재 초안을 ZIP으로 내려받아 원본을 보관한다. 백업에 실패하면 아무것도 바꾸지 않는다.
   - 줄어든 사진만 바꾼다. 최적화 실패, 용량 증가, 가로세로 비율 변화(EXIF 회전 포함), 도중의 사진·초안 변경이 있으면 원본을 유지하고 사유를 보여 준다.
   - 바꾸는 값은 경로·MIME·확장자·크기·해시·용량과 사진 revision이다. 사진 ID, 사용 승인, 출처, 개발용 표시, 대체텍스트는 그대로다.
   - 5단계부터 바이트가 바뀌면 revision을 올린다. 서버는 같은 revision에 다른 내용이 오면 거부하고(`invalid-record-revision`), 이미 게시한 자산 파일은 revision 경로로 고정되기 때문이다.
   - 그 사진을 쓰는 구간 안내의 `assetRevision`, 같은 사진에 묶인 화살표의 `photoRevision`, 목적지·QR 위치의 사진 참조도 새 revision으로 맞추고 그 레코드의 revision을 올린다. 해당 레코드는 미검증으로 바뀐다(검증 기록을 새 바이트로 옮기지 않는다).
3. 사용 승인(`approved`)이나 검증 기록이 있는 사진은 일괄 최적화하지 않는다. 사진에 직접 붙은 기록과, 그 사진을 쓰는 구간 안내·목적지·QR 위치의 기록을 모두 본다.
   - 서버의 미디어 확인 기록이 자산 ID·revision·해시를 함께 고정하기 때문이다(5단계 `server/cloud/records.ts` `mediaKey`).
   - 기록을 지우거나 새 바이트로 옮기면 승인·검증 이력을 바꾸는 셈이 된다.
   - 보존된 실제 운영 초안의 승인 사진 29장은 5단계에서도 최적화하지 않는다. 원본 그대로 게시하고, 줄이려면 관리자가 한 장씩 교체해 새 revision으로 다시 확인받는다.
4. 최적화는 사진 사용 권한 확인이나 현장 검증이 아니다. 어떤 상태도 승인·검증으로 바꾸지 않는다.

### 12.11 승인·검증·입력 기록의 신뢰 기준(6단계 6-A)

초안 ZIP 안의 `usageApproval`·`verification`·`cms-input.*` 참조는 관리자가 올린 값이다. 이전 승인·검증·입력을 인정하는 근거는 서버가 직접 쓴 기록만 쓴다. 초안(draft) 영역의 파일은 기준이 아니다(관리자가 올린 ZIP 그대로이기 때문이다).

1. 서버 신뢰 기준(`server/cloud/anchors.ts`)
   - 서버가 저장한 공개 문서: 정규 현재·이력, 기존 시범 현재·이력. manifest의 문서 해시와 맞는 문서만 쓴다.
   - 기존 운영본(585b62a)이 사진 사용 승인 검토 때 남긴 기록 `operations/<revision>/media.json`. 그 당시 검토 유효 시간이 지났어도 같은 파일(ID·revision·해시)의 승인 사실은 그대로 인정한다.
   - 게시 최종 확인 기록 `operations/media-rights/`(5단계)와 거리·축척 입력 기록 `operations/inputs/`(아래 3).
2. 사진 사용 권한
   - 초안에서 `approved`인 사진은 서버 신뢰 기준에 같은 ID·revision·파일 해시의 승인이 있을 때만 다시 묻지 않는다.
   - 기준이 없으면(ZIP에만 `approved`로 적힌 새 사진 포함) 새 자료로 보고 게시 최종 확인 목록(`mediaToConfirm`)에 넣는다. 사전 검사 응답의 `mediaUnrecordedApproval`에 그 ID를 따로 보여 준다. 확인란·승인 코드를 새로 만들지 않는다(5단계 확인란 하나).
   - `rejected`는 계속 게시를 막는다. 비공개 클라우드 초안 저장은 막지 않는다.
   - 보존된 실제 운영 자료의 승인 자산 45개(JPEG 사진 29장 포함)는 기존 시범 공개본과 585b62a 승인 검토 기록 양쪽에 같은 ID·revision·해시로 있어, 운영 R2를 그대로 쓰는 한 다시 묻지 않는다.
3. 거리·축척 입력 기록
   - 클라우드 저장 때 이번 저장에서 실제로 일어난 입력만 기록한다. 참조 안 대상 ID가 실제 대상과 같고, 참조 revision이 직전 서버 초안의 대상 revision보다 크고 이번 초안의 대상 revision보다 크지 않으며, 입력 시각이 서버 시각보다 10분 넘게 앞서지 않아야 한다(CMS 도메인 명령이 입력 때 대상 revision을 올리고 그 revision을 참조에 넣는 흐름과 같다).
   - 기록에 입력 값(실측 m 또는 층 축척)을 함께 남긴다. 같은 참조로 값만 바꾼 초안은 신뢰하지 않는다.
   - 형식만 맞춘 참조, 다른 구간·이전 revision에서 옮긴 참조, 미래 시각 참조는 기록하지 않는다. 그 거리는 공개 사본에서 빼고(무단위) 권장사항으로 표시한다. 초안 저장은 막지 않는다.
   - 이 기록은 관리자가 CMS에서 값을 입력했다는 사실만 뜻한다. 현장 검증이 아니며 `verification`을 바꾸지 않는다. 2.1·4.2절의 정책대로 관리자 실측 입력을 신뢰 거리로 쓴다.
   - 한계: 서버는 참조가 CMS 화면에서 만들어졌는지, 위 규칙을 모두 맞춰 손으로 만든 ZIP인지는 구분하지 못한다. 같은 관리자가 화면에서도 같은 값을 넣을 수 있으므로 신뢰 경계는 인증된 관리자다.
   - 5단계 형식의 입력 기록(값 없음)은 값을 대조할 수 없으므로 쓰지 않는다. 5단계는 운영에 배포되지 않아 운영 R2에 이 형식의 기록은 없다.
4. 기존 근거 문자열의 거리(`cms-input.*`가 아닌 `survey`·`scaledMap`)
   - 구간(축척 거리는 층도)이 검증 상태이고, 서버 신뢰 기준의 공개 문서에 같은 구간·revision·거리 값(층은 같은 축척·근거)이 검증된 상태로 있을 때만 신뢰한다. ZIP에만 적은 검증 상태는 근거가 아니다.
   - 소요 시간도 같은 기준을 통과한 구간에서만 남긴다(모바일은 표시하지 않음).
5. 잘못된 거리 값(음수, 0, 소수 넷째 자리, 안전 정수 초과)은 계약 스키마 검사에서 초안 저장 자체가 거부된다(`invalid-draft-or-assets`).

## 13. 6단계 최종 기준(2026-12-12)

6단계(최종 통합·회귀) 결과로 정한 운영 기준이다. 1~12절을 바꾸지 않고 현재 구현을 한곳에 모은다. 근거와 검사 결과는 두 저장소의 6단계 작업 기록에 있다.

1. 엔진 소비·게시 조건
   - CMS는 정규 자료를 `station-core-1.1-cms-managed-1`로만 게시한다. 새 시범 revision은 409 `pilot-revision-closed`로 거부한다(12.7절).
   - 모바일 정규 출처는 `cloud-1`·`cms-managed-1`, 시범 출처는 `djn-pilot-1`·`djn-managed-1`만 받는다(12.1절).
   - 지금 현장 운영 빌드는 시범만 읽는다(`VITE_DJN_PILOT_ENABLED=true`). 정규 managed 소비로 바꾸는 일은 7단계다.
2. 선택 정보
   - 사진, 거리, 층 지도, 축척, 랜드마크, 화살표는 선택 정보다. 없으면 권장사항으로만 표시하고 게시를 막지 않는다(5.2절).
   - 신뢰 거리가 하나도 없는 문서는 모바일에서 거리 없이 안내한다(12.3절).
3. 사진 사용 권한과 관리자 확인
   - 서버 기록에 같은 ID·revision·해시의 승인이 있으면 다시 묻지 않는다. 그 밖의 사진은 게시 최종 확인 한 번에 함께 확인한다(12.11절 2번).
   - `rejected` 사진은 게시를 막는다. 승인 코드와 수동 승인 절차는 없다.
4. 거리 근거와 공개 토큰
   - 거리 신뢰는 서버 입력 기록(값 결속) 또는 서버 공개 문서의 검증 기록으로만 판정한다(12.11절 3·4번).
   - 공개 사본의 근거 참조 필드는 모두 `cms-` 뒤 32자리 16진수 토큰이다. 층 축척과 축척 근거는 공개하지 않는다.
   - 6단계 검사: 보존된 실제 자료를 격리 저장소에서 정규 게시했을 때 근거 필드 206개가 모두 토큰이고, 공개 객체·공개 API 응답·오류 응답·관리자·모바일 빌드에 원래 내부 참조가 없었다.
5. 통행 상태 승계
   - 7절 5단계 구현대로 이어받고 시간 만료는 없다. 시범에서 정규로 처음 게시할 때는 시범 통행 기록을 이어받지 않는다(7절 6단계 확인).
6. 정규 게시 종료와 미게시
   - 정규 `current`는 게시한 적 없음 404 `no-current-version`, 게시 종료 404 `publication-ended`, 기록 불일치 503 `storage-integrity`로 구분한다(12.2절).
   - 모바일은 `no-current-version`일 때만 시범으로 넘어간다.
7. 기존 시범 정책
   - 시범 기간을 연장하지 않는다. 기존 시범 공개본은 만료 상태로 보존한다(12.7절 6단계 확인).
8. 사용자 결정
   - `final-operation-policy.md` 11·12절을 따른다.
