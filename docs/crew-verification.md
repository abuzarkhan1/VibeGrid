# Crew verification

Run these checks from `desktop` with the repository dependencies and both Playwright browsers installed.

```sh
node_modules/.bin/vitest run src/features/teammates --maxWorkers=3
node_modules/.bin/playwright test teammates --project=chromium --project=webkit --workers=2
node_modules/.bin/tsc --noEmit
node_modules/.bin/vite build --outDir "$(mktemp -d /tmp/vg-crew-build.XXXXXX)"
node_modules/.bin/vitest run --maxWorkers=3
```

The browser suite uses a seeded desktop bridge. Use a disposable project and test accounts for the native checks below. Real provider requests may incur charges.

| Phase | Automated coverage | Native acceptance check |
| --- | --- | --- |
| Setup and delivery | Starter engine selection, spend, War Room routing and delivery | Configure one engine and leave another unavailable. Review the starter team. Send to two available members, interrupt one, and retry only that member. Check that an unknown mention never broadcasts. |
| Sidebar and creation | Filters, keyboard search, creation, conflict recovery and narrow dialogs | Pin and reorder teammates, restart the app and check the order. Preview a custom teammate with a text prompt and confirm its permissions before saving. |
| Tasks, chat and memory | Drafts, dependencies, control transitions, task pane sizes, memory editing and reload | Run a task in an isolated worktree, pause and resume it, inspect its diff and restore a single eligible file. Verify unrelated files remain unchanged. Check shared memory and project isolation with a second project. |
| Motion and notifications | Reduced motion, preference handling, notification routing and glass theme | Switch among Full, Calm and Still. Turn on OS reduced motion. Background the app, compare a routine reply with an approval request in focus mode, and open the approval from the OS notification. |
| Coordination and history | Activity derivation, handoffs, workload and Mission Control navigation | Have two workers edit the same path in separate worktrees. Check the warning after edits are recorded. Follow the handoff, inspect the timeline and verify the selected worker opens. |

## Operational limits

- Planning drafts and project notes are local. Priority, deadlines and subtasks inform the worker brief. The queue retains its existing dispatch order. Start a dependent draft when prerequisites finish.
- Pause interrupts work. Resume requeues the worker. Handoffs create follow-up work. They do not migrate a running process.
- Overlap warnings use recorded edits and do not lock files. Spend estimates depend on available pricing. Context preparation cannot establish whether a model used a note.
- War Room delivery controls are session-scoped. Meetings, Lead summaries and workload changes require user action. The daily briefing is available in Crew.
