# Restore automated API documentation updates

## Status and scope

This is a design proposal, not an implementation. No projects are re-enabled, generated documentation
replaced, dependencies changed, or pipelines modified by this PR.

The owner selected **CommonMark rendering for generated API pages**, rather than a new API-to-MDX
renderer. CommonMark support in Docusaurus is experimental; the compatibility gates below must pass
before restoring automation. This decision does not imply that the current corpus has been tested.

The owner also selected:

- Explicit `--api-json-folder` input, with collection performed using RushStack's existing collector.
- Updating an open automation PR with a provably newer snapshot, rather than blocking every new input.
- Publish-eligibility checks scoped to API updates, leaving pipeline-resource triggers and the
  decoupled-dependency stage unchanged.
- Automatically proposing a reviewed bootstrap when the merged baseline has missing or local provenance.
- Regenerating same-source inputs to detect content drift before declaring them no-ops.
- A PR-only provenance check in the existing GitHub Actions Build job, outside `rush build`.

All automated RushStack-sourced API updates, including both cohorts, retries, and bootstraps, share one
fixed branch and **at most one open update PR**. Do not introduce per-run, per-cohort, or separate
bootstrap branches/PRs. The existing update PR is superseded in place.

Implementation will span `microsoft/rushstack-websites` and the API-update stage in
`microsoft/rushstack`. Deployment remains the existing, separately operated websites deployment process.

## Problem and evidence

The post-publish API stage currently stops at:

```text
The project name "api.rushstack.io" passed to "--to-except" does not exist in rush.json.
```

The project is intentionally commented out of [rush.json](../rush.json). The disabling comment and
commit `ca72cd72889e86b8072618186a4f13dfb8bb492a` explain that Docusaurus interprets TypeScript braces in
generated Markdown as MDX JavaScript expressions.

There are additional, directly related obstacles:

- The site's [package.json](../websites/api.rushstack.io/package.json) and
  [Docusaurus configuration](../websites/api.rushstack.io/docusaurus.config.js) reference the removed
  `remark-canonical-link-plugin`.
- [DocusaurusMarkdownFeature](../tools/api-documenter-docusaurus-plugin/src/DocusaurusMarkdownFeature.ts)
  converts API Documenter's empty HTML comments to JSX fragments. That adaptation is inappropriate
  when the generated pages use CommonMark.
- The [local update script](../websites/api.rushstack.io/scripts/update-api-docs.js) moves navigation
  output even when document generation fails.
- The RushStack API stage downloads artifacts using one hard-coded publishing pipeline and a
  latest-run fallback, despite being triggered by either publishing pipeline.
- That stage invokes `npx @microsoft/api-documenter@latest`, bypassing the site's pinned dependency,
  and does not build the generated site before committing its changes.

The existing corpus contains 3,211 generated Markdown pages at the inspected baseline. This is context,
not a required future page count.

## Goals and non-goals

The restored flow must:

1. Install and build the API site's actual Rush dependency graph.
2. Render TypeScript documentation as content, not executable MDX expressions.
3. Preserve existing public document paths, navigation IDs, cross-site links, and front matter behavior.
4. Generate with the repository's installed and lockfile-resolved tools, without fetching `latest`.
5. Consume the API artifact from the exact publishing run that triggered the update.
6. Reject missing or incomplete input and failed generation before replacing checked-in output.
7. Build the resulting website successfully before creating or updating an automated PR.
8. Run independently of the decoupled-dependency propagation delay.

Non-goals are a new general-purpose MDX renderer, a Docusaurus major upgrade, changes to API Extractor,
changing which APIs the producer builds, automatic merging, and changing production deployment policy.
The source artifact remains a repository-build snapshot; this work does not redefine it as a
cohort-filtered inventory of released packages.

## 1. Render generated pages as CommonMark

Keep the existing API Documenter model, filenames, Markdown emitter, plugin, and navigation generation.
Have the plugin add the following front matter to every generated page:

```yaml
mdx:
  format: md
```

