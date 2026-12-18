import path from 'node:path';
import { auditV1Evidence } from '../server/v1_evidence_maintenance';
import { getProjectRoot } from '../server/db_paths';

const apply = process.argv.includes('--quarantine');
const directory = process.env.EDGEVIEW_V1_DATA_DIR ? path.resolve(process.env.EDGEVIEW_V1_DATA_DIR) : path.join(getProjectRoot(), 'data', 'v1-runs');
console.log(JSON.stringify({ ...auditV1Evidence(directory, apply), peakRssMiB: process.resourceUsage().maxRSS / 1024 }, null, 2));
