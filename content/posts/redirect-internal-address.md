---
title: "Apache 리다이렉트에 내부 서버 주소가 노출된 이유"
description: "UseCanonicalName과 ServerName 설정이 만든 내부 주소 노출을 공통 설정 세 줄로 해결했다"
date: 2026-12-11
draft: false
area: WEB
products: [Apache, OHS]
cover: shutter
summary_box:
  problem: "Trailing Slash 리다이렉트 응답의 `Location` 헤더에 내부 서버 이름과 포트가 노출됐다"
  cause: "`UseCanonicalName On` 설정 때문에 웹서버가 `ServerName`에 적힌 내부 주소로 리다이렉트 URL을 만들었다"
  solution: "`ServerName`, `UseCanonicalName`, `UseCanonicalPhysicalPort` 세 줄을 수정했다"
  result: 개발 서버에서 내부 주소가 사라진 것을 확인하고, 운영 서버에도 적용했다
  role: 증상 재현, 원인 분석, 설정 가이드 작성, 현장 방문 지원
  tech: Oracle HTTP Server(OHS) 12c, Apache HTTP Server, L4, curl
---

## 1. 문제 상황

웹 서비스의 응답에 내부 서버 정보가 노출된다는 문의를 받았다. 디렉토리 URL을 끝의 `/` 없이 요청할 때만 나타났다.

```txt
요청
https://www.example.com/app/error

응답의 Location
http://web1.internal:8080/app/error/
```

사용자는 `https` 서비스 도메인으로 접속했는데, 웹서버는 세 가지가 다른 주소로 리다이렉트했다.

- **호스트 이름**: 내부 서버 이름
- **포트**: 내부 포트
- **프로토콜**: `http`

웹서버는 Apache HTTP Server를 기반으로 만든 OHS였다. 이 글의 설정은 모두 Apache의 설정이다. 주소, 포트, 경로는 예시 값으로 바꿨다.

## 2. 원인 분석

### 리다이렉트 자체는 정상 동작이다

