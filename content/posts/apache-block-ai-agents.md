---
title: "Apache에서 AI Agent 요청 차단하기"
description: "User-Agent로 AI Agent를 구분하고, 기존 접근 제한을 유지하면서 차단하는 설정을 테스트했다"
date: 2026-12-03
draft: false
area: WEB
products: [Apache]
cover: gate
summary_box:
  problem: 사용자의 접속은 허용하면서 AI Agent가 보내는 요청만 차단할 수 있는지 문의를 받았다
  check: access log에 User-Agent를 남겨 AI 도구와 브라우저의 요청을 비교했다
  result: 이름을 밝히는 AI Agent는 차단할 수 있다. 사용자의 브라우저를 쓰는 AI Agent는 웹서버에서 구분할 수 없다
  role: 요청 비교, 차단 가능 범위 안내, 차단 설정 테스트
  tech: Oracle HTTP Server(OHS) 12c, Apache HTTP Server 2.4, Docker
---

## 1. 문제 상황

사용자가 브라우저로 접속하는 것은 허용하고, AI Agent를 통한 접속은 차단하고 싶다는 문의를 받았다.

웹서버인 OHS는 Apache HTTP Server를 기반으로 만들어져 요청의 헤더를 보고 접근을 제어할 수 있다. 그래서 먼저 확인할 것은 하나였다. **AI Agent의 요청이 사람의 요청과 다르게 보이는가.**

## 2. AI Agent의 요청 구분하기

access log에 User-Agent를 남기고 요청을 비교했다. User-Agent는 요청을 보낸 프로그램이 자신을 밝히는 헤더다.

```txt
LogFormat "%h %t \"%r\" %>s \"%{User-Agent}i\"" ua
```

| 요청 | User-Agent | 구분 |
| --- | --- | --- |
| 데스크톱 앱 등 AI 도구가 직접 보낸 요청 | AI 이름이 포함됨 | 가능 |
| 브라우저에서 보낸 요청 | 일반 브라우저와 같음 | 불가능 |

AI 회사들이 공개한 이름은 용도에 따라 나뉜다.

| 용도 | 이름 |
| --- | --- |
| 학습 데이터 수집 | `GPTBot`, `ClaudeBot` |
| AI 검색 | `OAI-SearchBot`, `Claude-SearchBot`, `PerplexityBot` |
| 사용자 요청 처리 | `ChatGPT-User`, `Claude-User`, `Perplexity-User` |

