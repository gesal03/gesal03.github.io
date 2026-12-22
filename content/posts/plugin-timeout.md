---
title: "WebLogic Plug-in 타임아웃이 10초를 넘긴 이유"
description: "ConnectTimeoutSecs와 재시도 횟수의 관계를 장애 세 가지로 측정했다"
date: 2026-07-06
draft: false
area: WEB
products: [WebLogic, OHS]
cover: timer
summary_box:
  problem: "`ConnectTimeoutSecs`를 10초로 설정했는데 연결 지연 상황에서 22초를 기다렸다"
  cause: "실험에서 `ConnectTimeoutSecs`는 전체 시간을 끊지 않고 재시도 횟수를 정하는 값으로 동작했다"
  method: 서버 종료, 연결 지연, 응답 없음을 재현하고 로그로 시간을 측정했다
  result: 총 대기 시간을 계산하는 식을 만들고, 세 가지 설정에서 실측값과 일치하는 것을 확인했다
  role: 실습 환경에서 장애 재현, 측정, 결과 정리
  tech: Oracle HTTP Server 12c, WebLogic Server 12c, iptables, Linux 시그널
---

## 1. 궁금했던 점

WebLogic Plug-in은 웹서버 안에서 요청을 WebLogic 서버로 전달하는 모듈이다. 서버 한 대에 장애가 나면 다른 서버로 요청을 넘긴다. 이를 Failover라고 한다.

Failover까지 걸리는 시간은 네 가지 설정이 정한다.

| 설정 | 의미 | 기본값 |
| --- | --- | --- |
| `WLSocketTimeoutSecs` | 연결 한 번을 기다리는 시간 | 2초 |
| `ConnectRetrySecs` | 연결 실패 후 재시도까지의 간격 | 2초 |
| `ConnectTimeoutSecs` | 연결을 시도하는 최대 시간 | 10초 |
| `WLIOTimeoutSecs` | 연결 후 응답을 기다리는 시간 | 120초 |

