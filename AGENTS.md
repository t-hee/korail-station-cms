# 이 저장소의 개발 규칙

- `contract/v1.1/AGENTS.md`와 같은 폴더의 계약 문서를 먼저 읽고 따릅니다. `contract/v1.1/`의 파일은 수정하지 않습니다(바이트 보존). 계약 변경은 제안·승인 후 별도 버전으로 관리합니다.
- 최종 운영 정책(2026-12-11 1단계 확정, 아래 계약 규범과 충돌하면 우선): managed 정책 프로파일(`station-core-1.1-cms-managed-1`, `station-core-1.1-djn-managed-1`)에서는 `docs/managed-data-contract.md` 3.1절이 계약 문서의 다음 규범을 대신합니다: 검토 상태(미검증·개발용·미승인)에 따른 공개 차단(DATA_SCHEMA §2), 운영 안내 사진 필수와 BuildGuideSteps 사진 non-null(DATA_SCHEMA §6, `contract/v1.1/AGENTS.md`), m 비용 거리 필수(ROUTING_RULES 2·3·6). 스키마·키·ID·참조, 공개 필수 문구, 폐쇄 구간 제외, 보안 규칙, `contract/v1.1/` 바이트 보존은 그대로 따릅니다. 자동 생성하는 내부 기록에는 실제 행위(로그인 관리자·시각·revision)만 담고, 수행하지 않은 검증·승인을 기록하지 않습니다. 정책과 단계 계획은 `docs/final-operation-policy.md`, `docs/final-integration-plan.md`(모바일 저장소와 같은 내용)를 따릅니다. 이 저장소는 공개 상태이므로 사용자 지시 없이 push하지 않습니다.
- schemaVersion '1.1'만 사용합니다. 1.0 데이터를 자동 승격하지 않습니다.
- UI/도메인/저장/엔진을 분리합니다. React 컴포넌트에서 IndexedDB를 직접 다루지 않습니다.
- 원문 SVG/HTML을 DOM에 주입하지 않습니다(`innerHTML` 금지, 평면도는 `<img>`로 표시). 정렬은 ASCII 비교를 쓰고 `localeCompare`를 쓰지 않습니다(ESLint로 차단).
- 공통 엔진 전에는 합성 fixture만 사용합니다. 자체 경로 탐색·자동 좌우 방향·직진 병합·좌표 기반 무근거 거리 계산을 추가하지 않습니다.
- 실제 역 위치·시설·사진·검증 근거를 창작하지 않습니다. 내부 설계 도면(PDF 등)과 실제 역 원본 자료는 저장소에 커밋하지 않습니다.
- 작업마다 실행한 명령·결과·미실행 항목·변경 파일을 `docs/work-log/`에 한국어로 기록합니다. 코드 식별자는 영어로 씁니다.
