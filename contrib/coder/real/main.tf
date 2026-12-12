# Real in a Coder workspace: a coder_script that installs and starts the server (headless, on the workspace's
# loopback) and a coder_app that opens it in the browser. See docs/self-hosting.md, "Coder".
#
#   module "real" {
#     source   = "./real"            # this folder, copied next to your template
#     agent_id = coder_agent.main.id
#   }
#
# Needs in the workspace image: Node.js 22, git, python3, make and g++ (node-pty is compiled on first start), and the
# agents' CLIs on PATH (claude, codex), for example from Coder's claude-code module.
terraform {
  required_version = ">= 1.3"
  required_providers {
    coder = {
      source  = "coder/coder"
      version = ">= 2.5"
    }
  }
}

variable "agent_id" {
  type        = string
  description = "The coder_agent to run Real in."
}

variable "port" {
  type        = number
  default     = 47800
  description = "The port Real listens on, on the workspace's loopback only."
}

variable "repo" {
  type        = string
  default     = "https://github.com/RazinAleksandr/real-app"
  description = "The Real repository to install from."
}

variable "ref" {
  type        = string
  default     = "main"
  description = "The branch or tag of Real to install (a release tag such as v0.9.0 for a fixed version)."
}

variable "install_dir" {
  type        = string
  default     = "$HOME/.local/share/real"
  description = "Where Real is installed in the workspace (kept with the home volume, so a restart is quick)."
}

variable "share" {
  type        = string
  default     = "owner"
  description = "Who may open the app: owner (recommended), authenticated or public. Real still asks for its own access token."
  validation {
    condition     = contains(["owner", "authenticated"], var.share)
    error_message = "Real runs agents with full access to the workspace: share it with its owner or signed-in users only."
  }
}

variable "order" {
  type        = number
  default     = null
  description = "The app's position among the workspace's apps."
}

resource "coder_script" "real" {
  agent_id           = var.agent_id
  display_name       = "Real"
  icon               = "/icon/terminal.svg"
  run_on_start       = true
  start_blocks_login = false
  script = templatefile("${path.module}/run.sh", {
    PORT        = var.port
    REPO        = var.repo
    REF         = var.ref
    INSTALL_DIR = var.install_dir
  })
}

# Subdomain only: Real's page calls /api and /ws from the root of its host, which a path-based app does not give it
# (Coder needs a wildcard access URL for this). Coder keeps the Host header, so Real's Origin check passes.
resource "coder_app" "real" {
  agent_id     = var.agent_id
  slug         = "real"
  display_name = "Real"
  icon         = "/icon/terminal.svg"
  url          = "http://localhost:${var.port}"
  subdomain    = true
  share        = var.share
  order        = var.order

  healthcheck {
    url       = "http://localhost:${var.port}/api/health"
    interval  = 5
    threshold = 60
  }
}
