export const NOTEBOOK_RIPPLE_EVENT = "meabeclick:notebook-ripple";

export type NotebookRipple = {
  x: number;
  y: number;
  started: number;
  duration: number;
  radius: number;
  band: number;
};
