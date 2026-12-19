import { homeDir } from "../../../../platform/tauri/fs";
import {
  execChild,
  readHarnessTextFile,
  type HarnessAccount,
} from "../../core/child";
import {
  devinApiKeyFromCredentials,
  devinCredentialsCandidates,
  devinCredentialsPathFromStatus,
} from "./devinProtocol";

let credentialsPath: string | null = null;

// EXTERNAL(Devin CLI): devin acp ignores the CLI's stored credentials and waits for the host to
// authenticate, requiring the host to read the key saved by devin auth login.
export async function readDevinApiKey(
  binaryPath: string,
  providerAccountId?: string,
): Promise<string | null> {
  for (const path of await credentialPaths(binaryPath, providerAccountId)) {
    try {
      const key = devinApiKeyFromCredentials(await readHarnessTextFile(path));
      if (key) {
        credentialsPath = path;
        return key;
      }
    } catch {
    }
  }
  return null;
}

async function credentialPaths(
  binaryPath: string,
  providerAccountId?: string,
): Promise<string[]> {
  const paths: string[] = [];
  if (credentialsPath) paths.push(credentialsPath);
  const account: HarnessAccount | undefined = providerAccountId
    ? { provider: "devin", id: providerAccountId }
    : undefined;
  try {
    const status = await execChild(
      binaryPath,
      ["auth", "status"],
      undefined,
      "devin",
      undefined,
      account,
    );
    const reported = devinCredentialsPathFromStatus(status);
    if (reported) paths.push(reported);
  } catch {
  }
  try {
    paths.push(...devinCredentialsCandidates(await homeDir()));
  } catch {
  }
  return [...new Set(paths)];
}

export function resetDevinAuthCache(): void {
  credentialsPath = null;
}
