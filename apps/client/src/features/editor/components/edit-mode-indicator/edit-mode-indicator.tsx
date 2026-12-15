import classes from "./edit-mode-indicator.module.css";

// =============================================================================
//  Edit-mode indicator
//
//  A thin line along the bottom edge of the app header, shown while the
//  current page is open for editing: a gentle "recording" cue. FullEditor
//  decides when to render it; its color is the theme variable
//  --edit-mode-indicator-color (see theme.ts).
// =============================================================================

export function EditModeIndicator() {
  return <div className={classes.indicator} aria-hidden="true" />;
}