클라우드에서 실행되는 AI 브라우저도 일부는 자신을 밝힌다. ChatGPT의 클라우드 브라우저는 서명한 요청에 `Signature-Agent` 헤더를 넣고,[\[1\]](https://developers.openai.com/commerce/agent-access) Anthropic이 운영하는 브라우저는 User-Agent에 `Claude-Agent`를 넣는다.[\[2\]](https://support.claude.com/en/articles/18234133-how-do-anthropic-hosted-browsers-identify-themselves-when-they-browse-the-web-on-a-user-s-behalf)

### robots.txt로는 부족하다

`robots.txt`는 봇에게 접근하지 말아 달라고 알리는 파일이라, 지키지 않는 요청은 막지 못한다. OpenAI와 Perplexity는 사용자가 요청한 접속에는 이 규칙을 적용하지 않을 수 있다고 안내한다.[\[3\]](https://developers.openai.com/docs/gptbot)[\[4\]](https://docs.perplexity.ai/docs/resources/perplexity-crawlers.md) 접속 자체를 막으려면 웹서버의 접근 제어가 필요하다.

## 3. 차단 설정

이름이나 헤더가 맞으면 `block_ai` 변수를 만들고, 변수가 있는 요청에 403을 응답한다.

```txt
SetEnvIfNoCase User-Agent "GPTBot|ChatGPT-User|OAI-SearchBot" block_ai
SetEnvIfNoCase User-Agent "ClaudeBot|Claude-User|Claude-SearchBot|Claude-Agent|Claude/" block_ai
SetEnvIfNoCase User-Agent "PerplexityBot|Perplexity-User" block_ai
SetEnvIf Signature-Agent ".+" block_ai

<Location />
    AuthMerging And
    <RequireAll>
        Require all granted
        Require not env block_ai
    </RequireAll>
</Location>
```

Apache 2.4 기반인 OHS 12.2.1 이상의 문법이다. AI 검색에는 노출되고 싶다면 `SearchBot` 계열은 목록에서 뺀다.

### AuthMerging And가 필요한 이유

`<Location />`의 접근 제어는 기본적으로 기존 `<Directory>`의 접근 제어를 **합치지 않고 대체한다.** 그래서 이 줄이 없으면 IP를 제한해 둔 경로가 모두에게 열릴 수 있다. `AuthMerging And`는 기존 제한과 새 조건을 모두 만족해야 허용하도록 합친다.[\[5\]](https://httpd.apache.org/docs/2.4/mod/mod_authz_core.html#authmerging)

## 4. 테스트 결과

차단 설정은 OHS가 아니라 Docker의 Apache 2.4 컨테이너에서 테스트했다. `/admin/`을 특정 IP만 허용하도록 제한하고, 설정마다 응답 코드를 비교했다.

| 요청 | 설정 없음 | 차단 설정 | AuthMerging And 추가 |
| --- | --- | --- | --- |
| 일반 브라우저 | 200 | 200 | 200 |
| GPTBot, ClaudeBot | 200 | **403** | **403** |
| 브라우저 + `Signature-Agent` | 200 | **403** | **403** |
| User-Agent를 브라우저로 바꾼 봇 | 200 | 200 | 200 |
| 허용되지 않은 IP로 `/admin/` 접속 | 403 | **200** | 403 |

- 이름을 밝히는 AI Agent는 차단되고 일반 브라우저는 그대로 접속된다.
- User-Agent를 바꾸면 차단되지 않는다.
- `AuthMerging And`가 없으면 **제한했던 `/admin/`이 열린다.**

### 웹서버에서 막을 수 없는 요청

사용자 PC의 브라우저 안에서 동작하는 AI Agent는 IP, User-Agent, 세션이 사용자와 같다. 웹서버에는 구분할 근거가 없어서, 이 경우는 막을 수 없다고 답변했다. 꼭 막아야 한다면 다른 계층에서 대응해야 한다.

| 계층 | 방법 |
| --- | --- |
| 사용자 PC | AI 브라우저와 확장 프로그램 설치 제한 |
| 웹서버 앞단 | WAF, 봇 탐지 솔루션 |
| 애플리케이션 | CAPTCHA 같은 추가 인증 |

## 5. 배운 점

**차단 설정을 추가하는 작업이 기존 보안을 약하게 만들 수 있다. 막으려는 요청이 막히는지와 함께, 원래 막혀 있던 요청이 계속 막히는지도 확인해야 한다.**

GPTBot이 403을 받는 것만 확인했다면 `/admin/`이 열린 것을 놓쳤을 것이다. 접근 제어를 바꿀 때는 허용과 차단을 모두 테스트 항목에 넣으려 한다.

## 참고 자료

- [OpenAI: ChatGPT 클라우드 브라우저의 요청 확인](https://developers.openai.com/commerce/agent-access)
- [Anthropic: 호스팅 브라우저의 식별 방법](https://support.claude.com/en/articles/18234133-how-do-anthropic-hosted-browsers-identify-themselves-when-they-browse-the-web-on-a-user-s-behalf)
- [OpenAI: 봇 목록](https://developers.openai.com/docs/gptbot)
- [Perplexity: 크롤러 목록](https://docs.perplexity.ai/docs/resources/perplexity-crawlers.md)
- [Anthropic: 크롤러 목록](https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler)
- [Apache HTTP Server 2.4: AuthMerging](https://httpd.apache.org/docs/2.4/mod/mod_authz_core.html#authmerging)
