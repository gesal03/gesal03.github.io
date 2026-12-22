// 소개 페이지에서 스크롤해 들어온 줄을 차례로 나타나게 한다.
// 이 파일이 실행되지 않거나 움직임 줄이기가 켜져 있으면 처음부터 다 보인다.
if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
  const countDown = (element) => {
    const from = Number(element.dataset.from);
    const to = parseInt(element.textContent, 10);
    const start = performance.now();
    const step = (now) => {
      const progress = Math.min(Math.max((now - start) / 1400, 0), 1);
      const eased = 1 - (1 - progress) ** 3;
      element.textContent = `${Math.round(from + (to - from) * eased)}%`;
      if (progress < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };

  const observer = new IntersectionObserver(
    (entries) => {
      const arrived = entries.filter((entry) => entry.isIntersecting);
      arrived.forEach(({ target }, order) => {
        observer.unobserve(target);
        target.style.setProperty("--order", order);
        target.classList.add("shown");
        target.querySelectorAll("[data-from]").forEach(countDown);
      });
    },
    { rootMargin: "0px 0px -8% 0px" },
  );

  document.querySelector(".about").classList.add("animated");
  document.querySelectorAll(".about h2, .about dl > div").forEach((row) => observer.observe(row));
}
