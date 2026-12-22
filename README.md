# Techxi

미들웨어 장애 분석과 실험을 기록하는 기술 블로그입니다. https://gesal03.github.io

## 구조

글은 Markdown 파일이고, [Hugo](https://gohugo.io)가 HTML로 바꿉니다. 외부 테마 없이 화면을 직접 구성했습니다.

| 위치 | 내용 |
|---|---|
| `content/posts/` | 글. 파일 하나가 글 하나 |
| `content/about.md` | 소개 페이지 |
| `archetypes/` | 글 양식. `posts`는 장애 분석, `experiment`는 실험 |
| `layouts/` | HTML 틀 |
| `assets/style.css` | 디자인과 등장 효과 |
| `assets/motion.js` | 누른 카드의 표지와 제목이 글 화면으로 이어지는 화면 전환 |
| `assets/about.js` | 소개 페이지의 줄이 차례로 나타나는 효과 |
| `assets/filter.js` | 첫 화면에서 분류별로 카드 골라 보기 |
| `hugo.toml` | 블로그 이름, 소개 문장 등 설정 |
| `.github/workflows/deploy.yml` | 자동 배포 |

## 배포 흐름

1. 브랜치에서 글을 쓰고 PR을 만듭니다.
2. GitHub Actions가 PR에서 빌드가 되는지 확인합니다.
3. `main`에 합치면 GitHub Actions가 다시 빌드해서 GitHub Pages에 올립니다.

Pages 설정(Settings > Pages)의 Source는 **GitHub Actions**여야 합니다.

## 글 추가

```bash
hugo new content posts/my-post.md                      # 장애 분석 글
hugo new content --kind experiment posts/my-test.md    # 실험 글
hugo server -D                                         # 초안까지 미리보기
```

- `draft: true`인 글은 배포되지 않습니다. 올릴 때 `false`로 바꿉니다.
- `review: true`인 글은 배포되지만 날짜 옆에 "초안"이라고 표시됩니다.
- `date`에는 올리는 날이 아니라 실제로 작업한 날을 적습니다.
- `hugo.toml`의 `searchable`이 `false`인 동안에는 검색 결과에 나오지 않습니다. 주소를 아는 사람은 볼 수 있습니다.
- `description`은 화면에는 나오지 않고, 링크를 공유할 때 설명으로 쓰입니다.
- `area`에 분류(WEB, WAS)를 적으면 첫 화면의 버튼으로 골라 볼 수 있습니다. 새 분류는 `hugo.toml`의 `areas`에 추가합니다.
- `cover`에 표지 그림 이름을 적습니다. 새 그림은 `layouts/_partials/covers/`에 SVG로 추가하고, 배경색과 움직임은 `assets/style.css`에 적습니다.
- 긴 주소가 들어가 휴대폰에서 넘치는 표는 바로 아래 줄에 `{.stack}`을 적으면 휴대폰에서 세로로 쌓입니다.
- 본문 그림은 `mermaid` 코드 블록으로 그립니다. 휴대폰에서도 읽히게 세로 방향(`flowchart TD`)을 씁니다.
- `sample-*.md`는 화면 확인용 예시라서 항상 초안으로 둡니다.
