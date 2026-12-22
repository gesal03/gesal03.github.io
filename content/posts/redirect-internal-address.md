---
title: "슬래시 하나에 드러난 내부 서버 주소, 설정 세 줄로 막기까지 (Apache, OHS)"
date: 2026-12-11
draft: false
review: true
cover: shutter
summary_box:
  problem: "주소 끝에 `/`를 빼고 접속하면, 응답에 내부 서버 이름과 포트가 그대로 드러났다"
  cause: "웹서버가 `/`를 붙인 주소를 만들 때 사용자가 접속한 주소가 아니라 자기 내부 이름을 썼다"
  solution: 도메인마다 설정을 추가한 1차 방법을 버리고, 공통 설정 세 줄로 바꿨다
  result: 개발 서버에서 내부 주소가 사라진 것을 확인하고, 운영 서버에도 적용했다
  role: 테스트 환경에서 재현, 원인 분석, 설정 가이드 작성, 현장 방문 지원
  tech: Oracle HTTP Server(OHS) 12c, Apache HTTP Server, L4, curl
---

## 1. 문제 상황

웹 서비스에서 내부 서버 정보가 밖으로 드러난다는 문의를 받았다. 주소 끝에 `/`가 있느냐 없느냐에 따라 결과가 달랐다.

```txt
요청:  https://www.example.com/app/error
이동:  http://web1.internal:8080/app/error/
```

사용자는 `https` 서비스 주소로 접속했는데, 웹서버는 내부 서버 이름과 포트가 적힌 `http` 주소로 가라고 답했다. 공격자에게 내부 구조를 알려 주는 셈이다.

웹서버는 OHS였다. Apache HTTP Server를 바탕으로 만든 Oracle의 웹서버라, 이 글의 내용은 Apache에도 해당한다. 글에 나오는 주소와 포트는 모두 예시 값으로 바꿨다.

## 2. 원인 분석

```mermaid
flowchart TD
    A["사용자<br>https로 접속"] --> B["L4<br>SSL을 풀고 http로 전달"]
    B --> C["웹서버<br>/를 붙인 주소를 새로 만듦"]
    C -->|"내부 이름과 포트, http"| D["사용자에게<br>내부 주소가 드러남"]
```

### 왜 이동시키나

실제로 있는 디렉토리를 끝에 `/` 없이 요청하면, Apache는 `/`를 붙인 주소로 다시 접속하게 한다(301). 페이지 안의 상대 경로가 깨지지 않게 하는 기본 동작이다. 오류가 아니었다. 문제는 **이동할 주소를 무엇으로 만드느냐**였다.

### 왜 내부 주소가 나오나

같은 설정으로 테스트 환경을 만들어 증상을 재현했다. 드러난 값마다 원인이 하나씩 있었다.

| 드러난 값 | 원인 |
|---|---|
| 내부 서버 이름 | `UseCanonicalName On`이라, 사용자가 접속한 주소 대신 설정 파일의 `ServerName`을 썼다 |
| 내부 포트 | `ServerName`에 내부 포트가 적혀 있었다 |
| `http` | 앞단의 L4(요청을 여러 서버로 나눠 주는 장비)가 SSL을 풀어 넘겨서, 웹서버는 `http`로 접속한 줄 알았다 |

### 하나만 고치면 될까

가장 먼저 떠오르는 방법은 사용자가 접속한 주소를 쓰도록 `UseCanonicalName`을 끄는 것이다. 테스트 환경에서 설정을 바꿔 가며 응답을 비교했다.

| 설정 | 이동하는 주소 | 남은 문제 |
|---|---|---|
| 기존 설정 | `http://web1.internal:8080/app/error/` | 이름, 포트, `http` |
| `UseCanonicalName`만 끔 | `http://www.example.com:8080/app/error/` | 포트, `http` |
| `ServerName`에 `https`만 추가 (포트 없음) | `https://www.example.com:8080/app/error/` | 포트 |
| `ServerName`에 `https`와 `443`을 모두 지정 | `https://www.example.com/app/error/` | 없음 |