Retain `hide_title`, `custom_edit_url`, and both pagination settings. Keep the `.md` extension and
`pages/...` document IDs unchanged. Remove the conversion from `<!-- -->` to `<></>`; preserve the
upstream emitter's Markdown and HTML comments instead of adding a new escaping pass.

The per-page setting is deliberate: it does not change rendering rules for other sites or future
hand-authored MDX pages. Do not globally disable MDX, rewrite TypeScript with regular expressions,
or suppress parsing and broken-link errors.

CommonMark must correctly render the emitter's HTML tables containing Markdown links and inline code,
not merely compile without errors. Existing remark cross-site-link and rehype table plugins remain.
Remove the obsolete canonical-link plugin dependency, import, and configuration, matching the change
already made for the other sites. Verify the resulting canonical URL remains correct.

Set `newlineKind: lf` in the API Documenter configuration and scoped `eol=lf` Git attributes for
`docs/pages/**`, `data/api_nav.json`, and `data/api-docs-source.json`. Renormalize those owned outputs
during the corpus migration, not unrelated files. Hashing must nevertheless normalize line endings as
specified below so working-tree conversion cannot invalidate provenance.

Re-enable the project only in an implementation change that also updates the Rush lockfile and replaces
the old generated corpus with compatible output. Old JSX-fragment adaptations must not be left in
pages omitted from regeneration. Do not run a blind search-and-replace across generated documentation.

If the pinned Docusaurus version cannot render the required corpus correctly in CommonMark mode, stop
and return to design review. Do not silently substitute an MDX rewrite, a framework upgrade, or relaxed
error checking.

## 2. Use one pinned generation entry point

Change the API site's `rushx update-api-docs` command to require `--api-json-folder <path>`. Retire its
broken positional checkout argument with an actionable error explaining the replacement workflow.
RushStack now emits API files under each project's `temp/api`, not `common/temp/api`.

The local workflow, after a full install/build in the RushStack checkout, is:

```bash
# From the RushStack checkout, after building repo-toolbox:
node repo-scripts/repo-toolbox/lib-commonjs/start.js collect-project-files \
  --subfolder temp/api --output-path /absolute/path/to/collected-api

# From websites/api.rushstack.io in the websites checkout:
node ../../common/scripts/install-run-rushx.js update-api-docs \
  --api-json-folder /absolute/path/to/collected-api
```

Update the site's README, including its obsolete `docs/api` reference. Reuse the collector's existing
deduplication and collision checks; do not duplicate RushStack project discovery in this repository.
Resolve relative paths against the script's `process.cwd()` (the site directory under `rushx`).
Automation always supplies an absolute path.

The command uses the site's installed `api-documenter` executable and the site's
`config/api-documenter.json`, with the site directory as the executable's working directory.
The implementation must handle paths containing spaces without shell interpolation. The existing
`@microsoft/api-documenter` version and lockfile are authoritative; this restoration does not require
upgrading the generator merely to select CommonMark. Declare `@microsoft/api-extractor-model` directly
in the site if its update script imports it, using the same version as the plugin; do not rely on
pnpm exposing another project's transitive dependencies.

If a producer model is too new for the pinned tooling, fail with its schema version and instructions
to update the websites generator/model dependencies in a reviewed dependency PR and regenerate the
corpus. Never resolve that failure by fetching `latest` during automation.

Generation sequence:

1. Reject invalid arguments, missing folders, and an empty set of `.api.json` files. Ignore unrelated
   artifact files such as SBOM manifests. Load all API packages and reject invalid models, unsupported
   model versions, or conflicting duplicate package identities.
2. Require the input package inventory to cover every currently documented package, deriving the
   baseline from the root category object's `items` in `data/api_nav.json`, excluding `pages/index`.
   Accept both category entries and leaf-document entries, since packages without members use the
   latter. Validate package labels as canonical package identities. Missing/malformed navigation or an
   empty baseline is an error. New packages are allowed; missing ones are listed in an error.
   For an intentional removal, a local-only, repeatable `--allow-removed-package <exact-name>` option
   permits only the explicitly named missing packages. The removal, regenerated index/navigation,
   and deleted pages are reviewed in one PR. CI never supplies this option.
