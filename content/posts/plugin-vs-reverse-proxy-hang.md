---
title: "서버가 멈췄을 때 WebLogic Plug-in과 Reverse Proxy의 차이"
description: "Hang 상태의 서버를 두 방식이 어떻게 처리하는지 비교하고, failontimeout 설정으로 달라지는 점을 측정했다"
date: 2026-12-22
draft: false
review: true
area: WEB
products: [WebLogic, OHS]
cover: detour
summary_box:
  problem: "WebLogic 앞단에 Plug-in 대신 Reverse Proxy를 쓰면 장애 때 무엇이 달라지는지 확인이 필요했다"
  method: "같은 애플리케이션을 두 경로로 호출하면서 서버를 멈추거나 종료했다"
  result: "Plug-in은 멈춘 서버를 제외했지만 Reverse Proxy는 기본 설정에서 계속 요청을 보냈다. `failontimeout=On`을 추가하면 Reverse Proxy도 제외한다"
  role: "테스트 환경 구성, 장애 재현, 결과 비교"
  tech: "WebLogic Server, Oracle HTTP Server(OHS), mod_wl_ohs, mod_proxy_balancer, Docker"
---

## 1. 궁금했던 점

웹서버에서 WebLogic으로 요청을 전달하는 방법은 두 가지다.

| 방법 | 설명 |
| --- | --- |
| Plug-in | WebLogic 전용 모듈. 클러스터의 서버 목록과 세션 위치를 안다 |
| Reverse Proxy | 일반 HTTP 전달. 뒷단이 WebLogic인지 알지 못한다 |

평소에는 둘 다 요청을 잘 전달한다. 그래서 **서버에 장애가 났을 때**를 비교했다.

## 2. 실험 방법

OHS 한 대에 두 경로를 만들고, 같은 WebLogic 서버 두 대(M1, M2)로 연결했다. 응답 대기 시간은 두 경로 모두 10초로 설정했다.

```mermaid
flowchart TD
    A["요청"] --> B["OHS"]
    B -->|"/wl"| C["Plug-in"]
    B -->|"/px"| D["Reverse Proxy"]
    C --> E["WebLogic M1, M2"]
    D --> E
```

| 장애 | 재현 방법 | 특징 |
| --- | --- | --- |
| 서버 종료 | `kill -9` | 연결이 바로 거절됨 |
| 서버 멈춤(Hang) | `kill -19` | 연결은 되지만 응답이 없음 |

## 3. 측정 결과

| 상황 | Reverse Proxy | Plug-in |
| --- | --- | --- |
| 서버 종료 | 503이 한 번 발생한 뒤 전환 | 0.9초 안에 전환, 에러 없음 |
| Hang 직후 | 10초 뒤 502 | 30초 뒤 다른 서버로 전환, 200 |
| Hang 이후 | **두 번 중 한 번 502** | 멈춘 서버를 제외, 정상 응답 |
| 서버 재기동 후 | 늦게 인식 | 바로 반영 |

서버가 종료된 경우에는 두 방식 모두 전환됐다. 차이는 Hang에서 크게 나타났다. Reverse Proxy는 멈춘 서버에 계속 요청을 보냈고, 그 요청은 매번 10초를 기다린 뒤 실패했다.

Plug-in은 응답 대기 시간을 10초로 설정했는데 전환까지 30초가 걸렸다. 이유는 확인하지 못했다. Plug-in의 대기 시간이 설정값보다 길어질 수 있다는 것은 [WebLogic Plug-in 타임아웃이 10초를 넘긴 이유](/posts/plugin-timeout/)에서 다뤘다.

## 4. Reverse Proxy는 정말 제외하지 못할까

여기까지만 보면 "Reverse Proxy는 멈춘 서버를 제외하지 못한다"고 결론 내리기 쉽다. 하지만 Apache 공식 문서에는 관련 설정이 있다.[\[1\]](https://httpd.apache.org/docs/2.4/mod/mod_proxy.html#proxypass)

| 설정 | 동작 | 기본값 |
| --- | --- | --- |
| `failontimeout` | 응답 시간이 초과된 서버를 장애로 표시 | Off |
| `retry` | 장애로 표시한 서버를 다시 시도할 때까지의 시간 | 60초 |

연결에 실패한 서버는 제외하지만, **연결된 뒤 응답이 없는 서버는 기본값에서 장애로 보지 않는다.**

```txt
ProxyPass / balancer://cluster/ failontimeout=On
```

아래 두 표는 OHS와 WebLogic이 아니라, Docker의 Apache 2.4 컨테이너에서 측정한 값이다. 먼저 뒷단 서버 두 대 중 한 대를 멈춘 뒤 보낸 요청 6번의 결과다.

| 요청 | 기본 설정 | failontimeout=On |
| --- | --- | --- |
| 1번 | 502 (10초) | 502 (10초) |
| 2번 | 200 | 200 |
| 3번 | **502 (10초)** | 200 |
| 4번 | 200 | 200 |
| 5번 | **502 (10초)** | 200 |
| 6번 | 200 | 200 |

재기동한 서버를 다시 쓰기까지 걸리는 시간은 `retry`에 따라 달라졌다.

| retry | 재기동한 서버가 다시 응답하기까지 |
| --- | --- |
| 60초 (기본값) | 62초 |
| 5초 | 6초 |

### 그래도 남는 차이

- **첫 요청**: `failontimeout`을 켜도 멈춘 서버로 간 첫 요청은 502로 끝난다. Plug-in은 그 요청을 다른 서버로 다시 보내 200으로 응답했다.
- **세션**: Plug-in은 세션의 복제본이 있는 서버를 알고 그쪽으로 전환한다. Reverse Proxy는 이 정보를 알지 못한다.

`failontimeout`은 정상이지만 느린 요청도 장애로 판단할 수 있다. `ProxyTimeout`은 가장 오래 걸리는 정상 요청보다 길게 설정해야 한다.

## 5. 배운 점

**기본 설정으로 얻은 결과를 그 방식의 한계로 결론 내리면 안 된다.**

첫 테스트만 보면 Reverse Proxy는 Hang에 대응하지 못하는 방식이었다. 관련 설정까지 바꿔 보면, 실제 한계는 "제외하지 못한다"가 아니라 "첫 요청을 살리지 못한다"에 가깝다.

두 방식을 비교할 때는 각각의 관련 설정을 확인하고, 같은 조건으로 맞춘 뒤에도 남는 차이를 결론으로 삼으려 한다.

## 참고 자료

- [Apache HTTP Server 2.4: ProxyPass (failontimeout, retry)](https://httpd.apache.org/docs/2.4/mod/mod_proxy.html#proxypass)
- [Oracle: WebLogic Server Proxy Plug-in 파라미터 (14.1.2)](https://docs.oracle.com/en/middleware/fusion-middleware/web-tier/14.1.2/develop-plugin/plugin_params.html)
