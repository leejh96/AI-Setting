# AI Setting

여러 기기에서 사용하는 AI 코딩 에이전트의 공통 지침을 관리하는 개인 저장소입니다.
지침의 원본을 한곳에서 수정하고, 각 기기에 최신 내용을 반영하기 위해 사용합니다.

## 현재 구성

```text
ai-setting/
├── AGENTS.md     # 이 저장소의 작업·설치 규칙
├── global/
│   └── AGENTS.md # 전역 동기화용 지침 원본
├── README.md     # 저장소 목적과 공통 안내
├── hooks/
│   ├── prompt-secret-checker/  # 사용자 입력 검사와 OS별 README
│   ├── commit-secret-checker/  # Git 커밋 검사와 OS별 README
│   ├── command-guard/          # 위험한 터미널 명령 검사와 OS별 README
│   └── run-node.sh             # 훅 실행 시 Node 경로 선택
├── skills/
│   ├── agent-instructions-editor/   # AGENTS.md 최적화와 전후 비교
│   ├── decision-table/    # 업무 분기를 표로 정리하고 구현·테스트에 연결
│   ├── code-review-workflow/ # 완료 전 검토와 린트 실행기
│   ├── implementation-choice/ # 기존 계약을 근거로 구현 방식 선택
│   ├── service-quality-check/ # 구현된 기능 전체의 보안·성능·운영 비용 점검
│   ├── dev-task-checklist/         # 보류·병행·다단계 개발의 상태와 완료 조건 추적
│   ├── compare-before-after/       # 수정 전 자료 확보와 변경 전후 비교
│   ├── bug-diagnosis/  # 불명확·반복 실패의 원인 분리와 최소 수정
│   ├── korean-writing/  # 한국어 업무 문서 작성·퇴고
│   ├── task-lessons/   # 재사용할 작업 교훈의 조회·기록·정리
│   ├── github-issue-create/ # GitHub 이슈·제안 등록과 미디어 첨부
│   ├── github-pr-create/    # GitHub PR, 전후 비교 댓글, Slack 답글
│   ├── tech-research/    # 기술, 기존 코드베이스와 구현 결정의 배경 조사
│   └── antigravity-worker/ # ACP 세션으로 위임
├── archive/
│   └── antigravity-worker/ # 기존 터미널 버전 보관
├── scripts/       # 설치 동기화와 점검
└── .gitignore    # 로컬 환경파일과 생성 파일 제외
```

전역 공통 지침은 `global/AGENTS.md`로 관리하며, 루트 `AGENTS.md`는 이 저장소에만 적용합니다. 스킬 원본은 `skills/`에서 관리합니다. MCP, 도구별 설정과 플러그인은 실제로 추가할 때 필요한 구조를 마련합니다.

## 지침·스킬·훅의 역할

| 위치 | 관리할 내용 |
| --- | --- |
| `global/AGENTS.md` | 항상 적용할 협업·권한·작업 보존·요구사항 확인·완료·응답 원칙 |
| `skills/*/SKILL.md` | 작업에 맞춰 선택할 조건과 해당 작업의 전문 절차 |
| `skills/code-review-workflow/` | 검토 순서, 수정 후 재검토, 마지막 린트 |
| 시크릿 검사 훅 | 사용자 입력과 Git 커밋이라는 각 경계의 자동 검사·차단 또는 경고 |

전역지침에 특정 스킬을 확인·호출하라는 목록을 두지 않습니다. 자동 선택을 허용한 스킬은 각 `SKILL.md`의 `name`·`description`에 담긴 적용 조건을 따릅니다. 명시 호출 전용 스킬은 사용자가 직접 지정할 때 적용합니다. 자동 선택 허용은 매 요청에서의 선택이나 올바른 수행을 보장하지 않습니다.

전역지침의 구현·작업 보존 원칙은 스킬 선택이나 훅 실행 여부와 관계없이 유지합니다. 스킬은 작업별 실행 방법과 변경 결과의 점검 방법을 다룹니다. 독립 배포에 필요한 적용 범위·권한 경계는 각 구성요소에도 짧게 유지합니다.

## 스킬과 적용 조건

