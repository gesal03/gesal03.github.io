---
title: "IBM JDK JIT 컴파일러 크래시 우회하기"
description: "OPatch와 Tomcat에서 발생한 크래시를 `-Xjit:exclude`로 우회했다"
date: 2026-12-04
draft: false
area: WAS
products: [IBM JDK, Tomcat]
cover: crash
summary_box:
  problem: OPatch가 패치 중 dump를 남기고 중단됐고, 다른 시스템의 Tomcat은 기동 후 javacore를 남겼다
  cause: 두 경우 모두 IBM JDK의 JIT 컴파일러가 특정 클래스를 컴파일하다가 크래시했다
  solution: "`-Xjit:exclude` 옵션으로 해당 패키지를 JIT 컴파일 대상에서 제외했다"
  result: 패치를 끝까지 적용했고, Tomcat은 dump 없이 정상 동작했다
  role: 패치 오류와 Tomcat dump 문제의 현장 지원
  tech: IBM JDK, AIX, Oracle HTTP Server 12.2.1.4, OPatch, Tomcat
---

## 1. 문제 상황

서로 다른 시스템에서 두 가지 문제가 있었다.

| 대상 | 증상 |
| --- | --- |
| OPatch | Oracle HTTP Server에 보안 패치를 적용하던 중 dump를 남기고 중단 |
| Tomcat | 기동 후 javacore 발생 |

OPatch는 Oracle 제품의 패치 도구로, Java로 실행된다. javacore는 IBM JDK가 크래시 같은 문제가 생겼을 때 남기는 상태 기록 파일이다.

패치 도구와 WAS라서 겉으로는 관련이 없어 보였다.

## 2. 원인 분석

### 공통점은 IBM JDK였다

두 서버는 모두 AIX에서 IBM JDK를 사용했다. dump를 확인하니 두 경우 모두 **JIT 컴파일러가 동작하던 중 크래시**한 상태였다.

JIT(Just-In-Time) 컴파일러는 자주 실행되는 Java 코드를 실행 중에 기계어로 바꿔 속도를 높인다. JVM 안에서 동작하므로, 여기서 크래시가 나면 애플리케이션 코드에 문제가 없어도 Java 프로세스 전체가 종료될 수 있다.

```mermaid
flowchart TD
    A["OPatch 중단"] --> C["dump 확인"]
    B["Tomcat javacore 발생"] --> C
    C --> D["공통점<br>JIT 컴파일 중 크래시"]
    D --> E["컴파일하던 클래스 확인"]
    E --> F["해당 패키지를 JIT에서 제외"]
```

### 컴파일하던 클래스 확인

IBM은 컴파일 중 크래시가 났을 때 javacore에서 `Compiling method`가 있는 줄을 찾으라고 안내한다.[\[1\]](https://www.ibm.com/support/pages/ibm-java-aix-howto-jit-problem-determination) 크래시 순간에 컴파일하던 메서드가 기록된 줄이다.

| 대상 | 크래시와 관련된 코드 |
| --- | --- |
| OPatch | Oracle 라이브러리의 `PomProcessor` 클래스 |
| Tomcat | `org/apache/catalina/webresources` 패키지 |

컴파일하던 코드는 달랐지만 크래시가 난 곳은 같은 JIT 컴파일러였다.

## 3. 해결

`-Xjit:exclude`는 지정한 코드를 JIT 컴파일에서 제외하는 IBM JDK 옵션이다. 제외한 코드는 기계어로 바꾸지 않고 인터프리터 방식으로 실행한다.[\[2\]](https://www.ibm.com/docs/SSYKE2_8.0.0/openj9/xjit/index.html)

### OPatch 1차: 클래스 하나만 제외

패치가 일부만 적용된 상태인지 먼저 확인하고, 문제가 된 클래스만 제외했다.

```bash
export OPATCH_JRE_MEMORY_OPTIONS="-Xmx4096m \
-Xjit:exclude={com/oracle/cie/gdr/maven/PomProcessor.*}"
```

**같은 오류가 다시 발생했다.**

### OPatch 2차: 상위 패키지로 확대

```bash
export OPATCH_JRE_MEMORY_OPTIONS="-Xmx4096m \
-Xjit:exclude={com/oracle/cie/*}"
```

패치가 끝까지 적용됐다. 옵션이 실제로 적용됐는지는 실행 중인 프로세스에서 확인했다.

```bash
ps -ef | grep Xjit
```

### Tomcat: 패키지 단위로 제외

`setenv.sh`에 옵션을 추가하고 재기동했다.

```bash
CATALINA_OPTS="$CATALINA_OPTS \
-Xjit:exclude={org/apache/catalina/webresources/*}"
```

### JIT 전체를 끄는 방법과의 차이

| 방법 | 영향 |
| --- | --- |
| JIT 전체 비활성화 | 모든 코드가 인터프리터 방식으로 실행돼 느려짐 |
| 해당 패키지만 제외 | 나머지 코드는 JIT 컴파일을 그대로 사용 |

계속 요청을 처리해야 하는 Tomcat에서는 이 차이가 중요하다.

## 4. 결과

| 대상 | 적용 전 | 적용 후 |
| --- | --- | --- |
| OPatch | dump를 남기고 중단 | 패치 적용 완료 |
| Tomcat | 기동 후 javacore 발생 | dump 없이 정상 동작 |

이 방법은 **우회 조치**다. JIT 컴파일러의 결함을 고친 것은 아니므로, 사용 중인 JDK에 알려진 수정이 있는지 확인하고 JDK 업그레이드까지 검토해야 한다.

## 5. 배운 점

**서로 다른 제품에서 난 오류라도, 제품보다 아래에 있는 공통 실행 환경까지 내려가서 비교해야 한다.**

제품 이름으로만 보면 OPatch 오류와 Tomcat 오류는 별개의 문제다. JDK 계층에서 보니 같은 유형의 크래시였고, 같은 옵션으로 우회할 수 있었다.

비슷한 환경에서 Java 프로세스가 dump를 남기면, 제품의 오류를 찾기 전에 JVM의 어느 부분에서 크래시가 났는지부터 확인하려 한다.

## 참고 자료

- [IBM: Java on AIX, JIT 문제 확인 방법](https://www.ibm.com/support/pages/ibm-java-aix-howto-jit-problem-determination)
- [IBM: -Xjit 옵션](https://www.ibm.com/docs/SSYKE2_8.0.0/openj9/xjit/index.html)
