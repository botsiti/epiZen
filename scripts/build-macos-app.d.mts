export function signingConfig(
  env?: Record<string, string | undefined>,
): { bundle: { macOS: { signingIdentity: string } } } | undefined;

export function tauriBuildArgs(
  extraArgs?: string[],
  env?: Record<string, string | undefined>,
): string[];

export function resolveAppPath(extraArgs?: string[], baseDir?: string): string;

export function assertSignedAppDetails(details: string): {
  signature: string;
  teamIdentifier: string;
};
