import { resolveWorkspaceFileReference } from "../../../shared/lib/paths";

type MarkdownNode = {
  type: string;
  url?: string;
  children?: MarkdownNode[];
};

export function remarkWorkspaceFileLinks({ cwd }: { cwd?: string }) {
  function visit(node: MarkdownNode) {
    if ((node.type === "link" || node.type === "definition") && node.url) {
      const file = resolveWorkspaceFileReference(node.url, cwd);
      if (file) {
        const path = file.path.startsWith("/") ? file.path : `/${file.path}`;
        let href = path.split("/").map(encodeURIComponent).join("/");
        // EXTERNAL(RFC 3986): URL parsers treat a leading `//` in `href` as a protocol-relative
        // web origin rather than a UNC path unless the second slash is percent-encoded
        // (`/%2F`).
        if (href.startsWith("//")) href = `/%2F${href.slice(2)}`;
        const target = file.navigation;
        node.url =
          href +
          (target
            ? `:${target.line}${target.column ? `:${target.column}` : ""}`
            : "");
      }
    }
    for (const child of node.children ?? []) visit(child);
  }
  return visit;
}
