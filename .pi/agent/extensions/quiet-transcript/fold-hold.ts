// While folds are held, nothing already drawn changes height: calls that stay open mid-run and thinking that folds
// when a message ends stay open, and a settled run does not collapse. In regular terminal mode Pi can only patch the
// visible screen, so a fold above it clears the scrollback and jumps a reader back to the bottom.
let held = false;

export const foldsHeld = (): boolean => held;
export const setFoldsHeld = (value: boolean): void => {
  held = value;
};
