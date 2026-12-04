export function pollWhileVisible(
  refresh: () => void,
  delay: number,
  immediate = true,
) {
  let timer: number | undefined;
  function schedule(run: boolean) {
    window.clearInterval(timer);
    if (document.visibilityState === "hidden") return;
    if (run) refresh();
    timer = window.setInterval(refresh, delay);
  }
  const visibilityChanged = () => schedule(true);
  schedule(immediate);
  document.addEventListener("visibilitychange", visibilityChanged);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", visibilityChanged);
  };
}
