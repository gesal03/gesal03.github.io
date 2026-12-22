// 분류 버튼을 누르면 그 분류의 카드만 남긴다.
// 고른 분류는 주소에 남겨서, 글을 보고 뒤로 와도 그대로 보인다.
{
  const list = document.querySelector(".cards");
  const cards = [...list.children];
  const buttons = [...document.querySelectorAll(".filter button")];
  const stillMotion = matchMedia("(prefers-reduced-motion: reduce)");

  // 숨기지 않고 목록에서 빼야 "홀수 개면 첫 카드를 넓게" 같은 배치가 맞는다
  const show = (area) => {
    for (const button of buttons) button.setAttribute("aria-pressed", button.value === area);
    let next = null;
    for (const card of cards.toReversed()) {
      if (area && card.dataset.area !== area) {
        card.remove();
        continue;
      }
      if (!card.isConnected) list.insertBefore(card, next);
      next = card;
    }
  };

  const select = (area) => {
    // 처음 나타나는 움직임이 다시 나오지 않게 한다
    for (const card of cards) card.classList.remove("rise");
    if (!document.startViewTransition || stillMotion.matches) return show(area);

    // 이름이 같은 카드를 브라우저가 이어 주므로, 남는 카드는 새 자리로 미끄러진다
    cards.forEach((card, i) => (card.style.viewTransitionName = `card-${i}`));
    const transition = document.startViewTransition(() => show(area));
    transition.ready.catch(() => {});
    transition.finished
      .catch(() => {})
      .then(() => {
        // 연달아 누르면 앞의 전환이 먼저 끝난다. 뒤의 전환이 쓰는 이름은 지우지 않는다
        if (current !== transition) return;
        for (const card of cards) card.style.viewTransitionName = "";
      });
    current = transition;
  };
  let current;

  for (const button of buttons) {
    button.addEventListener("click", () => {
      if (button.getAttribute("aria-pressed") === "true") return;
      history.replaceState(null, "", button.value ? `?area=${button.value}` : location.pathname);
      select(button.value);
    });
  }

  const asked = new URLSearchParams(location.search).get("area");
  if (buttons.some((button) => button.value === asked)) show(asked);
}
