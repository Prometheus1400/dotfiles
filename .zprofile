# Optional settings for login shells, before any machine-local overrides.
[[ -r $HOME/.zshrc.d/startup-login ]] && source "$HOME/.zshrc.d/startup-login"

# Machine-local login PATH and env; not tracked.
if [[ -r $HOME/.zprofile.local ]]; then
  source "$HOME/.zprofile.local"
fi
