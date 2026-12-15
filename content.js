(() => {
  const reviewRoute = /^\/[^/]+\/[^/]+\/pull\/\d+\/(?:changes(?:\/.*)?|files\/?)$/;
  const pullRequestRoute = /^(\/[^/]+\/[^/]+\/pull\/\d+)(?:\/|$)/;
  const pullRequestHeader = '[data-component="PH_Navigation"], [data-component="PageHeader"]';
  const manuallyOpened = new Set();
  const collapseRetries = new Map();
  const totalsId = "quiet-diff-totals";
  const diffHeader = "[data-diff-header-wrapper]";
  const observerOptions = {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["aria-label", "aria-labelledby", "data-file-path", "disabled"]
  };
  let embedded = { page: location.pathname + location.search };
  let stats;
  let review;
  let frame;

  function isTest(path) {
    return /(?:^|\/)(?:__tests__|tests?)\//.test(path)
      || /\.(?:test|spec)\.[^/]+$|_test\.(?:go|py)$|(?:^|\/)test_[^/]*\.py$/.test(path)
      || /(?:Spec|Tests)[^/]*$/.test(path);
  }

  function isLockfile(path) {
    return /\.lock$|(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|bun\.lockb|go\.sum)$/.test(path);
  }

  function isDocs(path) {
    const name = path.slice(path.lastIndexOf("/") + 1);
    if (/^(?:requirements(?:[-.].*)?|CMakeLists)\.txt$/i.test(name)) return false;
    return /\.(?:md|markdown|mdx|rst|adoc|asciidoc)$/i.test(name)
      || /^(?:README|CHANGELOG|CONTRIBUTING)(?:\.txt)?$/i.test(name)
      || /(?:^|\/)docs?\/.*\.txt$/i.test(path)
      || /^\.(?:cursorrules|clinerules|windsurfrules)$/i.test(name)
      || /(?:^|\/)\.cursor\/rules\/.*\.mdc$/i.test(path);
  }

  function categoryFor(path) {
    if (isLockfile(path)) return "Lockfiles";
    if (isDocs(path)) return "Docs";
    if (isTest(path)) return "Tests";
    return "Source";
  }

  function summarize(data) {
    const files = data?.payload?.pullRequestsChangesRoute?.diffSummaries;
    if (!Array.isArray(files)) return;

    const paths = new Set();
    const totals = {
      additions: 0,
      deletions: 0,
      categories: {
        Source: { additions: 0, deletions: 0 },
        Docs: { additions: 0, deletions: 0 },
        Tests: { additions: 0, deletions: 0 },
        Lockfiles: { additions: 0, deletions: 0 }
      }
    };
    for (const file of files) {
      const { path, linesAdded, linesDeleted } = file ?? {};
      if (typeof path !== "string" || !path || paths.has(path)
        || !Number.isSafeInteger(linesAdded) || linesAdded < 0
        || !Number.isSafeInteger(linesDeleted) || linesDeleted < 0) return;

      paths.add(path);
      totals.additions += linesAdded;
      totals.deletions += linesDeleted;
      const category = totals.categories[categoryFor(path)];
      category.additions += linesAdded;
      category.deletions += linesDeleted;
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
    const selector = review ? "span.sr-only" : `:is(${pullRequestHeader}) span.sr-only`;
    for (const label of document.querySelectorAll(selector)) {
      const match = label.textContent.trim()
        .match(/^Lines\s+changed:\s+(\d+)\s+additions?\s+&\s+(\d+)\s+deletions?$/);
      if (!match || label.closest(diffHeader + ', div[role="region"][id^="diff-"]')) continue;

      return { label, additions: Number(match[1]), deletions: Number(match[2]) };
    }
  }

  function clearStats() {
    stats?.controller?.abort();
    stats?.tooltip?.remove();
    stats = undefined;
  }

  function scanTotals(page, url) {
    const embeddedNode = review && document.querySelector('script[data-target="react-app.embeddedData"]')?.firstChild;
    const diffChanged = embedded.page !== page || embedded.node !== embeddedNode;
    if (diffChanged) {
      // GitHub can leave the previous page's script in place during navigation.
      const summary = embedded.page === page ? readEmbedded(embeddedNode) : undefined;
      embedded = { page, node: embeddedNode, summary };
    }

    const nativeTotals = url && findNativeTotals();
    if (diffChanged || !nativeTotals || stats?.label !== nativeTotals.label
      || stats.additions !== nativeTotals.additions || stats.deletions !== nativeTotals.deletions) {
      clearStats();
    }
    if (!nativeTotals) return;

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
    if (summary?.additions !== additions || summary.deletions !== deletions) return;
    if (stats.tooltip?.element.parentElement === label.parentElement) return;

    stats.tooltip?.remove();
    stats.tooltip = renderTotals(label.parentElement, summary);
  }

  function renderTotals(parent, { categories }) {
    const totals = document.createElement("span");
    totals.id = totalsId;
    totals.className = "f6";
    totals.setAttribute("popover", "manual");
    totals.setAttribute("role", "tooltip");

    const descriptions = [];
    for (const [label, { additions: added, deletions: deleted }] of Object.entries(categories)) {
      const addedText = added.toLocaleString();
      const deletedText = deleted.toLocaleString();
      descriptions.push(`${label} ${addedText} ${added === 1 ? "addition" : "additions"} and ${deletedText} ${deleted === 1 ? "deletion" : "deletions"}.`);

      const row = document.createElement("span");
      const title = document.createElement("span");
      title.textContent = label;
      row.append(title);
      for (const [className, value] of [
        [added ? "fgColor-success" : "fgColor-muted", `+${addedText}`],
        [deleted ? "fgColor-danger" : "fgColor-muted", `−${deletedText}`]
      ]) {
        const part = document.createElement("span");
        part.className = className;
        part.textContent = value;
        row.append(part);
      }
      totals.append(row);
    }
    totals.setAttribute("aria-label", descriptions.join(" "));
    parent.append(totals);

    const describedBy = parent.getAttribute("aria-describedby");
    parent.setAttribute("aria-describedby", describedBy ? `${describedBy} ${totalsId}` : totalsId);
    const addsTabIndex = !parent.hasAttribute("tabindex");
    if (addsTabIndex) parent.setAttribute("tabindex", "0");

    const controller = new AbortController();
    const options = { signal: controller.signal };
    const show = () => {
      if (totals.isConnected) totals.showPopover();
    };
    const hide = () => totals.hidePopover();
    parent.addEventListener("pointerenter", show, options);
    parent.addEventListener("pointerleave", () => {
      if (!parent.matches(":focus")) hide();
    }, options);
    parent.addEventListener("focus", show, options);
    parent.addEventListener("blur", () => {
      if (!parent.matches(":hover")) hide();
    }, options);
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") hide();
    }, options);
    if (parent.matches(":hover, :focus")) show();

    function remove() {
      controller.abort();
      totals.remove();
      const descriptions = parent.getAttribute("aria-describedby")?.split(/\s+/)
        .filter((id) => id && id !== totalsId);
      if (descriptions?.length) {
        parent.setAttribute("aria-describedby", descriptions.join(" "));
      } else {
        parent.removeAttribute("aria-describedby");
      }
      if (addsTabIndex && parent.getAttribute("tabindex") === "0") parent.removeAttribute("tabindex");
    }

    return { element: totals, remove };
  }

  function buttonLabel(button) {
    const labelId = button.getAttribute("aria-labelledby");
    return (labelId && document.getElementById(labelId)?.textContent.trim())
      || button.getAttribute("aria-label");
  }

  function collapsiblePath(header) {
    const path = (
      header.querySelector("[data-file-path]")?.getAttribute("data-file-path")
      || header.querySelector("h3 code")?.textContent
    )?.replace(/^[\s\u200e\u200f]+|[\s\u200e\u200f]+$/g, "");
    if (path && categoryFor(path) !== "Source") return path;
  }

  function updateReview() {
    const currentReview = location.pathname.match(reviewRoute)?.[0];
    if (currentReview === review) return;
    review = currentReview;
    manuallyOpened.clear();
    cancelCollapseRetries();
  }

  function rememberManualDisclosure(event) {
    if (!event.isTrusted || !(event.target instanceof Element)) return;
    const button = event.target.closest("button");
    const header = button?.closest(diffHeader);
    if (!header || button.disabled) return;
    const label = buttonLabel(button);
    if (label !== "Expand file" && label !== "Collapse file") return;
    updateReview();
    if (!review) return;
    const path = collapsiblePath(header);
    if (!path) return;

    if (label === "Expand file") {
      manuallyOpened.add(path);
      clearCollapseRetry(path);
    } else {
      manuallyOpened.delete(path);
    }
  }

  function waitForFileChange(state, header, button) {
    function cancel() {
      observer.disconnect();
      clearTimeout(timer);
      state.pending = undefined;
    }

    const observer = new MutationObserver(ready);
    function ready() {
      cancel();
      scheduleScan();
    }

    let timer;
    if (state.attempts === 1) {
      // The header can become interactive without a visible change.
      observer.observe(header, observerOptions);
      timer = setTimeout(ready, 500);
    } else {
      // Ignore updates queued by the click itself, then watch only this diff.
      timer = setTimeout(() => {
        const region = header.closest('[role="region"][id^="diff-"]') || header.parentElement;
        if (region && button.isConnected) observer.observe(region, observerOptions);
        else ready();
      }, 0);
    }
    state.pending = { button, cancel };
  }

  function clearCollapseRetry(path) {
    collapseRetries.get(path)?.pending?.cancel();
    collapseRetries.delete(path);
  }

  function cancelCollapseRetries() {
    for (const path of collapseRetries.keys()) clearCollapseRetry(path);
  }

  function collapseFiles() {
    for (const { pending } of collapseRetries.values()) {
      if (pending && !pending.button.isConnected) pending.cancel();
    }
    for (const header of document.querySelectorAll(diffHeader)) {
      const path = collapsiblePath(header);
      if (!path || manuallyOpened.has(path)) continue;
      for (const button of header.querySelectorAll("button[aria-label], button[aria-labelledby]")) {
        if (button.disabled) continue;
        const label = buttonLabel(button);
        if (label === "Collapse file") {
          collapseFile(path, header, button);
          break;
        }
        if (label === "Expand file") {
          clearCollapseRetry(path);
          break;
        }
      }
    }
  }

  function collapseFile(path, header, button) {
    const state = collapseRetries.get(path) ?? { attempts: 0 };
    if (state.attempts >= 4 || state.pending?.button === button) return;
    state.pending?.cancel();
    state.attempts++;
    collapseRetries.set(path, state);
    button.click();

    // Only reset the budget when a later scan confirms the file stayed closed.
    if (!button.isConnected || buttonLabel(button) === "Expand file") {
      scheduleScan();
    } else if (state.attempts < 4) {
      waitForFileChange(state, header, button);
    }
  }

  function scan() {
    frame = undefined;
    updateReview();
    const pullRequest = location.pathname.match(pullRequestRoute)?.[1];
    const page = location.pathname + location.search;
    const totalsUrl = review ? page : pullRequest && `${pullRequest}/changes?_json=1`;
    scanTotals(page, totalsUrl);
    if (review) collapseFiles();
  }

  function scheduleScan() {
    if (frame === undefined) frame = requestAnimationFrame(scan);
  }

  const observer = new MutationObserver(scheduleScan);
  function start() {
    observer.observe(document, observerOptions);
    document.addEventListener("click", rememberManualDisclosure, true);
    scheduleScan();
  }

  window.addEventListener("pagehide", (event) => {
    observer.disconnect();
    document.removeEventListener("click", rememberManualDisclosure, true);
    cancelCollapseRetries();
    if (event.persisted && stats?.summary) {
      stats.tooltip?.remove();
      stats.tooltip = undefined;
    } else {
      clearStats();
    }
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
  });
  window.addEventListener("pageshow", start);
  window.addEventListener("popstate", scheduleScan);
  start();
})();
