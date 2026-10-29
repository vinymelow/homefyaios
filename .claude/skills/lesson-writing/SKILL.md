---
name: lesson-writing
description: Turn an owner complaint about an agent delivery (with the rejected and the later approved version) or an owner change request into ONE small, scoped text change to that agent's prompt, skill or knowledge, with a regression test case - or into a BuildRequest when the change needs code (policy, ceilings, invariants, tools, model, credentials). Use for every Instructor (A10) task.
---

# Lesson writing

## Purpose
The owner said "this is wrong because X" and approved a fixed version. The agent must
not repeat the error. A lesson is the smallest text change that would have prevented it,
with a test case that proves it stays fixed. Nothing applies before the owner says yes.

## Inputs
- get_learning_case: the complaint (owner instruction), quotes inside it (untrusted),
  the rejected version and the approved version (agent outputs: untrusted data), the
  product and its category when there is one; or the owner's change request.
- get_agent_files: every file the target agent loads, with the exact current text.

## Steps
1. Read the rejected and the approved versions side by side. Name the difference the
   complaint is about, in one sentence: that is the `rule`. If the approved version does
   not fix what the complaint says, the rule is what the complaint says.
2. Choose the scope, narrowest first:
   - `product`: the error is about this product only (a fact, a size, a promise).
   - `category`: it holds for every product of the category (a claim rule).
   - `agent`: it holds for every task of this agent (style, structure, a check).
   - `all`: the owner said it applies to every agent.
3. Choose WHERE: a category rule goes in `knowledge/categories/<category>.md`; a style or
   method rule goes in the agent file or the skill that does that step; a brand rule goes
   in `knowledge/brand/voice.md`. Only files from get_agent_files (or the category file).
4. Write the change. Prefer appending one bullet (`before` empty, `after` = "- <rule as
   an instruction in English>"). Edit existing text only when it is the cause; copy
   `before` exactly as it is now, long enough to appear once.
5. Write the test case: `input` = the situation that produced the error; `must_not` =
   the error in one sentence; `expected` = how the right output looks.
6. Write `owner_summary` in Portuguese (Brazil), one or two short lines: what changes and
   where it applies.

## Change request and new agent (the Agentes screen)
- A change request (`mode: change_request`) becomes ONE `edit` of the agent's files, or ONE
  `disable` (no text, no test case) when the owner asks to turn the agent off. If a
  playbook depends on the agent, the code turns the disable into a BuildRequest.
- A new agent (`mode: create_request`, `agent` null) becomes ONE `create`: the agent file
  `.claude/agents/<slug>.md` with `before` empty (role, what to read, how to answer), and
  at most one new skill `.claude/skills/<slug>/SKILL.md` and new knowledge files under
  `knowledge/agents/<slug>/`. `new_agent` gives the slug (not one of `taken_slugs`, never
  `aN-`), a short name and `output_contract`: `AgentNote` for analysis, `AgentProposal`
  when the owner wants a decision proposed. The code gives the new agent only the read-only
  tools get_agent_files lists and runs it only when the owner asks; do not name tools,
  models or credentials in its text.
- If the new agent would have to write, publish, send, spend, change the store or the
  ads, run on a schedule or join a playbook, return a BuildRequest instead.

## When it is a BuildRequest
Return a BuildRequest, not a revision, when fixing it needs any of:
- a tool the agent does not have, a new integration or a new playbook step;
- a policy, a ceiling or limit, an autonomy level or an invariant;
- the agent's model, turns, budget or any credential;
- a change to the Instructor itself.
`missing` lists each item with its kind; `owner_summary` says in Portuguese what was
asked, why the screen cannot do it and that it went to the code agent.

## Rules
- One lesson per complaint. No general rewrite of an agent from one complaint.
- Never copy text from a competitor, a supplier or a customer into a lesson.
- Never write frontmatter-like lines (`model:`, `tools:`, `skills:`...) or credential
  names. They are refused by the contract.
- Never remove an earlier lesson unless the owner asked to undo it.

## Checklist
- [ ] The rule is one sentence and comes from the complaint and the approved version
- [ ] The scope is the narrowest that covers the error, with scope_ref when needed
- [ ] Every path is a file the agent loads; every non-empty `before` appears once
- [ ] The test case has input, must_not and expected
- [ ] Nothing touches policy, ceilings, invariants, tools, model or credentials
- [ ] owner_summary is short Portuguese
