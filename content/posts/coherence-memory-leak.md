---
title: "Full GC 후에도 메모리가 줄지 않은 이유"
description: "GC 로그와 dump로 Coherence MapEvent 객체 누수를 찾아 패치했다"
date: 2026-09-15
draft: false
area: WAS
products: [WebLogic, Coherence]
cover: leak
summary_box:
  problem: Full GC 후에도 Heap이 회수되지 않아 서버를 재기동해야 했다. 회수율 72.4% → 0.4%
  cause: "처리가 끝난 Coherence `MapEvent` 객체 443,611개가 해제되지 않았다. Coherence의 알려진 버그로 판단했다"
  solution: 버그가 수정된 버전 이후인 Coherence 12.1.3.0.8로 패치했다
  result: 운영 서버에 패치를 적용했고, 이후 모니터링에서 메모리 누수가 나타나지 않았다
  role: 장애 지원, GC 로그와 dump를 이용한 원인 분석
  tech: WebLogic 12.1.3, Coherence, IBM JDK 1.7, AIX, GC 로그, Heap Dump, Thread Dump
---

## 1. 문제 상황

WebLogic 엔진을 새로 설치한 것으로 교체한 뒤 Heap 사용량이 계속 증가했다. 운영 담당자가 서버를 재기동하면 잠시 내려갔다가 다시 증가했다.

- **Heap 크기**: 2GB 고정
- **세션 저장**: 서버 한 대가 종료돼도 로그인이 유지되도록 Coherence에 저장
- **바뀐 것**: 엔진 교체 외에는 없음

Coherence는 여러 서버의 메모리에 데이터를 나눠 저장하는 Oracle의 분산 캐시다. Full GC는 Heap 전체에서 사용하지 않는 객체를 정리하는 작업이다. Full GC 후에도 사용량이 줄지 않는다면 **어딘가에서 계속 참조하는 객체**가 쌓이고 있다는 뜻이다.

## 2. 원인 분석

네 단계로 범위를 좁혔다.

```mermaid
flowchart TD
    A["GC 로그<br>메모리 누수인가?"] -->|"회수율 0.4%, 재기동해도 반복"| B["Heap Dump<br>무엇이 쌓였나?"]
    B -->|"MapEvent 44만 개"| C["Thread Dump<br>왜 쌓였나?"]
    C -->|"처리 스레드는 대기 중"| D["릴리스 노트<br>알려진 버그인가?"]
    D -->|"12.1.3.0.3에서 수정"| E["Coherence 버그로 판단"]
```

### GC 로그: 메모리 누수인지 확인

오래 살아남은 객체가 모이는 tenure 영역을 구간별로 비교했다.

| 구간 | Full GC 간격 | Full GC 직후 사용량 | 회수율 |
| --- | --- | --- | --- |
| 평소 (약 8일) | 평균 2.1시간 | 425\~589MB | 기록 없음 |
| 장애 구간 시작 | 기록 없음 | 423.5MB | 72.4% |
| 재기동 직전 (약 3일 뒤) | 평균 15.9분 | 1,529.4MB | **0.4%** |
| 재기동 후 (약 6시간) | 평균 23.6분 | 645.1MB | 18.4% |
{.stack}

- 재기동 직전에는 Full GC가 평소보다 약 8배 자주 발생했지만 거의 회수하지 못했다.
- 재기동 후 몇 시간 만에 같은 패턴이 다시 시작됐다.

재기동은 해결책이 아니라 시간을 버는 조치였다.

### Heap Dump: 쌓인 객체 확인

재기동 후 약 6시간이 지난 시점의 Heap Dump를 분석했다.

| 항목 | 크기 | 비중 |
| --- | --- | --- |
| 애플리케이션 라이브러리의 static HashMap 2개 | 260.1MB | 35.45% |
| Coherence `PartitionedCache` | 237.1MB | 32.32% |
| `java.lang.Class` (31,666개) | 107.1MB | 14.55% |

가장 큰 항목은 HashMap이었다. 하지만 static HashMap은 데이터를 계속 보관하려고 쓰는 경우도 많아서, 크기만으로 누수라고 할 수 없다.

