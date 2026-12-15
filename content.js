(() => {
  const reviewRoute = /^\/[^/]+\/[^/]+\/pull\/\d+\/(?:changes(?:\/.*)?|files\/?)$/;
  const seenPaths = new Set();
  let review;
  let frame;

  function isQuietFile(path) {
    return /(?:^|\/)(?:__tests__|tests?)\//.test(path)
      || /\.(?:test|spec)\.[^/]+$|_test\.(?:go|py)$|(?:^|\/)test_[^/]*\.py$/.test(path)
      || /\.lock$|(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|bun\.lockb|go\.sum)$/.test(path);
  }

  function scan() {
    frame = undefined;
    const currentReview = location.pathname.match(reviewRoute)?.[0];

    if (currentReview !== review) {
      review = currentReview;
      seenPaths.clear();
    }
    if (!review) return;

    for (const header of document.querySelectorAll("[data-diff-header-wrapper]")) {
      const path = header.querySelector('h3 a[href^="#diff-"] code')
        ?.textContent.replace(/^\u200e+|\u200e+$/g, "");
      if (!path || !isQuietFile(path) || seenPaths.has(path)) continue;

      for (const button of header.querySelectorAll("button[aria-label], button[aria-labelledby]")) {
        const labelId = button.getAttribute("aria-labelledby");
        const label = (labelId && document.getElementById(labelId)?.textContent.trim())
          || button.getAttribute("aria-label");
        if (label !== "Collapse file" && label !== "Expand file") continue;
        if (button.disabled) continue;

        seenPaths.add(path);
        if (label === "Collapse file") button.click();
        break;
      }
    }
  }

  function scheduleScan() {
    if (frame === undefined) frame = requestAnimationFrame(scan);
  }

  const observer = new MutationObserver(scheduleScan);
  function start() {
    observer.observe(document, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["aria-label", "aria-labelledby", "disabled"]
    });
    scheduleScan();
  }

  window.addEventListener("pagehide", () => {
    observer.disconnect();
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
  });
  window.addEventListener("pageshow", start);
  window.addEventListener("popstate", scheduleScan);
  start();
})();
