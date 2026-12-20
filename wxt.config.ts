import { copyFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from 'wxt';
import { applyStoreHostPermissions } from './src/core/permissions.ts';

interface FirefoxSettings {
  id: string;
  strict_min_version: string;
  data_collection_permissions: { required: Array<'none'> };
}

const FIREFOX_SETTINGS: FirefoxSettings = {
  id: 'free-games-claim@byteobsidian.github.io',
  strict_min_version: '113.0',
  data_collection_permissions: {
    required: ['none'],
  },
};

export default defineConfig({
  outDir: 'dist',
  modules: ['@wxt-dev/module-react'],
  alias: {
    '@': '.',
  },
  zip: {
    includeSources: ['LICENSE'],
  },
  vite: () => ({
    esbuild: { legalComments: 'inline' },
  }),
  manifest: {
    default_locale: 'en',
    name: '__MSG_extName__',
    description: '__MSG_extDescription__',
    action: {
      default_title: '__MSG_extActionTitle__',
    },
    permissions: [
      'storage',
      'tabs',
      'scripting',
      'alarms',
      'declarativeNetRequestWithHostAccess',
    ],
    optional_permissions: ['notifications'],
    host_permissions: [
      'https://store.steampowered.com/*',
      'https://store-site-backend-static-ipv4.ak.epicgames.com/*',
    ],
    browser_specific_settings: {
      gecko: FIREFOX_SETTINGS,
      gecko_android: { strict_min_version: '120.0' },
    },
  },
  hooks: {
    'build:done': async (wxt) => {
      const license = join(wxt.config.root, 'LICENSE');
      if (existsSync(license)) {
        await copyFile(license, join(wxt.config.outDir, 'LICENSE'));
      }
    },
    'zip:sources:done': async (wxt) => {
      const tempCopy = join(wxt.config.outDir, '.tmp-license');
      await rm(tempCopy, { force: true });
    },
    'build:manifestGenerated': (wxt, manifest) => {
      const nextManifest = applyStoreHostPermissions(
        manifest as Record<string, unknown>,
        wxt.config.manifestVersion,
      );
      if (nextManifest.optional_host_permissions === undefined) {
        delete (manifest as Record<string, unknown>).optional_host_permissions;
      }
      Object.assign(manifest, nextManifest);
    },
  },
});
