// EXTERNAL(Rollup): Rollup only constant-folds Vite define replacements (`__VIBEGRID_CANVAS__`)
// and eliminates dead `CANVAS_INCLUDED` branches in release builds when the export is a plain
// literal assignment.
declare const __VIBEGRID_CANVAS__: boolean;

export const CANVAS_INCLUDED: boolean = __VIBEGRID_CANVAS__;
