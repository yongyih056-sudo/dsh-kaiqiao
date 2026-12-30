# Third-party notices

This repository includes portions of **WeduBoard** and its bundled **EduLab** vendor code,
used for the AI interactive-demo prompt, validation and slider theme.

## WeduBoard

- Project: WeduBoard — https://github.com/wy51ai/weduboard
- Upstream revision used: `8babad9` (release v0.3.0, 2026-12-30)
- License: GNU Affero General Public License v3.0 (AGPL-3.0). See `LICENSE` at the
  repository root and `app/server/demo-vendor/LICENSE`.
- Copied/adapted files:
  - `app/server/demo-vendor/index.mjs` — copied from `server/src/creation/vendor/index.mjs`
    (interactive-demo validation, CSP policy, standalone wrapper and linear template).
  - `app/server/demo-vendor/sliders.mjs` — copied from `server/src/creation/vendor/sliders.mjs`
    (native slider theme).
  - `app/server/demo-prompt.mjs` — the demo system prompt and question guide copied/adapted
    from `server/src/routes/creation.ts`; the JSON output line additionally asks for
    `subject`, `summary` and `question`, and a compact-size note is appended.
  - `app/server/demo-vendor/NOTICE` — upstream EduLab notice (also included below).
- Modifications: the copied vendor files are used unchanged except for their import paths;
  the prompt is adapted as described above. KaiQiao's own UI, DSH integration, pipeline
  wrapper, tests and license text are separate.

## EduLab (bundled by WeduBoard)

```
edulab
Copyright 2026 WY (@akokoi1)
https://github.com/wy51ai/edulab

This product includes software developed by WY (@akokoi1).
```

## License of this repository

Because this repository now includes AGPL-3.0 code from WeduBoard, the combined work is
distributed under the **GNU Affero General Public License v3.0**. See `LICENSE`.
If you redistribute or host this plugin, you must comply with AGPL-3.0, including making
the corresponding source available to users interacting with it over a network.
