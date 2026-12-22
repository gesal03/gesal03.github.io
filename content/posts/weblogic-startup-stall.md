---
title: "WebLogic 기동이 2분 늦어진 이유"
description: "Thread Dump로 Java Agent의 로그 파일 조회가 원인임을 확인했다"
date: 2026-10-23
draft: false
area: WAS
products: [WebLogic]
cover: stall
summary_box:
  problem: WebLogic을 기동하면 첫 로그가 출력되기까지 약 2분 20초가 걸렸다
  cause: "Java Agent가 `premain` 단계에서 자기 로그 디렉토리의 파일을 하나씩 조회하고 있었다"
  solution: Agent의 로그 디렉토리에 쌓인 파일을 백업하고 정리하도록 안내했다
  result: 지연 구간이 WebLogic이 아니라 Java Agent라는 것을 Thread Dump로 확인했다
  role: 기동 로그 분석, Thread Dump 요청과 분석, 조치 안내
  tech: WebLogic Server 12.1.3, JDK 1.7, Java Agent, Thread Dump
---

## 1. 문제 상황

WebLogic 기동이 중간에 한참 멈춘다는 문의를 받았다. 기다리면 정상적으로 기동됐고, 기동을 막는 오류는 없었다.

기동 과정을 시간으로 나눠 보니 지연은 WebLogic의 첫 로그가 나오기 전에 있었다.

| 구간 | 걸린 시간 | 상태 |
| --- | --- | --- |
| Java 시작 \~ WebLogic 첫 로그 | **약 2분 20초** | 출력 없음 |
| 첫 로그 \~ 기동 완료 | 1분 34초 | 데이터 연결과 애플리케이션 초기화 |

출력이 없는 구간이라 **로그만으로는 원인을 알 수 없었다**.

## 2. 원인 분석

### WebLogic보다 먼저 실행되는 Java Agent

Java Agent는 모니터링 같은 기능을 추가하려고 `-javaagent` 옵션으로 함께 실행하는 프로그램이다. 실행 순서는 이렇다.

```txt
JVM 시작
  → Java Agent의 premain
  → WebLogic의 main
  → WebLogic 첫 로그
```

공식 문서에 따르면 모든 Agent의 `premain` 메서드가 끝나야 애플리케이션의 `main`이 시작된다.[\[1\]](https://docs.oracle.com/javase/8/docs/api/java/lang/instrument/package-summary.html) **`premain`이 오래 걸리면 그만큼 WebLogic의 시작도 늦어진다.**

이 서버에는 Agent가 두 개 있었다. 여기서는 A와 B라고 부른다.

### 처음 의심한 것은 Agent A였다

로그에 Agent A의 접속 실패 오류가 있었다. 그래서 A가 통신 응답을 기다리느라 지연된다고 의심했다.

하지만 이 오류만으로는 2분 20초 동안 무엇을 하는지 알 수 없었다. 출력이 멈춘 동안 Thread Dump를 20\~30초 간격으로 3\~4번 수집해 달라고 요청했다. Thread Dump는 각 스레드가 그 순간 실행하는 코드를 기록한 것이다.

```mermaid
flowchart TD
    A["첫 로그 전 2분 20초 공백"] --> B["먼저 실행되는<br>Java Agent 2개"]
    B --> C["의심<br>Agent A의 통신 대기"]
    C --> D["Thread Dump 여러 번 수집"]
    D --> E["확인<br>Agent B의 로그 파일 조회"]
```

### Thread Dump가 가리킨 것은 Agent B였다

여러 번 수집한 Thread Dump에서 main 스레드는 계속 같은 위치에 있었다.

```txt
Agent B의 premain
  → 로그 출력 준비
  → File.listFiles(FileFilter)
  → File.isFile
```

| 확인한 내용 | 의미 |
| --- | --- |
| 스택에 `weblogic` 코드가 없음 | WebLogic은 아직 시작되지 않음 |
| 스레드 상태가 `RUNNABLE`, Lock 대기 없음 | 다른 스레드를 기다리는 상태가 아님 |
| `listFiles`와 `isFile` 실행 중 | 로그 디렉토리의 파일을 하나씩 조회하는 중 |

스택은 Agent A의 통신이 아니라 Agent B의 파일 조회를 가리켰다. 이 작업은 파일이 많거나 디스크 응답이 느릴수록 오래 걸린다.

## 3. 해결

Agent B의 설정 파일에서 로그 디렉토리를 찾아 다음 순서로 조치하도록 안내했다.

1. 필요 없는 로그를 다른 위치로 백업한다.
2. 로그 디렉토리를 정리한다.
3. 재기동해서 첫 로그까지 걸리는 시간을 비교한다.

Agent를 제거하지 않으므로 Agent의 기능은 그대로 사용할 수 있다.

## 4. 결과

| 항목 | 분석 전 | 분석 후 |
| --- | --- | --- |
| 지연 구간 | WebLogic 기동 | Agent B의 `premain` |
| 원인 | 알 수 없음 | 로그 디렉토리의 파일 조회 |
| 조치 대상 | 정하지 못함 | Agent B의 로그 디렉토리 |

조치 후의 기동 시간은 측정값이 남아 있지 않아, 얼마나 단축됐는지는 적지 않았다.

## 5. 배운 점

**지연의 원인은 로그에 남은 오류가 아니라, 그 시간에 실행 중인 스레드에서 찾아야 한다.**

로그에서 눈에 띈 것은 Agent A의 접속 오류였지만, 실제로 시간을 쓰고 있던 것은 아무 오류도 남기지 않은 Agent B였다. 오류를 기준으로 조치했다면 관계없는 Agent를 고쳤을 것이다.

오류 없이 느린 문제를 만나면 지연되는 구간을 먼저 정하고, 그 구간에서 Thread Dump를 여러 번 수집해 같은 위치에 머무는 스레드를 확인하려 한다.

## 참고 자료

- [Oracle Java SE 8: java.lang.instrument](https://docs.oracle.com/javase/8/docs/api/java/lang/instrument/package-summary.html)
