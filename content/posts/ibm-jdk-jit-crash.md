---
title: "패치도 Tomcat도 같은 이유로 죽었다: JIT 컴파일러 크래시를 우회하기까지 (IBM JDK, AIX)"
date: 2026-12-04
draft: false
review: true
cover: crash
summary_box:
  problem: 웹서버 패치가 중간에 죽었고, 다른 시스템의 Tomcat은 기동한 뒤 dump를 남겼다
  cause: 두 경우 모두 IBM JDK의 JIT 컴파일러가 특정 클래스를 컴파일하다가 크래시했다
  solution: dump에서 컴파일하던 클래스를 찾아, 그 패키지를 JIT 컴파일 대상에서 제외했다
  result: 패치를 끝까지 적용했고, Tomcat은 dump 없이 정상 동작했다
  role: 패치 오류와 Tomcat dump 문제의 현장 지원
  tech: IBM JDK, AIX, Oracle HTTP Server 12.2.1.4, OPatch, Tomcat
---

## 1. 문제 상황

운영 중인 웹서버(Oracle HTTP Server)에 보안 패치를 적용하는데, 패치 도구인 OPatch가 dump를 남기고 멈췄다. OPatch도 Java로 만든 프로그램이라, Java가 죽으면 패치도 멈춘다.

다른 시스템에서는 Tomcat을 기동한 뒤 Java의 상태 기록 파일인 javacore가 생겼다.

하나는 패치 도구이고 하나는 WAS다. 겉으로는 관련이 없어 보이는 두 문제였다.

## 2. 원인 분석

### 프로그램이 아니라 Java가 죽었다

두 서버의 공통점은 AIX에서 IBM JDK를 쓴다는 것이었다. dump를 보니 두 경우 모두 JIT 컴파일러가 동작하다가 크래시한 상태였다.

JIT 컴파일러는 자주 실행되는 Java 코드를 실행 중에 기계어로 바꿔 빠르게 만드는 기능이다. 이 과정에서 오류가 나면 프로그램 코드에 문제가 없어도 Java 전체가 죽을 수 있다.

```mermaid
flowchart TD
    A["OPatch 중단"] --> C["dump 확인"]
    B["Tomcat 기동 후 javacore"] --> C
    C --> D["공통점<br>JIT 컴파일 중 크래시"]
    D --> E["컴파일하던 클래스 확인"]
    E --> F["그 패키지를 JIT에서 제외"]
```

### 무엇을 컴파일하다 죽었나

IBM은 이런 경우 javacore에서 `Compiling method`가 있는 줄을 찾으라고 안내한다.[\[1\]](https://www.ibm.com/support/pages/ibm-java-aix-howto-jit-problem-determination) 크래시한 순간 컴파일하던 메서드가 적혀 있다.

| 상황 | 크래시와 관련된 코드 |
|---|---|
| OPatch | Oracle 라이브러리의 `PomProcessor` 클래스 |
| Tomcat | Tomcat의 `org/apache/catalina/webresources` 패키지 |

죽은 위치는 서로 달랐지만, 죽는 방식은 같았다.

## 3. 해결

IBM JDK에는 특정 코드를 JIT 컴파일에서 빼는 `-Xjit:exclude` 옵션이 있다. 제외한 코드는 기계어로 바꾸지 않고 한 줄씩 해석해서 실행한다.[\[2\]](https://www.ibm.com/docs/SSYKE2_8.0.0/openj9/xjit/index.html)

### 1차: 클래스 하나만 제외했더니 재발

먼저 패치가 일부만 적용된 상태인지 확인했다. 그다음 문제가 된 클래스 하나만 제외하고 다시 적용했다.

```bash
export OPATCH_JRE_MEMORY_OPTIONS="-Xmx4096m -Xjit:exclude={com/oracle/cie/gdr/maven/PomProcessor.*}"
```

**같은 오류가 다시 났다.**

### 2차: 패키지 단위로 넓히기

제외 범위를 상위 패키지로 넓혔다.

```bash
export OPATCH_JRE_MEMORY_OPTIONS="-Xmx4096m -Xjit:exclude={com/oracle/cie/*}"
```

이번에는 패치가 끝까지 적용됐다. 옵션이 실제로 들어갔는지는 실행 중인 프로세스에서 확인했다.

```bash
ps -ef | grep Xjit
```

### Tomcat에도 같은 방법으로

Tomcat은 기동 설정 파일인 `setenv.sh`에 옵션을 추가하고 재기동했다. 여기서도 패키지 단위로 제외했다.

```bash
CATALINA_OPTS="$CATALINA_OPTS -Xjit:exclude={org/apache/catalina/webresources/*}"
```

### JIT을 모두 끄는 방법과의 차이

JIT을 끄면 모든 코드가 느린 방식으로 실행된다. 문제가 된 패키지만 제외하면 나머지 코드는 그대로 빠르게 실행된다. 계속 떠 있어야 하는 Tomcat에서는 이 차이가 중요하다.

## 4. 결과

| 상황 | 적용 전 | 적용 후 |
|---|---|---|
| OPatch | dump를 남기고 중단 | 패치 적용 완료 |
| Tomcat | 기동 후 javacore 발생 | dump 없이 정상 동작 |

다만 이 방법은 **우회**다. 컴파일러의 오류 자체를 고친 것은 아니다. 근본적으로는 사용 중인 JDK 버전에 알려진 수정이 있는지 확인하고, JDK를 올리는 것까지 검토해야 한다.

## 5. 배운 점

- **죽은 프로그램이 아니라 죽은 방식을 본다.** 패치 도구와 WAS는 전혀 다른 프로그램이지만, dump를 보면 같은 문제였다.
- **좁게 시작하고, 안 되면 넓힌다.** 클래스 하나로는 부족했고 패키지 단위에서 해결됐다. 영향이 작은 것부터 시도해서 어디까지 필요한지 알 수 있었다.
- **따로 떨어진 문제도 나란히 놓고 본다.** 증상이 달라 보여도 환경의 공통점부터 찾는다.

## 참고 자료

- [IBM: Java on AIX, JIT 문제 확인 방법](https://www.ibm.com/support/pages/ibm-java-aix-howto-jit-problem-determination)
- [IBM: -Xjit 옵션](https://www.ibm.com/docs/SSYKE2_8.0.0/openj9/xjit/index.html)
