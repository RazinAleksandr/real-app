# How a template uses the module (the rest of the template — provider, coder_agent, the workspace's container or VM —
# stays as it is). Copy the real/ folder next to the template's main.tf.

module "real" {
  source   = "./real"
  agent_id = coder_agent.main.id
  # ref    = "v0.9.0"   # a fixed release instead of main
}

# The agents Real runs, Claude Code and Codex, must be on PATH in the workspace: install them in the image
# (npm install -g @anthropic-ai/claude-code @openai/codex) or with Coder's claude-code module
# (https://registry.coder.com/modules/coder/claude-code). Sign in once in a workspace terminal
# (`claude --dangerously-skip-permissions`, `codex login --device-auth`) or from Real's account dialog.
