(() => {
  const reviewRoute = /^\/[^/]+\/[^/]+\/pull\/\d+\/(?:changes(?:\/.*)?|files\/?)$/;
  const seenPaths = new Set();
  const totalsId = "quiet-diff-totals";
  const diffHeader = "[data-diff-header-wrapper]";
  let embedded = { url: location.pathname + location.search };
  let stats;
  let review;
  let frame;

  function isQuietFile(path) {
    return /(?:^|\/)(?:__tests__|tests?)\//.test(path)
      || /\.(?:test|spec)\.[^/]+$|_test\.(?:go|py)$|(?:^|\/)test_[^/]*\.py$/.test(path)
      || /\.lock$|(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|bun\.lockb|go\.sum)$/.test(path);
  }

  function summarize(data) {
    const files = data?.payload?.pullRequestsChangesRoute?.diffSummaries;
    if (!Array.isArray(files)) return;

    const paths = new Set();
    const totals = { additions: 0, deletions: 0, quietAdditions: 0, quietDeletions: 0, hasQuietFiles: false };
    for (const file of files) {
      const { path, linesAdded, linesDeleted } = file ?? {};
      if (typeof path !== "string" || !path || paths.has(path)
        || !Number.isSafeInteger(linesAdded) || linesAdded < 0
        || !Number.isSafeInteger(linesDeleted) || linesDeleted < 0) return;

      paths.add(path);
      totals.additions += linesAdded;
      totals.deletions += linesDeleted;
      if (!isQuietFile(path)) continue;

      totals.hasQuietFiles = true;
      totals.quietAdditions += linesAdded;
      totals.quietDeletions += linesDeleted;
    }
    return totals;
  }

  function readEmbedded(node) {
    if (!node) return;
    try {
      return summarize(JSON.parse(node.textContent));
    } catch {
      // An unreadable payload leaves the native totals in place.
    }
  }

  async function fetchSummary(currentStats) {
    const controller = new AbortController();
    currentStats.controller = controller;
    try {
      const response = await fetch(currentStats.url, {
        mode: "same-origin",
        redirect: "error",
        signal: controller.signal,
        headers: {
          Accept: "application/json",
          "X-Requested-With": "XMLHttpRequest",
          "GitHub-Verified-Fetch": "true"
        }
      });
      if (response.ok) currentStats.summary = summarize(await response.json());
    } catch {
      // Route changes, failed requests, and invalid JSON leave the native totals in place.
    } finally {
      currentStats.controller = undefined;
      if (stats === currentStats) scheduleScan();
    }
  }

  function findNativeTotals() {
    for (const label of document.querySelectorAll("span.sr-only")) {
      const match = label.textContent.trim()
        .match(/^Lines\s+changed:\s+(\d+)\s+additions?\s+&\s+(\d+)\s+deletions?$/);
      if (!match || label.closest(diffHeader + ', div[role="region"][id^="diff-"]')) continue;

      return { label, additions: Number(match[1]), deletions: Number(match[2]) };
    }
  }

  function scanTotals(url) {
    const embeddedNode = url && document.querySelector('script[data-target="react-app.embeddedData"]')?.firstChild;
    const diffChanged = embedded.url !== url || embedded.node !== embeddedNode;
    if (diffChanged) {
      // GitHub can leave the previous page's script in place during navigation.
      const summary = embedded.url === url ? readEmbedded(embeddedNode) : undefined;
      embedded = { url, node: embeddedNode, summary };
    }

    const existing = document.getElementById(totalsId);
    const nativeTotals = url && findNativeTotals();
    const headerChanged = nativeTotals && (
      stats?.label !== nativeTotals.label ||
      stats.additions !== nativeTotals.additions ||
      stats.deletions !== nativeTotals.deletions
    );
    if (diffChanged || headerChanged) {
      stats?.controller?.abort();
      stats = undefined;
    }
    if (!nativeTotals) {
      existing?.remove();
      return;
    }

    const { label, additions, deletions } = nativeTotals;
    if (!stats) {
      stats = { url, label, additions, deletions };
      const { summary } = embedded;
      embedded.summary = undefined;
      if (summary?.additions === additions && summary.deletions === deletions) {
        stats.summary = summary;
      } else {
        void fetchSummary(stats);
      }
    }

    const { summary } = stats;
    if (!summary?.hasQuietFiles || summary.additions !== additions || summary.deletions !== deletions) {
      existing?.remove();
      return;
    }
    renderTotals(label.parentElement, existing,
      additions - summary.quietAdditions, deletions - summary.quietDeletions);
  }

  function renderTotals(parent, existing, additions, deletions) {
    const fullLabel = "Without tests & lockfiles";
    const accessibleLabel = `${fullLabel}: ${additions} additions & ${deletions} deletions`;
    if (existing?.parentElement === parent && existing.getAttribute("aria-label") === accessibleLabel) return;

    existing?.remove();
    const totals = document.createElement("span");
    totals.id = totalsId;
    totals.className = "f6";
    totals.setAttribute("role", "group");
    totals.setAttribute("aria-label", accessibleLabel);
    totals.title = fullLabel;
    const parts = [
      ["quiet-diff-full-label fgColor-muted", fullLabel],
      ["quiet-diff-short-label fgColor-muted", "Filtered"],
      ["fgColor-success text-bold", `+${additions.toLocaleString()}`],
      ["fgColor-danger text-bold", `−${deletions.toLocaleString()}`]
    ];
    for (const [className, value] of parts) {
      const part = document.createElement("span");
      part.className = className;
      part.textContent = value;
      part.setAttribute("aria-hidden", "true");
      totals.append(part);
    }
    parent.prepend(totals);
  }

  function scan() {
    frame = undefined;
    const currentReview = location.pathname.match(reviewRoute)?.[0];

    if (currentReview !== review) {
      review = currentReview;
      seenPaths.clear();
    }
    scanTotals(review ? review + location.search : undefined);
    if (!review) return;

    for (const header of document.querySelectorAll(diffHeader)) {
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
    if (stats?.controller) {
      stats.controller.abort();
      stats = undefined;
    }
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
  });
  window.addEventListener("pageshow", start);
  window.addEventListener("popstate", scheduleScan);
  start();
})();