3. Generate into a newly created, script-owned staging folder, with `pages` and its sibling
   `api_nav.json` laid out as expected by the existing plugin. Place staging under the site's gitignored
   `temp` folder, never under `docs`, so a crash cannot introduce pages into the live content tree.
4. Check the child process for launch errors, signals, and nonzero exit status before inspecting or
   moving output. Reject absent navigation, absent root index, duplicate document IDs, navigation
   references without matching generated pages, and missing CommonMark front matter.
5. Only after those checks succeed, replace the owned `docs/pages` tree and `data/api_nav.json` with
   the complete generated result. Remove obsolete member pages within that validated snapshot.
   Do not delete files elsewhere under `docs`, `data`, or the repository. Clean up only the staging
   folder created by this invocation.
6. On a content-changing local run, mark provenance as local as described below, rather than retaining
   publishing provenance for different content. Exit unsuccessfully on any failure, with the input
   path and failing operation identified.

Failures before promotion must leave the checked-in pages and navigation untouched. Promotion is not
a promise of a filesystem-wide atomic transaction: an I/O failure during replacement must be reported
and must prevent a commit or push. Build failures after promotion likewise must not produce a PR.

Generation must be deterministic: the same inputs and pinned tools produce identical pages and
navigation. Do not add a wall-clock generation timestamp to checked-in output.

## 3. Establish publish eligibility and exact input identity

The follow-up implementation in `microsoft/rushstack` updates
`common/config/azure-pipelines/npm-post-publish.yaml`, not this spec-only PR.

Retain `UpdateApiDocs.dependsOn: []`. The API job must not wait for CFS propagation or install newly
published RushStack tools. Its generator comes from the websites lockfile.

The two ESRP pipelines also complete successfully when they did not publish anything: both react to
changelog changes, but only the matching cohort finds a bump run. Empty API artifacts in those no-op
runs are expected, not evidence that a real publish produced valid empty documentation.

Add these producer-side contracts in `templates/esrp-publish-stages.yaml`:

- For a matching bump run, put `api-input.json` alongside the API files. Its versioned schema contains
  the publishing definition/run IDs and the originating bump definition/run IDs and source commit.
  Obtain the source commit from the bump build record, not from the publishing merge commit.
  Verify the build identity and collected artifact refer to the same bump run.
- Add the build tag `api-docs-ready` only after successful, non-dry-run npm publishing with
  `PublishToNpmFeed` enabled. Do not tag no-op, disabled-publish, failed, or dry-run publishing runs.
  A failure to write the manifest or readiness tag fails the relevant producer step explicitly.

Do not add resource-trigger tag filters: the owner chose an API-only eligibility gate. The existing
pipeline triggers and behavior of the dependency-update stage are outside this change.

The consumer resolves the input at runtime, before installation/generation:

1. Map `resources.triggeringAlias` to the corresponding resource metadata:


   | Alias | Publishing pipeline |
   | --- | --- |
   | `esrpPublishRushstack` | `rushstack-esrp-publish` |
   | `esrpPublishRush` | `rushstack-esrp-publish-rush` |

   Bind those aliases to bump definitions `10` and `12`, respectively, in `GitHubProjects`.
   Do not accept a manifest-supplied arbitrary bump project or a cross-cohort definition mismatch.

2. Use runtime conditions or a mapping script with explicitly supplied metadata for both aliases.
   Do not use compile-time template expressions or nested variable macros for the runtime alias.
3. Query that exact publishing build. Without `api-docs-ready`, log that the run is ineligible and
   finish the API work successfully without downloading/generating docs or changing any branch.
   Legacy runs without the new readiness contract are explicitly classified as unsupported/ineligible,
   not assumed to be real publishes. Missing or unknown aliases and REST/authentication errors fail.
4. For an eligible run, download `api` from that resource's project, definition ID, and exact `runID`.
   Use `buildType: specific`, `buildVersionToDownload: specific`, `definition` for the definition ID,
   and `pipelineId` for the run ID. Remove `runVersion: latest` and all fallback behavior.
5. Validate `api-input.json` against the selected run and the originating bump build record.
   An eligible publish with a missing artifact, missing/malformed/mismatched manifest, or incomplete API
   models is a hard failure. Readiness is not a bypass for the package-coverage guard.