반면 Coherence 안에는 `PartitionedCache$MapEvent` 객체가 **443,611개** 남아 있었다. 세션이 생성되거나 변경됐다고 알리는 이벤트로, 전달이 끝나면 해제돼야 하는 객체다.

참조 경로도 처리를 기다리는 대기열(Queue)이 아니라 Coherence의 내부 저장 구조였다.

```txt
PartitionedCache
  → SparseArray
  → SparseArray$ObjectNode
  → MapEvent
```

다만 Heap Dump 한 개로는 무엇이 계속 증가하는지 알 수 없다. 이 단계에서는 HashMap을 완전히 제외하지 않았다.

### Thread Dump: 쌓인 이유 확인

이벤트가 쌓이는 이유는 두 가지로 볼 수 있다.

| 가능성 | 의미 | 대응 |
| --- | --- | --- |
| 처리 지연 | 스레드가 느리거나 멈춰 이벤트가 밀림 | 부하와 스레드 점검 |
| 해제 실패 | 처리는 끝났지만 객체가 남음 | 누수 원인 수정 |

약 2분 동안 세 번 수집한 Thread Dump로 구분했다.

- 이벤트를 전달하는 `EventDispatcher` 스레드는 세 번 모두 대기 중이었다. 밀린 일이 없다는 뜻이다.
- Deadlock이나 Lock 경합은 없었다.
- 요청을 처리하는 스레드도 다수가 대기 상태였다.

밀린 이벤트는 없는데 객체는 44만 개가 남아 있었다. **처리 지연이 아니라 해제 실패**였다.

### 릴리스 노트: 알려진 버그인지 확인

사용 중인 12.1.3.0.0 이후의 수정 내역에서 메모리 누수 항목을 비교했다.[\[1\]](https://docs.oracle.com/middleware/1213/coherence/release-notes/technotes.htm)

| 수정 버전 | 내용 |
| --- | --- |
| 12.1.3.0.1 | 캐시를 release할 때의 누수 |
| 12.1.3.0.2 | 변경이 잦은 near cache의 느린 누수 |
| **12.1.3.0.3** | **프로세스 내부 이벤트를 받는 map listener의 느린 누수** |
| 12.1.3.0.4 | ContinuousQueryCache 등의 누수 |

12.1.3.0.3에서 수정된 Bug 21220836이 증상과 가장 잘 맞았다. 릴리스 노트에 `MapEvent`라는 이름은 나오지 않으므로, 최종 확인은 패치 후의 결과로 해야 했다.

## 3. 해결

수정 버전인 12.1.3.0.3 이후에 나온 **Coherence 12.1.3.0.8**을 적용했다.

1. 원복할 수 있도록 엔진 전체를 백업했다.
2. 기존 패치와 충돌하는지 확인했다.
3. 서버를 내리고 패치한 뒤 Coherence 버전을 확인했다.

## 4. 결과

운영 서버까지 패치 적용을 마쳤고, 이후 모니터링에서 메모리 누수가 나타나지 않았다. 원인을 Coherence 버그로 본 판단과 맞는 결과였다.

## 5. 배운 점

**Heap Dump에서 가장 큰 객체가 누수의 원인이라고 볼 수는 없다. 이미 해제됐어야 하는 객체인지를 따져야 한다.**

이번에도 크기로는 애플리케이션의 HashMap이 1위였다. 원인을 좁힌 근거는 크기가 아니라 `MapEvent`의 수명과, 처리 스레드가 쉬고 있다는 Thread Dump였다.

부족한 점도 있었다. Heap Dump가 한 개뿐이라 어떤 객체가 증가하는지 직접 비교하지 못했다. 다음에는 간격을 두고 두 번 수집해 증가량까지 확인하려 한다.

## 참고 자료

- [Oracle Coherence 12.1.3 Release Notes: Technical Changes and Enhancements](https://docs.oracle.com/middleware/1213/coherence/release-notes/technotes.htm) (12.1.3.0.3의 수정 내용. 버그 번호는 나오지 않음)
- Oracle Support 문서 1957618.1 "Fixed Bugs List - Oracle Coherence 12.1.3 for Java" (버그 번호 21220836. 원문은 로그인 필요)
