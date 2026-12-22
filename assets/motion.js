// 카드에서 누른 표지와 제목이 글 화면의 자리로 이어져 움직이게 한다.
// 양쪽 페이지의 같은 요소에 같은 이름을 붙이면 브라우저가 이어 준다.
// 이 기능이 없는 브라우저에서는 평소처럼 페이지만 넘어간다.
{
  // 글 화면이면 그 글을, 첫 화면이면 상대 주소에 해당하는 카드를 찾는다
  const findPost = (otherUrl) =>
    document.querySelector("article.post") ??
    document.querySelector(`.card[href="${CSS.escape(new URL(otherUrl).pathname)}"]`);

  const connect = (transition, otherUrl) => {
    // 전환이 도중에 취소되는 것은 오류가 아니다. 페이지는 그대로 넘어간다
    transition.ready.catch(() => {});
    const finished = transition.finished.catch(() => {});

    const post = otherUrl && findPost(otherUrl);
    if (!post) return;
    const cover = post.querySelector(".cover");
    const title = post.querySelector("h1, h2");
    cover.style.viewTransitionName = "post-cover";
    title.style.viewTransitionName = "post-title";
    finished.then(() => {
      cover.style.viewTransitionName = "";
      title.style.viewTransitionName = "";
    });
  };

  addEventListener("pageswap", (event) => {
    if (event.viewTransition) connect(event.viewTransition, event.activation?.entry?.url);
  });

  addEventListener("pagereveal", (event) => {
    if (!event.viewTransition) return;
    const from = window.navigation?.activation?.from?.url;
    if (from && new URL(from).pathname.startsWith("/posts/")) document.documentElement.classList.add("returned");
    connect(event.viewTransition, from);
  });
}