While API updates are disabled during rollout, log eligibility and skip the remaining API job instead
of trying the still-disabled websites project. Do not enter the old generation path as a fallback.

After checking out the websites repository and passing eligibility:

1. Install with the existing Rush bootstrap helpers.
2. Run `rush build --to-except api.rushstack.io` to build the local generator and plugin dependencies.
3. From `websites/api.rushstack.io`, run
   `node ../../common/scripts/install-run-rushx.js update-api-docs --api-json-folder <absolute-path>`.
   Do not assume global `rushx`, invoke `npx`/`@latest`, or move navigation a second time in YAML.
4. Build the site after generation with `rush build --to api.rushstack.io`, using the bootstrap helper
   and `BROWSERSLIST_IGNORE_OLD_DATA=1`, matching websites CI. Keep parsing/link errors fatal.
   Generated inputs must invalidate any incremental build result for this site.
5. Permit changes only in `docs/pages`, `data/api_nav.json`, and the provenance file described below.
   Stage those exact paths, never `git add --all`. Unexpected toolchain, lockfile, or unrelated changes
   are errors. For an ordered baseline, no documentation/navigation change against the effective
   baseline means no new PR. A reviewed bootstrap is the explicit exception below.

The artifact collector currently traverses all Rush projects' `temp/api` directories and detects
conflicting files. It does not certify completeness. The consumer inventory guard is therefore required
even though the normal producer build covers the whole repository.

## 4. Provenance, no-change behavior, and concurrent updates

Keep one automation branch, `automated/update-api-docs`, and manual review. Preserve other callers of
the shared PR helper: separate its push and PR-API operations, or add an explicit push-already-completed
option for this stage. Its existing unconditional force-push must not run for API updates; do not
silently change push semantics for version-bump or dependency-update jobs.

`api-input.json` has `schemaVersion: 1` and the publishing `input` object shown below.
`data/api-docs-source.json` adds `contentHash`. Define a canonical list of `[path, text]` pairs for all
generated Markdown pages and the navigation JSON, excluding provenance. Paths are site-relative POSIX
paths sorted bytewise by UTF-8 encoding; decode file text as UTF-8 and normalize CRLF and lone CR to LF.
Hash the UTF-8 bytes of `JSON.stringify(pairs)` with SHA-256, with no added final newline. Use this same
algorithm for staging output, checked-out baseline/pending trees, and CI verification; do not hash
platform-dependent working-tree bytes directly. Local `apiModelsHash` uses the same canonicalization
over the collected `.api.json` files. Publishing provenance has this shape:

```json
{
  "schemaVersion": 1,
  "input": {
    "kind": "publish",
    "publishingDefinitionId": 1,
    "publishingRunId": 2,
    "bumpDefinitionId": 3,
    "bumpRunId": 4,
    "sourceCommit": "<full originating bump-build source SHA>"
  },
  "contentHash": "sha256:<hex digest>"
}
```

IDs must be positive integers, `sourceCommit` a full Git object ID, and the input fields must match the
queried publishing and bump build records. A content-changing
local invocation writes `kind: local` and a digest of its collected API models, never a misleading old
publish identity or an absolute local path. The shared command handles local provenance; the pipeline
replaces it with verified publishing provenance only when publishing a documentation change.
Local `input` contains only `kind: local` and `apiModelsHash: "sha256:<hex digest>"`; its top-level
`schemaVersion` and `contentHash` follow the same contract.

Diff content before writing publishing provenance:

- An ordered `main` baseline, no pending PR, and no pages/navigation change: leave provenance untouched,
  log a no-op, and do not create a provenance-only PR.
- An open PR's content differs from `main`, and a newer input produces that same pending content:
  advance that PR's provenance without creating another PR. This prevents an older input replacing it.
- If a newer input reproduces `main` and makes an existing pending change or interrupted-push ref
  obsolete, retract it using the lease-protected deletion specified below. Do not leave an older
  proposal open or leave a stale closed-PR ref that would block the next update.
- A publishing provenance file is never silently retained after a content-changing local regeneration.

