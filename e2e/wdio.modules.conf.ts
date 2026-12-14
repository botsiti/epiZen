import { config as base } from './wdio.conf';
export const config: WebdriverIO.Config = {
  ...base,
  capabilities: (base.capabilities as WebdriverIO.Capabilities[]).filter((capability) => /language\.e2e|plugins\.e2e/.test(JSON.stringify(capability))),
};
