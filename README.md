# Quiet Diff

Quiet Diff is a Chrome extension that automatically collapses diffs for test files and lockfiles on GitHub pull requests. You can still expand any file, and its **Viewed** status stays the same. It also shows a second pair of line totals that excludes those files. If the page doesn’t include the diff summary, Quiet Diff requests it from the same GitHub page. [(source)](content.js)

## Install in Chrome

1. Clone the repository with `gh repo clone thinkswan/quiet-diff`. [(source)](https://cli.github.com/manual/gh_repo_clone)
2. Open `chrome://extensions` and turn on **Developer mode**. [(source)](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)
3. Click **Load unpacked** and select the `quiet-diff` folder. [(source)](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)
4. Refresh your GitHub pull request and open **Files changed**. [(source)](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#when-to-reload-the-extension)