| 스킬 | 적용 조건 | 전문 절차 |
| --- | --- | --- |
| [agent-instructions-editor](skills/agent-instructions-editor/SKILL.md) | 전역·프로젝트 지침 평가·최적화·초기 작성 | 적용 범위·의미·예외 보존, 독립 최종 검토, 요청 시 크기·실행 비교 |
| [dev-task-checklist](skills/dev-task-checklist/SKILL.md) | 보류·병행 작업 또는 항목별 구현·검증 상태가 갈리는 다단계 개발 | 작업별 상태(`대기`·`진행 중`·`완료`·`보류`)와 완료 조건·검증 추적, 압축 후 상태 복원 |
| [compare-before-after](skills/compare-before-after/SKILL.md) | 전후 비교 요청, 화면 배치·스타일·조작 흐름·조건별 처리 결과 변경, 처리 순서나 측정값 비교가 필요한 구조·성능 변경 | 수정 전 자료 확보, 같은 조건에서 전후 비교, 스크린샷·표 등 변경에 맞는 형식 선택 |
| [bug-diagnosis](skills/bug-diagnosis/SKILL.md) | 원인이 불명확하거나 수정 후 반복되는 실패 | 가설을 구별할 증거 수집, 최소 수정, 원래 실패 경로 검증 |
| [korean-writing](skills/korean-writing/SKILL.md) | 한국어 메일·보고서·공지·기획서 등 업무 문서 작성·퇴고 | 독자와 목적에 맞는 말투, 번역투 점검, 사실·약속·불확실성 대조 |
| [task-lessons](skills/task-lessons/SKILL.md) | 반복 실패나 뜻밖의 제약 등으로 이전 교훈이 다음 행동을 바꿀 때 | 프로젝트별 교훈 조회·기록·갱신·폐기 |
| [decision-table](skills/decision-table/SKILL.md) | 결과가 갈리는 분기가 2개 이상인 백엔드 API·비즈니스 로직 | 조건·결과·부수효과의 결정 테이블을 구현·테스트에 연결 |
| [implementation-choice](skills/implementation-choice/SKILL.md) | 새 기능이나 구조 변경의 구현 방식을 선택할 때 | 기존 호출부와 계약을 확인하고 가능한 방식과 결론이 달라지는 조건 비교 |
| [code-review-workflow](skills/code-review-workflow/SKILL.md) | 코드 변경의 완료 전 검토 | 동작·품질·보안·호환성·테스트를 점검하고 마지막에 린트 |
| [service-quality-check](skills/service-quality-check/SKILL.md) | 구현된 기능 전체의 보안, 성능 또는 운영 비용 점검 | 진입점에서 후속 처리까지 따라가며 영향과 근거를 확인하고 개선 우선순위 제시 |
| [github-issue-create](skills/github-issue-create/SKILL.md) | GitHub 이슈·제안 등록 | 제목 접두어 구분, 재현·제안 맥락 작성, 스크린샷·영상 첨부 |
| [github-pr-create](skills/github-pr-create/SKILL.md) | GitHub `develop` 대상 PR 생성과 후속 공유 | 이슈 기반 작업 연결, PR 전후 비교 댓글, 요청 범위에 포함된 경우 원래 Slack 요청 스레드에 답글 |
| [tech-research](skills/tech-research/SKILL.md) | 기술의 동작·지원·호환성, 기존 코드베이스, 구현 결정의 배경 조사 | 공식 자료, 코드·테스트, 커밋·PR·설계 기록에서 확인된 사실과 추론을 구분 |
| [antigravity-worker](skills/antigravity-worker/SKILL.md) | Codex에서 Antigravity 워커를 ACP로 실행 | 같은 ACP 세션 재개, 작업별 모델·추론 수준 선택, 슬래시 명령 조회 |

여러 스킬의 적용 조건이 겹치면 각 전문 절차를 필요한 범위에서 함께 사용합니다. 예를 들어 복잡한 버그 수정은 진행 상태를 추적하면서 원인을 좁힐 수 있고, 업무 분기가 바뀌면 결정 테이블로 확인할 수 있습니다. 같은 계획·조사·검증 결과는 공유하고 중복 작성·실행하지 않습니다.

## 스킬 설치·갱신

아래는 현재 환경에서 사용하는 설치 경로입니다. `<스킬 이름>`에 위 표의 폴더 이름을 사용합니다.

| 도구 | 전역 설치 위치 | 선택적인 명시적 호출 |
| --- | --- | --- |
| Codex | `~/.codex/skills/<스킬 이름>` | `$<스킬 이름>` |
| Antigravity | `~/.gemini/config/skills/<스킬 이름>` | `/<스킬 이름>` |