세 번째 줄은 웹서버의 내부 포트로 직접 접속했을 때의 결과다. 하나만 고치면 나머지가 남았다. **이름, 포트, 프로토콜을 모두 맞춰야** 했다. Apache 공식 문서도 SSL을 앞단 장비가 처리하면 `ServerName`에 `https://`와 사용자가 접속하는 포트를 함께 적으라고 안내한다.[\[1\]](https://httpd.apache.org/docs/2.4/mod/core.html#servername)

## 3. 해결

### 1차: 도메인마다 VirtualHost 추가

서비스 도메인이 둘이어서, 도메인마다 VirtualHost(도메인별로 설정을 나누는 단위)를 만들고 각각 `ServerName`을 지정했다.

```txt
<VirtualHost *:8080>
    ServerName https://www.example.com:443
    UseCanonicalName On
    DocumentRoot "/web/docs"
    RewriteEngine on
    RewriteOptions Inherit
</VirtualHost>
# 두 번째 도메인도 같은 블록을 하나 더 추가
```

테스트 환경에서는 잘 됐다. OHS 두 버전과 Apache 2.2에서 결과가 같았다. 그런데 현장에서 두 가지 문제가 나왔다.

**웹서버가 기동되지 않았다.** 가이드를 적용한 뒤 기동에 실패했다는 연락을 받았다. 테스트 환경에서는 VirtualHost에 적힌 서버 이름을 IP로 바꾸지 못할 때 이 버전의 OHS가 비정상 종료했다. hosts 파일에 이름을 등록하자 정상 기동했다. 현장도 같은 원인일 것으로 추정했다.

**개발 서버와 운영 서버의 구조가 달랐다.** 현장에 가서 보니 운영은 L4가 SSL을 풀었지만, 개발은 웹서버가 SSL을 직접 처리하고 포트도 달랐다. 운영 포트에 맞춘 가이드는 개발 서버에서 미리 검증할 수 없었다.

설정 자체도 무거웠다. 도메인이 늘 때마다 블록을 추가해야 했다. 새 블록이 요청을 모두 받기 때문에 기존 기능도 다시 확인해야 했다. 실제로 테스트에서 `RewriteOptions Inherit` 한 줄을 빼니, 잘 되던 주소가 404로 바뀌었다.

### 2차: 공통 설정 세 줄

현장과 같은 버전의 테스트 환경에서 다시 검증해 방법을 바꿨다. VirtualHost를 추가하지 않고, 공통 설정 파일에서 세 줄만 고친다.

```txt
ServerName https://www.example.com:443
UseCanonicalName Off
UseCanonicalPhysicalPort Off
```

세 줄이 각각 드러난 값을 하나씩 맡는다.

- **`UseCanonicalName Off`**: 이름은 사용자가 접속한 주소를 쓴다. 도메인이 몇 개든 설정은 하나면 된다.
- **`ServerName`의 `https`와 `443`**: 프로토콜과 포트를 사용자가 접속하는 값으로 맞춘다.
- **`UseCanonicalPhysicalPort Off`**: 웹서버가 실제로 쓰는 내부 포트를 주소에 넣지 않는다. Apache의 기본값도 `Off`다.

| 비교 | 1차 | 2차 |
|---|---|---|
| 바꾸는 곳 | 도메인마다 블록 추가 | 공통 설정 세 줄 |
| 도메인이 늘면 | 블록 추가 | 그대로 |
| 개발 서버에서 검증 | 운영과 구조가 달라 어려움 | 같은 방식으로 가능 |

`DirectorySlash Off`로 이동 기능을 아예 끄는 방법도 있지만 쓰지 않았다. 상대 경로가 깨지고, 조건에 따라 디렉토리의 파일 목록이 노출될 수 있다고 공식 문서가 경고한다.[\[2\]](https://httpd.apache.org/docs/2.4/mod/mod_dir.html)

## 4. 결과

| 항목 | 적용 전 | 적용 후 |
|---|---|---|
| 이름 | 내부 서버 이름 | 사용자가 접속한 도메인 |
| 포트 | 내부 포트 | 드러나지 않음 |
| 프로토콜 | `http` | `https` |

테스트에서 개발과 운영 경로 모두 접속한 도메인 그대로 `/`만 붙어 이동했고, 기존 Rewrite와 다른 포트의 이동 기능에도 영향이 없었다. 개발 서버에 먼저 적용해 성공했고, 그다음 운영 서버에 적용했다. 운영 적용 뒤 문제가 있다는 연락은 없었다.

### 남은 조건

이 방법은 사용자가 보낸 주소(Host 헤더)를 그대로 쓴다. 그래서 두 가지를 함께 봐야 한다.

- L4가 Host 헤더를 바꾸지 않고 넘겨야 한다.
- Host 헤더는 요청하는 쪽이 바꿀 수 있는 값이다. 앞단에서 허용한 도메인만 받는지 확인하는 것이 안전하다.

## 5. 배운 점

- **테스트 환경은 버전뿐 아니라 구조도 같아야 한다.** 1차 방법은 세 가지 버전에서 성공했지만 현장에서는 막혔다. 다음에는 가이드를 보내기 전에 SSL을 어디서 푸는지, 개발과 운영의 포트가 같은지부터 확인한다.
- **동작하는 설정보다 적용하기 쉬운 설정이 낫다.** 바꾸는 곳이 적을수록 잘못될 곳도, 다시 확인할 곳도 줄어든다.
- **증상을 값 하나하나로 나눠 본다.** "내부 주소가 나온다"를 이름, 포트, 프로토콜로 나누자 각각의 원인과 설정이 보였다.

## 참고 자료

- [Apache HTTP Server 2.4: ServerName, UseCanonicalName, UseCanonicalPhysicalPort](https://httpd.apache.org/docs/2.4/mod/core.html#servername)
- [Apache HTTP Server 2.4: mod\_dir, DirectorySlash](https://httpd.apache.org/docs/2.4/mod/mod_dir.html)