An absent provenance file or valid `kind: local` on merged `main` is an unordered bootstrap baseline.
The owner permits normal automation to generate from an explicit, verified eligible publishing input
and propose its complete result on the same automation branch/PR. The PR title/body and CI summary must
prominently identify bootstrap reconciliation and the absence of a proven ordering against that
baseline. Never fabricate a publishing identity for locally collected files. Bootstrap may create a
provenance-only PR when the verified publishing result already matches the current pages/navigation;
otherwise it could never establish the initial baseline. It still requires maintainer review and
never merges automatically.

Malformed publishing provenance or a publishing hash that does not match its own recorded tree is an
integrity failure, not an automatic-bootstrap signal. Missing/local/invalid provenance on an existing
pending automation branch also requires reconciliation rather than silently overwriting that branch.
Bootstrap relaxes ordering against unordered merged `main`, not ordering against a valid pending input.

Before generation, explicitly fetch `main` and the automation ref and query its PR state. Retain the
observed automation head for the entire attempt. Compare source commits in `microsoft/rushstack` using
the GitHub compare API, not run IDs or timestamps. Compare incoming input with both the verified merged
baseline and any pending candidate; only a proven descendant may supersede them. An ancestor is a
logged stale-input no-op. For an identical `sourceCommit`, generate and compare canonical content hashes:
equal content is idempotent and retains the existing provenance; conflicting content fails for
maintainer review. "Same source" means the same originating source commit even when cohort, bump run,
or publishing run IDs differ. Do not skip identical commits before that content comparison. Diverged,
unknown, or unverifiable commits fail for review; the unordered merged-baseline bootstrap is the only
ordering exception. Network/authentication failures are not stale-input no-ops.

| Observed state | Required behavior |
| --- | --- |
| No remote automation ref and no open automation PR | Validate against ordered merged provenance or classify a permitted bootstrap; generate newer/same input as specified, then create using an empty-head lease if a PR is needed. |
| No ref but an open automation PR | Reconcile the incomplete deletion/closure first; never create a second PR or blindly mutate an unverified head. |
| Open automation PR with valid provenance | Skip older input; generate/compare same-source input; permit a proven newer input to replace the complete snapshot using the observed-head lease. |
| Open PR with missing/local/invalid provenance | Fail and request maintainer reconciliation; do not overwrite it. |
| Ref without an open PR, with a matching merged PR | Treat as stale only when the merged PR's head matches the observed ref; validate against current `main`. |
| Ref without a PR, with valid publishing provenance | Treat as an interrupted pending update; apply the same ordering checks and recover its PR only after verifying content. |
| Ref matching a closed, unmerged PR, or an unexplained/invalid ref | Fail and require a maintainer decision; do not reopen or overwrite a rejected update. |

Use `--force-with-lease=refs/heads/automated/update-api-docs:` when the observed ref is absent, or
`--force-with-lease=refs/heads/automated/update-api-docs:<observed-sha>` otherwise. Never refresh the
expected SHA to defeat a rejected lease. A lease failure prevents PR mutation and reports a retryable
conflict. Confirm the branch still has the pushed head before changing PR metadata; checked-in
provenance is authoritative if subsequent concurrent activity changes a PR.

Retraction first deletes the observed ref using:

```bash
git push origin \
  --force-with-lease=refs/heads/automated/update-api-docs:<observed-sha> \
  :refs/heads/automated/update-api-docs
```

On lease failure, do not close or modify the PR. After a successful deletion, confirm GitHub has closed
the corresponding PR. Do not blindly close it if the ref has been recreated or its head has changed;
report that conflict for retry/reconciliation. A successful retraction returns to the absent-ref state,
not the closed-unmerged-ref state. A crash before confirmation is recoverable by checking ref absence
and the same PR's state. Maintainer-rejected PR refs are not mistaken for completed automatic retractions.

Ordering is relative to the recorded merged/pending snapshots, not a global watermark for all inputs
ever inspected. A no-content-change run with no pending PR does not advance persistent provenance.
An independent global release-ordering service is outside scope. Maintainers must not merge an older
snapshot over a newer baseline; validation of automation PRs must recheck the provenance ordering
against the current target branch as described in the CI contract below.

