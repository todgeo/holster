# Time Tracker licensing review

Applies to the modified Time Tracker 4.6.1 included with Holster since 2.3.0. The [pinned revision](https://github.com/sheepzh/time-tracker-4-browser/tree/2f400690b0eca1f3c60b3c6b3d4fad9e30929c4d) is the basis for this assessment.

## Evidence

- On 10 June 2021 the project [added Anti-996](https://github.com/sheepzh/time-tracker-4-browser/commit/4848d3cc7c8d4a22d8517ef74bdc36e0d1100041). It includes labour conditions and a notice requirement. The [README badge](https://github.com/sheepzh/time-tracker-4-browser/blob/2f400690b0eca1f3c60b3c6b3d4fad9e30929c4d/README.md) still points to that initiative.
- On 2 July 2021 the project [added the MIT license](https://github.com/sheepzh/time-tracker-4-browser/commit/1b6735f5f357c8f0da758f41c5811540db49a68c). The pinned [LICENSE](../vendor/time-tracker-4-browser/LICENSE) grants modification and redistribution rights with notice retention. The [package metadata](../vendor/time-tracker-4-browser/package.json) specifies MIT.
- In March 2024 the project [added an explicit MIT label to its About page](https://github.com/sheepzh/time-tracker-4-browser/commit/6b8721ece5ec4aec6140d615b2f905b2313a206d). The [pinned About page](https://github.com/sheepzh/time-tracker-4-browser/blob/2f400690b0eca1f3c60b3c6b3d4fad9e30929c4d/src/pages/app/components/About/Description.tsx#L103-L107) retains that label.
- [Mozilla’s version record for 4.6.1](https://addons.mozilla.org/api/v5/addons/addon/besttimetracker/versions/6483953/) explicitly declares MIT. The [public listing](https://addons.mozilla.org/en-US/firefox/addon/besttimetracker/) also identifies MIT. This corroborates the license for the same version, though it does not prove that the store binary came from the exact pinned commit.
- Both license files, package metadata and the About component matched the upstream Git blobs at review. The [integration notes](../vendor/time-tracker-4-browser/HOLSTER_PIN.md) describe local changes.

## Distribution decision

Recommendation for this pin: retain the tracker and rely on its explicit [MIT grant](https://opensource.org/license/mit) for modification and redistribution with attribution. None of the reviewed files explicitly explains whether the separate [Anti-996 terms](../vendor/time-tracker-4-browser/LICENSE_ANTI_996) are optional or cumulative. The dates alone cannot settle that question. Keeping both texts preserves the notices but does not itself satisfy any additional labour conditions.

Keep both files and attribution in source and packaged builds. Describe MIT as covering Holster's own code. For certainty about the separate conditions, request written clarification or legal review before distribution. If confirmed, record the answer here with the revision and date. If both licenses are mandatory, evaluate compliance and downstream restrictions before distribution. Replacing the tracker would be a separate product decision.

## Draft question for upstream

> Thanks for publishing Time Tracker. We're preparing a browser extension that bundles a modified version of revision `2f400690b0eca1f3c60b3c6b3d4fad9e30929c4d`. The main LICENSE, package.json and About page specify MIT. The repository also contains LICENSE_ANTI_996. May we and downstream users modify and redistribute the tracker in source and compiled form under MIT alone, retaining both notices, or are the Anti-996 conditions also mandatory? Could you clarify this in the repository?
