import { createResourceSampler } from './resource_snapshot';
import { readBuildIdentity } from '../shared/build_identity.mjs';
import { getProjectRoot } from './db_paths';

export const API_VERSION = '1.0';
export const PORT = Number(process.env.PORT) || 3000;
// Production/static mode is the safe default. Vite middleware requires an
// explicit opt-in so a missing NODE_ENV cannot expose HMR under production CSP.
export const useViteDevServer = process.env.EDGEVIEW_DEV_SERVER === '1';
// Capture identity once: rebuilding files must not relabel an older live process.
export const runningBuild = readBuildIdentity(getProjectRoot());
export const sampleResources = createResourceSampler(getProjectRoot());
