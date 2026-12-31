# GitHub Actions

This folder contains the following GitHub Actions:

- [CI][CI]: all CI jobs for the project
  - lints the code
  - `typecheck`s the code
  - runs the test suite
  - runs on `ubuntu-latest`
- [Release][Release]: on a `v*` tag (such as `v1.0.0-rc.1`), compiles and verifies `mapshq` CLI binaries (macOS ARM64, Linux x64, Windows x64) and the signed/notarized MapsHQ Studio macOS installer, then publishes the GitHub Release via Pantry with checksums and changelog
- [Labeler][Labeler]: labels pull requests from `.github/labeler.yml`
- [Deploy][Deploy]: deploys each green push to `main` with `buddy deploy`
- [Preview][Preview]: deploys every pull request to `pr-<number>.<preview domain>` with `buddy deploy:preview`, comments the URL, and removes it when the pull request closes
- [Desktop apps][Desktop]: builds MapsHQ Studio and the sample apps on macOS when their files change
- [Release MapsHQ Studio][ReleaseDesktop]: signs, notarizes, publishes Studio to the update feed and GitHub Releases via Pantry on a `studio-v*` tag, and withdraws a release by hand

[CI]: ./ci.yml
[Release]: ./release.yml
[Labeler]: ./labeler.yml
[Deploy]: ./deploy.yml
[Preview]: ./preview.yml
[Desktop]: ./desktop.yml
[ReleaseDesktop]: ./release-desktop.yml
