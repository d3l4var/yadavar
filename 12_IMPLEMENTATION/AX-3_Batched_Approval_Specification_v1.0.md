# AX-3 — Batched Approval + Undo Specification

| فیلد | مقدار |
|---|---|
| فاز | AX-3 (ADR-A01) |
| تاریخ | ۱۵ دسامبر ۲۰۲۶ |
| وضعیت | پیاده‌سازی شده، منتظر بازبینی |
| وابسته | PR #32 (AX-2) |
| Issue | #28 |

## هدف

1. **Batched approval** — یک کلیک approve کل plan را اجرا می‌کند (write steps مستقیم، نه per-action)
2. **undo_token** — بعد از execution تولید می‌شود، کاربر می‌تواند کل plan را برگرداند
3. **POST /agent/plans/:id/undo** — write steps را به ترتیب معکوس برمی‌گرداند

## فایل‌های این فاز

| فایل | نقش | تست‌ها |
|---|---|---|
| `plan-undo.ts` | منطق خالص: computeUndoActions، extractResourceId، undoAnswer | — |
| `plan-undo.spec.ts` | تست‌های undo | ۲۶ تست |
| `batched-approval.ts` | shouldGenerateUndoToken، classifyUndo (pure) | — |
| `batched-approval.spec.ts` | تست‌های helpers | ۱۴ تست |
| `plan-execution.service.ts` | به‌روز: batched approve + undo() | — |
| `plan-execution.service.ax3.spec.ts` | تست‌های batched + undo | ۱۳ تست |
| `agent-plans.controller.ts` | به‌روز: POST :id/undo | — |
| `0019_undo_token/migration.sql` | undo_token + execution_result columns | — |

**مجموع تست‌های AX-3: ۵۳ (۲۶ undo + ۱۴ helpers + ۱۳ service)**

## تغییرات کلیدی نسبت به AX-2

### ۱. Batched approval

**AX-2:** write steps → proposal ایجاد می‌شد، کاربر باید جداگانه approve می‌کرد
**AX-3:** write steps → proposal ایجاد + **auto-approve** → مستقیم اجرا

```typescript
// AX-2: write step → PROPOSED (کاربر باید جداگانه approve کند)
const proposal = await this.proposals.propose(...);
return { status: 'PROPOSED', proposal_id: proposal.id };

// AX-3: write step → proposal + auto-approve → OK (مستقیم اجرا)
const proposal = await this.proposals.propose(...);
const approved = await this.proposals.approve(...);
return { status: 'OK', result: approved.result, proposal_id: proposal.id };
```

### ۲. undo_token

بعد از execution، اگر حداقل یک write step موفق شده باشد، یک `undo_token` (UUID) تولید می‌شود:

```typescript
const undoToken = shouldGenerateUndoToken(results) ? generateUndoToken() : null;
// stored in agent_plans.undo_token
```

### ۳. Undo

`POST /agent/plans/:id/undo` با `undo_token` در body:
- write steps به ترتیب معکوس برمی‌گردانده می‌شوند
- هر step: delete tool روی resource_id ایجادشده صدا زده می‌شود
- read steps برگردانده نمی‌شوند (چیزی ایجاد نشده)
- plan status → UNDONE

### ۴. Undo map

| write tool | undo tool |
|---|---|
| `tasks.create` | `tasks.delete` |
| `tasks.update` | `tasks.update` |
| `calendar.create` | `calendar.delete` |
| `calendar.update` | `calendar.update` |
| `notes.create` | `notes.delete` |
| `notes.update` | `notes.update` |
| `labels.create` | `labels.delete` |

افزودن ابزار write جدید = افزودن یک خط به این جدول.

## جریان اجرا

### approve (batched)

```
POST /agent/plans/:id/approve
  ↓
  1. atomic claim PENDING → EXECUTING
  2. select steps
  3. for each step:
     - read  → invoke (immediate)
     - write → propose + auto-approve → OK
  4. classify: COMPLETED / PARTIAL / FAILED
  5. generate undo_token if write steps succeeded
  6. store execution_result + undo_token
  7. return { plan_id, status, steps, final_answer, undo_token }
```

### undo

```
POST /agent/plans/:id/undo  { undo_token: "..." }
  ↓
  1. load plan (owner-scoped) → 404 if not found
  2. validate state: COMPLETED or PARTIAL → 409 otherwise
  3. validate undo_token → 400 if invalid
  4. compute undo actions (reverse order, write steps only)
  5. for each undo action:
     - invoke delete tool with { id: resource_id }
  6. classify: UNDONE / PARTIAL_UNDO / NOT_UNDOABLE / FAILED
  7. update plan status → UNDONE, clear undo_token
  8. return { plan_id, status, undo_steps, answer }
```

## گیت‌های ورود

| گیت | شرط | وضعیت |
|---|---|---|
| Batched approval | write steps مستقیم اجرا می‌شوند | ✓ (تست) |
| undo_token | تولید می‌شود اگر write step موفق باشد | ✓ (تست) |
| Undo reverse order | write steps به ترتیب معکوس برگردانده می‌شوند | ✓ (تست) |
| Undo invalid token | token نامعتبر → 400 | ✓ (تست) |
| Undo wrong state | plan غیر COMPLETED/PARTIAL → 409 | ✓ (تست) |
| Owner scoping | کاربر A به plan کاربر B دسترسی ندارد | ✓ (تست) |
| Read steps not undone | read steps برگردانده نمی‌شوند | ✓ (تست) |
| Plan → UNDONE | status به UNDONE تغییر می‌کند | ✓ (تست) |
| Tests | ۵۳ تست واحد | ✓ |

## گام‌های بعدی (AX-4)

- **conversation_id** — session با retention ۳۰ دقیقه
- **last_entity** — از client به server (با consent)
- **consent `agent.converse`** — تفکیک‌شده از `ai.enabled`
