---
title: Documentation style
description: Rules for structure, language, and terminology in BudgetBuddy documentation.
icon: FileText
---

This page defines how to write and update BudgetBuddy documentation. All documentation pages, README files, and user-facing texts follow these rules. The rules are based on Simplified Technical English (ASD-STE100).

## Purpose and scope

Documentation explains facts, behavior, and procedures. It does not include assumptions, plans, or promotional language.

Use the following sources to verify technical statements:

- Source code and configuration files.
- Tests and scripts.
- Environment templates such as `.env.example`.

If a statement is not verified, mark it as unverified or remove it.

## Language rules

- Write in English.
- Keep sentences to 20 words or fewer.
- Use one main idea per sentence.
- Use active voice and present tense.
- Use imperative verbs for instructions.
- Use common words with one precise meaning.
- Do not use contractions, idioms, metaphors, or slang.
- Define abbreviations when you use them for the first time.
- Preserve the exact spelling of identifiers, commands, and product names.

Use modal verbs consistently:

| Term       | Meaning                   |
| ---------- | ------------------------- |
| MUST       | Mandatory requirement     |
| MUST NOT   | Prohibited behavior       |
| SHOULD     | Recommended behavior      |
| SHOULD NOT | Discouraged behavior      |
| MAY        | Optional behavior         |
| CAN        | Capability or possibility |

Use uppercase modal verbs only for formal requirements.

## Page structure

Every page has frontmatter with a `title`, a `description`, and an optional `icon`:

```yaml
---
title: Page title
description: One sentence that explains the page.
icon: FileText
---
```

Do not add a body H1 heading. The documentation site renders the frontmatter `title` as the H1. Use H2 and H3 headings in the body.

Use sentence case for headings. Do not skip heading levels. Do not use emojis or decorative symbols.

Use one of these document structures:

| Document type   | Recommended sections                                                |
| --------------- | ------------------------------------------------------------------- |
| User guide      | Purpose, steps, fields or options, notes, related pages             |
| Guide           | Purpose, prerequisites, procedure, verification, troubleshooting    |
| Reference       | Overview, definitions, parameters, behavior, constraints, examples  |
| Architecture    | Overview, components, interfaces, data flow, decisions, constraints |
| Troubleshooting | Symptoms, causes, diagnostic steps, solutions, verification         |

Include only sections that provide useful information.

End each page with one of these link sections:

- `## Related pages` for user and reference pages.
- `## Next steps` for procedure pages that lead to another procedure.

## Formatting

- Use `##` and `###` headings only.
- Use ordered lists for sequential steps.
- Use unordered lists for non-sequential items.
- Use tables for structured data and comparisons.
- Use fenced code blocks with a language where possible.
- Use inline code for commands, paths, filenames, identifiers, and values.
- Use bold text only for important information.
- Keep lines at a maximum of 120 columns. Run the formatter after edits.
- Insert blank lines between structural elements.

Use these labels for supplementary information:

- **Note:** Additional information.
- **Important:** Information necessary for correct operation.
- **Warning:** An action or condition that can cause damage, data loss, or security risks.
- **Limitation:** A known restriction or unsupported behavior.

Place the label near the related content.

## Terminology

Use the glossary in [Glossary](/reference/glossary). Use one term for each concept.

Important term rules:

- Use **web app** for `apps/webapp`.
- Use **backend** for `services/backend`.
- Use **MCP service** for `services/mcp`.
- Use **documentation site** for `apps/documentation`.
- Use **website** for `apps/website`.
- Write **self-hosted** with a hyphen.
- Use **API key**, **recurring payment**, **payment method**, and **transaction** in lowercase, unless the name starts a sentence.

## Single source of truth

Each topic has one canonical page:

- Use and self-hosting details live in the documentation site.
- README files give a short overview, a quick start, and links to the documentation site.
- Do not copy long explanations between README files and documentation pages.
- Link to the canonical page instead of repeating its content.

## User interface terms

Documentation uses the exact labels from the English web app UI (`en-US`). If the UI label differs from the glossary term, write the UI label in bold and use the glossary term in normal text.

## Validation

Before you commit a documentation change, run:

```bash
pnpm --filter @budgetbuddyde/documentation check:docs
pnpm --filter @budgetbuddyde/documentation format:check
pnpm --filter @budgetbuddyde/documentation build
pnpm run typecheck
```

The `check:docs` script validates frontmatter, heading structure, and local links. The build validates internal links with the Fumapress link validation plugin.

## Related pages

- [Glossary](/reference/glossary)
- [Adding a feature](/developers/adding-a-feature)
