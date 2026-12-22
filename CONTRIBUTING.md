# Contributing to Holster

For a bug report, include your browser, OS, Holster version, installation method, steps and expected result. Use synthetic data. Report sensitive problems through [the security process](SECURITY.md).

Discuss changes that add permissions, change privacy behaviour or introduce a new tool before implementing them. Keep one focused change per branch.

1. Follow the [build instructions](README.md#build). Read [the architecture](docs/ARCHITECTURE.md) and [design guide](DESIGN.md).
2. Edit the shared source. Use `scripts/features.mjs` for edition differences and update the README matrix. Keep the extension offline. Avoid browser sniffing, remote code and new dependencies.
3. Add regression tests. Edit tracker source under `vendor/time-tracker-4-browser` and regenerate with `npm run build:tracker`. Never hand-edit generated files.
4. Run `npm test` and `npm run lint:zen`. For browser behaviour, run the applicable [manual checks](docs/VALIDATION.md). Include screenshots of popup changes in both appearances with dummy data.
5. Explain the change, tested browsers, remaining gaps, permission impact and any new third-party licenses in your pull request.

Contribute only work you can share under the applicable project license. Keep third-party notices intact.
