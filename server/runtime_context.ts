import { createResourceSampler } from './resource_snapshot';
import { readBuildIdentity } from '../shared/build_identity.mjs';
import { getProjectRoot } from './db_paths';

export const API_VERSION = '1.0';
export const PORT = Number(process.env.PORT) || 3000;
// Production/static mode is the safe default. Vite middleware requires an
// explicit development opt-in; an inherited dev flag cannot override an
// explicitly production launch and expose HMR under the production CSP.
export const useViteDevServer = process.env.EDGEVIEW_DEV_SERVER === '1' && process.env.NODE_ENV !== 'production';
// Capture identity once: rebuilding files must not relabel an older live process.
export const runningBuild = readBuildIdentity(getProjectRoot());
export const sampleResources = createResourceSampler(getProjectRoot());
