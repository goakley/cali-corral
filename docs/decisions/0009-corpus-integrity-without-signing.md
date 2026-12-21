# 0009. Corpus integrity from content hashes, not signatures

Date: 2026-12-21 · Status: accepted (owner, 2026-12-21)

## Context

The spec planned a signed freshness manifest (Ed25519), verified in the app, so a tampered corpus would be detected. In this design the app and the corpus are served from the same origin, and the code that would verify the signature, including its list of trusted keys, comes from that same origin. Anyone who can replace corpus files on the host can usually replace the app's JavaScript too, and the web has no general way to pin an app's code. The flags file changes on every issue event and the manifest covers it, so the signing key would have to live in CI, where a compromise of the build could sign anything it could also deploy.

So a signature would add little protection beyond HTTPS and content hashes, while adding a key to guard, rotation through app updates, and a failure mode that could lock users out of updates.

## Decision

Phase 1 does not sign the manifest or the corpus. Integrity comes from:

- **Content hashes.** The manifest lists the SHA-256 of every compiled template file (`template_hash`, also its content-hashed file name), and of the flags and pending-fixes files. The app checks every downloaded file against its hash before storing it, and switches to a new corpus only when every file checks out (all or nothing; otherwise it keeps the last good corpus and says so in the status line).
- **No going backwards.** The app rejects a manifest whose `corpus_version` or `published_at` is older than the one it has installed, so an old release can't be replayed to hide a superseded warning. The offline schedule check (`expected_next_release`) limits how long a stale corpus goes unnoticed on a fresh install.
- **HTTPS, a strict Content Security Policy, no third-party scripts, and reproducible builds with published hashes**, as before (SPEC, Web delivery).

## Consequences

- No signing key to keep or rotate; no `.sig` file; `signature` is not a manifest field.
- These checks catch corrupt, partial or mixed-up deploys and replayed old manifests. They don't stop someone who controls the host, but signing wouldn't either while the verifier comes from that host.
- **Signing may be useful later, but it is not a priority.** It becomes worthwhile when whoever serves the corpus no longer also controls the code that checks it:
  - the corpus is served from a mirror, a separate CDN or a host other than the app's;
  - the app is distributed with its verifier built in (a packaged or installed build, or a command-line verifier for maintainers or auditors);
  - corpus files are shared outside the app (for example offices passing a corpus snapshot around) and need proof of where they came from.

  In those cases, sign the manifest with an Ed25519 key kept off CI, which means signing releases by hand, with the flags file kept out of the signed part so issue events don't need the key. Adding a signature later is backwards compatible: a new optional manifest field and a detached signature file.
