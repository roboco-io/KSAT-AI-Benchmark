import type { ModelSummary } from './site-types.mjs';
export const EFFORT_ORDER: string[];
export interface EffortScope { score: number; max: number | null }
export interface EffortScopes { main: EffortScope | null; period4: EffortScope | null; total: EffortScope | null }
export interface EffortVariant {
  id: string; effort: string | null; scopes: EffortScopes;
  delta: { main: number | null; period4: number | null; total: number | null };
  wallRatio: number | null; outputRatio: number | null; routeDiffers: boolean; period4Pending: boolean; limitNotes: string[];
}
export interface EffortFamily { base: string; baseEffort: string | null; baseScopes: EffortScopes; variants: EffortVariant[] }
export interface EffortDelta { base: string; baseEffort: string | null; scope: 'total' | 'main' | 'period4'; delta: number }
export function effortFamilies(models: ModelSummary[]): EffortFamily[];
export function effortDeltas(models: ModelSummary[]): Record<string, EffortDelta>;
export function distinctModelCount(models: Pick<ModelSummary, 'id' | 'baseModel'>[]): number;
