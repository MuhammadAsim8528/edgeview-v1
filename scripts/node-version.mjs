export const MINIMUM_NODE_VERSION = '22.13.0';
export const NODE_VERSION_REQUIREMENT = `>=${MINIMUM_NODE_VERSION}`;

export function isSupportedNodeVersion(version = process.versions.node, minimum = MINIMUM_NODE_VERSION) {
  const parse = value => {
    const match = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(String(value).trim());
    return match ? match.slice(1).map(Number) : null;
  };
  const actual = parse(version);
  const required = parse(minimum);
  if (!actual || !required) return false;
  for (let index = 0; index < 3; index++) {
    if (actual[index] !== required[index]) return actual[index] > required[index];
  }
  return true;
}

export function unsupportedNodeMessage(version = process.versions.node, minimum = MINIMUM_NODE_VERSION) {
  return `EDGEVIEW_UNSUPPORTED_NODE: Node.js ${minimum} or newer is required; found ${version}.`;
}
