/**
 * Default Mapbox Style Spec cartographic layer palette for the style editor
 * (`resources/views/dashboard/styles/[id].stx`, #169). Kept in `resources/data/`
 * so UI views stay free of raw hex literals (#114).
 */
export const DEFAULT_STYLE_PALETTE = {
  background: '#f5f3ee',
  water: '#a9d3f5',
  land: '#d4ebc4',
  road: '#ffffff',
} as const