디렉토리를 끝의 `/` 없이 요청하면 Apache의 `mod_dir` 모듈이 `/`를 붙인 URL로 301 응답을 보낸다. 공식 문서는 이 동작을 **Trailing Slash 리다이렉트**라고 부른다.[\[1\]](https://httpd.apache.org/docs/2.4/mod/mod_dir.html) 페이지 안의 상대 경로가 깨지지 않게 하는 기본 기능이다.

문제는 리다이렉트가 아니라, **리다이렉트할 URL을 어떤 값으로 만드느냐**였다.

```mermaid
flowchart TD
    A["사용자<br>https://www.example.com"] --> B["L4<br>SSL을 풀고 http로 전달"]
    B --> C["웹서버<br>ServerName으로 URL 생성"]
    C --> D["Location 헤더에<br>내부 주소 노출"]
```

### 노출된 값마다 원인이 달랐다

같은 설정으로 테스트 환경을 만들어 증상을 재현했다.

| 노출된 값 | 원인 |
| --- | --- |
| 내부 서버 이름 | `UseCanonicalName On`이라 요청의 Host 대신 `ServerName` 값을 사용 |
| 내부 포트 | `ServerName`에 내부 포트가 적혀 있음 |
| `http` | L4가 SSL을 풀어서 넘기므로 웹서버는 `http` 요청으로 인식 |

L4는 요청을 여러 서버로 나눠 주는 앞단 장비다.

### 설정 하나로는 해결되지 않았다

설정을 하나씩 바꾸며 `Location` 값을 비교했다.

| 설정 | Location | 남은 문제 |
| --- | --- | --- |
| 기존 설정 | `http://web1.internal:8080/...` | 이름, 포트, 프로토콜 |
| `UseCanonicalName Off`만 적용 | `http://www.example.com:8080/...` | 포트, 프로토콜 |
| `ServerName`에 `https`만 추가 | `https://www.example.com:8080/...` | 포트 |
| `ServerName`에 `https`와 `443` 지정 | `https://www.example.com/...` | 없음 |
{.stack}

세 번째는 웹서버의 내부 포트로 직접 요청한 결과다.

이름을 바로잡아도 포트와 프로토콜이 남았다. **세 값을 모두 맞춰야** 했다. Apache 공식 문서도 앞단 장비가 SSL을 처리하면 `ServerName`에 `https://`와 사용자가 접속하는 포트를 함께 적으라고 안내한다.[\[2\]](https://httpd.apache.org/docs/2.4/mod/core.html#servername)

## 3. 해결

### 1차: 도메인마다 VirtualHost 추가

서비스 도메인이 두 개여서 도메인마다 VirtualHost(도메인별로 설정을 나누는 단위)를 만들고 `ServerName`을 지정했다.

```txt
<VirtualHost *:8080>
  ServerName https://www.example.com:443
  UseCanonicalName On
  DocumentRoot "/web/docs"
  RewriteEngine on
  RewriteOptions Inherit
</VirtualHost>
```

OHS 두 버전과 Apache 2.2로 만든 테스트 환경에서는 모두 성공했다. 하지만 현장에서는 두 가지 문제가 있었다.

**웹서버 기동 실패**

- 가이드를 적용한 뒤 웹서버가 기동되지 않는다는 연락을 받았다.
- 테스트 환경에서는 VirtualHost의 서버 이름을 IP로 변환하지 못하면 OHS가 비정상 종료했다. hosts 파일에 이름을 등록하자 정상 기동했다.
- 현장도 같은 원인으로 추정했다.

**개발과 운영의 구조 차이**

- 운영은 L4가 SSL을 처리했다.
- 개발은 웹서버가 SSL을 직접 처리했고 포트도 달랐다.
- 그래서 운영에 맞춘 가이드를 개발에서 먼저 검증할 수 없었다.

### 2차: 공통 설정 세 줄로 변경

VirtualHost를 추가하지 않고 공통 설정만 고치는 방법으로 바꿨다. 현장과 같은 버전의 테스트 환경에서 다시 검증했다.

```txt
ServerName https://www.example.com:443
UseCanonicalName Off
UseCanonicalPhysicalPort Off
```

| 설정 | 역할 |
| --- | --- |
| `ServerName` | 프로토콜과 포트를 사용자가 접속하는 값으로 지정 |
| `UseCanonicalName Off` | 요청의 Host에 있는 도메인을 사용 |
| `UseCanonicalPhysicalPort Off` | 웹서버의 실제 내부 포트를 URL에 넣지 않음 |

2차 방법은 도메인 수나 개발과 운영의 구조 차이에 영향을 덜 받는다.

| 비교 | 1차 | 2차 |
| --- | --- | --- |
| 수정 범위 | 도메인마다 블록 추가 | 공통 설정 세 줄 |
| 도메인이 늘어나면 | 블록을 또 추가 | 그대로 사용 |
| 개발에서 먼저 검증 | 어려움 | 가능 |

### DirectorySlash Off를 쓰지 않은 이유

`DirectorySlash Off`로 리다이렉트를 끄는 방법도 있다. 하지만 상대 경로가 깨질 수 있고, 조건에 따라 디렉토리의 파일 목록이 노출될 수 있다고 공식 문서가 경고한다.[\[1\]](https://httpd.apache.org/docs/2.4/mod/mod_dir.html)

## 4. 결과

| 항목 | 적용 전 | 적용 후 |
| --- | --- | --- |
| 호스트 이름 | 내부 서버 이름 | 사용자가 접속한 도메인 |
| 포트 | 내부 포트 노출 | 노출되지 않음 |
| 프로토콜 | `http` | `https` |

- **테스트 환경**: 개발과 운영 두 구조에서 모두 정상 동작했다. 기존 Rewrite 설정에도 영향이 없었다.
- **개발 서버**: 먼저 적용해 성공했다.
- **운영 서버**: 이어서 적용했고, 이후 문제가 있다는 연락은 없었다.

### 적용할 때 확인할 점

`UseCanonicalName Off`는 요청의 Host 헤더를 그대로 사용한다. 그래서 두 가지를 확인해야 한다.

- L4가 Host 헤더를 바꾸지 않고 전달하는가
- 앞단에서 허용한 도메인의 요청만 받는가 (Host 헤더는 요청하는 쪽이 바꿀 수 있다)

## 5. 배운 점

**테스트 환경과 운영 환경은 다를 수 있다. 그래서 환경이 달라도 보편적으로 적용할 수 있는 방법을 고민해야 한다.**

1차 방법은 특정 포트와 도메인에 맞춘 설정이라, 구조가 다른 개발 서버에서는 검증조차 할 수 없었다. 2차 방법은 요청에 담긴 도메인을 사용하므로 개발과 운영에 같은 방식으로 적용할 수 있었다.

이제 해결 방법을 고를 때는 "테스트에서 동작하는가"와 함께 "구조가 다른 환경에도 그대로 적용할 수 있는가"를 기준으로 삼으려 한다.

## 참고 자료

- [Apache HTTP Server 2.4: mod\_dir (Trailing Slash 리다이렉트, DirectorySlash)](https://httpd.apache.org/docs/2.4/mod/mod_dir.html)
- [Apache HTTP Server 2.4: ServerName, UseCanonicalName, UseCanonicalPhysicalPort](https://httpd.apache.org/docs/2.4/mod/core.html#servername)
