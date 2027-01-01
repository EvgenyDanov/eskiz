# Locked npm dependency notices

Reviewed on 2026-12-30. This is a notice-packaging record, not legal advice,
ownership verification, an independent-authorship claim, or a guarantee that a
release meets every applicable obligation. The application license is unchanged.

## Distributed files and evidence

- [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md) retains the complete
  license texts for all 114 locked npm dependency entries: 113 packaged notices
  and one supplemental upstream notice. The original wording, authors and
  copyright notices are preserved. CRLF line endings are normalized to LF, as
  required by this repository's checkout rules.
- [dependency-inventory.json](dependency-inventory.json) records each installed
  path, package name, locked version and integrity, license metadata, and license
  file paths. `source_commit` identifies the original inventory snapshot;
  `packaging_verified_commit` identifies the base release checkout used for the
  latest review, including any dependency updates in its working tree.
  `lockfile_sha256` identifies the exact reviewed lockfile for all 114 entries.
  The three `content-type` entries (1.0.5, 2.0.0 and 2.1.0) remain separately attributed by path.
  `busboy` and `streamsearch` lack lockfile license metadata but include the MIT
  texts recorded here.
- [third-party/nodable-entities/LICENSE](../../third-party/nodable-entities/LICENSE)
  is the unchanged supplemental upstream MIT text omitted from the npm archive
  for `@nodable/entities` 3.1.0.
- [nodable-notice-verification.json](nodable-notice-verification.json) records
  upstream source URLs, installed/source Git blob hashes and the supplemental
  license's SHA-256. All nine installed files, including `package.json`, all
  runtime JavaScript and `src/index.d.ts`, match the upstream
  [v3.1.0 commit b89ecb0d419969e2989b74c5304bc9b66931727e](https://github.com/nodable/val-parsers/tree/b89ecb0d419969e2989b74c5304bc9b66931727e)
  byte-for-byte. The npm registry still reports the earlier gitHead
  ac48e7ea591da372be023a481875c747535812b3; it is recorded separately as
  mismatched metadata, not used as source attribution. The pinned upstream
  MIT license matches the unchanged supplemental license bytes. The earlier
  v3.0.0 review remains in repository history; its declaration mismatch is
  resolved in the v3.1.0 archive.

These records cover the npm lockfile only. They do not cover Node, Alpine,
operating-system packages in the container, isolated browser/test tooling,
images, fonts, screenshots, inline artwork, supplier media or other non-npm
assets. Those components require their own source and notice review. No
conclusion about ownership or the absence of infringement follows from an
npm license identifier or a matching source hash.

## Offline regression checks

After the normal `npm ci`, run:

```sh
node --test test/third-party-notices.test.mjs
```

The test performs no network requests and also runs within `npm test`. It checks:

1. Exact inventory coverage of locked paths, names, versions and integrities,
   installed package identities, and the lockfile digest.
2. Complete installed license text in each dependency's attributed section,
   allowing only CRLF-to-LF line-ending normalization.
3. Exact supplemental license bytes, its pinned SHA-256 and Git blob hash.
4. Installed file hashes against the recorded upstream evidence, including the
   explicit registry gitHead mismatch and the complete v3.1.0 single-snapshot match.

CI's Docker job builds the normal image and reads both `/app/THIRD_PARTY_NOTICES.md`
and `/app/third-party/nodable-entities/LICENSE` from it with networking disabled.
Each must be byte-identical to its source file. This catches accidental exclusions
or changes in the shipped notices. The Dockerfile's existing `COPY . .` includes
these files; the container entry point and runtime dependencies are unchanged.
The isolated demo launcher also copies the complete notices, supplemental license and this
evidence directory; its existing integration test compares all of those files byte-for-byte.

## When dependencies change

1. Install from the updated lockfile and review every added or changed dependency,
   including nested copies. Reconcile removed entries too. Preserve all author,
   copyright and license text; never replace it with the application's license.
2. Regenerate deterministically from those installed files using the offline helper:

   ```sh
   node bin/update-third-party-notices.mjs --reviewed-at YYYY-MM-DD --source-commit "$(git rev-parse HEAD)"
   ```

   Use the actual review date. The command updates only the inventory and root
   notices, normalizing CRLF to LF. It preserves separately verified supplements
   only when package identity, integrity, installed source hashes and license
   hash still match. It stops on a new missing notice, unknown license metadata,
   or mismatched installation. It cannot replace manual source/license review.
   Review the resulting diff and update current counts in this guide if needed.
   Run `node --test test/third-party-notice-generator.test.mjs` to check
   deterministic collection, missing-notice rejection and complete text retention.
3. For a package missing its notice, verify the specific source version and
   required text before distribution. Retain pinned links, file hashes and any
   mismatches or limits; do not assume the latest upstream license applies.
4. Update supplemental evidence and tests deliberately if the package contents or
   relevant source change. Do not just change expected hashes to make tests pass.
5. Run the focused check, `npm test`, and `npm run test:e2e`. Let the normal CI
   Docker job verify the actual built artifact before publishing. Broader rights,
   source-offer and non-npm asset questions remain separate review tasks.

## Vendored graphics (not npm dependencies)

The application ships an independently pinned subset of [Tabler Icons](https://github.com/tabler/tabler-icons/tree/e5a9efbccc476fb83f452c45afd5e40da2a77fdc) v3.64.0 under the [original MIT license](../../third-party/tabler-icons/LICENSE). The [manifest](../../third-party/tabler-icons/manifest.json) records the source version, package integrity, aliases and original SVG hashes. These are local assets, not an installed npm package.
