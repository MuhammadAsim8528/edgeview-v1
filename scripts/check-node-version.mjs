import { isSupportedNodeVersion, unsupportedNodeMessage } from './node-version.mjs';

if (!isSupportedNodeVersion(process.versions.node)) {
  console.error(unsupportedNodeMessage(process.versions.node));
  process.exitCode = 1;
}
