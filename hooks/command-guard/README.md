# Codex·Antigravity 터미널 명령 검사

두 도구의 `PreToolUse` 훅에서 터미널 명령이 실행되기 전에 Git 이력 변경, 삭제, 검사 우회와 권한 완화를 확인합니다. Node.js 22 이상을 사용하며 별도 패키지와 API 키는 필요하지 않습니다.

## 적용 정책

| 결과 | 예시 |
|---|---|
| Git 명령 차단 | `git push --force`, `-f`, `+refspec`, `--mirror`, `--force-with-lease`, `--prune`, 허용 범위 밖의 원격 ref 삭제, Git 훅 우회, `git clean`, `git reset --hard`, 작업 트리 전체 복원, 로컬 브랜치 강제 삭제, stash 삭제, 아래 조건을 충족하지 않는 워크트리 제거 |
| 파일 명령 차단 | 재귀 삭제, `find -delete`, `rsync --delete` 계열, 재귀 `chmod 777` |
| 기존 권한 정책 적용 | 일반 `git push`, `refs/heads/feature/`를 명시한 브랜치 삭제, 일반 커밋, `git clean -n` 등 미리보기, 안전한 파일 작업 |

원격 기능 브랜치를 삭제할 때는 `git push origin --delete refs/heads/feature/example` 또는 `git push origin :refs/heads/feature/example`을 사용합니다. 삭제 대상은 `refs/heads/feature/` 아래 브랜치 이름을 명령에 직접 적습니다. `main`, `master`, `develop`, `test`, `prod`와 태그 삭제, 다른 ref를 섞은 삭제는 차단합니다.

워크트리를 정리할 때는 저장소에서 `git worktree remove -- "../작업 폴더"`처럼 경로 하나를 지정한 단독 명령을 사용합니다. Windows에서도 경로 구분자는 `/`를 사용합니다. Git에 등록된 연결 워크트리가 잠겨 있거나 진행 중인 Git 작업이 있으면 차단합니다. 미커밋 변경, 미추적·무시 파일, 변경 검사가 생략된 인덱스 항목, 워크트리 제거와 함께 사라지는 Git 참조가 있어도 차단합니다.

Codex가 Sites Git 주소에 지정한 인증·HTTP 설정만 번호가 매겨진 `GIT_CONFIG_*` 환경변수로 전달되면, 훅은 로컬 Git 검사에서 이 설정을 제외하고 워크트리 상태를 확인합니다. 다른 Git 설정이 섞였거나 번호·키·값 쌍이 불완전하면 제거를 차단합니다.

워크트리의 현재 커밋과 `HEAD` 이동 기록에 있는 커밋은 같은 저장소의 로컬 브랜치나 태그 이력에 남아 있어야 합니다. 체크아웃 중인 브랜치도 워크트리 제거 후 남으므로 보존 근거가 됩니다. 원격 추적 브랜치나, 스쿼시·체리픽으로 내용만 복사한 커밋은 원래 커밋의 보존 근거로 쓰지 않습니다. 강제 제거와 `git -C`를 붙인 제거는 차단합니다. 브랜치까지 정리하려면 해당 이력을 계속 보존할 태그나 브랜치를 확인하고 별도의 Git 명령을 사용합니다.

`--no-verify`와 커밋·푸시의 일회성 Git 설정 재정의를 검사합니다. Windows에서는 PowerShell `Remove-Item -Recurse`와 명령 프롬프트의 재귀 삭제 옵션도 검사합니다. 한 호출에 차단 대상 명령이 있으면 도구 호출 전체를 차단합니다.

두 도구 모두 실행을 차단하고 그 이유를 표시합니다. 입력 JSON이나 필수 필드를 읽지 못한 경우에도 차단 이유를 반환합니다. 명령 원문과 인자 값은 응답이나 별도 로그에 남기지 않습니다. [Codex PreToolUse](https://learn.chatgpt.com/docs/hooks#pretooluse), [Antigravity PreToolUse](https://antigravity.google/docs/hooks#pretooluse)

## 적용 범위

지원하는 터미널 도구는 Codex의 `Bash`와 Antigravity의 `run_command`입니다. 명령 문자열에 직접 적힌 명령과 옵션을 확인합니다. 따옴표로 묶인 리터럴, 일반적인 명령 연결, `git -C`를 처리합니다. 별칭, 실행되는 스크립트 내용, 셸 변수·치환으로 생성한 명령, 이미 열린 터미널에 전송되는 입력, 다른 도구의 파일 변경까지 검사하려면 해당 실행 경로에도 별도 권한 제한이 필요합니다. 훅 실행 자체의 실패나 시간 초과 시에는 호스트 동작에 따라 명령이 통과할 수 있습니다.

POSIX 셸은 인용된 명령 치환 안에 직접 쓰인 명령도 검사합니다. 치환 안의 `case`나 here-document처럼 검사기가 치환 경계를 확인할 수 없는 구문은 해당 호출을 차단합니다.

정상 푸시의 실제 원격 목적지나 배포 영향은 조회하지 않습니다. 운영 DB와 Terraform 명령은 서비스 쪽 권한과 승인으로 관리하고, 보호 브랜치의 강제 푸시·삭제 제한은 원격에도 설정합니다.

## 설치 및 검증

- [macOS 설치 안내](README.macos.md)
- [Windows 설치 안내](README.windows.md)

저장소 루트에서 `node --test hooks/command-guard/command-guard.test.mjs`를 실행합니다. 테스트는 명령을 문자열로 검사하고 두 어댑터에 가짜 훅 입력을 전달합니다. 워크트리 제거 규칙은 임시 Git 저장소에서 실제 커밋과 워크트리를 만들어 검증합니다.
