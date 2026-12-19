import { displayPath } from "../../../shared/lib/paths";

export class ProjectNotFoundError extends Error {
  constructor(cwd: string) {
    super(
      `Project folder not found: ${displayPath(cwd)}. Reopen the folder to reconnect it.`,
    );
    this.name = "ProjectNotFoundError";
  }
}
