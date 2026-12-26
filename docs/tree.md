# calculator-mcp-server - Directory Structure

Generated on: 2026-12-26 13:57:45

```text
calculator-mcp-server/
├── .claude-plugin/
│   └── plugin.json
├── .codex-plugin/
│   ├── mcp.json
│   └── plugin.json
├── .github/
│   ├── ISSUE_TEMPLATE/
│   │   ├── bug_report.yml
│   │   ├── config.yml
│   │   └── feature_request.yml
│   ├── workflows/
│   │   └── codeql.yml
│   ├── CODE_OF_CONDUCT.md
│   ├── CONTRIBUTING.md
│   ├── FUNDING.yml
│   └── SECURITY.md
├── .vscode/
│   ├── extensions.json
│   └── settings.json
├── changelog/
│   ├── 0.1.x/
│   ├── 0.10.x/
│   ├── 0.2.x/
│   ├── 0.3.x/
│   ├── 0.4.x/
│   ├── 0.5.x/
│   ├── 0.6.x/
│   ├── 0.7.x/
│   ├── 0.8.x/
│   ├── 0.9.x/
│   └── template.md
├── claude-plans/
├── docs/
├── framework-skills/
│   ├── add-app-tool/
│   │   └── SKILL.md
│   ├── add-prompt/
│   │   └── SKILL.md
│   ├── add-resource/
│   │   └── SKILL.md
│   ├── add-service/
│   │   └── SKILL.md
│   ├── add-skill/
│   │   └── SKILL.md
│   ├── add-test/
│   │   └── SKILL.md
│   ├── add-tool/
│   │   └── SKILL.md
│   ├── api-auth/
│   │   └── SKILL.md
│   ├── api-canvas/
│   │   └── SKILL.md
│   ├── api-config/
│   │   └── SKILL.md
│   ├── api-context/
│   │   └── SKILL.md
│   ├── api-errors/
│   │   └── SKILL.md
│   ├── api-linter/
│   │   └── SKILL.md
│   ├── api-mirror/
│   │   └── SKILL.md
│   ├── api-services/
│   │   ├── references/
│   │   │   ├── graph.md
│   │   │   ├── llm.md
│   │   │   └── speech.md
│   │   └── SKILL.md
│   ├── api-telemetry/
│   │   └── SKILL.md
│   ├── api-testing/
│   │   └── SKILL.md
│   ├── api-utils/
│   │   ├── references/
│   │   │   ├── formatting.md
│   │   │   ├── parsing.md
│   │   │   └── security.md
│   │   └── SKILL.md
│   ├── api-workers/
│   │   └── SKILL.md
│   ├── code-simplifier/
│   │   └── SKILL.md
│   ├── design-mcp-server/
│   │   └── SKILL.md
│   ├── field-test/
│   │   └── SKILL.md
│   ├── git-wrapup/
│   │   └── SKILL.md
│   ├── maintenance/
│   │   └── SKILL.md
│   ├── orchestrations/
│   │   ├── workflows/
│   │   │   ├── field-test-fix.md
│   │   │   ├── fix-wrapup-release.md
│   │   │   ├── greenfield-build.md
│   │   │   └── maintenance-release.md
│   │   └── SKILL.md
│   ├── polish-docs-meta/
│   │   ├── references/
│   │   │   ├── agent-protocol.md
│   │   │   ├── package-meta.md
│   │   │   ├── readme.md
│   │   │   └── server-json.md
│   │   └── SKILL.md
│   ├── release-and-publish/
│   │   └── SKILL.md
│   ├── release-pr-review/
│   │   └── SKILL.md
│   ├── report-issue-framework/
│   │   └── SKILL.md
│   ├── report-issue-local/
│   │   └── SKILL.md
│   ├── security-pass/
│   │   └── SKILL.md
│   ├── setup/
│   │   └── SKILL.md
│   ├── techniques/
│   │   ├── references/
│   │   │   └── outline-on-overflow.md
│   │   └── SKILL.md
│   └── tool-defs-analysis/
│       └── SKILL.md
├── scripts/
│   ├── build-changelog.ts
│   ├── build.ts
│   ├── check-dependency-specifiers.ts
│   ├── check-docs-sync.ts
│   ├── check-framework-antipatterns.ts
│   ├── check-skill-versions.ts
│   ├── check-skills-sync.ts
│   ├── clean-mcpb.ts
│   ├── clean.ts
│   ├── devcheck.ts
│   ├── install-otel.ts
│   ├── lint-mcp.ts
│   ├── lint-packaging.ts
│   ├── list-skills.ts
│   ├── prune-musl-packages.ts
│   ├── release-github.ts
│   ├── split-changelog.ts
│   └── tree.ts
├── skills/
│   └── calculator-guide/
│       └── SKILL.md
├── src/
│   ├── config/
│   │   └── server-config.ts
│   ├── mcp-server/
│   │   ├── resources/
│   │   │   └── definitions/
│   │   │       └── help.resource.ts
│   │   └── tools/
│   │       └── definitions/
│   │           └── calculate.tool.ts
│   ├── services/
│   │   └── math/
│   │       ├── checked-arithmetic.ts
│   │       ├── complex-exact.ts
│   │       ├── complex-rational.ts
│   │       ├── complex-rounding.ts
│   │       ├── date-functions.ts
│   │       ├── dyadic-power.ts
│   │       ├── evaluation-deadline.ts
│   │       ├── exact-comparison.ts
│   │       ├── exact-eigs.ts
│   │       ├── exact-elimination.ts
│   │       ├── exact-expm.ts
│   │       ├── exact-integers.ts
│   │       ├── exact-matrix.ts
│   │       ├── exact-norm.ts
│   │       ├── exact-pinv.ts
│   │       ├── exact-polynomial.ts
│   │       ├── exact-scalar.ts
│   │       ├── exact-singular-value.ts
│   │       ├── exact-spectrum.ts
│   │       ├── fraction-exact.ts
│   │       ├── fraction-failure.ts
│   │       ├── function-names.ts
│   │       ├── help-content.ts
│   │       ├── integrate.ts
│   │       ├── lazy-factory.ts
│   │       ├── math-instance.ts
│   │       ├── math-service.ts
│   │       ├── mathjs-internals.ts
│   │       ├── matrix-power.ts
│   │       ├── modular-matrix.ts
│   │       ├── notation.ts
│   │       ├── number-arithmetic.ts
│   │       ├── numeric-pinv.ts
│   │       ├── remainder.ts
│   │       ├── size-guard.ts
│   │       ├── types.ts
│   │       ├── unit-power.ts
│   │       └── unit-values.ts
│   └── index.ts
├── tests/
│   ├── config/
│   │   └── server-config.test.ts
│   ├── helpers/
│   │   ├── evaluate.ts
│   │   ├── expect-linear.ts
│   │   └── markdown.ts
│   ├── mcp-server/
│   │   ├── resources/
│   │   │   └── definitions/
│   │   │       └── help.resource.test.ts
│   │   └── tools/
│   │       └── definitions/
│   │           ├── calculate.contract.test.ts
│   │           └── calculate.tool.test.ts
│   ├── scripts/
│   │   └── mcpb-agent-docs.test.ts
│   └── services/
│       └── math/
│           ├── fixtures/
│           │   └── python-dates.json
│           ├── checked-arithmetic.test.ts
│           ├── complex-exact.test.ts
│           ├── complex-rounding.test.ts
│           ├── date-functions.test.ts
│           ├── dispatch.test.ts
│           ├── evaluation-deadline.test.ts
│           ├── exact-comparison.test.ts
│           ├── exact-eigs.test.ts
│           ├── exact-elimination.test.ts
│           ├── exact-expm.test.ts
│           ├── exact-norm.test.ts
│           ├── exact-pinv.test.ts
│           ├── exact-polynomial.test.ts
│           ├── fraction-exact.test.ts
│           ├── fraction-failure.test.ts
│           ├── function-names.test.ts
│           ├── integrate.test.ts
│           ├── math-service.test.ts
│           ├── matrix-power.test.ts
│           ├── notation.test.ts
│           ├── numeric-pinv.test.ts
│           ├── remainder.test.ts
│           ├── size-guard.test.ts
│           └── unit-values.test.ts
├── .dockerignore
├── .env.example
├── .gitattributes
├── .gitignore
├── .mcpbignore
├── AGENTS.md
├── biome.json
├── bun.lock
├── bunfig.toml
├── CHANGELOG.md
├── CLAUDE.md
├── devcheck.config.json
├── Dockerfile
├── LICENSE
├── manifest.json
├── mcp.json
├── package.json
├── plugin.json
├── README.md
├── server.json
├── tsconfig.build.json
├── tsconfig.json
├── tsconfig.scripts.json
└── vitest.config.ts
```

_Note: This tree excludes files and directories matched by .gitignore and default patterns._
