@AGENTS.md

<!--
Claude Code adapter. AGENTS.md is the single source of truth and is loaded above.

Skills are shared: they live in .agents/skills/ and are symlinked into
.claude/skills/, so both Claude Code and Codex read the same physical SKILL.md.
Add a new one in .agents/skills/<name>/SKILL.md, then:

    ln -s ../../.agents/skills/<name> .claude/skills/<name>

Add Claude-specific instructions below only if Claude genuinely needs different
behaviour from other agents. Anything that applies to every agent belongs in
AGENTS.md instead.
-->
