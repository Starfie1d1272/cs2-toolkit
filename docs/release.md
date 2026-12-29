# Package releases / 包发布

1. Make the package version change on `main` and wait for that commit's Gatekeeper and Node 22 Consumer Smoke to pass.
2. Tag that exact commit with the package prefix and version (for example, `game-data-v1.0.0`). The release uses the same verified CI tarball for npm and GitHub Releases; it checks the artifact digest and the tarball's package name and version.
3. If the verified tarball is missing or expired, the tag workflow reruns the same two CI jobs at the exact tagged commit and uses their new tarball only after both pass. For older main ancestors whose CI record is no longer available, it runs the same qualification first. Existing queued, failed or incomplete CI is not eligible. Fix or rerun that CI before retrying the release; do not move the tag.

中文：从已经通过两项主干检查的精确提交打对应包标签。包发布复用同一份构件；缺失或过期时，只在同一标签提交上重新执行完整检查，仍未通过的 CI 不能绕过。
