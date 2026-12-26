/** Technical indicators and quantitative factors, computed here from the prices of whichever source is configured. */
import { mentionsFactor } from '../../factors/registry.js';
import { createOpenProvider } from '../openCatalog.js';
import { COMPUTE_ENDPOINTS } from './compute.js';
import { EVALUATE_ENDPOINTS } from './evaluate.js';
import { SCREEN_ENDPOINTS } from './screen.js';
import { SNAPSHOT_ENDPOINTS } from './snapshot.js';

const provider = createOpenProvider('factors', '指标与因子引擎', [
  ...COMPUTE_ENDPOINTS, ...SNAPSHOT_ENDPOINTS, ...SCREEN_ENDPOINTS, ...EVALUATE_ENDPOINTS,
]);

export const factorsProvider = { ...provider, catalog: { ...provider.catalog!, mentions: mentionsFactor } };