**`antigravity-worker`는 Codex 전용입니다.** `skills/antigravity-worker/`의 `SKILL.md`와 `scripts/`를 Codex에 복사합니다. Node.js 22 이상과 로그인된 Antigravity CLI가 필요합니다. 새 작업을 시작하기 전에 `agy update`로 CLI를 확인하고 필요하면 업데이트합니다. `start`와 `follow-up`에 모델과 추론 수준을 지정할 수 있고, `capabilities`와 `quota`로 슬래시 명령과 남은 할당량을 각각 조회합니다. [워커 사용법](skills/antigravity-worker/SKILL.md)

새 작업은 Codex 홈의 `antigravity-worker/worktrees/` 아래에 생성하며, 이 경로에 쓰는 명령은 별도 권한 검토를 거칩니다. 검토한 변경의 적용 여부를 한 번 묻고, 반영과 정리 조건을 확인하면 Git 워크트리 또는 일반 복사 폴더와 작업 기록을 정리합니다. 보관을 선택하면 같은 세션을 이어갈 수 있습니다. 남길 변경이나 기록이 없는 종료 작업은 `finish --clean`으로 정리할 수 있습니다. [결과 적용·보관](skills/antigravity-worker/SKILL.md#원본-적용-또는-별도-보관) · [중단·실패 후 정리](skills/antigravity-worker/SKILL.md#중단실패-후-정리)

기존 터미널 버전은 [보관 디렉터리](archive/antigravity-worker/SKILL.md)에 두고 동기화 대상에서 제외합니다. 이전 설치를 갱신할 때는 터미널 버전과 `antigravity-worker-acp` 설치본을 스킬 검색 경로 밖에 보관한 뒤 현재 `antigravity-worker`를 설치합니다.

`task-lessons`는 저장소 루트에서 `node scripts/sync-task-lessons.mjs`로 두 도구에 동기화합니다. 한 도구만 갱신하려면 `codex` 또는 `antigravity`를 전달합니다. 각 도구는 자기 스킬 설치본의 `lessons/`를 사용합니다. 동기화는 Codex의 기존 교훈을 새 기본 경로에 한 번 복사하고, 구버전 경로의 원본을 보존합니다. Codex에는 `workspace-write` 쓰기 경로를, Antigravity에는 앱 및 설치된 CLI의 폴더 읽기·쓰기 권한을 등록합니다. macOS와 Windows 모두 Node.js로 경로를 계산하며, 기존 PowerShell 실행 파일은 동기화 시 복구용 사본으로 옮깁니다. [저장 경로와 교훈 관리](skills/task-lessons/references/storage.md)

저장소의 스킬 배포 파일을 각 설치 위치에 직접 복사합니다. 전용 동기화 명령이 있는 스킬은 해당 명령을 사용합니다. 교체 전에는 설치본의 별도 수정 여부를 대조하고 기존 파일 전체를 복구할 수 있게 백업합니다. 원본 수정이나 Git pull만으로 설치본은 갱신되지 않으므로 다시 복사하고 새 세션에서 반영을 확인합니다.

`compare-before-after`는 저장소 루트에서 `node scripts/sync-compare-before-after.mjs`로 두 도구에 동기화합니다. 한 도구만 갱신하려면 `codex` 또는 `antigravity`를 인자로 전달합니다. 기존 `compare-changes/artifacts/` 자료는 새 위치로 옮기고 이전 링크는 계속 사용할 수 있게 연결합니다. 새 경로에 별도 자료가 있으면 두 위치를 보존하고 오류를 보고합니다. 기존 파일을 갱신할 때는 변경 전 백업 경로를 출력합니다.

- Codex가 `workspace-write`로 실행되면 PATH의 `codex` CLI가 `config.toml`의 `sandbox_workspace_write.writable_roots`에 스킬 설치본의 `artifacts/` 경로를 추가합니다. `compare-before-after`와 `task-lessons` 모두 유효한 설정이 `danger-full-access`이면 기존 모드로 동기화하고 별도 쓰기 경로 등록을 생략합니다. [Codex 설정 레퍼런스](https://learn.chatgpt.com/docs/config-file/config-reference)
- Antigravity는 앱의 전역 설정과 CLI 설정 폴더가 있는 경우 CLI 설정에 `write_file(<artifacts 폴더의 절대 경로>)`를 등록합니다. 이 규칙은 폴더와 하위 파일의 읽기·쓰기를 허용합니다. [Antigravity CLI 권한 문서](https://antigravity.google/docs/permissions?tab=cli)

이미 등록된 권한과 기존 설정은 보존합니다. 같은 Codex 또는 Antigravity 설정을 동시에 변경하면 뒤의 명령은 오류를 반환합니다. 먼저 실행한 명령이 끝난 뒤 다시 실행합니다. 비정상 종료로 `.ai-setting-permissions.lock` 디렉터리가 남으면 동기화 프로세스가 종료됐는지 확인하고 오류에 표시된 잠금 디렉터리만 제거합니다. 동기화 후 새 세션에서 `artifacts/` 안에 임시 파일을 쓰고 다시 읽은 뒤 삭제해 확인합니다.

스킬 이름이 바뀌었거나 폐기된 경우 기존 설치 폴더는 스킬 검색 경로 밖에 복구용으로 보관합니다. `compare-changes`는 이전 자료 링크를 위해 폴더를 사용하므로 기존 `SKILL.md`만 검색 경로 밖으로 옮깁니다. `agents-md-editor`와 `dev-checklist`의 새 이름은 각각 `agent-instructions-editor`와 `dev-task-checklist`입니다. `feature-audit`은 `service-quality-check`를 설치한 뒤 기존 폴더를 스킬 검색 경로 밖으로 옮깁니다. `global/AGENTS.md`에 통합된 `concept-explainer`는 새 전역 지침을 반영한 뒤 기존 `concept-explainer` 폴더를 스킬 검색 경로 밖에 백업하고 `node scripts/check-install.mjs`로 다시 확인합니다.

새 환경에서는 실제 지원 경로를 확인하고 한 곳에만 등록해 중복 노출을 피하세요. Codex의 `~/.codex/skills`는 이 환경에서 사용하는 호환 경로이며 공식 안내의 `~/.agents/skills`와 중복 설치하지 않습니다. [Codex 공식 안내](https://developers.openai.com/codex/skills), [Antigravity 공식 안내](https://antigravity.google/docs/skills?app=antigravity).

예를 들어 “이 프로젝트 지침의 중복을 정리해줘”, “이 테스트가 계속 실패하는 원인을 찾고 수정해줘”, “이 라이브러리 조합이 공식 지원되는지 조사해줘”처럼 요청합니다. 명시적으로 지정하려면 Codex의 `$agent-instructions-editor 이 프로젝트 지침을 최적화해줘`처럼 호출할 수 있습니다. 실제 수정·설치·다른 도구로의 동기화는 각각 요청 범위를 따릅니다.

## 코드 검토와 린트

`code-review-workflow`는 범위·산출물, 동작, 코드 품질, 보안, 호환성, 실행 검증 순서로 검토합니다. 여섯 안내 문서는 한 번에 읽을 수 있습니다. 실행 검증에서는 테스트 후 마지막에 린트를 실행합니다. 테스트나 필수 검사에 린트가 이미 포함됐다면 최종 파일의 검사 범위를 확인한 뒤 그 결과를 재사용합니다. 문제를 고치면 동작 검토부터 다시 시작하고, 최종 변경에서 필수 검사가 모두 통과하면 완료로 보고합니다. 린트는 프로젝트 규칙을 우선 적용하고 별도 규칙이 없는 JS·TS에는 스킬에 포함된 전역 규칙을 적용합니다. [린트 규칙과 예외](skills/code-review-workflow/references/lint.md)

저장소 루트에서 `node scripts/sync-code-review-workflow.mjs`를 실행해 스킬·단계별 문서·린트 실행기를 두 도구에 복사합니다. 한 도구만 설치하려면 `codex` 또는 `antigravity`를 인자로 전달합니다. Antigravity 설치는 스킬의 린트 폴더 읽기 권한도 등록합니다.

설치 명령이 출력한 린트 폴더에서 `npm ci --ignore-scripts --no-audit --no-fund`를 실행합니다. Codex 린트 폴더는 `$CODEX_HOME/skills/code-review-workflow/scripts/lint/`이고 기본 홈은 `~/.codex`입니다. Antigravity는 `~/.gemini/config/skills/code-review-workflow/scripts/lint/`를 사용합니다.

## Codex·Antigravity 사용자 입력의 시크릿 검사

사용자가 보낸 문장을 Gitleaks로 검사하는 Codex `UserPromptSubmit`과 Antigravity `PreInvocation` 훅을 제공합니다.
Codex는 시크릿 후보나 검사 오류가 있으면 요청을 차단합니다.
Antigravity는 최신 사용자 입력의 검사 결과를 모델에 보안 경고로 전달합니다.
정상일 때는 사용자 안내나 모델 문맥을 추가하지 않습니다.

설치 조건, 설정 생성, 검증 방법과 적용 범위는 [시크릿 검사 훅 안내](hooks/prompt-secret-checker/README.md)를 확인하세요.

## Git 커밋의 시크릿 검사

전역 Git `pre-commit` 훅에서 커밋할 파일을 Gitleaks로 검사합니다.
Codex·Antigravity·직접 터미널 실행에 같은 검사가 적용되며, 프롬프트 검사와 독립된 규칙을 사용합니다.
`git add && git commit`을 그대로 실행할 수 있고, 시크릿 후보가 있거나 검사를 완료하지 못하면 커밋을 차단합니다.
전역 등록과 검사 범위는 [커밋 검사 훅 안내](hooks/commit-secret-checker/README.md)를 확인하세요.

## Codex·Antigravity 터미널 명령 검사

Codex와 Antigravity의 `PreToolUse`에서 강제 푸시, Git 훅 우회, 재귀 파일 삭제와 권한 완화 등 위험 명령을 차단하고 그 이유를 표시합니다.

검사 정책과 운영체제별 설치 방법은 [터미널 명령 검사 훅 안내](hooks/command-guard/README.md)를 확인하세요.

## Codex·Antigravity 훅의 복사 설치

훅 실행 코드는 저장소를 직접 참조하지 않고 각 도구의 사용자 디렉터리에 복사합니다. Codex는 `~/.codex/hooks/<훅 이름>/`, Antigravity는 `~/.gemini/config/hooks/<훅 이름>/`를 사용합니다. `CODEX_HOME`을 별도로 지정한 Codex는 설치 경로와 등록 파일 `hooks.json` 모두 해당 홈을 기준으로 합니다.

각 훅의 운영체제별 안내에 따라 필요한 공통 파일과 해당 도구 어댑터를 같은 상대 경로 구조로 복사한 뒤, 설치본의 `--print-config`를 실행합니다. 기존 등록을 해당 명령으로 갱신하고 다른 훅·활성화 상태를 보존합니다. 심볼릭 링크는 사용하지 않으며 테스트·개발 문서는 런타임 설치에서 제외합니다.

Codex 데스크톱 설정 목록의 번호형 제목은 앱이 정합니다. 실행 중이나 CLI의 `/hooks`에서는 `statusMessage`로 훅의 역할을 확인할 수 있습니다. Antigravity 설정에서는 역할별 그룹 키로 구분합니다.

원본 변경이나 Git pull만으로 설치본은 갱신되지 않습니다. 설치·동기화 요청 시 다시 복사하고 파일 내용·등록 경로·설치본 동작을 확인합니다. 기존 설정과 별도 수정된 설치본은 복구 가능하게 보존하며, Codex 훅 정의가 바뀌면 공식 훅 관리 기능으로 신뢰를 다시 등록합니다. Git 커밋 훅의 설치는 별도 안내를 따릅니다.

## 새 기기에서 사용하기

Git을 준비한 뒤 원하는 작업 폴더에서 실행합니다.

```sh
git clone https://github.com/leejh96/AI-Setting.git ai-setting
cd ai-setting
```

사용 중인 도구가 읽는 전역 지침 경로를 확인하고 기존 파일 전체를 백업한 뒤,
이 저장소의 `global/AGENTS.md`를 도구가 지원하는 파일명과 경로에 반영합니다. 루트 `AGENTS.md`는 전역 동기화하지 않습니다. 새 세션에서 반영된 지침을 확인합니다.
훅 설치와 검증 절차는 각 훅 폴더의 운영체제별 README를 따릅니다.

| 훅 | macOS | Windows |
| --- | --- | --- |
| 프롬프트 시크릿 검사 | [설정 안내](hooks/prompt-secret-checker/README.macos.md) | [설정 안내](hooks/prompt-secret-checker/README.windows.md) |
| Git 커밋 시크릿 검사 | [설정 안내](hooks/commit-secret-checker/README.macos.md) | [설정 안내](hooks/commit-secret-checker/README.windows.md) |
| 위험한 터미널 명령 검사 | [설정 안내](hooks/command-guard/README.macos.md) | [설정 안내](hooks/command-guard/README.windows.md) |

전역 지침과 훅은 위 설치 절차를 따릅니다. `code-review-workflow`, `compare-before-after`, `task-lessons`는 위의 전용 명령으로 동기화합니다.

## 설치 상태 점검

저장소 루트에서 `node scripts/check-install.mjs`를 실행하면 Codex·Antigravity·Git의 전체 설치를 점검합니다. 전역 지침·스킬·린트 실행기·훅의 설치 파일을 원본과 비교하고, 두 도구의 전역 `hooks.json` 등록과 실행 경로, Git 전역 `pre-commit` 경로도 확인합니다. 명령 검사 5초·입력 검사 600초의 등록 제한 시간, Codex 상태 문구, Antigravity 그룹 키도 대조합니다. `codex`, `antigravity`, `git` 중 하나를 인자로 전달하면 해당 대상만 점검합니다.

누락·불일치·중복·비활성화 또는 폐기된 실행 경로가 발견되면 종료 코드 `1`을 반환합니다. 폐기 경로 검사는 이 저장소에서 교체한 스크립트와 이전 워커 이름, 해당 도구에서 제외되는 스킬을 확인합니다. 훅의 신뢰 등록과 새 세션에서의 실행 여부는 앱에서 확인합니다.

설치본의 린트 실행과 저장 폴더 접근까지 확인하려면 `node scripts/check-install.mjs --runtime`을 실행합니다. 한 도구만 확인할 때는 `codex` 또는 `antigravity`를 함께 전달합니다.

- 임시 프로젝트에서 도구별 전역 린트가 정상 파일을 통과시키고 처리되지 않은 Promise를 검출하는지 확인합니다.
- 각 도구의 `compare-before-after/artifacts/`와 `task-lessons/lessons/`에 임시 파일을 쓰고, 같은 내용을 읽은 뒤 삭제합니다. `CODEX_LESSONS_DIR`이 지정되어 있으면 Codex 교훈 폴더 점검에 사용합니다. 폴더가 없거나 접근할 수 없으면 확인 필요로 보고합니다.

런타임 점검 결과는 명령을 실행한 환경의 권한을 기준으로 합니다. 앱 샌드박스에서의 접근은 해당 세션에서 따로 확인합니다.

## 전체 회귀 테스트

Node.js 22.13 이상인 22.x 또는 24 이상과 Gitleaks를 준비한 뒤 저장소 루트에서 실행합니다.

```sh
node --test --test-concurrency=1 "hooks/**/*.test.mjs" "scripts/**/*.test.mjs" "skills/**/*.test.mjs" "archive/antigravity-worker/**/*.test.mjs"
npm --prefix skills/code-review-workflow/scripts/lint ci --ignore-scripts --no-audit --no-fund
npm --prefix skills/code-review-workflow/scripts/lint test
```

GitHub Actions는 PR, `master` 푸시, 수동 실행에서 같은 명령을 macOS와 Windows에서 실행합니다. 두 러너는 Node.js `26.13.0`과 Gitleaks `8.30.1`을 사용합니다.

## 지침 갱신하기

수정 전에는 작업 중인 변경을 확인하고 최신 내용을 받습니다.

```sh
git status
git pull --ff-only
```

`global/AGENTS.md`를 수정하고 변경 내용을 검토한 뒤 커밋·푸시합니다.
아래 예시는 다른 파일의 스테이징된 변경을 보존하면서 `global/AGENTS.md`의 작업 트리 변경 전체만 커밋합니다. 이 파일을 부분 스테이징했거나 커밋하지 않을 변경이 있다면 이 예시를 그대로 실행하지 말고 커밋할 변경을 먼저 분리합니다.

```sh
git diff HEAD -- global/AGENTS.md
git commit --only -m "docs: 전역 에이전트 지침 갱신" -- global/AGENTS.md
git push
```

다른 기기에서는 최신 내용을 받은 뒤, 위와 같은 방법으로 각 도구의 전역 지침에 다시 반영합니다.

## 저장소에 포함할 내용

공통 지침과 환경을 재구성하는 데 필요한 설정 템플릿·문서를 관리합니다.
인증 토큰, API 키, 계정 인증 파일, 설치 캐시, 기기별 비밀 설정은 커밋하지 않습니다.
