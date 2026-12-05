import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { providerLabel } from "../../usage/model/providerCapabilities";
import {
  selectedProviderAccountId,
  subscribeProviderAccounts,
} from "./providerAccounts";
import {
  PLUGIN_PROVIDERS,
  parseProviderPlugins,
  type ProviderPlugin,
} from "./providerPlugins";

type ProviderPluginsState = {
  plugins: ProviderPlugin[];
  errors: string[];
  loading: boolean;
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function useProviderPlugins(
  cwd: string | undefined,
  refreshToken = 0,
): ProviderPluginsState {
  const [state, setState] = useState<ProviderPluginsState>({
    plugins: [],
    errors: [],
    loading: true,
  });
  const [accountRevision, setAccountRevision] = useState(0);
  useEffect(
    () =>
      subscribeProviderAccounts(() => {
        setAccountRevision((value) => value + 1);
      }),
    [],
  );
  useEffect(() => {
    let live = true;
    setState((previous) => ({ ...previous, loading: true }));
    const reads = PLUGIN_PROVIDERS.map(async (provider) => {
      const accountId = selectedProviderAccountId(provider, cwd);
      try {
        const value = await invoke<unknown>("provider_plugins_list", {
          provider,
          accountId,
        });
        return {
          plugins: parseProviderPlugins(provider, accountId, value),
          error: null,
        };
      } catch (error) {
        return {
          plugins: [] as ProviderPlugin[],
          error: `Could not read ${providerLabel(provider)} plugins. ${errorMessage(error)}`,
        };
      }
    });
    void Promise.all(reads).then((results) => {
      if (!live) return;
      setState({
        plugins: results.flatMap((result) => result.plugins),
        errors: results.flatMap((result) =>
          result.error ? [result.error] : [],
        ),
        loading: false,
      });
    });
    return () => {
      live = false;
    };
  }, [cwd, refreshToken, accountRevision]);
  return state;
}