Never merge an automation PR automatically.

### PR-only provenance check

Add a named `Validate API documentation provenance` step to the existing GitHub Actions Build job in
`.github/workflows/ci.yml`, after Node setup and outside `rush build`. Use a small dependency-free Node
script and the job's read-only GitHub token. Restrict its network access to the known source repository
and GitHub APIs; never log the token. No Azure DevOps credential is required for this check.

Run it for PRs from the shared automation branch or PRs introducing/changing `kind: publish` provenance;
do not make unrelated docs PRs or local `rush build` call live GitHub APIs. Explicitly fetch the current
target branch instead of relying on the two-commit checkout or an old event base SHA.

The check verifies the proposed provenance schema and canonical hash against the PR tree, and verifies
the target's recorded tree before using its lineage. For an ordered target, require a proven descendant
source or identical source with identical content; reject older/diverged/unverifiable source commits,
unexpected hashes, and API/authentication errors. For missing/valid-local target provenance, permit
the owner's reviewed bootstrap path and emit a prominent bootstrap notice, not a claim of proven
freshness. Invalid publishing provenance on either tree fails closed.

Put this step inside the existing Build job so it cannot pass while that job fails. Before enabling
automation, maintainers must ensure that GitHub Actions Build is a required check for the target branch.
No new GitHub token is added to the Azure Pipelines websites CI definition.

## 5. Migration and rollout

1. Implement the API-only eligibility/manifest contracts and the guarded consumer in RushStack first.
   Initially keep API mutation disabled behind an API-stage enable switch; do not disable dependency
   updates. This prevents the old unpinned, latest-run, unconditional-force path becoming active when
   the websites project is restored.
2. Implement and test the websites changes on a separate branch. Remove stale plugin references,
   align dependency ranges with `ensureConsistentVersions` (including `search-insights`), and run
   Rush's supported dependency update workflow before re-enabling the project.
3. Bootstrap coverage from the current navigation. A local full-build collection can validate rendering,
   but remains `kind: local`; do not attach a publishing identity to it. The first enabled automation
   run with a verified eligible publishing artifact proposes the reviewed bootstrap on the one shared
   branch/PR. The same mechanism reconciles a later locally regenerated merged baseline.
4. Regenerate and review all generated output, including removal of obsolete pages, as implementation
   output. Confirm every retained page opts into CommonMark and no JSX-fragment adaptations remain.
5. Build the full API site and the affected local tooling, then the normal websites CI build. Install
   and test the PR-only GitHub Actions provenance step and confirm its Build job is required. Verify
   the existing deploy pipeline can select and build the API site, without deploying production.
6. Merge the guarded RushStack implementation before the websites implementation, keeping API writes
   disabled. Azure DevOps preview validates YAML structure only: runtime alias selection is tested
   separately, not claimed to be exercised by template expansion.
7. Provide a manual API-validation mode with an explicit resource alias and exact publishing run ID.
   It may download and build docs, but cannot commit, push, create/update/close PRs, or deploy. Production
   resource-triggered mode must reject manual alias/run overrides. Validation mode may exercise
   generation from a dry-run producer's manifest while reporting that production would skip that run.
   This is the only explicit bypass of readiness, and it never enables mutations.
8. Use a separate validation-only consumer definition containing only the API job, with no resource
   triggers, `WaitForPropagation`, or `BumpDecoupledDeps`. Do not manually queue the full post-publish
   pipeline for this validation, since its dependency stage can mutate branches and PRs.
   Use known artifacts from both cohorts. If fixtures are needed, produce them with ESRP dry-run publishing,
   never by replaying a real
   npm publish. Table-driven tests with recorded metadata cover both alias mappings, empty no-op runs,
   readiness, missing artifacts, and HTTP/authentication errors; isolated temporary Git remotes cover
   lease races and interrupted pushes without touching the real automation branch.
9. After those checks and websites CI pass, enable only the guarded API path. Exercise eligible
   resource-triggered inputs from both cohorts, inspect the resulting PRs, and verify API work starts
   without the dependency-update delay. No production deployment or automatic merge is part of this check.

