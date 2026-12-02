# LangGraph implementation ledger

Plan: https://chatgpt.com/space/page_243a16a89f9881919f88077a518b32c9

2026-12-02: User accepted implementation and selected deepseek-flash.

- Baseline: 17 Python tests passed.
- Ruling: Continue in existing feat/demo workspace, which has no initial commit and contains the authorized Demo. No new worktree or fabricated Git identity; preserve existing staged/unstaged work.
- Ruling: Use a local ledger instead of commit-oriented skill scripts because this repository has no HEAD commit. Retain ledger with verification evidence.
- Interface check: fixed source snapshot supplies module IDs and evidence to tools and validation; SQLite draft IDs are applied without another model call; frontend derives display heights without changing AST edges.
- Completed: source/tools, schema/storage, LangGraph/provider/jobs, UI/layout, end-to-end verification and independent final review.
- Validation: 29 Python tests, 6 Node tests, 6 Playwright tests and production build passed. Real DeepSeek TinyDB and Requests analysis passed; Requests confirmation and restore verified using isolated database with zero further model calls.
- Ruling: default non-thinking DeepSeek tool calls; reserve last two requests for result submission/repair, compact initial relation summary, preserve model messages only in memory.
- Final review: fixed credential fallback, terminal status after DB write failure, polling recovery, transactional apply/discard, superseded drafts and classless-layer navigation. Details: architecture-implementation.md.
