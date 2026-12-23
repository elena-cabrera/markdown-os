# Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by
[SignPath Foundation](https://signpath.org).

This applies to the Windows installer, `markdown-os-windows-x64-setup.exe`, and the app in it. Both
are built from this repository by GitHub Actions
([release.yml](../.github/workflows/release.yml)) on GitHub-hosted runners, from a tagged commit
that passed every check. Each release is approved by hand before it is signed.

## Roles

- Committers and reviewers: [Elena Cabrera](https://github.com/elena-cabrera)
- Approvers: [Elena Cabrera](https://github.com/elena-cabrera)

Changes from anyone else are reviewed by a committer before they are merged.

## Privacy

Markdown-OS has no account and no telemetry, and never sends your documents anywhere. The desktop
app makes these connections:

- It asks GitHub whether there is a new version (`latest.json` in this repository's releases). It
  downloads the new version only when you click **Update and restart**. See
  [GitHub's privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement).
- It loads images that a document you open links to on the web, and opens links you click in your
  browser.
