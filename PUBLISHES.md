# Publishes — the public website

One line per publish, newest first, in the fixed form:

`date · Public vX.Y.Z · commit … · Netlify deploy …`

A publish carries a set of 1-3 changes, and the full check set runs on the assembled set
before it (docs/VERIFICATION-RHYTHM.md, "Set size").

Publishing stays the owner's, from the laptop publish file (`../PUBLISH-WEBSITE-2026-10-23.command`), which is unchanged. The step that follows a publish, run from this folder once the new deploy is the one answering, writes the next line:

`node ops/record-publish.mjs --deploy <the new deploy's id>`

The same step names the one manual follow-on: the version's heading in `docs/VERSION-HISTORY.md` takes the publish date. The version's git tag (`vX.Y.Z`) is placed on the shipped commit at publish time.

The lines below through 24 November 2026 were backfilled on 28 November 2026 from Netlify's deploy record for this site, read that day: production deploys that finished ready, and nothing else — previews, branch deploys and failed deploys are not publishes and are not listed. Dates are America/Chicago. Every one of them predates the versioning convention the owner adopted on 28 November 2026, so each is marked (pre-versioning) rather than given a number it never carried. The first versioned publish will be v1.0.0.

Correction, 1 January 2027 (the owner's approval, the same day): the v1.0.0 and v1.0.1 lines were restored below — they had been recorded only on the audit-release branch — and the 1 January 2027 line's version was corrected to v1.0.2. The tree published that day (commit 33352fc) carried version 1.0.1 in its package.json in error: the number was never advanced past the 5959987 publish it replaced, so the deployed site named itself 1.0.1. The deployment history itself is unchanged — same commits, same deploys, same dates; only the version identification is corrected, and no redeploy was made for it. The deployed artifact keeps reading 1.0.1 until the next publish carries the corrected number.

## Publishes

2027-01-02 · Public v1.1.1 · commit f69fc73b · Netlify deploy 6b38db5cfac58fbcc68d5733
2027-01-01 · Public v1.0.2 · commit 33352fc · Netlify deploy 6b380a3a8a4029ba4677aa14
2026-12-30 · Public v1.0.1 · commit 5959987 · Netlify deploy 6b3580462aa8741c20c4afaf
2026-12-30 · Public v1.0.0 · commit cd9d433 · Netlify deploy 6b34d98bed45c0fc9d8e1abb
2026-11-24 · Public (pre-versioning) · commit 87d8057 · Netlify deploy 6b056645ca95f6e278cc98db
2026-11-23 · Public (pre-versioning) · commit 79f3843 · Netlify deploy 6b04affefe707ba8e8610db9
2026-11-16 · Public (pre-versioning) · commit 329d859 · Netlify deploy 6afbe211101b8dbaa8d5c1d1
2026-11-16 · Public (pre-versioning) · commit 892876e · Netlify deploy 6afbcb15ba3693561758c396
2026-11-16 · Public (pre-versioning) · commit 1fccd26 · Netlify deploy 6afb59ecc50f0b9238528cd3
2026-11-16 · Public (pre-versioning) · commit 1fccd26 · Netlify deploy 6afb19a99913a86b739140c0
2026-11-15 · Public (pre-versioning) · commit ed59538 · Netlify deploy 6afa8aa5ebf982b04124342d
2026-11-15 · Public (pre-versioning) · commit e77ac00 · Netlify deploy 6af9f36dfec6f236f59daa54
2026-11-13 · Public (pre-versioning) · commit e202051 · Netlify deploy 6af7cf9de7b9657c8a3c5319
2026-11-13 · Public (pre-versioning) · commit a66eb6b · Netlify deploy 6af7911ec271b6edadc7fa66
2026-11-13 · Public (pre-versioning) · commit 4591d9c · Netlify deploy 6af7662a43fe56a1907b7137
2026-11-13 · Public (pre-versioning) · commit fbbd1c6 · Netlify deploy 6af711203242e122997726d8
2026-11-12 · Public (pre-versioning) · commit 2048931 · Netlify deploy 6af67d2075d60a7c8380b0dc
2026-11-12 · Public (pre-versioning) · commit 7a9a4c0 · Netlify deploy 6af60560523ac029f606d480
2026-11-12 · Public (pre-versioning) · commit a7f3497 · Netlify deploy 6af5ee0bcd3dda9304cae6b2
2026-11-11 · Public (pre-versioning) · commit fc81c3b · Netlify deploy 6af515bb061a2ee39d159429
2026-11-11 · Public (pre-versioning) · commit 0697eba · Netlify deploy 6af481530eb859b77b91d210
2026-11-10 · Public (pre-versioning) · commit 3a5f95d · Netlify deploy 6af394fee19e294dffad3fc6
2026-11-10 · Public (pre-versioning) · commit 1c0cb3d · Netlify deploy 6af3505b5238da8e1093f569
2026-11-09 · Public (pre-versioning) · commit f143ef9 · Netlify deploy 6af287527da4192487728b81
2026-11-05 · Public (pre-versioning) · commit 8e7e220 · Netlify deploy 6aecc774ba180a14b92fcb9b
2026-11-05 · Public (pre-versioning) · commit e9c41c7 · Netlify deploy 6aecbb4f9c6cd7fcd2a55bb8
2026-11-05 · Public (pre-versioning) · commit 8b9e87f · Netlify deploy 6aecacfb10cea03df0f41c64
2026-11-05 · Public (pre-versioning) · commit dadd01e · Netlify deploy 6aec3e3c7376f9b3bc8fe542
2026-11-05 · Public (pre-versioning) · commit 1803cb5 · Netlify deploy 6aec34adf2555f3365fce4c0
2026-11-04 · Public (pre-versioning) · commit 164a10d · Netlify deploy 6aebe1219dc47cea8adf35dd
2026-11-04 · Public (pre-versioning) · commit 0fcda2c · Netlify deploy 6aeaf6f259e92ab62acd4d18
2026-11-03 · Public (pre-versioning) · commit 389fc77 · Netlify deploy 6aeac5092a43476772d69550
2026-11-03 · Public (pre-versioning) · commit 01a1222 · Netlify deploy 6aea8f7fac652627ab7a59db
2026-11-02 · Public (pre-versioning) · commit bf89c25 · Netlify deploy 6ae959f79122dd8ec1ac457e
2026-11-02 · Public (pre-versioning) · commit 892b171 · Netlify deploy 6ae92dab0c0a54557429879e
2026-11-02 · Public (pre-versioning) · commit 0e6f374 · Netlify deploy 6ae91d6b9cb35e62eaeea307
2026-10-31 · Public (pre-versioning) · commit 8604262 · Netlify deploy 6ae66fa06f1b0ca2cdca5e78
2026-10-31 · Public (pre-versioning) · commit 8604262 · Netlify deploy 6ae66a5f53c81c8dda93493b
2026-10-31 · Public (pre-versioning) · commit db64dd7 · Netlify deploy 6ae5aeaebaae9da33484e729
2026-10-31 · Public (pre-versioning) · commit b880da4 · Netlify deploy 6ae57e7e0d79e669836ab430
2026-10-31 · Public (pre-versioning) · commit 2fc83bd · Netlify deploy 6ae5698d507b8b3311a8bbaf
2026-10-31 · Public (pre-versioning) · commit 2fc83bd · Netlify deploy 6ae565ee0222259c34cb27e2
2026-10-31 · Public (pre-versioning) · commit 084a653 · Netlify deploy 6ae5542e88ff3e257dcb282b
2026-10-30 · Public (pre-versioning) · commit 2bab970 · Netlify deploy 6ae54b9961941517cf726362
2026-10-30 · Public (pre-versioning) · commit a78d13e · Netlify deploy 6ae4da910320aa57be21c562
2026-10-25 · Public (pre-versioning) · commit 9bf0ed5 · Netlify deploy 6ade30374653ed850af2e702
2026-10-25 · Public (pre-versioning) · commit ae80634 · Netlify deploy 6addbe06a591206679dc4a3d
2026-10-24 · Public (pre-versioning) · commit aa5668c · Netlify deploy 6adc3b39a97983e84a1dc512
2026-10-23 · Public (pre-versioning) · commit f6cd97f · Netlify deploy 6adafc0ef2ba4733573cd5ec
2026-10-20 · Public (pre-versioning) · commit d12f205 · Netlify deploy 6ad7f198094301929160c554
