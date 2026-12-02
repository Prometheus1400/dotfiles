# Matches the prefix in ~/.npmrc without launching npm on every shell startup.
export PATH="$HOME/.npm-global/bin:$PATH"

# Optional early startup settings, before the system login and interactive files.
[[ -r $HOME/.zshrc.d/startup-env ]] && source "$HOME/.zshrc.d/startup-env"

# Machine-local env and secrets; not tracked.
if [[ -r $HOME/.zshenv.local ]]; then
  source "$HOME/.zshenv.local"
fi