Rollback first disables API writes using the API-stage switch. Revert the websites implementation or
disable the API project again if necessary, but do not reactivate the old unguarded pipeline as a
fallback. Do not delete the last known-good corpus or relax failures to make rollback appear green.

## 6. Required implementation validation

These are acceptance gates for the later implementation, not claims about tests performed by this spec.

| Area | Required cases and observable result |
| --- | --- |
| Rendering | Braces and object types in prose and tables render literally; generic types, angle brackets, backticks, fenced examples, HTML comments, and API links retain their intended meaning. |
| HTML tables | A generated member table contains rendered links and inline code, not raw Markdown text or visible comment/fragment artifacts. |
| Routing | Representative package, type, overloaded member, and index URLs and sidebar IDs remain stable; local and cross-site links resolve. |
| Metadata | Existing front matter behavior and canonical URLs remain correct in the built site. |
| Full corpus | The complete refreshed corpus builds with the pinned Docusaurus version and strict link checks; there are no unprocessed legacy generated pages. |
| Input safety | For an eligible publish or explicit local generation, missing, empty, malformed, incompatible, conflicting, or package-incomplete models fail without promoting output; both category and leaf packages are covered. |
| Execution safety | Missing executable, nonzero exit, signal termination, or missing navigation/index exits nonzero without promoting partial output. |
| Output lifecycle | Removed member pages disappear only after package-complete generation; unrelated and hand-authored files are untouched; paths containing spaces work. |
| Determinism | Identical canonical input/content produces no second diff. Ordinary unchanged runs create no PR; an explicitly identified bootstrap may establish provenance in the one shared PR. |
| Integration | Both aliases resolve at runtime to their exact definition/run IDs. No-op, disabled-publish, and dry-run inputs skip API work; eligible runs with empty/missing artifacts fail. No latest-run fallback is allowed. |
| Build gate | A deliberate generation or Docusaurus failure prevents commit/push; valid generation triggers a site rebuild before PR creation. |
| Concurrency | Newer snapshots supersede the single pending PR; older inputs skip, same-source inputs regenerate/compare, and divergent histories fail. Lease races, interrupted pushes, lease-protected retractions, recreated refs, and merged/rejected PR refs follow the state table. |
| Replay safety | Manual validation for either cohort cannot mutate branches or PRs even on a success path, failure path, or readiness bypass; production rejects replay overrides. |
| Bootstrap | Missing/local merged provenance yields a prominently marked, reviewed bootstrap on the shared branch, including the content-identical case. Invalid publishing provenance or an unverifiable pending branch never silently bootstraps. |
| Line endings | CRLF/LF checkouts and newly added pages have identical canonical hashes; initial renormalization is limited to the owned generated paths. |
| PR CI | The conditional GitHub Actions check uses current target provenance, rejects stale/divergent/hash-invalid automation proposals, reports unordered bootstraps, and does not run network checks for unrelated PRs or local builds. |

Add focused regression tests for the new behavior and invoke them from the affected projects' existing
`build` flow, since both websites CI definitions currently run `rush build`, not a separate test phase.
Use the existing toolchain and Node's built-in test runner where appropriate; do not add an uninvoked
test script or require a new test framework just for the JavaScript wrapper. Do not
rely only on text snapshots: inspect compiled output for the table/link and literal-TypeScript cases,
and serve the built site to check representative pages, navigation, and canonical URLs.

## References

- [Docusaurus Markdown formats and CommonMark limitations](https://docusaurus.io/docs/markdown-features#mdx-vs-commonmark)
- [Docusaurus Markdown configuration](https://docusaurus.io/docs/api/docusaurus-config#markdown)
- [CommonMark feature limitations, meta/docusaurus#9092](https://github.com/meta/docusaurus/issues/9092)
- [Existing API-site update instructions](../websites/api.rushstack.io/README.md)
- [Existing navigation consumer](../websites/api.rushstack.io/sidebars.js)
- [Existing API Documenter plugin](../tools/api-documenter-docusaurus-plugin/src/DocusaurusMarkdownFeature.ts)