공식 문서는 `ConnectTimeoutSecs`를 연결을 시도하는 최대 시간이라고 설명한다.[\[1\]](https://docs.oracle.com/en/middleware/fusion-middleware/web-tier/14.1.2/develop-plugin/plugin_params.html) **10초로 설정하면 정말 10초 안에 끝나는지** 측정했다.

## 2. 실험 방법

웹서버 한 대와 WebLogic 서버 두 대로 세 가지 장애를 재현했다.

| 장애 | 재현 방법 | 실제 상황 |
| --- | --- | --- |
| 서버 종료 | 두 서버를 모두 내림 | 프로세스 종료 |
| 연결 지연 | iptables로 SYN 패킷 차단 | 방화벽 차단, 네트워크 단절 |
| 응답 없음 | `kill -19`로 프로세스 정지 | 연결은 되지만 응답이 없음 |

```bash
# 연결 요청(SYN) 차단
# 해제할 때는 -A를 -D로 변경
sudo iptables -A INPUT -p tcp \
  --dport 7002 --syn -j DROP

# 프로세스 정지. 재개할 때는 kill -18
kill -19 <PID>
```

측정하기 전에 예상 시간을 계산하고 결과와 비교했다.

## 3. 측정 결과

기본 설정에서도 장애 유형에 따라 대기 시간이 달랐다.

```mermaid
flowchart TD
    A["서버에 연결"] -->|"연결 거절"| B["재시도 간격만 누적<br>10초"]
    A -->|"연결 응답 없음"| C["연결 대기 + 재시도 간격<br>22초"]
    A -->|"연결 성공"| D["응답 대기"]
    D -->|"응답 없음"| E["WLIOTimeoutSecs × 시도 횟수"]
```

### 서버 종료: 예상 22초, 실측 10초

기본값으로는 6번 시도하고, 시도마다 2초를 기다리고, 사이마다 2초를 쉬어 22초로 예상했다. **실제로는 10초였다.**

종료된 서버는 연결을 즉시 거절한다. `WLSocketTimeoutSecs`만큼 기다릴 일이 없어서 재시도 간격 2초만 다섯 번 누적됐다.

연결 대기 시간까지 확인하려면 거절이 아니라 **응답이 없는 상황**이 필요했다. 그래서 서버는 켜 두고 SYN 패킷을 차단했다.

### 연결 지연: 10초로 설정했지만 22초

이번에는 예상대로 22초였다. 설정을 바꿔 두 번 더 측정했다.

| Socket / Retry / Connect | 시도 횟수 | 계산 | 실측 |
| --- | --- | --- | --- |
| 2초 / 2초 / 10초 | 6번 | 22초 | **22초** |
| 4초 / 2초 / 10초 | 6번 | 34초 | **34초** |
| 1초 / 4초 / 8초 | 3번 | 11초 | **11초** |

세 번 모두 `ConnectTimeoutSecs`보다 오래 걸렸다. 실험 결과로 보면 이 값은 전체 시간의 상한이 아니라 **시도 횟수를 정하는 값**에 가까웠다.

```txt
시도 횟수
  = ConnectTimeoutSecs ÷ ConnectRetrySecs
  + 1

총 대기 시간
  = 시도 횟수 × WLSocketTimeoutSecs
  + (시도 횟수 - 1) × ConnectRetrySecs
```

이 식은 공식 문서에 있는 것이 아니라 측정 결과로 정리한 것이다.

### 응답 없음: 시도 횟수만큼 반복

두 서버를 모두 정지하고 `WLIOTimeoutSecs`를 33초로 설정했다.

| Retry / Connect | 결과 |
| --- | --- |
| 2초 / 10초 | 33초씩 6번 시도 |
| 4초 / 8초 | 33초씩 3번 시도 |

**응답을 기다리는 단계에서도 연결 설정이 시도 횟수를 정했다.** 연결 실패와 달리 재시도 간격은 없었다.

### Idempotent: 응답이 늦을 때의 Failover

`Idempotent`는 응답을 기다리다 실패한 요청을 다른 서버로 다시 보낼지 정하는 설정이다. 15초가 걸리는 페이지에 `WLIOTimeoutSecs`를 10초로 두고 비교했다.

| Idempotent | 결과 |
| --- | --- |
| ON | 10초 뒤 다른 서버로 Failover |
| OFF | Failover 없이 오류로 종료 |

OFF로 설정하면 같은 요청이 두 번 처리되는 것을 막을 수 있지만, 장애가 났을 때 다른 서버가 대신 처리하지 못한다.

이 실험은 12c에서 했다. 14.1.2부터는 응답 시간 초과의 재시도를 `WLRetryOnTimeout`이 정한다.[\[1\]](https://docs.oracle.com/en/middleware/fusion-middleware/web-tier/14.1.2/develop-plugin/plugin_params.html)

## 4. 결과를 어떻게 쓸까

기본값에서 두 서버가 모두 응답하지 않으면 120초씩 6번, **최대 12분**을 기다린다는 계산이 나온다. 직접 측정한 값은 아니고 실험에서 확인한 규칙으로 계산한 값이다.

- **대기 시간**: 설정값 하나가 아니라 시도 횟수까지 곱해서 계산한다.
- **`WLIOTimeoutSecs`**: 가장 오래 걸리는 정상 요청보다 길게 설정한다. 짧으면 정상 요청도 장애로 처리된다.
- **장애 테스트**: 서버 종료뿐 아니라 연결 지연과 응답 없음도 함께 확인한다.

## 5. 배운 점

**서버를 내려 보는 것만으로는 Failover 시간을 검증할 수 없다. 서버가 종료된 경우가 오히려 가장 빨리 끝나는 장애이기 때문이다.**

같은 기본 설정에서 서버 종료는 10초, 연결 지연은 22초였다. 응답 없음은 `WLIOTimeoutSecs`가 시도 횟수만큼 반복되므로 훨씬 길어진다.

타임아웃을 정할 때는 설정값을 하나씩 보지 않고, 장애 유형마다 사용자가 기다리는 최대 시간을 계산한 뒤 거꾸로 설정값을 정하려 한다.

## 참고 자료

- [Oracle: WebLogic Server Proxy Plug-in 파라미터 (14.1.2)](https://docs.oracle.com/en/middleware/fusion-middleware/web-tier/14.1.2/develop-plugin/plugin_params.html)
