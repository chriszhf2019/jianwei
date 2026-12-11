import type { RegionScope } from '../types';

export type RegionSection = 'matrix' | 'flow' | 'entities' | 'drill' | 'aggregate';

export interface RegionViewContext {
  range: 'all' | '7d' | '30d';
  confMin: number;
  regionScope: RegionScope | 'all';
  section: RegionSection;
  drill: { region: string; sectorId: string } | null;
}

export const DEFAULT_REGION_VIEW_CONTEXT: RegionViewContext = {
  range: 'all',
  confMin: 0,
  regionScope: 'all',
  section: 'matrix',
  drill: null,
};
