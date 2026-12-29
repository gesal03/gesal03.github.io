---
title: "OHS 업그레이드 후 HTTPS 호출이 실패한 이유"
description: "SSLProtocol ALL이 허용하는 TLS 버전이 12.2.1.2와 12.2.1.4에서 다르다는 것을 재현하고, 양쪽의 해결 방법을 비교했다"
date: 2026-12-23
draft: false
review: true
area: WEB
products: [OHS, WebLogic]
cover: narrow
summary_box:
  problem: "Oracle HTTP Server(OHS)를 12.2.1.2에서 12.2.1.4로 올린 뒤 WebLogic에서 보내는 HTTPS 호출이 실패했다"
  cause: "재현 환경에서 확인한 원인은 TLS 버전 불일치다. 같은 `SSLProtocol ALL`이 12.2.1.4에서는 TLS 1.2만 허용한다"
  solution: "호출하는 쪽을 TLS 1.2로 올리거나, OHS에서 TLS 1.0을 명시적으로 허용한다"
  result: "재현 환경에서 두 방법 모두 호출에 성공했다"
  role: "두 버전의 재현 환경 구성, TLS 버전별 호출 비교"
  tech: "Oracle HTTP Server(OHS), WebLogic Server, OpenSSL"
---

## 1. 문제 상황

OHS는 Apache HTTP Server를 기반으로 만든 Oracle의 웹서버다. 이 웹서버를 마이너 업그레이드한 뒤, WebLogic에서 OHS로 보내는 HTTPS 호출이 실패했다. 업그레이드 전에는 정상이던 호출이다.

제조사 기술 지원에서는 TLS 버전이 맞지 않을 가능성을 답변으로 받았다. 이 가능성이 맞는지 확인하려고 두 버전을 나란히 설치해 비교했다.

## 2. 원인 분석

### 같은 설정, 다른 결과

두 OHS에 같은 값을 설정했다.

```txt
SSLProtocol ALL
```

먼저 WebLogic을 빼고 OpenSSL로 TLS 버전을 하나씩 지정해 접속했다.

```bash
openssl s_client -connect <host>:<port> -tls1
openssl s_client -connect <host>:<port> -tls1_2
```

| 접속 | OHS 12.2.1.2 | OHS 12.2.1.4 |
| --- | --- | --- |
| TLS 1.0 | 성공 | **실패** |
| TLS 1.2 | 성공 | 성공 |

WebLogic 12.1.3에 TLS 버전을 지정한 JSP를 배포해 호출해도 결과가 같았다. TLS 1.0으로 12.2.1.4를 호출하면 아래 에러가 발생했다.

```txt
javax.net.ssl.SSLHandshakeException:
Remote host closed connection during handshake
```

### ALL의 의미가 바뀌었다

두 버전의 공식 문서를 비교하면 이유가 나온다.[\[1\]](https://docs.oracle.com/middleware/12212/webtier/administer-ohs/directives.htm)[\[2\]](https://docs.oracle.com/en/middleware/fusion-middleware/web-tier/12.2.1.4/administer-ohs/ohs-module-directives.html)

| 버전 | `ALL`이 허용하는 버전 |
| --- | --- |
| 12.2.1.2 | TLS 1.0, 1.1, 1.2 |
| 12.2.1.4 | TLS 1.2 |

```mermaid
flowchart TD
    A["WebLogic 12.1.3"] -->|"TLS 1.0"| B["OHS 12.2.1.2<br/>SSLProtocol ALL"]
    A -->|"TLS 1.0"| C["OHS 12.2.1.4<br/>SSLProtocol ALL"]
    B --> D["연결 성공"]
    C --> E["연결 거절"]
```

설정 파일은 한 글자도 달라지지 않았지만, 허용하는 TLS 버전은 줄었다.

## 3. 해결

| 방법 | 변경할 곳 | 재기동 | 특징 |
| --- | --- | --- | --- |
| A. TLS 1.2로 호출 | WebLogic | WebLogic | 근본적인 방법 |
| B. TLS 1.0 허용 | OHS | OHS | 보안 수준이 낮아지는 임시 방법 |

**방법 A**는 호출하는 방식에 따라 변경할 곳이 다르다. 애플리케이션이 TLS 버전을 직접 지정하면 코드를 바꿔야 한다. WebLogic의 기본 방식으로 호출하면 기동 옵션을 추가한다.

```txt
-Dweblogic.security.SSL.minimumProtocolVersion=TLSv1.2
```

**방법 B**는 `ALL` 대신 허용할 버전을 직접 적는다.

```txt
SSLProtocol +TLSv1 +TLSv1.1 +TLSv1.2
```

TLS 1.0과 1.1은 표준에서 사용 중단된 버전이다.[\[3\]](https://datatracker.ietf.org/doc/html/rfc8996) 호출하는 쪽을 바로 바꿀 수 없을 때 쓰는 임시 방법이다.

## 4. 결과

| 호출 조건 | OHS 12.2.1.2 | OHS 12.2.1.4 |
| --- | --- | --- |
| TLS 1.0 | 성공 | 실패 |
| TLS 1.2 (방법 A) | 성공 | 성공 |
| TLS 1.0 (방법 B 적용 후) | 성공 | 성공 |

이 결과는 재현 환경에서 확인한 것이다. 방법 A의 성공은 TLS 1.2를 코드에서 지정한 호출의 결과다. 기동 옵션은 TLS 1.2로 협상되는 것까지 확인했고, 테스트 인증서를 등록하지 않아 그 뒤의 인증서 검증은 통과하지 못했다.

실제 서버의 호출이 TLS 1.0인지는 아직 확인하지 못했다.

## 5. 배운 점

**업그레이드 전후에 설정 파일이 같아도 동작이 같다고 볼 수 없다.**

`ALL`처럼 범위를 뜻하는 값은 버전마다 가리키는 대상이 달라질 수 있다. 설정 파일을 비교하는 것만으로는 이 차이가 보이지 않는다. 업그레이드할 때는 이런 값의 의미가 바뀌었는지 문서에서 확인하고, 허용할 버전을 직접 적는 방법도 고려하려 한다.

## 참고 자료

- [Oracle HTTP Server 12.2.1.2: SSLProtocol](https://docs.oracle.com/middleware/12212/webtier/administer-ohs/directives.htm)
- [Oracle HTTP Server 12.2.1.4: SSLProtocol](https://docs.oracle.com/en/middleware/fusion-middleware/web-tier/12.2.1.4/administer-ohs/ohs-module-directives.html)
- [WebLogic Server 12.1.3: SSL 버전 지정](https://docs.oracle.com/middleware/1213/wls/SECMG/ssl_version.htm)
- [RFC 8996: Deprecating TLS 1.0 and TLS 1.1](https://datatracker.ietf.org/doc/html/rfc8996)
